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

  function hasCredentialRequest() {
    return !!(host && typeof host.has === "function" && host.has("credential.request"));
  }

  function decodeBase64Text(s) {
    try {
      var bin = global.atob ? global.atob(s) : "";
      var bytes = new Uint8Array(bin.length);
      for (var i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
      if (global.TextDecoder) return new global.TextDecoder().decode(bytes);
      return decodeURIComponent(Array.prototype.map.call(bytes, function (b) {
        return "%" + (b < 16 ? "0" : "") + b.toString(16);
      }).join(""));
    } catch (e) {
      return "";
    }
  }

  /** 把 URL/headers/body 里命中的 token 交给壳替换；没有 token 返回 null。 */
  function credentialRequestArgs(id, method, url, headers, body, timeoutMs) {
    var P = global.XPlayerPlugins;
    if (!hasCredentialRequest() || !P || typeof P.secretReplacements !== "function") return null;
    var text = String(url || "") + "\n";
    try { text += JSON.stringify(headers || {}); } catch (e) { text += "{}"; }
    text += "\n" + (body == null ? "" : String(body));
    var reps = P.secretReplacements(id, text);
    var keys = Object.keys(reps);
    if (!keys.length) return null;
    var args = {
      id: reps[keys[0]].id,
      method: method,
      url: url,
      headers: headers || {},
      replace: reps,
      timeoutMs: Math.min(timeoutMs || 10000, 30000)
    };
    if (body != null) args.body = String(body);
    return args;
  }

  function proxyMediaUrl(id, url, mime) {
    var P = global.XPlayerPlugins;
    if (!P || typeof P.mediaUrl !== "function") return Promise.resolve(url);
    return P.mediaUrl(id, url, mime);
  }

  function proxyCover(source, url) {
    if (!url) return Promise.resolve(url);
    return proxyMediaUrl(source, url, "image/jpeg").catch(function () { return url; });
  }

  function proxyCoverList(list) {
    return Promise.all((list || []).map(function (item) {
      if (!item || !item.coverUrl) return Promise.resolve(item);
      return proxyCover(item.source, item.coverUrl).then(function (url) {
        item.coverUrl = url;
        return item;
      });
    }));
  }

  /** 已批准的私有主机（sys.info.net_hosts）。 */
  function approvedHosts() {
    var info = host && host.state && host.state.info;
    return (info && info.net_hosts) || [];
  }

  /* ---------------- 插件上下文 ---------------- */

  function mirrorPluginStorage(id) {
    var pd = global.XPlayerPluginData;
    if (!pd || typeof pd.enabled !== "function" || !pd.enabled() ||
        typeof pd.mirror !== "function") {
      return;
    }
    try {
      var p = pd.mirror(id);
      if (p && typeof p.catch === "function") {
        p.catch(function (e) {
          if (global.console) global.console.warn("[sources] 镜像插件数据失败", id, e);
        });
      }
    } catch (e) {
      if (global.console) global.console.warn("[sources] 镜像插件数据失败", id, e);
    }
  }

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
          mirrorPluginStorage(id);
        },
        del: function (k) {
          try { global.localStorage.removeItem(ns + k); } catch (e) {}
          mirrorPluginStorage(id);
        }
      },

      /** 发一次请求，返回原始 { status, headers, body }。follow:false 时只取重定向本身。 */
      raw: function (url, opts) {
        opts = opts || {};
        var headers = opts.headers || {};
        var method = opts.method || "GET";
        if (hasNet()) {
          var credArgs = credentialRequestArgs(id, method, url, headers,
            opts.body == null ? null : opts.body, opts.timeoutMs);
          if (credArgs) {
            return host.call("credential.request", credArgs).then(function (r) {
              return {
                status: r && r.status,
                headers: (r && r.headers) || {},
                body: decodeBase64Text((r && r.body) || ""),
                via: "shell-credential"
              };
            });
          }
        }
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
      albumId: raw.albumId != null ? String(raw.albumId) : "",
      artistId: raw.artistId != null ? String(raw.artistId) : "",
      year: Number(raw.year) || 0,
      durationMs: raw.durationMs || 0,
      coverUrl: cover,
      quality: raw.quality || "",
      platform: raw.platform || "",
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
   * 插件可以返回数组（只给歌曲，向后兼容）或对象 { tracks, albums, artists, playlists }。
   * @returns {Promise<{tracks, albums, artists, playlists, errors}>} 单源失败只进 errors。
   */
  function search(query, opts) {
    opts = opts || {};
    var q = String(query || "").trim();
    if (!q) return Promise.resolve({ tracks: [], albums: [], artists: [], playlists: [], errors: [] });
    if (!hasNet()) {
      return Promise.reject(makeError("EUNSUPPORTED", "当前宿主没有 net.fetch（需要 XShell v0.3 且已批准 net.fetch）"));
    }
    var ids = opts.sources && opts.sources.length ? opts.sources : Object.keys(entries);
    var perSource = opts.timeoutMs || 2500;
    var limit = opts.limit || 30;

    var empty = function () { return { tracks: [], albums: [], artists: [], playlists: [] }; };

    var jobs = ids.map(function (id) {
      var e = entries[id];
      var adapter = adapterOf(id);
      if (!adapter || typeof adapter.search !== "function") {
        return Promise.resolve({ id: id, name: e ? e.name : id, data: empty(), error: null });
      }
      var run;
      try {
        run = Promise.resolve(adapter.search(q, { limit: limit }));
      } catch (err) {
        run = Promise.reject(err);
      }
      return withTimeout(run, perSource, e.name).then(function (out) {
        var obj = out && !Array.isArray(out) ? out : { tracks: out || [] };
        return {
          id: id,
          name: e.name,
          data: {
            tracks: (obj.tracks || []).map(function (t) { return normalize(t, id, e.name); }),
            albums: (obj.albums || []).map(function (a) { return asAlbum(a, id, e.name); }).filter(Boolean),
            artists: (obj.artists || []).map(function (a) { return asArtist(a, id, e.name); }).filter(Boolean),
            playlists: (obj.playlists || []).map(function (a) { return asPlaylist(a, id, e.name); }).filter(Boolean)
          },
          error: null
        };
      }, function (err) {
        return {
          id: id,
          name: e.name,
          data: empty(),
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
      var out = { tracks: [], albums: [], artists: [], playlists: [], errors: [] };
      results.forEach(function (r) {
        out.tracks = out.tracks.concat(r.data.tracks);
        out.albums = out.albums.concat(r.data.albums);
        out.artists = out.artists.concat(r.data.artists);
        out.playlists = out.playlists.concat(r.data.playlists);
        if (r.error) out.errors.push(r.error);
      });
      return Promise.all([
        proxyCoverList(out.tracks),
        proxyCoverList(out.albums),
        proxyCoverList(out.artists),
        proxyCoverList(out.playlists)
      ]).then(function (groups) {
        out.tracks = groups[0];
        out.albums = groups[1];
        out.artists = groups[2];
        out.playlists = groups[3];
        return out;
      });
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
        return proxyMediaUrl(id, r.url, r.mime || "audio/mpeg").then(function (url) {
          return {
            url: url,
            mime: r.mime || "audio/mpeg",
            needsRedirect: !!r.needsRedirect,
            strategy: r.strategy || "",
            size: Number(r.size) || 0,
            bitrate: Number(r.bitrate) || 0,
            previewOnly: !!r.previewOnly,
            expiresAt: r.expiresInMs ? Date.now() + r.expiresInMs : 0
          };
        });
      });
    }
    if (typeof adapter.streamUrl === "function") {
      return proxyMediaUrl(id, adapter.streamUrl(track), "audio/mpeg").then(function (url) {
        return { url: url, mime: "audio/mpeg", needsRedirect: true };
      });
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

  /* ---------------- 在线曲库浏览（专辑 / 艺术家 / 歌单） ----------------
   *
   * 可选能力：插件在 plugin.json 的 capabilities 里声明
   *   "albums"    → listAlbums({offset,limit}) / getAlbum(rawId)
   *   "artists"   → listArtists({offset,limit}) / getArtist(rawId)
   *   "playlists" → listPlaylists() / getPlaylist(rawId)
   * 没声明的源不参与，返回空数组（UI 据此隐藏入口）。
   */

  function browseSources(cap) {
    return Object.keys(entries).filter(function (id) {
      var e = entries[id];
      return e && (e.capabilities || []).indexOf(cap) !== -1;
    });
  }

  function browseAvailable() {
    return browseSources("albums").length + browseSources("artists").length + browseSources("playlists").length > 0;
  }

  function browseCaps() {
    return {
      albums: browseSources("albums").length > 0,
      artists: browseSources("artists").length > 0,
      playlists: browseSources("playlists").length > 0
    };
  }

  /** 是否有任一已启用源实现了某个方法（例如 listPlaylists）。 */
  function supports(method) {
    return Object.keys(entries).some(function (id) {
      var a = adapterOf(id);
      return !!(a && typeof a[method] === "function");
    });
  }

  /** 声明了某能力的源 id 列表（UI 用来“只搜支持的源”）。 */
  function capSources(cap) {
    return browseSources(cap);
  }

  function httpsUrl(u) {
    return String(u || "").replace(/^http:\/\//i, "https://");
  }

  /** 在每个声明该能力的源上跑一次，返回 [{source, sourceName, items}] */
  function runOn(cap, method, args, timeoutMs) {
    var ids = browseSources(cap);
    if (!ids.length) return Promise.resolve([]);
    return Promise.all(ids.map(function (id) {
      var a = adapterOf(id);
      if (!a || typeof a[method] !== "function") return Promise.resolve(null);
      var run = Promise.resolve().then(function () { return a[method].apply(a, args); });
      return withTimeout(run, timeoutMs || 8000, entries[id].name).then(function (items) {
        return { source: id, sourceName: entries[id].name, items: Array.isArray(items) ? items : [] };
      }, function () { return null; });
    })).then(function (lists) { return lists.filter(Boolean); });
  }

  function asAlbum(a, source, sourceName) {
    if (!a || a.id == null) return null;
    return {
      id: trackId(source, a.id), rawId: String(a.id), source: source, sourceName: sourceName,
      title: a.title || "", artist: a.artist || "", year: a.year || 0,
      trackCount: a.trackCount || 0, durationMs: a.durationMs || 0,
      coverUrl: httpsUrl(a.coverUrl)
    };
  }

  function asArtist(a, source, sourceName) {
    if (!a || a.id == null) return null;
    return {
      id: trackId(source, a.id), rawId: String(a.id), source: source, sourceName: sourceName,
      name: a.name || a.artist || "", albumCount: a.albumCount || 0, trackCount: a.trackCount || 0,
      coverUrl: httpsUrl(a.coverUrl)
    };
  }

  function asPlaylist(a, source, sourceName) {
    if (!a || a.id == null) return null;
    return {
      id: trackId(source, a.id), rawId: String(a.id), source: source, sourceName: sourceName,
      name: a.name || "", trackCount: a.trackCount || 0,
      coverUrl: httpsUrl(a.coverUrl)
    };
  }

  function listAlbums(opts) {
    opts = opts || {};
    return runOn("albums", "listAlbums", [opts], opts.timeoutMs).then(function (groups) {
      var out = [];
      groups.forEach(function (g) {
        g.items.forEach(function (a) {
          var one = asAlbum(a, g.source, g.sourceName);
          if (one) out.push(one);
        });
      });
      return out;
    }).then(proxyCoverList);
  }

  function listArtists(opts) {
    opts = opts || {};
    return runOn("artists", "listArtists", [opts], opts.timeoutMs).then(function (groups) {
      var out = [];
      groups.forEach(function (g) {
        g.items.forEach(function (a) {
          var one = asArtist(a, g.source, g.sourceName);
          if (one) out.push(one);
        });
      });
      return out;
    }).then(proxyCoverList);
  }

  function listPlaylists(opts) {
    opts = opts || {};
    return runOn("playlists", "listPlaylists", [opts], opts.timeoutMs).then(function (groups) {
      var out = [];
      groups.forEach(function (g) {
        g.items.forEach(function (a) {
          var one = asPlaylist(a, g.source, g.sourceName);
          if (one) out.push(one);
        });
      });
      return out;
    }).then(proxyCoverList);
  }

  /** 取一个源上的专辑/歌单/艺术家详情，统一返回 { info, tracks, page, total, hasMore } */
  function detailOf(kind, id, opts) {
    opts = opts || {};
    var p = splitId(id);
    var source = p[0];
    var rawId = p[1];
    var a = adapterOf(source);
    if (!a) return Promise.reject(makeError("ENOENT", "这个音源没启用：" + source));
    var method = kind === "album" ? "getAlbum" : kind === "artist" ? "getArtist" : "getPlaylist";
    if (typeof a[method] !== "function") {
      return Promise.reject(makeError("EUNSUPPORTED", "该音源不支持 " + method));
    }
    return withTimeout(Promise.resolve(a[method](rawId, opts)), opts.timeoutMs || 12000, source)
      .then(function (res) {
        res = res || {};
        var tracks = (res.tracks || []).map(function (t) {
          return normalize(t, source, entries[source] ? entries[source].name : source);
        });
        var info = res.info || res.album || res.playlist || res.artist || {};
        var infoCover = info && info.coverUrl
          ? proxyCover(source, info.coverUrl).then(function (u) { info.coverUrl = u; })
          : Promise.resolve();
        return Promise.all([infoCover, proxyCoverList(tracks)]).then(function (all) {
          return {
            info: info,
            tracks: all[1],
            page: Number(res.page) || 1,
            total: Number(res.total) || 0,
            hasMore: !!res.hasMore
          };
        });
      });
  }

  function getAlbum(id, opts) { return detailOf("album", id, opts); }
  function getArtist(id, opts) { return detailOf("artist", id, opts); }
  function getPlaylist(id, opts) { return detailOf("playlist", id, opts); }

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
    browseAvailable: browseAvailable,
    browseCaps: browseCaps,
    supports: supports,
    capSources: capSources,
    listAlbums: listAlbums,
    listArtists: listArtists,
    listPlaylists: listPlaylists,
    getAlbum: getAlbum,
    getArtist: getArtist,
    getPlaylist: getPlaylist,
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
