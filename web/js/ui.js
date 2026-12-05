/* XPlayer UI 组件层 — 跨页面唯一实现
 *
 * 谁在用：app.js（完整界面）、mini.js（迷你播放器，逐步接入）、后续移动端。
 * 依赖：tokens.css（设计变量）、ui.css（组件样式）、mock.js（XPlayerRepo.hashColorIndex）。
 *
 * 规矩（改之前先读）：
 *   1) 一个组件只有这一份实现；页面里不许再拼同一套 HTML，也不许自己算封面颜色。
 *   2) 只返回 HTML 字符串 / 绑定事件，不碰路由、不碰播放器、不碰业务数据。
 *   3) 事件统一委托：bindCards(root, {open, play})，页面不要再逐个 DOM 绑。
 *   4) 颜色一律来自 tokens.css 的 --cover-grad-* / --cover-accent-*，取色走 hashColorIndex。
 */
(function (global) {
  "use strict";

  function escapeHtml(str) {
    return String(str == null ? "" : str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  /** 与 mock.js 的 hashColorIndex 同口径；repo 不在时退化成 0，绝不随机。 */
  function colorIdx(key) {
    var repo = global.XPlayerRepo;
    if (repo && typeof repo.hashColorIndex === "function") {
      return repo.hashColorIndex(String(key == null ? "" : key));
    }
    return 0;
  }

  /* =======================================================
   * Icon（唯一的图标来源）
   * ======================================================= */
  function icon(name, size) {
    var s = size || 18;
    var paths = {
      play: '<polygon points="6 4 20 12 6 20 6 4" fill="currentColor" stroke="none"></polygon>',
      pause: '<rect x="6" y="4" width="4" height="16" rx="1" fill="currentColor" stroke="none"></rect><rect x="14" y="4" width="4" height="16" rx="1" fill="currentColor" stroke="none"></rect>',
      prev: '<polygon points="19 5 9 12 19 19 19 5" fill="currentColor" stroke="none"></polygon><rect x="4" y="5" width="2.4" height="14" rx="1" fill="currentColor" stroke="none"></rect>',
      next: '<polygon points="5 5 15 12 5 19 5 5" fill="currentColor" stroke="none"></polygon><rect x="17.6" y="5" width="2.4" height="14" rx="1" fill="currentColor" stroke="none"></rect>',
      shuffle: '<path d="M17 3h4v4"></path><path d="M21 3l-7 7"></path><path d="M17 21h4v-4"></path><path d="M21 21l-7-7"></path><path d="M3 3l6 6"></path><path d="M3 21l6-6"></path>',
      repeatAll: '<path d="M17 2l4 4-4 4"></path><path d="M3 11V9a4 4 0 0 1 4-4h14"></path><path d="M7 22l-4-4 4-4"></path><path d="M21 13v2a4 4 0 0 1-4 4H3"></path>',
      repeatOne: '<path d="M17 2l4 4-4 4"></path><path d="M3 11V9a4 4 0 0 1 4-4h14"></path><path d="M7 22l-4-4 4-4"></path><path d="M21 13v2a4 4 0 0 1-4 4H3"></path><text x="12" y="15" font-size="9" fill="currentColor" stroke="none" text-anchor="middle" font-weight="700">1</text>',
      volume: '<polygon points="4 9 8 9 13 5 13 19 8 15 4 15 4 9" fill="currentColor" stroke="none"></polygon><path d="M17 9a4 4 0 0 1 0 6"></path>',
      mute: '<polygon points="4 9 8 9 13 5 13 19 8 15 4 15 4 9" fill="currentColor" stroke="none"></polygon><line x1="16" y1="9" x2="21" y2="15"></line><line x1="21" y1="9" x2="16" y2="15"></line>',
      queue: '<line x1="4" y1="7" x2="20" y2="7"></line><line x1="4" y1="12" x2="20" y2="12"></line><line x1="4" y1="17" x2="14" y2="17"></line>',
      lyrics: '<path d="M4 5h16"></path><path d="M4 10h11"></path><path d="M4 15h16"></path><path d="M4 20h8"></path>',
      more: '<circle cx="5" cy="12" r="1.6" fill="currentColor" stroke="none"></circle><circle cx="12" cy="12" r="1.6" fill="currentColor" stroke="none"></circle><circle cx="19" cy="12" r="1.6" fill="currentColor" stroke="none"></circle>',
      plus: '<line x1="12" y1="5" x2="12" y2="19"></line><line x1="5" y1="12" x2="19" y2="12"></line>',
      close: '<line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line>',
      folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"></path>',
      warn: '<path d="M12 3l9 16H3z"></path><line x1="12" y1="9" x2="12" y2="14"></line><circle cx="12" cy="17" r="0.6" fill="currentColor" stroke="none"></circle>',
      music: '<path d="M9 18V5l12-2v13"></path><circle cx="6" cy="18" r="3"></circle><circle cx="18" cy="16" r="3"></circle>',
      check: '<polyline points="4 12 9 17 20 6"></polyline>',
      grip: '<circle cx="9" cy="6" r="1.4" fill="currentColor" stroke="none"></circle><circle cx="15" cy="6" r="1.4" fill="currentColor" stroke="none"></circle><circle cx="9" cy="12" r="1.4" fill="currentColor" stroke="none"></circle><circle cx="15" cy="12" r="1.4" fill="currentColor" stroke="none"></circle><circle cx="9" cy="18" r="1.4" fill="currentColor" stroke="none"></circle><circle cx="15" cy="18" r="1.4" fill="currentColor" stroke="none"></circle>',
      info: '<circle cx="12" cy="12" r="9"></circle><line x1="12" y1="11" x2="12" y2="16"></line><circle cx="12" cy="8" r="0.7" fill="currentColor" stroke="none"></circle>',
      trash: '<polyline points="4 7 20 7"></polyline><path d="M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"></path><path d="M6 7l1 13a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1l1-13"></path>',
      edit: '<path d="M4 20h4l10-10-4-4L4 16z"></path><line x1="14" y1="6" x2="18" y2="10"></line>',
      heart: '<path d="M12 20s-7-4.35-7-9a4 4 0 0 1 7-2.65A4 4 0 0 1 19 11c0 4.65-7 9-7 9z"></path>',
      plug: '<path d="M9 3v5"></path><path d="M15 3v5"></path><path d="M7 8h10v3a5 5 0 0 1-10 0z"></path><path d="M12 16v5"></path>'
    };
    return (
      '<svg width="' + s + '" height="' + s + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" ' +
      'stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      (paths[name] || "") +
      "</svg>"
    );
  }

  /* =======================================================
   * Cover（封面）—— 别名 coverBox 由页面侧兼容
   *   opts: { key,label,hasArt,url,mosaic,round,small,xs,loading,emptyLabel }
   * ======================================================= */
  function cover(opts) {
    var o = opts || {};
    var sizeClass = o.small ? " is-sm" : o.xs ? " is-xs" : "";
    var round = o.round ? " is-round" : "";
    var key = o.key || o.label || "x";
    var classes = "cover-box cover-g-" + colorIdx(key) + sizeClass + round;

    if (o.loading) {
      return '<div class="' + classes + ' is-loading" aria-hidden="true"></div>';
    }

    if (o.emptyLabel) {
      return '<div class="' + classes + '"><span class="cover-empty-label">' + escapeHtml(o.emptyLabel) + "</span></div>";
    }

    // 在线曲目的真实封面（http 已在 sources.js 里升级成 https；本地旧收藏再兜底一次）
    if (o.url) {
      var imgUrl = String(o.url).replace(/^http:\/\//i, "https://");
      return '<div class="' + classes + ' cover-img-box">' +
        '<img class="cover-img" src="' + escapeHtml(imgUrl) + '" alt="" loading="lazy" onerror="this.remove()">' +
        "</div>";
    }

    if (o.mosaic && o.mosaic.length) {
      var cells = "";
      for (var i = 0; i < 4; i++) {
        var cellKey = o.mosaic[i];
        if (cellKey) {
          cells +=
            '<div class="cover-mosaic-cell cover-g-' + colorIdx(cellKey) + '">' +
            escapeHtml(String(cellKey).charAt(0).toUpperCase()) +
            "</div>";
        } else {
          cells += '<div class="cover-mosaic-cell" style="background: var(--cover-empty-bg)"></div>';
        }
      }
      return '<div class="' + classes + '"><div class="cover-mosaic">' + cells + "</div></div>";
    }

    var initial = escapeHtml(String(o.label || "?").trim().charAt(0).toUpperCase());
    if (o.hasArt) {
      return (
        '<div class="' + classes + '">' +
        '<div class="cover-sleeve">' +
        '<span class="cover-sleeve-bar"></span>' +
        '<span class="cover-sleeve-glyph">' + initial + "</span>" +
        '<span class="cover-sleeve-ring"></span>' +
        "</div></div>"
      );
    }

    // 缺封面：确定性渐变 + 居中首字
    return '<div class="' + classes + '"><span class="cover-initial">' + initial + "</span></div>";
  }

  /* =======================================================
   * Card（卡片）—— 专辑 / 艺术家 / 歌单 / 在线共用一套
   *
   * m = {
   *   kind: "album"|"artist"|"playlist"|"online",   // 决定 shell 与 testid
   *   id,                                            // data-ui-id；无 id 时用 title 兜底
   *   attrs: {"data-album": id}                      // 页面自己的 data-*（只允许 data-*）
   *   titleHtml, subHtml,                            // 已转义（标题可含高亮 span）
   *   cover: {...cover() 入参},
   *   fab: { action, title, aria, attrs } | null,    // 悬浮播放钮
   *   small: Boolean,
   *   online: Boolean                                // 在线卡加 .is-online
   * }
   * ======================================================= */
  var TESTID = {
    album: "album-card",
    artist: "artist-card",
    playlist: "playlist-card",
    online: "online-card"
  };

  function attrString(attrs) {
    if (!attrs) return "";
    var out = "";
    for (var k in attrs) {
      if (!Object.prototype.hasOwnProperty.call(attrs, k)) continue;
      if (!/^data-[a-z0-9-]+$/i.test(k)) continue; // 只允许 data-*，防止注入/误传
      out += " " + k + '="' + escapeHtml(attrs[k]) + '"';
    }
    return out;
  }

  function fabHtml(fab) {
    var attrs = ' data-ui-action="' + escapeHtml(fab.action || "play") + '"' + attrString(fab.attrs);
    return (
      '<button type="button" class="card-play-fab"' +
      ' title="' + escapeHtml(fab.title || "播放") + '"' +
      ' aria-label="' + escapeHtml(fab.aria || fab.title || "播放") + '"' +
      attrs + ">" + icon("play", 14) + "</button>"
    );
  }

  function card(m) {
    var model = m || {};
    var kind = model.kind || "album";
    var isArtist = kind === "artist";
    var shell = isArtist ? "artist-card" : "album-card";
    var classes = shell + (model.small && !isArtist ? " is-sm" : "") + (model.online ? " is-online" : "");
    var attrs =
      ' data-ui-kind="' + escapeHtml(kind) + '"' +
      ' data-ui-id="' + escapeHtml(model.id != null ? model.id : (model.titleHtml || "")) + '"' +
      ' data-testid="' + escapeHtml(TESTID[kind] || shell + "-card") + '"' +
      ' tabindex="0"' +
      attrString(model.attrs);
    var fab = model.fab ? fabHtml(model.fab) : "";
    var art = cover(model.cover || {});
    var title = model.titleHtml || "";
    var sub = model.subHtml || "";

    if (isArtist) {
      return (
        '<div class="' + classes + '"' + attrs + ">" +
        '<div class="artist-avatar">' + art + fab + "</div>" +
        '<div class="artist-card-info">' +
        '<span class="artist-name">' + title + "</span>" +
        '<span class="artist-stats">' + sub + "</span>" +
        "</div></div>"
      );
    }

    return (
      '<div class="' + classes + '"' + attrs + ">" +
      '<div class="album-cover-wrap">' + art + fab + "</div>" +
      '<div class="album-meta">' +
      '<span class="album-title">' + title + "</span>" +
      '<span class="album-artist">' + sub + "</span>" +
      "</div></div>"
    );
  }

  /* =======================================================
   * bindCards（卡片事件委托）—— 一个 root 只绑一次
   *   handlers = { open(cardEl), play(cardEl, actionEl) }
   * ======================================================= */
  function bindCards(root, handlers) {
    if (!root || !handlers) return;
    if (root.dataset && root.dataset.uiCardsBound === "1") return;
    if (root.dataset) root.dataset.uiCardsBound = "1";

    root.addEventListener("click", function (e) {
      var target = e.target;
      if (!target || !target.closest) return;
      var cardEl = target.closest("[data-ui-id]");
      if (!cardEl) return;
      var actionEl = target.closest("[data-ui-action]");
      if (actionEl && actionEl.closest("[data-ui-id]") === cardEl) {
        e.stopPropagation(); // 卡片内按钮：不要再冒泡成「打开卡片」
        if (handlers.play) handlers.play(cardEl, actionEl);
        return;
      }
      if (handlers.open) handlers.open(cardEl);
    });

    root.addEventListener("keydown", function (e) {
      if (e.key !== "Enter") return; // 只接管 Enter，空格留给全局「播放/暂停」快捷键
      var target = e.target;
      if (!target || !target.closest) return;
      if (target.closest("[data-ui-action]")) return; // 焦点在播放钮上时由按钮自己处理
      var cardEl = target.closest("[data-ui-id]");
      if (!cardEl) return;
      e.preventDefault();
      if (handlers.open) handlers.open(cardEl);
    });
  }

  /* =======================================================
   * EmptyState（空 / 错误 / 无结果）—— 完整界面与迷你页共用
   *   cfg: { icon, title, desc, actionId, actionLabel, tone, compact }
   * ======================================================= */
  function emptyState(cfg) {
    var c = cfg || {};
    return (
      '<div class="state-center' + (c.compact ? " is-compact" : "") + '">' +
      '<span class="state-icon' + (c.tone === "danger" ? " is-danger" : "") + '">' +
      icon(c.icon || "music", c.compact ? 20 : 24) +
      "</span>" +
      '<h2 class="state-title">' + escapeHtml(c.title || "") + "</h2>" +
      '<p class="state-desc">' + escapeHtml(c.desc || "") + "</p>" +
      (c.actionId
        ? '<button type="button" class="btn btn-primary js-state-action" id="' + escapeHtml(c.actionId) + '">' +
          escapeHtml(c.actionLabel || "") +
          "</button>"
        : "") +
      "</div>"
    );
  }

  /* =======================================================
   * TrackList / TrackRow（列表行）—— 完整界面所有列表共用
   *   opts: { noAlbum, selected }  // 选中态由页面传进来，组件不读全局状态
   * ======================================================= */
  function formatDuration(ms) {
    if (!ms || ms < 0) return "0:00";
    var total = Math.floor(ms / 1000);
    var m = Math.floor(total / 60);
    var s = total % 60;
    return m + ":" + (s < 10 ? "0" : "") + s;
  }

  /** 试听曲目按 30s 口径显示，别先显示整曲时长。 */
  function trackDisplayDuration(track) {
    if (!track) return 0;
    if (track.previewOnly) return Math.min(track.durationMs || 30000, 30000);
    return track.durationMs || 0;
  }

  function isLossless(fmt) {
    return fmt === "FLAC" || fmt === "ALAC" || fmt === "WAV";
  }

  /** 来源 / 试听 / 入库徽标（本地与 demo 不标）。 */
  function trackSourceBadge(track) {
    if (!track) return "";
    var out = "";
    if (track.previewOnly) out += '<span class="src-badge is-preview">试听</span>';
    if (track.saved) {
      out += '<span class="src-badge is-saved">' + (track.offline ? "已下载" : "仅收藏") + "</span>";
    } else if (track.source && track.source !== "local" && track.source !== "demo") {
      out += '<span class="src-badge">' + escapeHtml(track.sourceName || "在线") + "</span>";
    }
    return out;
  }

  function trackRow(track, index, opts) {
    var o = opts || {};
    var cls = "track-row";
    if (o.noAlbum) cls += " no-album";
    if (track.missing) cls += " is-missing";
    if (o.selected) cls += " is-selected";

    var numCell = '<span class="tr-num">' + (index + 1) + "</span>";

    var main =
      '<span class="tr-main">' +
      '<span class="tr-title js-play-row" data-id="' + escapeHtml(track.id) + '">' + escapeHtml(track.title) + "</span>" +
      '<span class="tr-sub">' +
      '<span class="tr-artist js-artist-link" data-artist="' + escapeHtml(track.artistId) + '">' + escapeHtml(track.artist) + "</span>" +
      trackSourceBadge(track) +
      "</span>" +
      "</span>";

    var albumCell = o.noAlbum
      ? ""
      : '<span class="tr-album js-album-link" data-album="' + escapeHtml(track.albumId) + '">' + escapeHtml(track.album) + "</span>";

    var dur = '<span class="tr-dur tabular-nums">' + formatDuration(trackDisplayDuration(track)) + "</span>";

    var fmt =
      '<span class="tr-fmt">' +
      (track.missing
        ? '<span class="missing-badge">' + icon("warn", 14) + "文件丢失</span>"
        : '<span class="fmt-badge' + (isLossless(track.format) ? " is-lossless" : "") + '">' + escapeHtml(track.format) + "</span>") +
      "</span>";

    var actions =
      '<span class="tr-actions">' +
      '<button type="button" class="icon-btn icon-btn-sm js-row-play" data-id="' + escapeHtml(track.id) + '" title="播放" aria-label="播放 ' + escapeHtml(track.title) + '"' + (track.missing ? " disabled" : "") + ">" + icon("play", 14) + "</button>" +
      '<button type="button" class="icon-btn icon-btn-sm js-row-more" data-id="' + escapeHtml(track.id) + '" title="更多操作" aria-label="更多操作">' + icon("more", 16) + "</button>" +
      "</span>";

    return '<div class="' + cls + '" data-id="' + escapeHtml(track.id) + '" data-testid="track-row">' + numCell + main + albumCell + dur + fmt + actions + "</div>";
  }

  global.XPlayerUI = {
    escape: escapeHtml,
    icon: icon,
    cover: cover,
    card: card,
    emptyState: emptyState,
    trackRow: trackRow,
    formatDuration: formatDuration,
    trackDisplayDuration: trackDisplayDuration,
    trackSourceBadge: trackSourceBadge,
    isLossless: isLossless,
    bindCards: bindCards
  };
})(window);
