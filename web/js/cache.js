/* 在线曲目缓存（js/cache.js）
 *
 * 播过的在线曲目落盘到 App 私有目录，下次直接本地播放：不联网、可离线、秒开。
 *
 * 依赖壳能力（v0.3）：fs.stat / fs.mkdir / fs.remove / net.download / media.open
 * 落点：<DataRoot>/apps/<app_id>/data/cache/media/<source>-<sourceId>.<ext>
 *
 * 设计取舍：
 *   - 用 localStorage 索引（trackId → {rel, size}）而不是"猜扩展名去 stat"，
 *     因为同一首歌可能缓存成 mp3/m4a/flac，猜错就丢缓存；
 *   - 索引命中后**仍要 stat 确认文件在**（用户可能手动删过 data 目录）；
 *   - 下载是后台行为：失败只记警告，绝不影响当前播放。
 */
(function (global) {
  "use strict";

  var host = global.XPlayerHost || null;
  var DIR = "cache/media";
  var INDEX_KEY = "xplayer.cache.index";
  /* 「入库」= 下载保存到本地：独立目录 + 独立索引，不参与试听缓存的自动清理。 */
  var LIB_DIR = "library/media";
  var LIB_INDEX_KEY = "xplayer.library.media.index";
  var MAX_BYTES = 2 * 1024 * 1024 * 1024; // 上限 2GB：超了按最旧的先删

  function has() {
    return !!(host && host.has &&
      host.has("net.download") && host.has("media.open") && host.has("fs.stat"));
  }

  function grant() {
    var dirs = (host && host.state && host.state.info && host.state.info.dirs) || [];
    for (var i = 0; i < dirs.length; i++) {
      if (dirs[i] && dirs[i].source === "own") return dirs[i].grant_id;
    }
    return null;
  }

  function readIndex() {
    try { return JSON.parse(global.localStorage.getItem(INDEX_KEY) || "{}"); } catch (e) { return {}; }
  }
  function writeIndex(idx) {
    try { global.localStorage.setItem(INDEX_KEY, JSON.stringify(idx)); } catch (e) {}
  }
  function readLibIndex() {
    try { return JSON.parse(global.localStorage.getItem(LIB_INDEX_KEY) || "{}"); } catch (e) { return {}; }
  }
  function writeLibIndex(idx) {
    try { global.localStorage.setItem(LIB_INDEX_KEY, JSON.stringify(idx)); } catch (e) {}
  }

  function safeName(s) {
    return String(s || "").replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 64);
  }

  /** sourceId 可能是长 JSON（第三方引擎）：用哈希避免文件名截断后互相覆盖。 */
  function hashStr(s) {
    var h = 2166136261;
    var str = String(s || "");
    for (var i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return (h >>> 0).toString(36);
  }

  function extFor(mime) {
    var m = String(mime || "").toLowerCase();
    if (m.indexOf("flac") !== -1) return "flac";
    if (m.indexOf("mp4") !== -1 || m.indexOf("aac") !== -1 || m.indexOf("m4a") !== -1) return "m4a";
    if (m.indexOf("ogg") !== -1) return "ogg";
    if (m.indexOf("wav") !== -1) return "wav";
    return "mp3";
  }

  function mimeFor(rel) {
    if (/\.flac$/i.test(rel)) return "audio/flac";
    if (/\.m4a$/i.test(rel)) return "audio/mp4";
    if (/\.ogg$/i.test(rel)) return "audio/ogg";
    if (/\.wav$/i.test(rel)) return "audio/wav";
    return "audio/mpeg";
  }

  function pathFor(track, mime) {
    return DIR + "/" + safeName(track.source) + "-" + safeName(track.sourceId) + "." + extFor(mime);
  }

  function pathForPinned(track, mime) {
    return LIB_DIR + "/" + safeName(track.source) + "-" + hashStr(track.sourceId) + "-" +
      safeName(track.sourceId).slice(0, 24) + "." + extFor(mime);
  }

  /** 索引里有没有这首歌（不同步磁盘） */
  function peek(track) {
    if (!track) return null;
    var idx = readIndex();
    return idx[track.id] || null;
  }

  /** 「入库」的本地文件索引（优先于试听缓存） */
  function peekPinned(track) {
    if (!track) return null;
    var idx = readLibIndex();
    return idx[track.id] || null;
  }

  /** 命中且文件仍在 → 返回可播 URL；否则 null。入库文件优先于试听缓存。 */
  function tryOpen(track) {
    if (!has() || !track) return Promise.resolve(null);
    var entry = peekPinned(track) || peek(track);
    var g = grant();
    if (!entry || !g) return Promise.resolve(null);
    return host.call("fs.stat", { dir: g, rel: entry.rel }).then(function (r) {
      if (!r || !r.exists || r.is_dir) {
        forget(track);
        forgetPinned(track);
        return null;
      }
      return host.call("media.open", { dir: g, rel: entry.rel }).then(function (media) {
        return { url: media.url, mime: mimeFor(entry.rel), cached: true, pinned: !!peekPinned(track), size: r.size };
      });
    }).catch(function () { return null; });
  }

  /** 后台落盘；失败只警告 */
  function store(track, url, mime) {
    if (!has() || !track || !url) return Promise.resolve(false);
    var g = grant();
    if (!g) return Promise.resolve(false);
    if (peek(track)) return Promise.resolve(true); // 已有，不重复下载

    var rel = pathFor(track, mime);
    return host.call("fs.mkdir", { dir: g, rel: DIR }).catch(function () { /* 已存在 */ })
      .then(function () {
        return host.call("net.download", {
          url: url,
          dir: g,
          rel: rel,
          resume: true,
          threads: 4,
          overwrite: "replace"
        });
      })
      .then(function (res) {
        var idx = readIndex();
        idx[track.id] = { rel: (res && res.rel) || rel, size: (res && res.size) || 0, at: Date.now() };
        writeIndex(idx);
        emit();
        return true;
      })
      .then(function (ok) {
        return enforceLimit().then(function () { return ok; });
      })
      .catch(function (e) {
        if (global.console) global.console.warn("[cache] 缓存失败（不影响播放）：" + track.title + " — " + (e && e.message));
        return false;
      });
  }

  /**
   * 「入库」：把整首音频下载到应用私有目录的 library/media，独立索引，
   * 不参与试听缓存的自动清理。返回 {ok,size,rel}。
   */
  function storePinned(track, url, mime, onProgress, expectedTotal) {
    if (!has() || !track || !url) return Promise.resolve({ ok: false, error: "当前宿主不支持下载（net.download）" });
    var g = grant();
    if (!g) return Promise.resolve({ ok: false, error: "没有应用私有目录授权" });
    var existing = peekPinned(track);
    if (existing) return Promise.resolve({ ok: true, size: existing.size, rel: existing.rel, already: true });

    var rel = pathForPinned(track, mime);
    var timer = null;
    var lastBytes = 0;
    var lastAt = Date.now();
    function stopPoll() {
      if (timer) { clearInterval(timer); timer = null; }
    }
    function startPoll() {
      if (typeof onProgress !== "function") return;
      var total = Number(expectedTotal) || 0;
      timer = setInterval(function () {
        host.call("fs.stat", { dir: g, rel: rel }).then(function (r) {
          var bytes = (r && r.size) || 0;
          var now = Date.now();
          var speed = 0;
          if (now > lastAt && bytes >= lastBytes) speed = (bytes - lastBytes) / ((now - lastAt) / 1000);
          lastBytes = bytes;
          lastAt = now;
          var pct = total > 0 ? Math.min(99, Math.max(0, Math.round(bytes / total * 100))) : 0;
          onProgress({ bytes: bytes, total: total, pct: pct, speed: speed });
        }).catch(function () { /* 文件尚未出现 */ });
      }, 500);
    }
    return host.call("fs.mkdir", { dir: g, rel: "library" }).catch(function () { /* 已存在 */ })
      .then(function () {
        return host.call("fs.mkdir", { dir: g, rel: LIB_DIR }).catch(function () { /* 已存在 */ });
      })
      .then(function () {
        startPoll();
        return host.call("net.download", {
          url: url,
          dir: g,
          rel: rel,
          resume: true,
          threads: 4,
          overwrite: "replace"
        });
      })
      .then(function (res) {
        stopPoll();
        var path = (res && res.rel) || rel;
        var size = (res && res.size) || 0;
        var fill = size > 0 ? Promise.resolve(size)
          : host.call("fs.stat", { dir: g, rel: path }).then(function (r) { return (r && r.size) || 0; }).catch(function () { return 0; });
        return fill.then(function (bytes) {
          if (typeof onProgress === "function") onProgress({ bytes: bytes, total: bytes, pct: 100, speed: 0 });
          var idx = readLibIndex();
          idx[track.id] = { rel: path, size: bytes, at: Date.now(), mime: mime || "" };
          writeLibIndex(idx);
          emit();
          return { ok: true, size: bytes, rel: path };
        });
      })
      .catch(function (e) {
        stopPoll();
        return { ok: false, error: (e && e.message) || "下载失败" };
      });
  }

  /** 删掉「入库」文件（从我的曲库移除时调用）。 */
  function removePinned(track) {
    if (!track) return Promise.resolve(false);
    var idx = readLibIndex();
    var entry = idx[track.id];
    if (!entry) return Promise.resolve(false);
    var g = grant();
    var done = g
      ? host.call("fs.remove", { dir: g, rel: entry.rel }).catch(function () { return false; })
      : Promise.resolve(false);
    return done.then(function () {
      delete idx[track.id];
      writeLibIndex(idx);
      emit();
      return true;
    });
  }

  /** 文件已经不在（用户手删 / 壳清理）：只清索引。 */
  function forgetPinned(track) {
    if (!track) return;
    var idx = readLibIndex();
    if (idx[track.id]) {
      delete idx[track.id];
      writeLibIndex(idx);
      emit();
    }
  }

  function pinnedStats() {
    var idx = readLibIndex();
    var count = 0;
    var bytes = 0;
    Object.keys(idx).forEach(function (k) {
      count++;
      bytes += Number(idx[k] && idx[k].size) || 0;
    });
    return { count: count, bytes: bytes };
  }


  function enforceLimit() {
    var idx = readIndex();
    var items = Object.keys(idx).map(function (k) {
      return { id: k, at: Number(idx[k] && idx[k].at) || 0, size: Number(idx[k] && idx[k].size) || 0 };
    });
    var total = items.reduce(function (s, x) { return s + x.size; }, 0);
    if (total <= MAX_BYTES) return Promise.resolve({ removed: 0, freed: 0 });

    items.sort(function (a, b) { return a.at - b.at; });
    var g = grant();
    var removed = 0;
    var freed = 0;
    var chain = Promise.resolve();

    items.forEach(function (it) {
      chain = chain.then(function () {
        if (total - freed <= MAX_BYTES) return null;
        if (!g) return null;
        return host.call("fs.remove", { dir: g, rel: idx[it.id].rel }).catch(function () { return null; })
          .then(function () {
            delete idx[it.id];
            freed += it.size;
            removed += 1;
          });
      });
    });

    return chain.then(function () {
      writeIndex(idx);
      emit();
      if (removed && global.console) {
        global.console.log("[cache] 超出上限，已清理 " + removed + " 首（释放 " + Math.round(freed / 1048576) + "MB）");
      }
      return { removed: removed, freed: freed };
    });
  }

  function forget(track) {
    var idx = readIndex();
    if (idx[track.id]) {
      delete idx[track.id];
      writeIndex(idx);
      emit();
    }
  }

  function stats() {
    var idx = readIndex();
    var count = 0;
    var bytes = 0;
    Object.keys(idx).forEach(function (k) {
      count++;
      bytes += Number(idx[k] && idx[k].size) || 0;
    });
    return { count: count, bytes: bytes, maxBytes: MAX_BYTES };
  }

  function clear() {
    var g = grant();
    var done = g
      ? host.call("fs.remove", { dir: g, rel: DIR, recursive: true }).catch(function () { return true; })
      : Promise.resolve(true);
    return done.then(function () {
      writeIndex({});
      emit();
      return true;
    });
  }

  function emit() {
    try {
      global.dispatchEvent(new CustomEvent("xplayer:cache", { detail: stats() }));
    } catch (e) {}
  }

  global.XPlayerCache = {
    available: has,
    peek: peek,
    tryOpen: tryOpen,
    store: store,
    forget: forget,
    stats: stats,
    enforceLimit: enforceLimit,
    maxBytes: MAX_BYTES,
    clear: clear,
    /* 入库下载（library/media，不参与试听缓存清理） */
    storePinned: storePinned,
    removePinned: removePinned,
    forgetPinned: forgetPinned,
    peekPinned: peekPinned,
    pinnedStats: pinnedStats
  };
})(window);
