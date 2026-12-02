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

  /* ---------------- 整行歌词的进度估算 ----------------
   *
   * 只有整行时间轴（普通 LRC）时，我们不知道每个字唱到哪。
   * 拿「本句开始 → 下一句开始」当分母是错的：进度会一路滑进句尾静音，
   * 而且要到下一句开始才到 100%——「唱完」那一刻永远看不见。
   * 所以按字数估一个演唱时长（CJK 每字 ~230ms、拉丁按词 ~300ms），
   * 并在下一句之前留 250ms 呼吸；估算超过间隔就截断。
   * 结果是：唱完正好填满，然后停住等下一句（左→右扫光，不假装逐字）。
   */
  var CJK_RE = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uac00-\ud7af]/;
  var PUNCT_RE = /[，。、！？；：…—～·「」『』（）《》〈〉“”‘’,.!?;:]/;

  function estimateSpeakMs(text) {
    var chars = Array.from(String(text == null ? "" : text));
    var ms = 0;
    var inLatinWord = false;
    for (var i = 0; i < chars.length; i++) {
      var ch = chars[i];
      if (/\s/.test(ch)) {
        ms += 60;
        inLatinWord = false;
      } else if (CJK_RE.test(ch)) {
        ms += 230;
        inLatinWord = false;
      } else if (PUNCT_RE.test(ch)) {
        ms += 120;
        inLatinWord = false;
      } else if (!inLatinWord) {
        ms += 300;            // 连续字母 / 数字算一个词
        inLatinWord = true;
      }
    }
    return ms;
  }

  /** 一句歌词唱完需要多久（ms）；永远不超过「到下一句」的间隔。 */
  function lineSpanMs(line, gapMs) {
    var gap = Math.max(1, Number(gapMs) || 1);
    var budget = Math.max(Math.min(gap, 400), gap - 250);
    return Math.max(120, Math.min(estimateSpeakMs(line && line.text) || budget, budget));
  }

  /** 整行歌词的填充进度 0..1：走到估算时长即为 1，之后保持 1 等下一句。 */
  function lineFill(line, next, posMs) {
    if (!line) return 0;
    var start = Number(line.t) || 0;
    var gap = (next ? Number(next.t) : start + 6000) - start;
    var span = lineSpanMs(line, gap);
    var p = (Number(posMs) - start) / span;
    return p < 0 ? 0 : p > 1 ? 1 : p;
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
    forget: forget,
    estimateSpeakMs: estimateSpeakMs,
    lineSpanMs: lineSpanMs,
    lineFill: lineFill
  };
})(window);
