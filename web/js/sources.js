/* 音源适配器运行时（js/sources.js）
 *
 * 职责：把「音源插件」和「宿主能力」缝在一起，让 app.js 只需要 Sources.search() / Sources.resolve()。
 *
 *   插件  → 只负责拼 URL、映射字段、声明主机白名单；不碰 UI，不碰 <audio>。
 *   本文件 → 并发调度（每源独立超时）、统一错误、结果归一化。
 *   壳     → 真正发请求（net.fetch，无 CORS）与下载（net.download）。
 *
 * 三条规则：
 *   1. 能力可探测：net.fetch 不可用就明确降级，不假装能搜；
 *   2. 单源失败不影响其它源：返回 { tracks, errors }；
 *   3. 插件拿不到绝对路径、拿不到凭据：ctx 只给 fetch / storage / log。
 */
(function (global) {
  "use strict";

  var host = global.XPlayerHost || null;
  var entries = Object.create(null);
  var notified = Object.create(null);

  function makeError(code, message) {
    var e = new Error(message || code);
    e.code = code;
    return e;
  }

  /** 壳是否提供 net.fetch（v0.3）。 */
  function hasNet() {
    return !!(host && typeof host.has === "function" && host.has("net.fetch"));
  }

  function hasDownload() {
    return !!(host && typeof host.has === "function" && host.has("net.download"));
  }

  /** 已批准的私有主机（sys.info.net_hosts）。 */
  function approvedHosts() {
    var info = host && host.state && host.state.info;
    return (info && info.net_hosts) || [];
  }

  /* ---------------- 插件上下文 ---------------- */

  function makeCtx(id) {
    var ns = "xplayer.src." + id + ".";
    return {
      id: id,
      shell: hasNet(),
      now: function () { return Date.now(); },
      log: function () {
        if (!global.console || !global.console.log) return;
        var args = ["[" + id + "]"].concat([].slice.call(arguments));
        global.console.log.apply(global.console, args);
      },
      storage: {
        get: function (k, d) {
          try {
            var v = global.localStorage.getItem(ns + k);
            return v == null ? d : JSON.parse(v);
          } catch (e) { return d; }
        },
        set: function (k, v) {
          try { global.localStorage.setItem(ns + k, JSON.stringify(v)); } catch (e) {}
        },
        del: function (k) {
          try { global.localStorage.removeItem(ns + k); } catch (e) {}
        }
      },

      /** 发一次请求，返回原始 { status, headers, body }。follow:false 时只取重定向本身。 */
      raw: function (url, opts) {
        opts = opts || {};
        var headers = opts.headers || {};
        var method = opts.method || "GET";
        if (hasNet()) {
          var args = {
            url: url,
            method: method,
            headers: headers,
            timeoutMs: Math.min(opts.timeoutMs || 10000, 30000)
          };
          if (opts.body != null) args.body = opts.body;
          // v0.3 的壳若还不支持 follow:false，会忽略该字段（照常跟随），由调用方兜底。
          if (opts.follow === false) args.follow = false;
          return host.call("net.fetch", args).then(function (r) {
            return {
              status: r && r.status,
              headers: (r && r.headers) || {},
              body: (r && r.body) || "",
              via: "shell"
            };
          });
        }
        if (typeof global.fetch !== "function") {
          return Promise.reject(makeError("EUNSUPPORTED", "当前环境既无壳能力也无 fetch"));
        }
        // 浏览器兜底：能过说明目标开了 CORS（多数平台不过，属预期降级）
        return global.fetch(url, {
          method: method,
          headers: headers,
          body: opts.body,
          redirect: opts.follow === false ? "manual" : "follow"
        }).then(function (res) {
          var hs = {};
          try { res.headers.forEach(function (v, k) { hs[k.toLowerCase()] = v; }); } catch (e) {}
          return res.text().then(function (text) {
            return { status: res.status, headers: hs, body: text, via: "browser" };
          });
        });
      },

      json: function (url, opts) {
        return Promise.resolve(this.raw(url, opts)).then(function (r) {
          if (r.body && /^\s*</.test(r.body)) {
            throw makeError("EBADJSON", "返回的是 HTML（可能需要 Referer 或已改版）");
          }
          try { return JSON.parse(r.body); }
          catch (e) { throw makeError("EBADJSON", "响应不是 JSON：" + String(r.body || "").slice(0, 80)); }
        });
      },

      text: function (url, opts) {
        return Promise.resolve(this.raw(url, opts)).then(function (r) { return r.body; });
      }
    };
  }

  /* ---------------- 注册表 ---------------- */

  function define(spec) {
    if (!spec || !spec.id) throw makeError("EINVAL", "插件缺少 id");
    entries[spec.id] = {
      id: spec.id,
      name: spec.name || spec.id,
      icon: spec.icon || "",
      capabilities: spec.capabilities || ["search", "resolve"],
      hosts: spec.hosts || [],
      adapter: null,
      spec: spec
    };
    return entries[spec.id];
  }

  /** 注销一个音源（停用/删除插件时调用）。 */
  function undefine(id) {
    if (!entries[id]) return false;
    delete entries[id];
    return true;
  }

  function adapterOf(id) {
    var e = entries[id];
    if (!e) return null;
    if (!e.adapter) {
      var ctx = makeCtx(id);
      e.adapter = typeof e.spec.create === "function" ? e.spec.create(ctx)
        : (typeof e.spec.default === "function" ? e.spec.default(ctx) : null);
    }
    return e.adapter;
  }

  function list() {
    return Object.keys(entries).map(function (id) {
      var e = entries[id];
      return {
        id: id,
        name: e.name,
        icon: e.icon,
        capabilities: e.capabilities,
        hosts: e.hosts,
        ready: !!adapterOf(id)
      };
    });
  }

  /* ---------------- 调度 ---------------- */

  /** id 约定：`<source>:<sourceId>`，便于从任意列表把曲目追回来源。 */
  function trackId(source, sourceId) { return source + ":" + sourceId; }

  function splitId(id) {
    var s = String(id || "");
    var i = s.indexOf(":");
    return i < 0 ? [s, ""] : [s.slice(0, i), s.slice(i + 1)];
  }

  function normalize(raw, source, name) {
    var cover = String(raw.coverUrl || "");
    // 播放页是 https：封面统一升级成 https，否则会被当混合内容拦掉
    if (/^http:\/\//i.test(cover)) cover = cover.replace(/^http:\/\//i, "https://");
    return {
      id: trackId(source, raw.sourceId),
      source: source,
      sourceName: name,
      sourceId: String(raw.sourceId),
      title: raw.title || "(未知标题)",
      artist: raw.artist || "",
      album: raw.album || "",
      durationMs: raw.durationMs || 0,
      coverUrl: cover,
      quality: raw.quality || "",
      previewOnly: !!raw.previewOnly
    };
  }

  function withTimeout(promise, ms, label) {
    return new Promise(function (resolve, reject) {
      var done = false;
      var timer = global.setTimeout(function () {
        if (done) return;
        done = true;
        reject(makeError("ETIMEOUT", label + " 超时"));
      }, ms);
      Promise.resolve(promise).then(function (v) {
        if (done) return;
        done = true;
        global.clearTimeout(timer);
        resolve(v);
      }, function (e) {
        if (done) return;
        done = true;
        global.clearTimeout(timer);
        reject(e);
      });
    });
  }

  /**
   * 多源并发搜索。
   * @returns {Promise<{tracks: Array, errors: Array}>} —— 单源失败只进 errors，不拖垮整体。
   */
  function search(query, opts) {
    opts = opts || {};
    var q = String(query || "").trim();
    if (!q) return Promise.resolve({ tracks: [], errors: [] });
    if (!hasNet()) {
      return Promise.reject(makeError("EUNSUPPORTED", "当前宿主没有 net.fetch（需要 XShell v0.3 且已批准 net.fetch）"));
    }
    var ids = opts.sources && opts.sources.length ? opts.sources : Object.keys(entries);
    var perSource = opts.timeoutMs || 2500;
    var limit = opts.limit || 30;

    var jobs = ids.map(function (id) {
      var e = entries[id];
      var adapter = adapterOf(id);
      if (!adapter || typeof adapter.search !== "function") {
        return Promise.resolve({ tracks: [], error: null });
      }
      var run;
      try {
        run = Promise.resolve(adapter.search(q, { limit: limit }));
      } catch (err) {
        run = Promise.reject(err);
      }
      return withTimeout(run, perSource, e.name).then(function (items) {
        var out = (items || []).map(function (t) { return normalize(t, id, e.name); });
        return { tracks: out, error: null };
      }, function (err) {
        return {
          tracks: [],
          error: {
            source: id,
            name: e.name,
            code: err && err.code ? err.code : "EIO",
            message: err && err.message ? err.message : String(err)
          }
        };
      });
    });

    return Promise.all(jobs).then(function (results) {
      var tracks = [];
      var errors = [];
      results.forEach(function (r) {
        if (r.tracks && r.tracks.length) tracks = tracks.concat(r.tracks);
        if (r.error) errors.push(r.error);
      });
      return { tracks: tracks, errors: errors };
    });
  }

  /** 解析成可以直接喂给 <audio src> 的地址。 */
  function resolve(track) {
    if (!track) return Promise.reject(makeError("EINVAL", "缺少 track"));
    var id = track.source || splitId(track.id)[0];
    var adapter = adapterOf(id);
    if (!adapter) {
      return Promise.reject(makeError("EUNSUPPORTED", "没有这个音源：" + id));
    }
    if (typeof adapter.resolve === "function") {
      return Promise.resolve(adapter.resolve(track)).then(function (r) {
        if (!r || !r.url) throw makeError("ENOTPLAYABLE", "该曲目没有可用音源");
        return {
          url: r.url,
          mime: r.mime || "audio/mpeg",
          needsRedirect: !!r.needsRedirect,
          strategy: r.strategy || "",
          expiresAt: r.expiresInMs ? Date.now() + r.expiresInMs : 0
        };
      });
    }
    if (typeof adapter.streamUrl === "function") {
      return Promise.resolve({ url: adapter.streamUrl(track), mime: "audio/mpeg", needsRedirect: true });
    }
    return Promise.reject(makeError("EUNSUPPORTED", "该音源没有实现 resolve"));
  }

  function lyric(track) {
    var id = (track && track.source) || splitId(track && track.id)[0];
    var adapter = adapterOf(id);
    if (!adapter || typeof adapter.lyric !== "function") return Promise.resolve(null);
    return Promise.resolve(adapter.lyric(track)).catch(function () { return null; });
  }

  /* ---------------- 换源 ---------------- */

  /** Dice 系数（bigram）：够判断"是不是同一首"，比编辑距离便宜。 */
  function sim(a, b) {
    function norm(s) {
      return String(s || "").toLowerCase()
        .replace(/[\s\-_·・.,!?()（）\[\]{}:;'"《》〈〉「」【】]/g, "");
    }
    var x = norm(a);
    var y = norm(b);
    if (!x || !y) return 0;
    if (x === y) return 1;
    if (x.indexOf(y) !== -1 || y.indexOf(x) !== -1) return 0.9;
    function grams(s) {
      var m = Object.create(null);
      for (var i = 0; i < s.length - 1; i++) {
        var g = s.substr(i, 2);
        m[g] = (m[g] || 0) + 1;
      }
      return m;
    }
    var A = grams(x);
    var B = grams(y);
    var inter = 0;
    var total = 0;
    Object.keys(A).forEach(function (g) {
      total += A[g];
      if (B[g]) inter += Math.min(A[g], B[g]);
    });
    Object.keys(B).forEach(function (g) { total += B[g]; });
    return total ? (2 * inter) / total : 0;
  }

  /**
   * 换源：在其它已启用源里找「同名 · 歌手像 · 时长接近」的版本。
   * 用途：试听源没有目标曲目、或直链失效时的抢救。
   *
   * @param {{max?:number, allowPreview?:boolean}} opts
   *   allowPreview 默认 false —— **自动换源不接受 30 秒试听**。
   *   只有用户主动点「换源播放」时才允许把试听列出来。
   */
  function findAlternatives(track, opts) {
    opts = opts || {};
    if (!track) return Promise.resolve([]);
    var others = Object.keys(entries).filter(function (id) {
      return id !== track.source && entries[id];
    });
    if (!others.length) return Promise.resolve([]);

    var artist = String(track.artist || "").split("/")[0].trim();
    var q = (String(track.title || "").trim() + (artist ? " " + artist : "")).trim();
    if (!q) return Promise.resolve([]);

    return search(q, { sources: others, limit: opts.limit || 8, timeoutMs: opts.timeoutMs || 3000 })
      .then(function (r) {
        var scored = [];
        r.tracks.forEach(function (c) {
          var titleScore = sim(c.title, track.title);
          if (titleScore < 0.55) return;
          if (track.artist && sim(c.artist, track.artist) < 0.35 && titleScore < 0.9) return;
          var d1 = Number(c.durationMs) || 0;
          var d2 = Number(track.durationMs) || 0;
          if (d1 && d2 && Math.abs(d1 - d2) > Math.max(15000, d2 * 0.15)) return;
          // 整曲不该被悄悄换成 30 秒试听
          if (c.previewOnly && !opts.allowPreview) return;
          scored.push({ track: c, score: titleScore, preview: c.previewOnly ? 1 : 0 });
        });
        // 同分时整曲优先于试听
        scored.sort(function (a, b) {
          if (b.score !== a.score) return b.score - a.score;
          return a.preview - b.preview;
        });
        return scored.slice(0, opts.max || 5).map(function (x) { return x.track; });
      })
      .catch(function () { return []; });
  }

  function trackFromId(id) {
    var p = splitId(id);
    return { id: id, source: p[0], sourceId: p[1] };
  }

  /** 必须在"用的时候"现算：宿主握手是异步的，加载时采样会永远拿到 false。 */
  function isAvailable() { return hasNet(); }

  global.XPlayerSources = {
    isAvailable: isAvailable,
    downloadAvailable: hasDownload,
    approvedHosts: approvedHosts,
    define: define,
    remove: undefine,
    __ctx: makeCtx,
    list: list,
    search: search,
    resolve: resolve,
    lyric: lyric,
    sim: sim,
    findAlternatives: findAlternatives,
    trackId: trackId,
    splitId: splitId,
    trackFromId: trackFromId,
    _entries: entries
  };

  // 兼容旧写法：available 改成 getter，每次读都现算，不再缓存加载时的结果
  try {
    Object.defineProperty(global.XPlayerSources, "available", {
      get: isAvailable,
      configurable: true,
      enumerable: true
    });
  } catch (e) {
    global.XPlayerSources.available = false;
  }
})(window);
