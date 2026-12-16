(function (global) {
  "use strict";

  /* 单文档多视图（P1）：本文件是「迷你视图」，不再是独立页面。
   * 历史：它曾经是独立迷你页的脚本，换页会把 <audio> 一起销毁 → 切档必断播。
   * 现在由 app.js 的 setView() 在第一次进入迷你档位时调用 XPlayerMiniView.init()。 */
  var noopApi = { show: function () {}, hide: function () {} };
  var api = null;

  function start() {

    var repo = window.XPlayerRepo;
    var player = window.XPlayerPlayer;
    if (!repo || !player) return;

    /* =======================================================
     * 档位 / 主题 / 换皮
     * ======================================================= */
    var MODES = [
      { id: "bar", label: "迷你播放条", w: 660, h: 96 },
      { id: "player", label: "小播放器", w: 360, h: 560 },
      { id: "player-list", label: "小播放器 + 列表", w: 800, h: 560 }
    ];
    var MODE_BY_ID = {};
    MODES.forEach(function (m) { MODE_BY_ID[m.id] = m; });

    var THEMES = [
      { id: "dark", label: "暗色" },
      { id: "light", label: "白天" }
    ];

    var SKINS = [
      { id: "amber", label: "琥珀", color: "#FF7A45" },
      { id: "jade", label: "青翠", color: "#2FB98A" },
      { id: "azure", label: "湛蓝", color: "#3E8EF7" },
      { id: "violet", label: "紫罗兰", color: "#9B6BFF" },
      { id: "crimson", label: "绯红", color: "#F2555A" }
    ];

    var LS_KEY = "xplayer.mini.prefs";
    /* Phase 5：prefs 做成 reactive 并暴露给 Vue 的 mbar（置顶/可视化按钮状态） */
    var prefs = (global.Vue && typeof global.Vue.reactive === "function")
      ? global.Vue.reactive({ mode: "player", theme: "dark", skin: "amber", pin: false, viz: "bars" })
      : { mode: "player", theme: "dark", skin: "amber", pin: false, viz: "bars" };
    global.__XPLAYER_MINI_PREFS__ = prefs;

    var params = new URLSearchParams(location.search);
    /* 单文档多视图后，迷你视图就是应用窗口本身（壳里常驻，或 ?win=1 铺满调试），
     * 不再是"独立小窗"这一独立页面。 */
    var IS_BARE = !!(global.__XSHELL__ && typeof global.__XSHELL__.call === "function") ||
      params.get("win") === "1";

    /** 当前是否显示迷你视图（由 app.js 的 setView 写 html[data-view]）。 */
    function isVisible() {
      return document.documentElement.getAttribute("data-view") === "mini";
    }

    /** 回完整界面：同页切视图，不换页（换页会把 <audio> 一起销毁）。 */
    function goMainView() {
      if (global.XPlayerApp && typeof global.XPlayerApp.setView === "function") {
        global.XPlayerApp.setView("main");
      }
    }

    // 记录「上次用的界面」，供 index.html 的启动偏好（记住上次）使用
    try {
      localStorage.setItem("xplayer.lastMode", "mini");
    } catch (e) { /* 忽略 */ }

    try {
      // 迷你偏好在统一偏好里（壳内来自 config.json；旧 localStorage 只作浏览器兜底）
      var sharedMini = (window.XPlayerPrefs && window.XPlayerPrefs.getAll)
        ? window.XPlayerPrefs.getAll().mini
        : null;
      if (sharedMini) {
        ["mode", "pin", "viz"].forEach(function (k) {
          if (sharedMini[k] != null) prefs[k] = sharedMini[k];
        });
      } else {
        var saved = JSON.parse(localStorage.getItem(LS_KEY) || "null");
        if (saved && typeof saved === "object") {
          ["mode", "theme", "skin", "pin", "viz"].forEach(function (k) {
            if (saved[k] != null) prefs[k] = saved[k];
          });
        }
      }
    } catch (e) { /* localStorage 在 file:// 下可能受限，忽略 */ }

    if (params.get("mode") && MODE_BY_ID[params.get("mode")]) prefs.mode = params.get("mode");
    if (params.get("theme")) prefs.theme = params.get("theme");
    if (params.get("skin")) prefs.skin = params.get("skin");

    /* 主题/换皮以 XPlayerPrefs 为准（完整界面 / 迷你页 / 歌词窗共用一份）：
     * 迷你页旧键继续存档位等，只把 theme/skin 交给统一偏好，避免「迷你变白、大界面还黑」。 */
    if (window.XPlayerPrefs) {
      var sharedLook = window.XPlayerPrefs.get();
      prefs.theme = sharedLook.theme;
      prefs.skin = sharedLook.skin;
      window.XPlayerPrefs.onChange(function (p) {
        if (p.theme !== prefs.theme) applyTheme(p.theme);
        if (p.skin !== prefs.skin) applySkin(p.skin);
      });
    }

    function savePrefs() {
      // Phase 2：迷你偏好（档位/置顶/可视化）并入统一偏好 v2；旧键仍由 prefs.js 双写。
      if (window.XPlayerPrefs && typeof window.XPlayerPrefs.configure === "function") {
        window.XPlayerPrefs.configure({
          mini: { mode: prefs.mode, pin: prefs.pin, viz: prefs.viz }
        });
        return;
      }
      try { localStorage.setItem(LS_KEY, JSON.stringify(prefs)); } catch (e) { /* noop */ }
    }

    /* =======================================================
     * DOM
     * ======================================================= */
    var rootEl = document.documentElement;
    var mwin = document.getElementById("mwin");
    var body = document.body;
    var coverEl = document.getElementById("cover");
    var coverChar = document.getElementById("cover-char");
    var stageEl = document.getElementById("mp-stage");
    var artEl = document.getElementById("art");
    var artChar = document.getElementById("art-char");
    var ambientEl = document.getElementById("ambient");
    var lyricEl = document.getElementById("stage-lyric");
    var lyricTrackEl = document.getElementById("stage-lyric-track");
    var stageAlbumEl = document.getElementById("stage-album");
    var stageArtistEl = document.getElementById("stage-artist");
    var chipsEl = document.getElementById("stage-chips");
    var posEl = document.getElementById("stage-pos");
    var nextEl = document.getElementById("stage-next");
    var titleEl = document.getElementById("t-title");
    var artistEl = document.getElementById("t-artist");
    var curEl = document.getElementById("t-cur");
    var durEl = document.getElementById("t-dur");
    var seekEl = document.getElementById("seek");
    var volEl = document.getElementById("vol");
    var cPlay = document.getElementById("c-play");
    var cPrev = document.getElementById("c-prev");
    var cNext = document.getElementById("c-next");
    var cShuffle = document.getElementById("c-shuffle");
    var cRepeat = document.getElementById("c-repeat");
    var cMute = document.getElementById("c-mute");
    var btnViz = document.getElementById("btn-viz");
    var btnTheme = document.getElementById("btn-theme");
    var btnSkin = document.getElementById("btn-skin");
    var btnPin = document.getElementById("btn-pin");
    var btnPop = document.getElementById("btn-pop");
    var btnSettings = document.getElementById("btn-settings");
    var btnClose = document.getElementById("btn-close");
    var btnList = document.getElementById("btn-list");
    var btnLyrics = document.getElementById("btn-lyrics");
    var btnLyricsWin = document.getElementById("btn-lyrics-win");
    var mbarNow = document.getElementById("mbar-now");
    var listBody = document.getElementById("mlist-body");
    var listCount = document.getElementById("mlist-count");
    var mlistClose = document.getElementById("mlist-close");
    var mlistClear = document.getElementById("mlist-clear");
    var toastEl = document.getElementById("toast");
    var segMode = document.getElementById("seg-mode");
    var segTheme = document.getElementById("seg-theme");
    var segSkin = document.getElementById("seg-skin");
    var btnPopup = document.getElementById("btn-popup");
    var btnMin = document.getElementById("btn-min");
    var btnLib = document.getElementById("btn-lib");
    var btnFull = document.getElementById("btn-full");

    function chooseLibrary() {
      var library = window.XPlayerLibrary;
      if (!library || !library.supported) {
        toast("当前环境不支持选择文件夹");
        return;
      }
      library
        .pick()
        .then(function (res) {
          if (!res || res.cancelled) {
            toast("未选择文件夹");
            return;
          }
          var tracks = repo.getTracks();
          toast("已载入 " + res.count + " 首本地歌曲");
          if (tracks.length) {
            player.playTrack(
              tracks[0].id,
              tracks.slice(0, 80).map(function (t) { return t.id; })
            );
          }
        })
        .catch(function (err) {
          toast("载入失败：" + (err && err.message ? err.message : err));
        });
    }
    if (btnLib) btnLib.addEventListener("click", chooseLibrary);

    var btnFullWin = document.getElementById("btn-full-win");

    /** 完整界面该占多大：和 app.js 读同一份偏好。 */
    function mainWindowSize() {
      try {
        var all = window.XPlayerPrefs && window.XPlayerPrefs.getAll ? window.XPlayerPrefs.getAll() : null;
        if (all && all.mainSize && all.mainSize.w >= 700 && all.mainSize.h >= 500) {
          return { w: all.mainSize.w, h: all.mainSize.h };
        }
      } catch (e) { /* 忽略 */ }
      try {
        var saved = JSON.parse(localStorage.getItem("xplayer.main.size") || "null");
        if (saved && saved.w >= 700 && saved.h >= 500) return { w: saved.w, h: saved.h };
      } catch (e) { /* 忽略 */ }
      return { w: 1200, h: 800 };
    }

    /**
     * 切到完整界面：同一个窗口、同一个文档，只把窗口撑到完整尺寸再切视图。
     * 以前这里是 `location.href = "index.html"`——换页会销毁 <audio>，播放必断。
     */
    function openFullUi() {
      var host = window.XPlayerHost;
      if (host && host.state.kind === "xshell" && host.has("win.chrome") && typeof host.setMainSize === "function") {
        var s = mainWindowSize();
        host.setMainSize(s.w, s.h).catch(function () { /* 老壳不改尺寸：照常切视图 */ }).then(goMainView);
        return;
      }
      goMainView();
    }

    /* 迷你档位的"设置"出口：切回完整界面并直达设置页（曲库目录/音源都在那儿） */
    function openSettings() {
      var api = global.XPlayerApp;
      if (!api) return;
      api.setView("main");
      if (typeof api.go === "function") api.go("settings");
    }

    if (btnFull) btnFull.addEventListener("click", openFullUi);
    if (btnFullWin) btnFullWin.addEventListener("click", openFullUi);
    if (btnSettings) btnSettings.addEventListener("click", openSettings);

    /* 边缘拖拽改尺寸由 app.js 统一绑定（#resize-frame 现在两视图共用一份）。 */

    /* =======================================================
     * 工具
     * ======================================================= */
    function fmtTime(ms) {
      if (!ms || ms < 0) ms = 0;
      var total = Math.floor(ms / 1000);
      var m = Math.floor(total / 60);
      var s = total % 60;
      return m + ":" + (s < 10 ? "0" : "") + s;
    }

    function escapeHtml(str) {
      return String(str == null ? "" : str)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;");
    }

    function setVar(node, name, value) {
      if (node) node.style.setProperty(name, value);
    }

    var toastTimer = null;
    function toast(msg) {
      toastEl.textContent = msg;
      toastEl.classList.add("is-show");
      clearTimeout(toastTimer);
      toastTimer = setTimeout(function () {
        toastEl.classList.remove("is-show");
      }, 2600);
    }

    /* =======================================================
     * 视图状态
     * ======================================================= */
    var view = {
      track: null,
      status: "idle",
      positionMs: 0,
      durationMs: 0,
      volume: 0.8,
      repeat: "all",
      shuffle: false,
      queue: [],
      queueIndex: 0
    };

    var currentTrackId = null;
    var queueSig = "";

    /* 队列变化才重绘列表，避免每帧 tick 重置滚动位置 */
    function syncQueue() {
      var q = view.queue || [];
      var sig = q.length + "|" + view.queueIndex + "|" + (q[0] || "") + "|" + (q[q.length - 1] || "");
      if (sig === queueSig) return;
      queueSig = sig;
      renderQueue();
    }

    var applyState = function (st) {
      view.status = st.status;
      view.positionMs = st.positionMs;
      view.durationMs = st.durationMs;
      view.volume = st.volume;
      view.repeat = st.repeat;
      view.shuffle = st.shuffle;
      view.queue = st.queue || [];
      view.queueIndex = st.queueIndex || 0;

      var t = st.trackId ? repo.getTrack(st.trackId) : null;
      var id = t ? t.id : null;
      if (id !== currentTrackId) {
        currentTrackId = id;
        view.track = t;
      }
      render();
      syncQueue();
    };

    /* 本地控制前，先把当前视图曲目接管到本地播放器（防御性：正常同页下两者本来就一致） */
    function adoptIfNeeded() {
      var lst = player.getState();
      if (view.track && lst.trackId !== view.track.id) {
        player.playTrack(view.track.id, view.queue.length ? view.queue : null);
        player.seek(view.positionMs);
      }
    }

    player.on("state", function (st) {
      applyState(st);
    });

    player.on("track", function (st) {
      applyState(st);
      renderQueue();
    });

    player.on("error", function (err) {
      toast(err.message || "播放失败");
    });

    /* =======================================================
     * 渲染
     * ======================================================= */
    function render() {
      renderTrack();
      renderProgress();
      renderControls();
    }

    /* =======================================================
     * 展示区：环境光 / 封面 / 元信息 / 滚动歌词
     * ======================================================= */
    var trackSig = "";
    var lyricKey = "";
    var lyricLines = [];
    var lyricSynced = true;
    var lyricCur = -1;

    function hexToRgbStr(hex) {
      var v = String(hex || "").trim().replace("#", "");
      if (v.length === 3) v = v[0] + v[0] + v[1] + v[1] + v[2] + v[2];
      if (v.length !== 6) return "255,122,69";
      return (
        parseInt(v.slice(0, 2), 16) + "," +
        parseInt(v.slice(2, 4), 16) + "," +
        parseInt(v.slice(4, 6), 16)
      );
    }

    /** 环境光取这张封面的主色（--cover-accent-N 与 --cover-grad-N 同一套配色）。 */
    function applyAmbient(idx) {
      if (!stageEl) return;
      var cs = getComputedStyle(rootEl);
      var hex = (cs.getPropertyValue("--cover-accent-" + idx) || "").trim();
      stageEl.style.setProperty("--amb-rgb", hexToRgbStr(hex));
    }

    function fmtSampleRate(hz) {
      var n = Number(hz) || 0;
      if (!n) return "";
      if (n % 1000 === 0) return n / 1000 + " kHz";
      return (n / 1000).toFixed(1) + " kHz";
    }

    /** 队列里的下一首（无歌词时用来填补展示区；单曲循环 / 播完就停就不显示）。 */
    function nextTrack() {
      var q = view.queue || [];
      if (!q.length) return null;
      var i = view.queueIndex + 1;
      if (i >= q.length) {
        if (view.repeat !== "all" || q.length < 2) return null;
        i = 0;
      }
      return repo.getTrack(q[i]);
    }

    /** 元信息 chips：格式 / 码率 / 采样率。本地曲库大多没有封面图，靠真实元数据补内容。 */
    function renderStageMeta(t) {
      if (!chipsEl) return;
      if (!t) {
        chipsEl.innerHTML = "";
        if (posEl) posEl.textContent = "";
        if (nextEl) nextEl.textContent = "";
        return;
      }
      var parts = [];
      var fmt = String(t.format || "").toUpperCase();
      if (fmt) parts.push('<span class="mp-chip is-format">' + escapeHtml(fmt) + "</span>");
      if (t.bitrate) parts.push('<span class="mp-chip">' + Math.round(t.bitrate) + " kbps</span>");
      var sr = fmtSampleRate(t.sampleRate);
      if (sr) parts.push('<span class="mp-chip">' + sr + "</span>");
      chipsEl.innerHTML = parts.join("");

      if (posEl) {
        var q = view.queue || [];
        posEl.textContent = q.length
          ? Math.min(view.queueIndex + 1, q.length) + " / " + q.length
          : "";
      }

      if (nextEl) {
        var nt = nextTrack();
        nextEl.textContent = nt ? "下一首 · " + nt.title + " — " + nt.artist : "";
      }
    }

    /** 歌词按曲目重建一次；没有歌词降级成「专辑 + 歌手」（内置示例曲库多为纯音乐）。 */
    function renderLyric(t) {
      if (!lyricEl) return;
      var key = t ? t.id : "";
      if (key !== lyricKey) {
        lyricKey = key;
        lyricLines = [];
        lyricSynced = true;
        lyricCur = -1;
        if (lyricTrackEl) {
          lyricTrackEl.innerHTML = "";
          lyricTrackEl.style.transform = "";
        }

        var lyric = t && typeof repo.getLyric === "function" ? repo.getLyric(t.id) : null;
        var raw = (lyric && lyric.lines) || [];
        /* 只有「有时间轴」的歌词才值得滚动；纯文本歌词退化成静态三行，别假装在跟唱 */
        lyricSynced = !!(lyric && lyric.synced);
        for (var i = 0; i < raw.length; i++) {
          if (raw[i] && raw[i].text) lyricLines.push(raw[i]);
        }

        if (lyricLines.length) {
          lyricEl.classList.remove("is-empty");
          var html = "";
          for (var j = 0; j < lyricLines.length; j++) {
            html +=
              '<div class="mp-lyric-line" data-i="' + j + '" data-t="' +
                (lyricSynced ? Number(lyricLines[j].t) || 0 : "") + '">' +
                escapeHtml(lyricLines[j].text) +
              "</div>";
          }
          if (lyricTrackEl) lyricTrackEl.innerHTML = html;
        } else {
          lyricEl.classList.add("is-empty");
          if (!t) {
            if (stageAlbumEl) stageAlbumEl.textContent = "还没有正在播放的歌曲";
            if (stageArtistEl) stageArtistEl.textContent = "点播放键开始 · 或选择音乐文件夹";
          } else {
            if (stageAlbumEl) stageAlbumEl.textContent = t.album || t.title;
            if (stageArtistEl) stageArtistEl.textContent = t.artist || "";
          }
        }
      }
      syncLyric();
    }

    /** 当前行跟随播放进度：整块 translateY 平移，不重建 DOM（避免每帧抖）。 */
    function syncLyric(force) {
      if (!lyricLines.length || !lyricEl || !lyricTrackEl) return;
      var pos = view.positionMs || 0;
      var idx = -1;
      if (lyricSynced) {
        for (var i = lyricLines.length - 1; i >= 0; i--) {
          if (pos >= (Number(lyricLines[i].t) || 0)) {
            idx = i;
            break;
          }
        }
      }
      if (idx === lyricCur && !force) return;
      lyricCur = idx;

      var nodes = lyricTrackEl.children;
      for (var k = 0; k < nodes.length; k++) {
        nodes[k].classList.toggle("is-active", k === idx);
      }

      var lh = parseFloat(getComputedStyle(lyricEl).getPropertyValue("--mini-lyric-lh")) || 24;
      var viewH = lyricEl.clientHeight || lh * 3;
      var anchor = idx < 0 ? 0 : idx;
      lyricTrackEl.style.transform = "translateY(" + ((viewH - lh) / 2 - anchor * lh) + "px)";
    }

    function renderTrack() {
      var t = view.track;
      var sig = (t ? t.id : "-") + "|" + view.queueIndex + "|" + (view.queue ? view.queue.length : 0);
      if (sig === trackSig) {
        renderLyric(t);
        return;
      }
      trackSig = sig;

      if (stageEl) stageEl.classList.toggle("is-empty", !t);

      if (!t) {
        titleEl.textContent = "没有正在播放的歌曲";
        artistEl.textContent = "点播放键开始";
        coverChar.textContent = "♪";
        artChar.textContent = "♪";
        coverEl.style.backgroundImage = "var(--cover-empty-bg)";
        artEl.style.backgroundImage = "none";
        if (stageEl) stageEl.style.removeProperty("--amb-rgb");
        mbarNow.textContent = "";
        renderStageMeta(null);
        renderLyric(null);
        return;
      }

      titleEl.textContent = t.title;
      artistEl.textContent = t.artist + " · " + t.album;
      var idx = repo.hashColorIndex(t.album || t.title);
      var grad = "var(--cover-grad-" + idx + ")";
      var ch = (t.album || t.title).slice(0, 1);
      coverEl.style.backgroundImage = grad;
      artEl.style.backgroundImage = grad;
      coverChar.textContent = ch;
      artChar.textContent = ch;
      mbarNow.textContent = t.title + " — " + t.artist;

      applyAmbient(idx);
      renderStageMeta(t);
      renderLyric(t);
    }

    function renderProgress() {
      var dur = view.durationMs || (view.track ? view.track.durationMs : 0);
      var pos = Math.min(view.positionMs, dur);
      var pct = dur > 0 ? (pos / dur) * 100 : 0;
      if (!seekEl.classList.contains("is-dragging")) {
        setVar(seekEl, "--p", pct.toFixed(2) + "%");
      }
      curEl.textContent = fmtTime(pos);
      durEl.textContent = fmtTime(dur);
      seekEl.setAttribute("aria-valuenow", String(Math.round(pct)));
    }

    function renderControls() {
      var playing = view.status === "playing";
      cPlay.classList.toggle("is-playing", playing);
      cPlay.setAttribute("aria-label", playing ? "暂停" : "播放");
      cPlay.innerHTML = playing ? SVG_PAUSE : SVG_PLAY;
      cPlay.disabled = !view.track;

      /* 唱片只在真的在放的时候转 */
      if (stageEl) stageEl.classList.toggle("is-playing", playing);

      cRepeat.classList.toggle("is-on", view.repeat !== "off");
      cRepeat.innerHTML = view.repeat === "one" ? SVG_REPEAT_ONE : SVG_REPEAT;
      cRepeat.setAttribute("aria-label", "循环模式：" + (view.repeat === "one" ? "单曲" : view.repeat === "all" ? "列表" : "关闭"));

      cShuffle.classList.toggle("is-on", !!view.shuffle);
      cMute.classList.toggle("is-on", view.volume === 0);
      cMute.innerHTML = view.volume === 0 ? SVG_MUTE : SVG_VOLUME;

      if (!volEl.classList.contains("is-dragging")) {
        setVar(volEl, "--p", (view.volume * 100).toFixed(0) + "%");
      }
    }

    var SVG_PLAY = '<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><polygon points="7 4.5 19.5 12 7 19.5"></polygon></svg>';
    var SVG_PAUSE = '<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><rect x="6.5" y="5" width="3.6" height="14" rx="1"></rect><rect x="13.9" y="5" width="3.6" height="14" rx="1"></rect></svg>';
    var SVG_REPEAT = '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M17 2l4 4-4 4"></path><path d="M3 11V9a4 4 0 0 1 4-4h14"></path><path d="M7 22l-4-4 4-4"></path><path d="M21 13v2a4 4 0 0 1-4 4H3"></path></svg>';
    var SVG_REPEAT_ONE = '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M17 2l4 4-4 4"></path><path d="M3 11V9a4 4 0 0 1 4-4h14"></path><path d="M7 22l-4-4 4-4"></path><path d="M21 13v2a4 4 0 0 1-4 4H3"></path><text x="12" y="15.4" font-size="9" fill="currentColor" stroke="none" text-anchor="middle" font-weight="700">1</text></svg>';
    var SVG_VOLUME = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><polygon points="4 9 8 9 13 5 13 19 8 15 4 15 4 9" fill="currentColor" stroke="none"></polygon><path d="M16.5 9.2a4 4 0 0 1 0 5.6"></path></svg>';
    var SVG_MUTE = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><polygon points="4 9 8 9 13 5 13 19 8 15 4 15 4 9" fill="currentColor" stroke="none"></polygon><line x1="16" y1="9.5" x2="21" y2="14.5"></line><line x1="21" y1="9.5" x2="16" y2="14.5"></line></svg>';

    /* =======================================================
     * 队列
     * ======================================================= */
    var QUEUE_RENDER_CAP = 200;

    function renderQueue() {
      if (!listBody) return;
      var q = view.queue || [];
      listCount.textContent = q.length ? q.length + " 首" : "空";

      /* 队列内容变了，展示区的「下一首 / 队列位置」也得跟着走（长度可能没变） */
      renderStageMeta(view.track);

      /* Phase 5：队列列表已迁 Vue（第二个 app 挂在 #mlist-body）；这里只更新计数 */
      if (global.__XPLAYER_MINI_QUEUE__) return;

      if (!q.length) {
        // 空队列用共享空态组件（与大界面同一套视觉），迷你档位用 compact 变体
        listBody.innerHTML = window.XPlayerUI
          ? window.XPlayerUI.emptyState({
              icon: "queue",
              title: "队列是空的",
              desc: "从曲库挑一首开始",
              compact: true
            })
          : '<div class="mlist-note">队列是空的</div>';
        return;
      }

      var slice = q.slice(0, QUEUE_RENDER_CAP);
      var html = slice.map(function (id, i) {
        var t = repo.getTrack(id);
        if (!t) return "";
        var cur = i === view.queueIndex;
        return (
          '<div class="mlist-row' + (cur ? " is-current" : "") + '" data-i="' + i + '" data-id="' + t.id + '">' +
            '<span class="mlist-idx">' + (cur ? "▶" : (i + 1)) + "</span>" +
            '<span class="mlist-name">' + escapeHtml(t.title) + "</span>" +
            '<span class="mlist-sub">' + escapeHtml(t.artist + " · " + t.album) + "</span>" +
            '<span class="mlist-dur">' + fmtTime(t.durationMs) + "</span>" +
            '<span class="mlist-acts">' +
              '<button type="button" class="mlist-act" data-act="up" data-i="' + i + '" title="上移" aria-label="上移">↑</button>' +
              '<button type="button" class="mlist-act" data-act="down" data-i="' + i + '" title="下移" aria-label="下移">↓</button>' +
              '<button type="button" class="mlist-act is-remove" data-act="remove" data-i="' + i + '" title="移出队列" aria-label="移出队列">×</button>' +
            "</span>" +
          "</div>"
        );
      }).join("");

      if (q.length > QUEUE_RENDER_CAP) {
        html += '<div class="mlist-note">仅显示前 ' + QUEUE_RENDER_CAP + " 首，共 " + q.length + " 首</div>";
      }
      listBody.innerHTML = html;

      var curRow = listBody.querySelector(".mlist-row.is-current");
      if (curRow && curRow.scrollIntoView) {
        curRow.scrollIntoView({ block: "nearest" });
      }
    }

    /* Phase 5：列表行交互由 Vue 组件接管；?store=off 时仍走这段命令式监听 */
    if (!global.__XPLAYER_MINI_QUEUE__) {
      listBody.addEventListener("click", function (e) {
        var node = e.target;
        if (!(node instanceof Element)) return;

        /* 行内动作：上移 / 下移 / 移出（点按钮时不要让整行"切歌"的默认行为跑掉） */
        var act = node.closest("[data-act]");
        if (act) {
          e.stopPropagation();
          var idx = Number(act.dataset.i);
          var kind = act.dataset.act;
          if (kind === "remove") player.removeQueueItem(idx);
          else if (kind === "up") player.moveQueueItem(idx, idx - 1);
          else if (kind === "down") player.moveQueueItem(idx, idx + 1);
          view.queue = player.getState().queue.slice();
          view.queueIndex = player.getState().queueIndex;
          renderQueue();
          return;
        }

        var row = node.closest(".mlist-row");
        if (!row) return;
        adoptIfNeeded();
        player.playTrack(row.dataset.id, view.queue);
      });
    }

    mlistClear &&
      mlistClear.addEventListener("click", function () {
        // 清空 = 只留当前曲（mock.js 的 clearQueue 语义）；当前没歌就全清
        player.clearQueue();
        view.queue = player.getState().queue.slice();
        view.queueIndex = player.getState().queueIndex;
        renderQueue();
        toast("已清空队列");
      });

    /* =======================================================
     * 滑块（进度 / 音量）
     * ======================================================= */
    function bindSlider(el, onRatio, getRatio) {
      if (!el) return;
      var dragging = false;

      function ratioFromEvent(e) {
        var rect = el.getBoundingClientRect();
        var x = (e.touches ? e.touches[0].clientX : e.clientX) - rect.left;
        return Math.max(0, Math.min(1, x / Math.max(1, rect.width)));
      }

      el.addEventListener("pointerdown", function (e) {
        dragging = true;
        el.classList.add("is-dragging");
        el.setPointerCapture && el.setPointerCapture(e.pointerId);
        var r = ratioFromEvent(e);
        setVar(el, "--p", (r * 100).toFixed(2) + "%");
        onRatio(r, false);
      });

      el.addEventListener("pointermove", function (e) {
        if (!dragging) return;
        var r = ratioFromEvent(e);
        setVar(el, "--p", (r * 100).toFixed(2) + "%");
        onRatio(r, false);
      });

      function end(e) {
        if (!dragging) return;
        dragging = false;
        el.classList.remove("is-dragging");
        var r = ratioFromEvent(e);
        onRatio(r, true);
      }
      el.addEventListener("pointerup", end);
      el.addEventListener("pointercancel", end);

      el.addEventListener("keydown", function (e) {
        var step = e.shiftKey ? 0.1 : 0.02;
        var cur = getRatio ? getRatio() : 0;
        if (e.key === "ArrowRight" || e.key === "ArrowUp") {
          e.preventDefault();
          onRatio(Math.min(1, cur + step), true);
        } else if (e.key === "ArrowLeft" || e.key === "ArrowDown") {
          e.preventDefault();
          onRatio(Math.max(0, cur - step), true);
        }
      });
    }

    bindSlider(
      seekEl,
      function (r, commit) {
        adoptIfNeeded();
        var dur = view.durationMs || (view.track ? view.track.durationMs : 0);
        if (commit) player.seek(r * dur);
        else {
          view.positionMs = r * dur;
          curEl.textContent = fmtTime(view.positionMs);
        }
      },
      function () {
        var dur = view.durationMs || 1;
        return view.positionMs / dur;
      }
    );

    bindSlider(
      volEl,
      function (r) { player.setVolume(r); },
      function () { return view.volume; }
    );

    /* 点歌词行 = 跳到那一句（滚动的歌词不该只是装饰；纯文本歌词没有时间轴，不跳） */
    if (lyricTrackEl) {
      lyricTrackEl.addEventListener("click", function (e) {
        var node = e.target && e.target.closest ? e.target.closest(".mp-lyric-line") : null;
        if (!node || !node.dataset.t) return;
        var t = Number(node.dataset.t) || 0;
        adoptIfNeeded();
        player.seek(t);
      });
    }

    /* 窗口改尺寸会改歌词行高（矮窗档位换行高），重算一次歌词窗的偏移 */
    window.addEventListener("resize", function () {
      syncLyric(true);
    });

    /* =======================================================
     * 控制
     * ======================================================= */
    cPlay.addEventListener("click", function () {
      adoptIfNeeded();
      player.togglePlay();
    });
    cPrev.addEventListener("click", function () {
      adoptIfNeeded();
      player.prev();
    });
    cNext.addEventListener("click", function () {
      adoptIfNeeded();
      player.next(false);
    });
    cShuffle.addEventListener("click", function () { player.toggleShuffle(); });
    cRepeat.addEventListener("click", function () { player.cycleRepeat(); });
    cMute.addEventListener("click", function () { player.toggleMute(); });

    /* =======================================================
     * 主题 / 换皮 / 置顶
     * ======================================================= */
    function applyTheme(theme) {
      prefs.theme = theme;
      if (theme === "dark") rootEl.removeAttribute("data-theme");
      else rootEl.setAttribute("data-theme", theme);
      syncSeg(segTheme, theme);
      readVizColors();
    }

    function applySkin(skin) {
      prefs.skin = skin;
      if (skin === "amber") rootEl.removeAttribute("data-skin");
      else rootEl.setAttribute("data-skin", skin);
      syncSeg(segSkin, skin);
      readVizColors();
    }

    function applyPin(pin) {
      prefs.pin = !!pin;
      mwin.classList.toggle("is-pinned", prefs.pin);
      btnPin.classList.toggle("is-on", prefs.pin);
      btnPin.setAttribute("aria-label", prefs.pin ? "取消窗口置顶" : "窗口置顶");
      btnPin.title = prefs.pin ? "已置顶（由壳层生效）" : "窗口置顶（由壳层生效）";
      var host = window.XPlayerHost;
      if (host && isOverlayWindow() && host.has("win.set")) {
        host.setOverlay(chromeWindowId(), { topmost: prefs.pin }).catch(function () {});
      }
    }

    /** 主题/换皮的唯一提交路径：本地生效 + 迷你页旧键 + 统一偏好（prefs.js 负责广播给其它窗口）。 */
    function commitTheme(theme) {
      applyTheme(theme);
      savePrefs();
      if (window.XPlayerPrefs) window.XPlayerPrefs.setTheme(theme);
    }

    function commitSkin(skin) {
      applySkin(skin);
      savePrefs();
      if (window.XPlayerPrefs) window.XPlayerPrefs.setSkin(skin);
    }

    /* 档位台（Vue）的转调入口：切档要同时持久化并同步窗口尺寸 */
    function setMode(mode) {
      applyMode(mode);
      savePrefs();
      syncWindowSize();
    }
    function setTheme(theme) { commitTheme(theme); }
    function setSkin(skin) { commitSkin(skin); }

    function syncSeg(container, value) {
      if (!container) return;
      var btns = container.querySelectorAll(".seg-btn");
      for (var i = 0; i < btns.length; i++) {
        btns[i].classList.toggle("is-on", btns[i].dataset.val === value);
      }
    }

    btnTheme.addEventListener("click", function () {
      commitTheme(prefs.theme === "dark" ? "light" : "dark");
    });

    function cycleSkin() {
      var idx = SKINS.findIndex(function (s) { return s.id === prefs.skin; });
      commitSkin(SKINS[(idx + 1) % SKINS.length].id);
    }
    btnSkin.addEventListener("click", cycleSkin);

    function togglePin() {
      applyPin(!prefs.pin);
      savePrefs();
      toast(prefs.pin ? "已请求置顶（壳层生效）" : "已取消置顶");
    }
    btnPin.addEventListener("click", togglePin);

    /* =======================================================
     * 频谱可视化
     * ======================================================= */
    var Viz = (function () {
      var canvas = document.getElementById("viz");
      var ctx = canvas ? canvas.getContext("2d") : null;
      var BARS = 44;
      var levels = new Array(BARS);
      var colAccent = "#FF7A45";
      var vizScale = 1;
      var w = 0;
      var h = 0;
      var seed = 1;
      for (var i = 0; i < BARS; i++) { levels[i] = 0.05; }

      /* ---- 真实频谱采集 ----
       * 用 HTMLMediaElement.captureStream() 把元素输出**旁路**给 AnalyserNode：
       *   · 不调用 createMediaElementSource —— 那条路会永久接管元素音频，
       *     mock.js 里的 attachSrc / resolveOnline / 出错重解析全要跟着改；
       *   · 分析链刻意**不连 destination**，所以不会二次出声，元素照旧直出到声卡；
       *   · 老浏览器（Safari 之类）没有 captureStream：自动退回原来的示意动画。
       */
      var ana = null;
      var anaCtx = null;
      var anaBuf = null;
      var anaTrack = null;
      var anaDead = false;
      var specTargets = new Array(BARS);
      for (var si = 0; si < BARS; si++) specTargets[si] = 0;

      function markViz(kind) {
        if (canvas) canvas.setAttribute("data-viz", kind);
      }

      /** 换曲/元素重建后旧音轨会 ended：丢掉分析链，下一帧重新 capture。 */
      function resetAnalyser() {
        try { if (anaCtx && anaCtx.close) anaCtx.close(); } catch (e) { /* 忽略 */ }
        ana = null;
        anaCtx = null;
        anaBuf = null;
        anaTrack = null;
      }

      function ensureAnalyser() {
        if (ana || anaDead) return ana;
        var el = document.getElementById("audio-slot");
        if (!el || typeof el.captureStream !== "function") { anaDead = true; markViz("synth"); return null; }
        if (!el.getAttribute("src")) return null; // 还没 src，拿不到音轨
        try {
          var stream = el.captureStream();
          if (!stream || !stream.getAudioTracks().length) return null;
          anaTrack = stream.getAudioTracks()[0];
          var Ctx = window.AudioContext || window.webkitAudioContext;
          if (!Ctx) { anaDead = true; markViz("synth"); return null; }
          anaCtx = new Ctx();
          if (anaCtx.state === "suspended" && anaCtx.resume) anaCtx.resume().catch(function () {});
          var node = anaCtx.createMediaStreamSource(stream);
          ana = anaCtx.createAnalyser();
          ana.fftSize = 512;
          ana.smoothingTimeConstant = 0.7;
          node.connect(ana); // 只分析，不接 destination
          anaBuf = new Uint8Array(ana.frequencyBinCount);
          markViz("live");
          return ana;
        } catch (e) {
          anaDead = true;
          markViz("synth");
          return null;
        }
      }

      /** 频谱按指数分箱摊到 BARS 根柱子上；拿到真实数据返回 true。 */
      function readSpectrum() {
        if (!ana) return false;
        if (anaTrack && anaTrack.readyState === "ended") { resetAnalyser(); return false; }
        if (anaCtx && anaCtx.state === "suspended" && anaCtx.resume) anaCtx.resume().catch(function () {});
        ana.getByteFrequencyData(anaBuf);
        var n = anaBuf.length;
        var total = 0;
        for (var t = 0; t < n; t++) total += anaBuf[t];
        // 全 0 = 音频还没真正开始出流（缓冲中）；这时退回示意动画，别画一条死线
        if (total === 0) return false;
        for (var i = 0; i < BARS; i++) {
          var b0 = Math.floor(Math.pow(n, i / BARS));
          var b1 = Math.floor(Math.pow(n, (i + 1) / BARS));
          if (b1 <= b0) b1 = b0 + 1;
          if (b0 >= n) b0 = n - 1;
          if (b1 > n) b1 = n;
          var sum = 0, cnt = 0;
          for (var b = b0; b < b1; b++) { sum += anaBuf[b]; cnt++; }
          var v = cnt ? sum / cnt / 255 : 0;
          specTargets[i] = Math.max(0.02, Math.min(1, Math.pow(v, 0.75) * 1.25));
        }
        return true;
      }

      function hexToRgb(hex) {
        var v = String(hex || "").trim().replace("#", "");
        if (v.length === 3) v = v[0] + v[0] + v[1] + v[1] + v[2] + v[2];
        if (v.length !== 6) return [255, 122, 69];
        return [parseInt(v.slice(0, 2), 16), parseInt(v.slice(2, 4), 16), parseInt(v.slice(4, 6), 16)];
      }

      function rgba(hex, a) {
        var c = hexToRgb(hex);
        return "rgba(" + c[0] + "," + c[1] + "," + c[2] + "," + a + ")";
      }

      /** 主题给定的整体强度（浅底压暗一档，深底满强度）。 */
      function va(a) {
        return Math.round(a * vizScale * 100) / 100;
      }

      function readColors() {
        if (!ctx) return;
        colAccent = (getComputedStyle(document.documentElement).getPropertyValue("--accent") || "#FF7A45").trim();
        /* 强度是展示区局部变量（浅色主题压暗），所以要从 stage 上读，不是 :root */
        var holder = stageEl || document.documentElement;
        var scale = parseFloat(getComputedStyle(holder).getPropertyValue("--stage-viz-scale"));
        vizScale = isNaN(scale) || scale <= 0 ? 1 : Math.min(1.4, Math.max(0.2, scale));
      }

      function resize() {
        if (!canvas || !ctx) return;
        var rect = canvas.parentElement.getBoundingClientRect();
        var dpr = window.devicePixelRatio || 1;
        w = Math.max(1, rect.width);
        h = Math.max(1, rect.height);
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      }

      function target(i, pos) {
        var t = pos / 1000;
        var a = Math.sin(t * 2.1 + i * 0.55 + seed * 0.001);
        var b = Math.sin(t * 5.3 + i * 1.27 + seed * 0.0023);
        var c = Math.sin(t * 0.7 + i * 0.21 + seed * 0.0007);
        var v = 0.5 + 0.5 * (a * 0.5 + b * 0.32 + c * 0.18);
        var roll = 1 - (i / BARS) * 0.55;
        var beat = Math.pow(1 - ((pos % 480) / 480), 3) * 0.32;
        return Math.max(0.04, Math.min(1, v * roll + beat * roll));
      }

      /** 没在放的时候也要有形状：一条平缓的拱形 + 呼吸，别塌成一排虚线。 */
      function idleTarget(i) {
        var arch = Math.sin((Math.PI * (i + 0.5)) / BARS);
        var breathe = 0.5 + 0.5 * Math.sin(Date.now() / 1700 + i * 0.45);
        return 0.05 + 0.13 * arch * (0.7 + 0.3 * breathe);
      }

      /** 采样成一条平滑曲线（相邻点取中点做二次贝塞尔，避免折线锯齿）。 */
      function traceCurve(pts) {
        ctx.beginPath();
        ctx.moveTo(pts[0].x, pts[0].y);
        for (var k = 1; k < pts.length; k++) {
          var mx = (pts[k - 1].x + pts[k].x) / 2;
          var my = (pts[k - 1].y + pts[k].y) / 2;
          ctx.quadraticCurveTo(pts[k - 1].x, pts[k - 1].y, mx, my);
        }
        ctx.lineTo(pts[pts.length - 1].x, pts[pts.length - 1].y);
      }

      /** 默认样式：一条带光晕的频谱包络（比排柱更像成品播放器，静息时也是一条好看的弧线）。 */
      function draw() {
        if (!ctx || w <= 0 || h <= 0) return;
        ctx.clearRect(0, 0, w, h);

        var idle = view.status !== "playing";
        var padX = 12;
        var padY = 9;
        var base = h - padY;
        var innerH = h - padY * 2;
        var innerW = w - padX * 2;
        var step = innerW / (BARS - 1);
        var pts = [];
        for (var i = 0; i < BARS; i++) {
          pts.push({ x: padX + i * step, y: base - Math.max(0.02, levels[i]) * innerH });
        }

        /* 填充：底部主色 → 顶部透明 */
        traceCurve(pts);
        ctx.lineTo(pts[pts.length - 1].x, h);
        ctx.lineTo(pts[0].x, h);
        ctx.closePath();
        var g = ctx.createLinearGradient(0, base, 0, base - innerH);
        g.addColorStop(0, rgba(colAccent, va(idle ? 0.2 : 0.42)));
        g.addColorStop(0.7, rgba(colAccent, va(idle ? 0.05 : 0.12)));
        g.addColorStop(1, "rgba(0,0,0,0)");
        ctx.fillStyle = g;
        ctx.fill();

        /* 顶线：带一点光晕，播放时更亮 */
        traceCurve(pts);
        ctx.strokeStyle = rgba(colAccent, va(idle ? 0.42 : 0.95));
        ctx.lineWidth = 1.4;
        ctx.shadowColor = rgba(colAccent, va(idle ? 0.16 : 0.6));
        ctx.shadowBlur = idle ? 4 : 9;
        ctx.stroke();
        ctx.shadowBlur = 0;
      }

      /** 备选样式：中线对称波形。 */
      function drawWave() {
        if (!ctx || w <= 0 || h <= 0) return;
        ctx.clearRect(0, 0, w, h);

        var idle = view.status !== "playing";
        var padX = 12;
        var mid = h / 2;
        var amp = (h - 16) * 0.5;
        var innerW = w - padX * 2;
        var step = innerW / (BARS - 1);
        var up = [];
        var down = [];
        for (var i = 0; i < BARS; i++) {
          var x = padX + i * step;
          var v = Math.max(0.02, levels[i]);
          up.push({ x: x, y: mid - v * amp });
          down.push({ x: x, y: mid + v * amp });
        }

        ctx.strokeStyle = rgba(colAccent, va(idle ? 0.45 : 0.9));
        ctx.lineWidth = 1.4;
        ctx.shadowColor = rgba(colAccent, va(idle ? 0.2 : 0.55));
        ctx.shadowBlur = idle ? 4 : 8;

        traceCurve(up);
        ctx.stroke();
        traceCurve(down);
        ctx.stroke();

        ctx.globalAlpha = 0.16;
        traceCurve(up);
        ctx.lineTo(down[down.length - 1].x, down[down.length - 1].y);
        for (var k = BARS - 1; k >= 0; k--) ctx.lineTo(down[k].x, down[k].y);
        ctx.closePath();
        ctx.fillStyle = rgba(colAccent, va(0.5));
        ctx.fill();
        ctx.globalAlpha = 1;
        ctx.shadowBlur = 0;
      }

      var rafId = 0;

      function frame() {
        rafId = requestAnimationFrame(frame);
        if (!canvas || canvas.offsetParent === null) return;

        var playing = view.status === "playing";
        var pos = view.positionMs;
        seed = hashSeed(view.track ? view.track.id : "x");

        var live = false;
        if (playing) {
          if (!ana) ensureAnalyser();
          live = readSpectrum();
        }

        for (var i = 0; i < BARS; i++) {
          var tg;
          if (playing && live) tg = specTargets[i];
          else tg = playing ? target(i, pos) : idleTarget(i);
          levels[i] += (tg - levels[i]) * (playing ? 0.34 : 0.12);
        }

        if (prefs.viz === "wave") drawWave();
        else draw();
      }

      function hashSeed(str) {
        var h = 2166136261;
        for (var i = 0; i < str.length; i++) {
          h ^= str.charCodeAt(i);
          h = Math.imul(h, 16777619);
        }
        return h >>> 0;
      }

      return {
        init: function () {
          readColors();
          resize();
          window.addEventListener("resize", function () {
            resize();
          });
          this.start();
        },
        /** 隐藏视图时停 rAF：迷你视图不可见时不该继续画（省电也省 CPU）。 */
        start: function () {
          if (!rafId) frame();
        },
        stop: function () {
          if (rafId) {
            cancelAnimationFrame(rafId);
            rafId = 0;
          }
        },
        refresh: function () {
          readColors();
          resize();
        }
      };
    })();

    /* 主题 / 换皮后让画布重新取色 */
    function readVizColors() {
      if (typeof Viz !== "undefined" && Viz && Viz.refresh) Viz.refresh();
    }

    /* =======================================================
     * 档位切换
     * ======================================================= */
    function applyMode(mode) {
      if (!MODE_BY_ID[mode]) mode = "player";
      prefs.mode = mode;
      rootEl.setAttribute("data-mode", mode);
      syncSeg(segMode, mode);
      applyListState();
      requestAnimationFrame(function () {
        if (window.VizRefresh) window.VizRefresh();
        setTimeout(function () {
          if (window.VizRefresh) window.VizRefresh();
        }, 60);
      });
    }

    /* =======================================================
     * 列表开关（小播放器内）
     * ======================================================= */
    function listVisible() {
      return prefs.mode === "player-list";
    }

    function applyListState() {
      if (!btnList) return;
      var on = listVisible();
      btnList.classList.toggle("is-on", on);
      btnList.setAttribute("aria-pressed", on ? "true" : "false");
    }

    function toggleList() {
      applyMode(listVisible() ? "player" : "player-list");
      savePrefs();
      syncWindowSize();
    }

    /* =======================================================
     * 独立歌词窗口
     * ======================================================= */

    /* 桌面歌词窗：实现只有一份（app.js），迷你视图只做转调。
     * 以前这里各有一份 openLyricsWindow / 热键绑定 / 浮层窗口计数，两份实现已经漂移过。 */
    function openLyricsWindow() {
      var api = global.XPlayerApp;
      if (!api || !api.lyricWindow) {
        toast("桌面歌词需要 XShell v0.2 与 win.overlay 权限");
        return;
      }
      api.lyricWindow
        .toggle()
        .then(function (opened) {
          if (btnLyrics) btnLyrics.classList.toggle("is-on", !!opened);
        })
        .catch(function (err) {
          toast("打开歌词窗失败：" + (err && err.message ? err.message : err));
        });
    }

    function closeLyricsWindow() {
      var api = global.XPlayerApp;
      if (api && api.lyricWindow) return api.lyricWindow.close();
      return Promise.resolve(false);
    }

    /* 浮层命令（prev/next/toggle/close）只有一条通路：mock.js 的 channel.onmessage 已经处理
     * （壳里是 ev.publish 转发到 __XSHELL_EV__）。这里再注册一次会让「下一首」跳两首。 */

    /* =======================================================
     * 原型档位切换台
     * ======================================================= */
    function buildHarness() {
      MODES.forEach(function (m) {
        var b = document.createElement("button");
        b.type = "button";
        b.className = "seg-btn";
        b.dataset.val = m.id;
        b.textContent = m.label;
        b.addEventListener("click", function () {
          applyMode(m.id);
          savePrefs();
          syncWindowSize();
        });
        segMode.appendChild(b);
      });

      THEMES.forEach(function (t) {
        var b = document.createElement("button");
        b.type = "button";
        b.className = "seg-btn";
        b.dataset.val = t.id;
        b.textContent = t.label;
        b.addEventListener("click", function () {
          commitTheme(t.id);
        });
        segTheme.appendChild(b);
      });

      SKINS.forEach(function (s) {
        var b = document.createElement("button");
        b.type = "button";
        b.className = "seg-btn";
        b.dataset.val = s.id;
        b.innerHTML = '<span class="seg-dot" style="background:' + s.color + '"></span>' + s.label;
        b.addEventListener("click", function () {
          commitSkin(s.id);
        });
        segSkin.appendChild(b);
      });

      btnPopup.addEventListener("click", openFullUi);
    }

    /* =======================================================
     * 窗口尺寸 = 档位尺寸（列表 = 整窗展开 / 收起）
     * =======================================================
     * 迷你播放器就是**应用窗口本身**：列表不是挤进小播放器，而是让整窗变宽。
     * 壳里走 win.chrome set_size（width/height 逻辑像素 + anchor:"east" 保持右边缘），
     * 浏览器弹窗退回 window.resizeTo。页面算不出原生窗口边框宽度，所以位置交给壳，
     * 自己不传 x/y——否则每切一次就会漂几个像素。
     * 老壳不认尺寸时窗口不变，靠 mini.css 的窄窗兜底把列表做成抽屉，仍然可用。
     */
    var sizeRequest = "";

    function sizeKey(m) {
      return m.w + "x" + m.h;
    }

    function needWindowSync() {
      var m = MODE_BY_ID[prefs.mode];
      if (!m) return false;
      return Math.abs(window.innerWidth - m.w) > 2 || Math.abs(window.innerHeight - m.h) > 2;
    }

    function syncWindowSize(force, anchor) {
      var m = MODE_BY_ID[prefs.mode] || MODE_BY_ID.player;
      var key = sizeKey(m);
      if (!force && key === sizeRequest) return Promise.resolve();

      var host = window.XPlayerHost;
      if (host && host.state.kind === "xshell") {
        if (isOverlayWindow() && host.has("win.set")) {
          sizeRequest = key;
          return host
            .setOverlay(chromeWindowId(), { width: m.w, height: m.h, anchor: anchor || null })
            .catch(function () { /* 壳不支持改尺寸：保持原位，列表走抽屉兜底 */ });
        }
        if (host.has("win.chrome") && typeof host.setMainSize === "function") {
          sizeRequest = key;
          // 展开/收起都保持**左上角**不动：窗口往右长，鼠标下面的按钮不会跑掉。
          // 只有当窗口要越过整个虚拟桌面边界时，壳才会把它推回来。
          return host
            .setMainSize(m.w, m.h, anchor || null)
            .catch(function () { /* 老壳不改尺寸：保持原位，列表走抽屉兜底 */ });
        }
      }

      // 浏览器弹窗（window.open 出来的子窗口才允许改尺寸）
      if (!IS_BARE) return Promise.resolve();
      sizeRequest = key;
      try { window.resizeTo(m.w, m.h); } catch (e) { /* 普通标签页无法调整窗口，忽略 */ }
      return Promise.resolve();
    }

    /** 壳能力是异步探测的：等到 sys.info 回来再做第一次尺寸对齐。 */
    function whenHostReady(fn) {
      var host = window.XPlayerHost;
      if (host && host.ready && typeof host.ready.then === "function") {
        host.ready.then(fn, fn);
        return;
      }
      fn();
    }

    function bootWindowSize() {
      if (!IS_BARE) return;
      whenHostReady(function () {
        // 开窗尺寸由壳按上次的大小给，这里只兜「档位尺寸 ≠ 实际窗口」的偏差（不挪位置）
        if (needWindowSync()) syncWindowSize(true);
      });
    }

    /* 「弹出为独立小窗」在单文档多视图里没有意义（那样又会多一个播放引擎），
     * 两个按钮统一变成「回完整界面」。 */
    btnPop.addEventListener("click", openFullUi);

    btnList && btnList.addEventListener("click", toggleList);
    mlistClose && mlistClose.addEventListener("click", function () {
      if (listVisible()) toggleList();
    });
    btnLyrics && btnLyrics.addEventListener("click", openLyricsWindow);
    btnLyricsWin && btnLyricsWin.addEventListener("click", openLyricsWindow);

    btnViz.addEventListener("click", toggleViz);
    function toggleViz() {
      prefs.viz = prefs.viz === "bars" ? "wave" : "bars";
      if (btnViz) {
        btnViz.classList.toggle("is-on", prefs.viz === "wave");
        btnViz.title = prefs.viz === "wave" ? "波形（V）" : "频谱（V）";
      }
      savePrefs();
    }

    function chromeWindowId() {
      var host = window.XPlayerHost;
      return host && host.state && host.state.chrome && host.state.chrome.windowId
        ? String(host.state.chrome.windowId)
        : "";
    }

    function isOverlayWindow() {
      return chromeWindowId().indexOf("overlay:") === 0;
    }

    btnClose.addEventListener("click", closeWindow);
    function closeWindow() {
      var host = window.XPlayerHost;
      if (host && isOverlayWindow() && host.has("win.close")) {
        host.closeOverlay(chromeWindowId()).catch(function () {});
        return;
      }
      if (host && host.has("win.chrome")) {
        host.closeWindow().catch(function () {});
        return;
      }
      if (IS_BARE) window.close();
      else toast("原型预览：点「弹出为独立小窗」后在窗口里可关闭");
    }

    function minimizeWindow() {
      var host = window.XPlayerHost;
      if (isOverlayWindow()) {
        toast("浮层小窗不支持最小化，可直接关闭");
        return;
      }
      if (host && host.has("win.chrome")) {
        // 和大播放器一致：收进托盘（从壳面板点应用可再唤出来）
        if (typeof host.hideToTray === "function") {
          host.hideToTray().catch(function () { host.minimize().catch(function () {}); });
        } else {
          host.minimize().catch(function () {});
        }
      } else {
        toast("最小化由壳提供（需要 XShell v0.2 无边框窗口）");
      }
    }

    if (btnMin) {
      btnMin.addEventListener("click", minimizeWindow);
      if (isOverlayWindow()) btnMin.style.display = "none";
      window.addEventListener("xplayer:host", function () {
        if (isOverlayWindow() && btnMin) btnMin.style.display = "none";
      });
    }

    /* =======================================================
     * 标题栏拖拽
     * ======================================================= */
    (function () {
      var dragging = false;
      var start = null;
      var origin = null;

      mwin.querySelector(".mbar").addEventListener("mousedown", function (e) {
        var node = e.target;
        if (node instanceof Element && node.closest("button")) return;
        var host = window.XPlayerHost;
        if (host && isOverlayWindow() && host.has("win.set")) {
          // 浮层窗口：用 win.set 改位置（物理像素，rAF 节流）
          var dpr = window.devicePixelRatio || 1;
          var sx = window.screenX;
          var sy = window.screenY;
          var startX = e.screenX;
          var startY = e.screenY;
          var pendingPos = null;
          var rafId = 0;
          function moveOverlay(ev) {
            pendingPos = {
              x: Math.round((sx + ev.screenX - startX) * dpr),
              y: Math.round((sy + ev.screenY - startY) * dpr)
            };
            if (!rafId) {
              rafId = requestAnimationFrame(function () {
                rafId = 0;
                if (pendingPos) host.setOverlay(chromeWindowId(), pendingPos).catch(function () {});
              });
            }
          }
          function upOverlay() {
            document.removeEventListener("mousemove", moveOverlay);
            document.removeEventListener("mouseup", upOverlay);
          }
          document.addEventListener("mousemove", moveOverlay);
          document.addEventListener("mouseup", upOverlay);
          return;
        }
        if (host && host.has("win.chrome")) {
          // 主窗口：交给宿主拖拽（window.moveTo 在 WebView2 里不可靠）
          host.startDrag().catch(function () {});
          return;
        }
        dragging = true;
        start = { x: e.screenX, y: e.screenY };
        try { origin = { x: window.screenX, y: window.screenY }; } catch (err) { origin = { x: 0, y: 0 }; }
        document.addEventListener("mousemove", onMove);
        document.addEventListener("mouseup", onUp);
      });

      function onMove(e) {
        if (!dragging) return;
        var dx = e.screenX - start.x;
        var dy = e.screenY - start.y;
        try {
          window.moveTo(origin.x + dx, origin.y + dy);
        } catch (err) {
          // 普通标签页不支持移动窗口
        }
      }

      function onUp() {
        dragging = false;
        document.removeEventListener("mousemove", onMove);
        document.removeEventListener("mouseup", onUp);
      }
    })();

    /* =======================================================
     * 快捷键（只在本视图可见时生效：两套快捷键同文档共存，靠 data-view 分流）
     * ======================================================= */
    document.addEventListener("keydown", function (e) {
      if (!isVisible()) return;
      var tag = (e.target && e.target.tagName) || "";
      if (tag === "INPUT" || tag === "TEXTAREA") return;

      switch (e.key) {
        case " ":
          e.preventDefault();
          adoptIfNeeded();
          player.togglePlay();
          break;
        case "ArrowRight":
          e.preventDefault();
          adoptIfNeeded();
          player.seekRelative(5000);
          break;
        case "ArrowLeft":
          e.preventDefault();
          adoptIfNeeded();
          player.seekRelative(-5000);
          break;
        case "ArrowUp":
          e.preventDefault();
          player.setVolume(view.volume + 0.05);
          break;
        case "ArrowDown":
          e.preventDefault();
          player.setVolume(view.volume - 0.05);
          break;
        default:
          break;
      }

      var k = e.key.toLowerCase();
      if (k === "m") player.toggleMute();
      else if (k === "v") btnViz.click();
      else if (k === "t") btnTheme.click();
      else if (k === "s") btnSkin.click();
      else if (k === "p") btnPin.click();
      else if (k === "l") toggleList();
      else if (k === "y") openLyricsWindow();
      else if (k >= "1" && k <= "3") {
        var m = MODES[Number(k) - 1];
        if (m) {
          applyMode(m.id);
          savePrefs();
          syncWindowSize();
        }
      } else if (e.key === "Escape") {
        // 单文档多视图里 Esc 不再关窗口（会连整个应用一起关掉），只当"没有操作"
      }
    });

    /* 单文档多视图：两台引擎、两套状态的"跨窗口同步"整段删掉。
     * 主题/换皮由 prefs.js 广播，播放态本来就是同一个 player 实例。 */

    /** 打开就有歌：曲库解析完成后把队列铺好并选一首（绝不拿 mock 原型数据充数）。 */
    function seedQueue() {
      var library = window.XPlayerLibrary;
      if (library && typeof library.isPending === "function" && library.isPending()) return false;
      var tracks = repo.getTracks ? repo.getTracks() : [];
      if (!tracks.length) return false;
      var st = player.getState();
      // 当前曲目必须还在曲库里：mock 换到真实曲库后，旧 id 会解析不出来
      var cur = st.trackId ? repo.getTrack(st.trackId) : null;
      var q = st.queue || [];
      // 已经恢复到「上次那首 + 那个队列」就原样保留：重铺会把队列换掉、进度清零
      // （用户队列常是整库子集，不能拿「和整库一样」当判据）
      if (cur && q.length && q.indexOf(cur.id) !== -1) return true;
      var target = cur ? cur.id : tracks[0].id;
      var ids = tracks.map(function (t) { return t.id; });
      if (st.status === "playing") {
        player.playTrack(target, ids);
        return true;
      }
      // 只是「把台面摆好」：别用 playTrack（它会 attachSrc + play，浏览器立刻发音频请求，
      // 示例曲库首曲 2.7 MB 就白拉了）；selectTrack 只改状态，按播放键才发字节
      if (typeof player.selectTrack === "function") {
        player.selectTrack(target, ids);
      } else {
        player.playTrack(target, ids);
        player.pause();
      }
      return true;
    }

    // 曲库就绪/变更时 library.js 会广播 xplayer:library，直接补种；
    // 再加两个时间点兜底（示例曲库 fetch、壳授权目录扫描都可能稍慢）。
    window.addEventListener("xplayer:library", function () { seedQueue(); });
    [900, 2500].forEach(function (ms) {
      setTimeout(seedQueue, ms);
    });

    /* =======================================================
     * 启动
     * ======================================================= */
    function boot() {
      if (IS_BARE) body.classList.add("is-bare");
      applyMode(prefs.mode);
      applyTheme(prefs.theme);
      applySkin(prefs.skin);
      applyPin(prefs.pin);
      btnViz.classList.toggle("is-on", prefs.viz === "wave");
      btnViz.title = prefs.viz === "wave" ? "波形（V）" : "频谱（V）";
      buildHarness();
      syncSeg(segTheme, prefs.theme);
      syncSeg(segSkin, prefs.skin);
      if (isVisible()) {
        Viz.init();
        vizStarted = true;
      }
      window.VizRefresh = Viz.refresh;
      applyState(player.getState());
      renderQueue();
      bootWindowSize();
    }

    /* 视图显隐：由 app.js 的 setView() 驱动。隐藏时停掉可视化 rAF，隐藏视图不该占 CPU。 */
    var vizStarted = false;

    function show() {
      if (!vizStarted) {
        Viz.init();
        vizStarted = true;
      } else {
        Viz.start();
      }
      if (window.VizRefresh) window.VizRefresh();
    }

    function hide() {
      Viz.stop();
    }

    boot();

    /* Phase 5：曲目/进度/控制区 + 歌词面板 + 标题栏交给 Vue（?store=off 时没有钩子，仍用本文件的画笔） */
    if (global.__XPLAYER_MINI_CONTROLS_MOUNT__) {
      try { global.__XPLAYER_MINI_CONTROLS_MOUNT__(); } catch (e) { /* 忽略 */ }
    }
    if (global.__XPLAYER_MINI_LYRIC_MOUNT__) {
      try { global.__XPLAYER_MINI_LYRIC_MOUNT__(); } catch (e) { /* 忽略 */ }
    }
    if (global.__XPLAYER_MINI_BAR_MOUNT__) {
      try { global.__XPLAYER_MINI_BAR_MOUNT__(); } catch (e) { /* 忽略 */ }
    }
    if (global.__XPLAYER_MINI_HARNESS_MOUNT__) {
      try { global.__XPLAYER_MINI_HARNESS_MOUNT__(); } catch (e) { /* 忽略 */ }
    }

    return {
      show: show, hide: hide,
      toggleList: toggleList, openLyricsWindow: openLyricsWindow,
      toggleViz: toggleViz, cycleSkin: cycleSkin, togglePin: togglePin,
      openSettings: openSettings, openFullUi: openFullUi,
      minimizeWindow: minimizeWindow, closeWindow: closeWindow,
      setMode: setMode, setTheme: setTheme, setSkin: setSkin, chooseLibrary: chooseLibrary
    };
  }

  global.XPlayerMiniView = {
    init: function () {
      if (!api) api = start() || noopApi;
      return global.XPlayerMiniView;
    },
    isReady: function () { return !!api; },
    show: function () { if (api) api.show(); },
    hide: function () { if (api) api.hide(); },
    toggleList: function () { if (api && api.toggleList) api.toggleList(); },
    openLyricsWindow: function () { if (api && api.openLyricsWindow) api.openLyricsWindow(); },
    toggleViz: function () { if (api && api.toggleViz) api.toggleViz(); },
    cycleSkin: function () { if (api && api.cycleSkin) api.cycleSkin(); },
    togglePin: function () { if (api && api.togglePin) api.togglePin(); },
    openSettings: function () { if (api && api.openSettings) api.openSettings(); },
    openFullUi: function () { if (api && api.openFullUi) api.openFullUi(); },
    minimizeWindow: function () { if (api && api.minimizeWindow) api.minimizeWindow(); },
    closeWindow: function () { if (api && api.closeWindow) api.closeWindow(); },
    setMode: function (mode) { if (api && api.setMode) api.setMode(mode); },
    setTheme: function (theme) { if (api && api.setTheme) api.setTheme(theme); },
    setSkin: function (skin) { if (api && api.setSkin) api.setSkin(skin); },
    chooseLibrary: function () { if (api && api.chooseLibrary) api.chooseLibrary(); }
  };

  /* app.js 比本文件先加载：启动视图就是迷你时，它那时还拿不到 XPlayerMiniView，
   * 所以这里补一次自举（init 幂等，重复调用不会重建）。 */
  if (document.documentElement.getAttribute("data-view") === "mini") {
    global.XPlayerMiniView.init();
    global.XPlayerMiniView.show();
  }
})(window);
