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

  function safeName(s) {
    return String(s || "").replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 64);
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

  /** 索引里有没有这首歌（不同步磁盘） */
  function peek(track) {
    if (!track) return null;
    var idx = readIndex();
    return idx[track.id] || null;
  }

  /** 命中且文件仍在 → 返回可播 URL；否则 null */
  function tryOpen(track) {
    if (!has() || !track) return Promise.resolve(null);
    var entry = peek(track);
    var g = grant();
    if (!entry || !g) return Promise.resolve(null);
    return host.call("fs.stat", { dir: g, rel: entry.rel }).then(function (r) {
      if (!r || !r.exists || r.is_dir) {
        forget(track);
        return null;
      }
      return host.call("media.open", { dir: g, rel: entry.rel }).then(function (media) {
        return { url: media.url, mime: mimeFor(entry.rel), cached: true, size: r.size };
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

  /** 超过上限时按 at 从旧到新删，直到降回上限以下。 */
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
    clear: clear
  };
})(window);
