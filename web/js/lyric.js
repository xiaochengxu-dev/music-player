/* 在线歌词（js/lyric.js）
 *
 * 本地曲库的歌词由 library.js 同步给；在线曲目要异步问音源插件。
 * 这里只负责：LRC 解析 + 按曲目缓存 + 并发去重 + 失败不重试（避免 20fps 状态事件把接口打爆）。
 *
 * 只接受**带时间戳**的 LRC。纯文本歌词（没有时间轴）直接当"没有歌词"——
 * 否则渲染层会把整段文字当成一行"当前歌词"，比不显示更糟。
 */
(function (global) {
  "use strict";

  var cache = Object.create(null);   // trackId -> { lines, offsetMs, synced }
  var inflight = Object.create(null);
  var miss = Object.create(null);    // 查过但没有 → 本会话不再重试

  var STAMP = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g;

  function parse(text) {
    if (!text) return null;
    var lines = [];
    String(text).split(/\r?\n/).forEach(function (raw) {
      STAMP.lastIndex = 0;
      var stamps = [];
      var m;
      while ((m = STAMP.exec(raw))) {
        var min = Number(m[1]);
        var sec = Number(m[2]);
        var frac = m[3] ? Number("0." + m[3]) : 0;
        stamps.push(Math.round((min * 60 + sec + frac) * 1000));
      }
      var content = raw.replace(STAMP, "").trim();
      if (!stamps.length || !content) return;   // 丢掉元信息行（作词/作曲）与空行
      stamps.forEach(function (t) { lines.push({ t: t, text: content }); });
    });
    if (!lines.length) return null;
    lines.sort(function (a, b) { return a.t - b.t; });
    return { lines: lines, offsetMs: 0, synced: true, hasWordLevel: false };
  }

  function cached(track) {
    return track ? cache[track.id] || null : null;
  }

  function fetchFor(track) {
    if (!track || !track.id) return Promise.resolve(null);
    if (cache[track.id]) return Promise.resolve(cache[track.id]);
    if (miss[track.id]) return Promise.resolve(null);
    if (inflight[track.id]) return inflight[track.id];
    if (!global.XPlayerSources || typeof global.XPlayerSources.lyric !== "function") {
      return Promise.resolve(null);
    }

    var p = Promise.resolve(global.XPlayerSources.lyric(track)).then(function (res) {
      var text = !res ? "" : (typeof res === "string" ? res : (res.lrc || ""));
      var ly = parse(text);
      if (ly) cache[track.id] = ly;
      else miss[track.id] = true;
      return ly;
    }).catch(function () {
      miss[track.id] = true;
      return null;
    }).then(function (r) {
      delete inflight[track.id];
      return r;
    });

    inflight[track.id] = p;
    return p;
  }

  function forget(id) {
    delete cache[id];
    delete miss[id];
    delete inflight[id];
  }

  global.XPlayerLyric = {
    parse: parse,
    cached: cached,
    fetchFor: fetchFor,
    forget: forget
  };
})(window);
