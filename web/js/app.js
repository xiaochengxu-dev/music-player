/* XPlayer Main App — views, virtual scroll, playbar, menus, dialogs, shortcuts.
 * Talks to data ONLY via window.XPlayerRepo / window.XPlayerPlayer (§14 boundary).
 */
(function () {
  "use strict";

  var repo = window.XPlayerRepo;
  var player = window.XPlayerPlayer;

  /* =======================================================
   * Utilities
   * ======================================================= */
  function $(sel, root) {
    return (root || document).querySelector(sel);
  }

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  function svgIcon(name, size) {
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
      edit: '<path d="M4 20h4l10-10-4-4L4 16z"></path><line x1="14" y1="6" x2="18" y2="10"></line>'
    };
    return (
      '<svg width="' + s + '" height="' + s + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" ' +
      'stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      (paths[name] || "") +
      "</svg>"
    );
  }

  function formatDuration(ms) {
    if (!ms || ms < 0) return "0:00";
    var total = Math.floor(ms / 1000);
    var m = Math.floor(total / 60);
    var s = total % 60;
    return m + ":" + (s < 10 ? "0" : "") + s;
  }

  function formatLongDuration(ms) {
    if (!ms || ms < 0) return "0 分钟";
    var mins = Math.round(ms / 60000);
    if (mins < 60) return mins + " 分钟";
    var h = Math.floor(mins / 60);
    return h + " 小时 " + (mins % 60) + " 分";
  }

  function formatCount(n) {
    return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  }

  function escapeHtml(str) {
    return String(str == null ? "" : str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function colorIdx(key) {
    return repo.hashColorIndex(key);
  }

  function escapeReg(str) {
    return String(str).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }

  /* =======================================================
   * CoverImage Component (deterministic 6-gradient, CSS-only)
   * ======================================================= */
  function coverBox(opts) {
    var o = opts || {};
    var sizeClass = o.small ? " is-sm" : o.xs ? " is-xs" : "";
    var round = o.round ? " is-round" : "";
    var key = o.key || o.label || "x";
    var g = colorIdx(key);
    var classes = "cover-box cover-g-" + g + sizeClass + round;
    if (o.loading) classes += " is-loading";

    if (o.loading) {
      return '<div class="' + classes + '" aria-hidden="true"></div>';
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
          cells += '<div class="cover-mosaic-cell" style="background: var(--bg-elev-2)"></div>';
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

    // Missing cover: deterministic gradient + centered initial
    return '<div class="' + classes + '"><span class="cover-initial">' + initial + "</span></div>";
  }

  /* =======================================================
   * Toast
   * ======================================================= */
  var toastStack = $("#toast-stack");

  function toast(message, opts) {
    var o = opts || {};
    var node = el("div", "toast" + (o.type ? " is-" + o.type : ""));
    node.appendChild(el("span", "toast-msg", message));
    if (o.actionLabel && typeof o.onAction === "function") {
      var btn = el("button", "btn btn-sm btn-ghost", o.actionLabel);
      btn.type = "button";
      btn.addEventListener("click", function () {
        o.onAction();
        dismiss();
      });
      node.appendChild(btn);
    }
    var timer = setTimeout(dismiss, o.duration || 3200);

    function dismiss() {
      clearTimeout(timer);
      if (node.parentNode) node.parentNode.removeChild(node);
    }

    toastStack.appendChild(node);
  }

  /* =======================================================
   * Context / Dropdown Menu (keyboard accessible)
   * ======================================================= */
  var menuEl = $("#context-menu");
  var menuState = { items: [], focusIdx: -1, onClose: null };

  function closeMenu() {
    menuEl.classList.remove("is-open");
    menuEl.setAttribute("aria-hidden", "true");
    menuEl.innerHTML = "";
    menuState.items = [];
    menuState.focusIdx = -1;
    if (typeof menuState.onClose === "function") {
      var cb = menuState.onClose;
      menuState.onClose = null;
      cb();
    }
  }

  function openMenu(items, x, y, onClose) {
    menuEl.innerHTML = "";
    menuState.items = [];
    menuState.focusIdx = -1;
    menuState.onClose = onClose || null;

    items.forEach(function (item) {
      if (item.separator) {
        menuEl.appendChild(el("div", "menu-sep"));
        return;
      }
      if (item.sublabel) {
        menuEl.appendChild(el("div", "menu-sublabel", item.sublabel));
        return;
      }
      var btn = el("button", "menu-item" + (item.danger ? " is-danger" : "") + (item.active ? " is-active" : ""));
      btn.type = "button";
      btn.setAttribute("role", "menuitem");
      btn.disabled = Boolean(item.disabled);
      btn.innerHTML =
        "<span>" + escapeHtml(item.label) + "</span>" +
        (item.hint ? '<span class="nav-count">' + escapeHtml(item.hint) + "</span>" : "") +
        (item.active ? '<span class="nav-icon">' + svgIcon("check", 14) + "</span>" : "");
      btn.addEventListener("click", function (e) {
        e.stopPropagation();
        var handler = item.onSelect;
        closeMenu();
        if (typeof handler === "function") handler();
      });
      btn.addEventListener("mouseenter", function () {
        menuState.focusIdx = menuState.items.indexOf(btn);
        updateMenuFocus();
      });
      menuState.items.push(btn);
      menuEl.appendChild(btn);
    });

    menuEl.classList.add("is-open");
    menuEl.setAttribute("aria-hidden", "false");

    var rect = menuEl.getBoundingClientRect();
    var vw = window.innerWidth;
    var vh = window.innerHeight;
    var left = Math.min(x, vw - rect.width - 8);
    var top = Math.min(y, vh - rect.height - 8);
    menuEl.style.left = Math.max(8, left) + "px";
    menuEl.style.top = Math.max(8, top) + "px";
  }

  function updateMenuFocus() {
    menuState.items.forEach(function (btn, i) {
      btn.classList.toggle("is-focused", i === menuState.focusIdx);
    });
  }

  function moveMenuFocus(delta) {
    if (!menuState.items.length) return;
    var n = menuState.items.length;
    var idx = menuState.focusIdx;
    for (var step = 0; step < n; step++) {
      idx = (idx + delta + n) % n;
      if (!menuState.items[idx].disabled) {
        menuState.focusIdx = idx;
        updateMenuFocus();
        menuState.items[idx].focus();
        return;
      }
    }
  }

  document.addEventListener("click", function (e) {
    if (menuEl.classList.contains("is-open") && !menuEl.contains(e.target)) closeMenu();
  });

  document.addEventListener("contextmenu", function (e) {
    if (menuEl.classList.contains("is-open") && !menuEl.contains(e.target)) closeMenu();
  });

  document.addEventListener("keydown", function (e) {
    if (!menuEl.classList.contains("is-open")) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      moveMenuFocus(1);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      moveMenuFocus(-1);
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (menuState.items[menuState.focusIdx]) menuState.items[menuState.focusIdx].click();
    } else if (e.key === "Escape") {
      e.preventDefault();
      closeMenu();
    }
  });

  /* =======================================================
   * Dialog Modal
   * ======================================================= */
  var dialogBackdrop = $("#dialog-backdrop");
  var dialogBox = $("#dialog-box");
  var dialogOnClose = null;

  function closeDialog() {
    dialogBackdrop.classList.remove("is-open");
    dialogBackdrop.setAttribute("aria-hidden", "true");
    dialogBox.innerHTML = "";
    if (typeof dialogOnClose === "function") {
      var cb = dialogOnClose;
      dialogOnClose = null;
      cb();
    }
  }

  function openDialog(cfg) {
    closeDialog();
    dialogBox.className = "dialog-box" + (cfg.wide ? " is-lg" : "");
    dialogBox.innerHTML = "";

    var head = el("div", "dialog-head");
    head.appendChild(el("h2", "dialog-title", cfg.title || ""));
    var closeBtn = el("button", "icon-btn icon-btn-sm");
    closeBtn.type = "button";
    closeBtn.setAttribute("aria-label", "关闭");
    closeBtn.innerHTML = svgIcon("close", 15);
    closeBtn.addEventListener("click", closeDialog);
    head.appendChild(closeBtn);
    dialogBox.appendChild(head);

    var body = el("div", "dialog-body");
    if (typeof cfg.renderBody === "function") {
      cfg.renderBody(body, closeDialog);
    } else if (cfg.bodyHtml) {
      body.innerHTML = cfg.bodyHtml;
    } else if (cfg.message) {
      body.appendChild(el("p", "state-desc", cfg.message));
    }
    dialogBox.appendChild(body);

    var foot = el("div", "dialog-foot");
    (cfg.actions || []).forEach(function (act) {
      var btn = el("button", "btn " + (act.variant === "danger" ? "btn-danger" : act.variant === "primary" ? "btn-primary" : ""), act.label);
      btn.type = "button";
      btn.addEventListener("click", function () {
        var handler = act.onClick;
        if (typeof handler === "function") {
          var keep = handler(closeDialog);
          if (keep === true) return;
        }
        closeDialog();
      });
      foot.appendChild(btn);
    });
    dialogBox.appendChild(foot);

    dialogBackdrop.classList.add("is-open");
    dialogBackdrop.setAttribute("aria-hidden", "false");
    var firstInput = dialogBox.querySelector("input, button.btn-primary, button.btn-danger");
    if (firstInput) firstInput.focus();
  }

  dialogBackdrop.addEventListener("mousedown", function (e) {
    if (e.target === dialogBackdrop) closeDialog();
  });

  function confirmDialog(cfg) {
    openDialog({
      title: cfg.title,
      message: cfg.message,
      actions: [
        { label: cfg.cancelLabel || "取消", onClick: cfg.onCancel },
        {
          label: cfg.confirmLabel || "确定",
          variant: cfg.danger ? "danger" : "primary",
          onClick: cfg.onConfirm
        }
      ]
    });
  }

  /* =======================================================
   * Global App State
   * ======================================================= */
  var app = {
    route: { name: "songs", params: {} },
    sorting: { key: "default", dir: "asc" },
    density: "comfortable",
    selectedTrackIds: [],
    anchorIndex: -1,
    scanActive: false,
    scanProgress: 24,
    miniOverlayOpen: false,
    queueOpen: false,
    preferences: {
      gapless: true,
      normalize: false,
      fade: true,
      desktopLyric: true,
      overlayFontSize: 36,
      overlayStyle: "two-line",
      density: "comfortable",
      theme: "dark"
    },
    searchQuery: ""
  };

  var LOCKED_TRACK_ID = "t_0005"; // Missing file sample used for error-state verification

  /* =======================================================
   * Virtual List Core (fixed row height, viewport +/- overscan)
   * ======================================================= */
  function createVirtualList(config) {
    var viewport = config.viewport;
    var spacer = el("div", "vlist-spacer");
    var win = el("div", "vlist-window");
    spacer.appendChild(win);
    viewport.innerHTML = "";
    viewport.appendChild(spacer);

    var itemH = config.rowHeight;
    var overscan = 10;
    var items = [];
    var renderRow = config.renderRow;
    var lastStart = -1;
    var lastEnd = -1;
    var rowNodes = [];

    function measure() {
      return viewport.clientHeight || 480;
    }

    function render(force) {
      var scrollTop = viewport.scrollTop;
      var total = items.length;
      spacer.style.height = total * itemH + "px";

      var start = Math.max(0, Math.floor(scrollTop / itemH) - overscan);
      var visible = Math.ceil(measure() / itemH) + overscan * 2;
      var end = Math.min(total, start + visible);

      if (!force && start === lastStart && end === lastEnd) return;
      lastStart = start;
      lastEnd = end;

      win.style.transform = "translateY(" + start * itemH + "px)";
      var frag = document.createDocumentFragment();
      rowNodes.length = 0;
      for (var i = start; i < end; i++) {
        var node = renderRow(items[i], i);
        node.style.height = itemH + "px";
        node.dataset.index = String(i);
        rowNodes.push(node);
        frag.appendChild(node);
      }
      win.innerHTML = "";
      win.appendChild(frag);
    }

    var rafPending = false;
    viewport.addEventListener(
      "scroll",
      function () {
        if (rafPending) return;
        rafPending = true;
        requestAnimationFrame(function () {
          rafPending = false;
          render(false);
        });
      },
      { passive: true }
    );

    window.addEventListener("resize", function () {
      render(true);
    });

    return {
      setItems: function (next, opts) {
        items = next || [];
        lastStart = -1;
        lastEnd = -1;
        if (opts && opts.resetScroll) viewport.scrollTop = 0;
        render(true);
      },
      refresh: function () {
        render(true);
      },
      getItems: function () {
        return items;
      },
      scrollToIndex: function (idx) {
        viewport.scrollTop = Math.max(0, idx * itemH - viewport.clientHeight / 2 + itemH / 2);
        render(true);
      },
      destroy: function () {
        viewport.innerHTML = "";
      }
    };
  }

  function skeletonTrackRows(count) {
    var html = "";
    for (var i = 0; i < count; i++) {
      html +=
        '<div class="skeleton-track-row">' +
        '<span class="skeleton-line" style="width:24px"></span>' +
        '<span class="skeleton-line" style="width:58%"></span>' +
        '<span class="skeleton-line" style="width:44%"></span>' +
        '<span class="skeleton-line" style="width:38px;justify-self:end"></span>' +
        '<span class="skeleton-line" style="width:52px;justify-self:end"></span>' +
        "</div>";
    }
    return html;
  }

  function emptyState(cfg) {
    return (
      '<div class="state-center">' +
      '<span class="state-icon' + (cfg.tone === "danger" ? " is-danger" : "") + '">' + svgIcon(cfg.icon || "music", 24) + "</span>" +
      '<h2 class="state-title">' + escapeHtml(cfg.title) + "</h2>" +
      '<p class="state-desc">' + escapeHtml(cfg.desc || "") + "</p>" +
      (cfg.actionId ? '<button type="button" class="btn btn-primary js-state-action" id="' + cfg.actionId + '">' + escapeHtml(cfg.actionLabel) + "</button>" : "") +
      "</div>"
    );
  }

  /* =======================================================
   * Track Row Rendering
   * ======================================================= */
  function trackDisplayDuration(track) {
    if (!track) return 0;
    if (track.previewOnly) return Math.min(track.durationMs || 30000, 30000);
    return track.durationMs || 0;
  }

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

  function trackRowHtml(track, index, opts) {
    var o = opts || {};
    var cls = "track-row";
    if (o.noAlbum) cls += " no-album";
    if (track.missing) cls += " is-missing";
    if (app.selectedTrackIds.indexOf(track.id) !== -1) cls += " is-selected";

    var numCell =
      '<span class="tr-num">' +
      (index + 1) +
      "</span>";

    var main =
      '<span class="tr-main">' +
      '<span class="tr-title js-play-row" data-id="' + track.id + '">' + escapeHtml(track.title) + "</span>" +
      '<span class="tr-sub">' +
      '<span class="tr-artist js-artist-link" data-artist="' + track.artistId + '">' + escapeHtml(track.artist) + "</span>" +
      trackSourceBadge(track) +
      "</span>" +
      "</span>";

    var albumCell = o.noAlbum
      ? ""
      : '<span class="tr-album js-album-link" data-album="' + track.albumId + '">' + escapeHtml(track.album) + "</span>";

    var dur =
      '<span class="tr-dur tabular-nums">' + formatDuration(trackDisplayDuration(track)) + "</span>";

    var fmt =
      '<span class="tr-fmt">' +
      (track.missing
        ? '<span class="missing-badge">' + svgIcon("warn", 14) + "文件丢失</span>"
        : '<span class="fmt-badge' + (isLossless(track.format) ? " is-lossless" : "") + '">' + escapeHtml(track.format) + "</span>") +
      "</span>";

    var actions =
      '<span class="tr-actions">' +
      '<button type="button" class="icon-btn icon-btn-sm js-row-play" data-id="' + track.id + '" title="播放" aria-label="播放 ' + escapeHtml(track.title) + '"' + (track.missing ? " disabled" : "") + ">" + svgIcon("play", 14) + "</button>" +
      '<button type="button" class="icon-btn icon-btn-sm js-row-more" data-id="' + track.id + '" title="更多操作" aria-label="更多操作">' + svgIcon("more", 16) + "</button>" +
      "</span>";

    return '<div class="' + cls + '" data-id="' + track.id + '" data-testid="track-row">' + numCell + main + albumCell + dur + fmt + actions + "</div>";
  }

  function isLossless(fmt) {
    return fmt === "FLAC" || fmt === "ALAC" || fmt === "WAV";
  }

  /* Plays the given index within the current visible list as a new queue */
  function playFromList(list, index) {
    var track = list[index];
    if (!track) return;
    if (track.missing) {
      toast("这个文件的源文件找不到了，无法播放。", { type: "warn" });
      return;
    }
    var queue = list.filter(function (t) { return !t.missing; }).map(function (t) { return t.id; });
    player.playTrack(track.id, queue);
  }

  function bindTrackListInteractions(host, getList, opts) {
    opts = opts || {};
    host.addEventListener("dblclick", function (e) {
      var row = e.target.closest(".track-row");
      if (!row) return;
      var list = getList();
      var idx = Number(row.dataset.index);
      if (list[idx]) playFromList(list, idx);
    });

    host.addEventListener("click", function (e) {
      var target = e.target;
      var playBtn = target.closest(".js-play-row, .js-row-play");
      if (playBtn) {
        var list = getList();
        var row = playBtn.closest(".track-row");
        var idx = Number(row.dataset.index);
        playFromList(list, idx);
        return;
      }
      var artistLink = target.closest(".js-artist-link");
      if (artistLink) {
        navigate("artist", { id: artistLink.dataset.artist });
        return;
      }
      var albumLink = target.closest(".js-album-link");
      if (albumLink) {
        navigate("album", { id: albumLink.dataset.album });
        return;
      }
      var moreBtn = target.closest(".js-row-more");
      if (moreBtn) {
        // Stop here so the document-level outside-click handler does not
        // immediately close the menu we are about to open.
        e.stopPropagation();
        var rect = moreBtn.getBoundingClientRect();
        openTrackMenu(moreBtn.dataset.id, rect.right, rect.bottom, opts);
        return;
      }
      var row = target.closest(".track-row");
      if (row) {
        var list2 = getList();
        var i2 = Number(row.dataset.index);
        selectRow(list2, i2, e.ctrlKey || e.metaKey, e.shiftKey, host);
      }
    });

    host.addEventListener("contextmenu", function (e) {
      var row = e.target.closest(".track-row");
      if (!row) return;
      e.preventDefault();
      e.stopPropagation();
      var list = getList();
      var idx = Number(row.dataset.index);
      var id = list[idx] && list[idx].id;
      if (id && app.selectedTrackIds.indexOf(id) === -1) {
        app.selectedTrackIds = [id];
        app.anchorIndex = idx;
        refreshRows();
      }
      openTrackMenu(id, e.clientX, e.clientY, opts);
    });
  }

  function selectRow(list, idx, additive, range, host) {
    var track = list[idx];
    if (!track) return;
    if (range && app.anchorIndex >= 0) {
      var lo = Math.min(app.anchorIndex, idx);
      var hi = Math.max(app.anchorIndex, idx);
      var ids = [];
      for (var i = lo; i <= hi; i++) if (list[i]) ids.push(list[i].id);
      app.selectedTrackIds = additive ? app.selectedTrackIds.concat(ids) : ids;
    } else if (additive) {
      var at = app.selectedTrackIds.indexOf(track.id);
      if (at === -1) app.selectedTrackIds.push(track.id);
      else app.selectedTrackIds.splice(at, 1);
      app.anchorIndex = idx;
    } else {
      app.selectedTrackIds = [track.id];
      app.anchorIndex = idx;
    }
    refreshRows();
  }

  var activeRefresh = null;
  function refreshRows() {
    if (typeof activeRefresh === "function") activeRefresh();
  }

  /* =======================================================
   * Track Context Menu
   * ======================================================= */
  function openTrackMenu(trackId, x, y, opts) {
    opts = opts || {};
    var track = repo.getTrack(trackId);
    if (!track) return;
    var playlists = repo.getPlaylists();
    var selected = (app.selectedTrackIds.length > 1 && app.selectedTrackIds.indexOf(trackId) !== -1)
      ? app.selectedTrackIds.slice()
      : [trackId];
    var selectedTracks = selected.map(function (id) { return repo.getTrack(id); }).filter(Boolean);
    var many = selectedTracks.length > 1;
    var items = [];

    if (many) {
      items.push({
        label: "播放选中的 " + selectedTracks.length + " 首",
        onSelect: function () { playFromList(selectedTracks, 0); }
      });
      items.push({
        label: "加入队列（" + selectedTracks.length + " 首）",
        onSelect: function () {
          var n = player.appendQueue(selectedTracks.map(function (t) { return t.id; }));
          toast(n ? "已加入 " + n + " 首到队列" : "这些曲目都已在队列里", { type: n ? "success" : "warn" });
        }
      });
      items.push({ separator: true });
      items.push({ sublabel: "把选中的歌加入歌单" });
      playlists.forEach(function (pl) {
        items.push({
          label: pl.name,
          hint: String(pl.trackIds.length),
          onSelect: function () {
            selectedTracks.forEach(function (t) { repo.addTrackToPlaylist(pl.id, t.id); });
            renderSidebar();
            toast('已把 ' + selectedTracks.length + " 首加入「" + pl.name + "」", { type: "success" });
          }
        });
      });
      items.push({
        label: "新建歌单…",
        onSelect: function () { promptCreatePlaylist(selectedTracks.map(function (t) { return t.id; })); }
      });
      if (selectedTracks.some(function (t) { return t.saved; })) {
        items.push({ separator: true });
        items.push({
          label: "从我的曲库移除选中的 " + selectedTracks.filter(function (t) { return t.saved; }).length + " 首",
          danger: true,
          onSelect: function () { removeSavedTracks(selectedTracks.filter(function (t) { return t.saved; })); }
        });
      }
      openMenu(items, x, y);
      return;
    }

    items.push({ label: "播放", onSelect: function () { playFromList([track], 0); } });
    items.push({ label: "下一首播放", onSelect: function () {
        if (player.playNextInQueue(trackId)) toast("已加入下一首播放", { type: "success" });
      }, disabled: track.missing });
    items.push({ label: "添加到队列末尾", onSelect: function () {
        var n = player.appendQueue([trackId]);
        if (n) toast("已添加到播放队列", { type: "success" });
      }, disabled: track.missing });
    items.push({ separator: true });
    items.push({ sublabel: "添加到歌单" });
    playlists.forEach(function (pl) {
      items.push({
        label: pl.name,
        hint: String(pl.trackIds.length),
        onSelect: function () {
          repo.addTrackToPlaylist(pl.id, trackId);
          renderSidebar();
          toast('已添加到「' + pl.name + "」", { type: "success" });
        }
      });
    });
    items.push({
      label: "新建歌单…",
      onSelect: function () { promptCreatePlaylist(trackId); }
    });

    if (opts.playlistId) {
      items.push({ separator: true });
      items.push({
        label: "从歌单移除",
        danger: true,
        onSelect: function () { removeTrackFromPlaylist(opts.playlistId, trackId); }
      });
    }
    if (track.saved) {
      items.push({ separator: true });
      if (!track.offline && window.XPlayerCache && window.XPlayerCache.available && window.XPlayerCache.available()) {
        items.push({
          label: "下载到本地",
          onSelect: function () { downloadSavedTrack(track); }
        });
      }
      items.push({
        label: track.offline ? "从我的曲库移除（删本地副本）" : "从我的曲库移除",
        danger: true,
        onSelect: function () { removeSavedTrack(track); }
      });
    }
    if (track.source && track.source !== "local" && track.source !== "demo") {
      items.push({
        label: "换源播放",
        onSelect: function () { switchSourcePlay(track); }
      });
    }
    items.push({ separator: true });
    items.push({
      label: "属性",
      onSelect: function () { showTrackProperties(track); }
    });
    openMenu(items, x, y);
  }

  function removeTrackFromPlaylist(playlistId, trackId) {
    var pl = repo.getPlaylist(playlistId);
    if (!pl) return;
    var idx = pl.trackIds.indexOf(trackId);
    if (idx < 0) {
      toast("这首不在歌单里", { type: "warn" });
      return;
    }
    repo.removeTrackFromPlaylist(playlistId, idx);
    toast("已从歌单移除", {
      type: "success",
      actionLabel: "撤销",
      onAction: function () {
        repo.insertTrackInPlaylist(playlistId, idx, trackId);
        renderPlaylistDetail(playlistId);
      }
    });
    renderPlaylistDetail(playlistId);
  }

  function removeSavedTracks(list) {
    var L = window.XPlayerLibrary;
    if (!L || !list.length) return;
    confirmDialog({
      title: "从我的曲库移除",
      message: "将从曲库移除 " + list.length + " 首在线曲目（相关歌单里也会摘掉）；已下载的本地副本会一起删除。",
      confirmLabel: "移除",
      danger: true,
      onConfirm: function () {
        var removed = [];
        list.forEach(function (t) {
          var one = L.removeSavedTrack(t.id);
          if (one) removed.push(one);
        });
        toast("已移出曲库 " + removed.length + " 首", {
          type: "success",
          actionLabel: "撤销",
          onAction: function () {
            removed.forEach(function (t) {
              L.saveTrack(Object.assign({}, t, { offline: false, fileSize: 0 }));
            });
            refreshAfterLibraryChange();
          }
        });
        refreshAfterLibraryChange();
      }
    });
  }

  function showTrackProperties(track) {
    var rows = [
      ["标题", track.title],
      ["艺术家", track.artist],
      ["专辑", track.album],
      ["专辑艺术家", track.albumArtist],
      ["音轨", "Disc " + track.discNo + " · Track " + track.trackNo],
      ["年份", String(track.year)],
      ["时长", formatDuration(track.durationMs)],
      ["格式", track.format + (track.bitrate ? " · " + track.bitrate + " kbps" : "") + (track.sampleRate ? " · " + track.sampleRate + " Hz" : "")],
      ["来源", track.source && track.source !== "local" && track.source !== "demo"
        ? (sourceNameOf(track.source) || track.source) + (track.saved ? " · 已入库" : " · 在线")
        : "本地文件"],
      ["本地副本", track.saved
        ? (track.offline ? "已下载" + (track.fileSize ? " · " + formatBytes(track.fileSize) : "") : "未下载（联网播放）")
        : "—"],
      ["路径", track.path]
    ];
    openDialog({
      title: "属性 — " + track.title,
      bodyHtml:
        '<div class="prop-grid">' +
        rows
          .map(function (r) {
            return '<span class="prop-key">' + escapeHtml(r[0]) + '</span><span class="prop-val' + (r[0] === "路径" ? " is-mono" : "") + '">' + escapeHtml(r[1]) + "</span>";
          })
          .join("") +
        "</div>",
      actions: [
        { label: "在资源管理器中显示", onClick: function () { toast("引擎接入后可用", { type: "warn" }); } },
        { label: "关闭", variant: "primary" }
      ]
    });
  }

  function promptCreatePlaylist(initialTrackId) {
    openDialog({
      title: "新建歌单",
      renderBody: function (body) {
        var field = el("label", "field-label");
        field.appendChild(document.createTextNode("歌单名称"));
        var input = el("input", "text-input");
        input.type = "text";
        input.placeholder = "例如：深夜循环";
        field.appendChild(input);
        body.appendChild(field);
        setTimeout(function () { input.focus(); }, 30);
      },
      actions: [
        { label: "取消" },
        {
          label: "创建",
          variant: "primary",
          onClick: function () {
            var input = dialogBox.querySelector(".text-input");
            var pl = repo.createPlaylist(input.value);
            if (!pl) {
              toast("歌单名称不能为空", { type: "error" });
              return true;
            }
            var ids = Array.isArray(initialTrackId) ? initialTrackId : (initialTrackId ? [initialTrackId] : []);
            ids.forEach(function (id) { repo.addTrackToPlaylist(pl.id, id); });
            toast("已创建歌单「" + pl.name + "」" + (ids.length ? "（" + ids.length + " 首）" : ""), { type: "success" });
            renderSidebar();
            renderCurrentView();
          }
        }
      ]
    });
  }

  /* =======================================================
   * Route Parsing & Navigation
   * ======================================================= */
  function parseHash() {
    var raw = window.location.hash.replace(/^#\/?/, "");
    var qIdx = raw.indexOf("?");
    var pathPart = qIdx === -1 ? raw : raw.slice(0, qIdx);
    var queryPart = qIdx === -1 ? "" : raw.slice(qIdx + 1);
    var segs = pathPart.split("/").filter(Boolean);
    var name = segs[0] || "songs";
    var params = {};
    if (segs[1]) params.id = segs[1];
    if (queryPart) {
      queryPart.split("&").forEach(function (kv) {
        var p = kv.split("=");
        params[decodeURIComponent(p[0])] = decodeURIComponent(p[1] || "");
      });
    }
    return { name: name, params: params };
  }

  var navHistory = [];
  var navPointer = -1;

  function navigate(name, params, opts) {
    var hash = "#/" + name;
    var qs = [];
    if (params && params.id) hash += "/" + params.id;
    if (params && typeof params.q === "string") qs.push("q=" + encodeURIComponent(params.q));
    if (params && params.type) qs.push("type=" + encodeURIComponent(params.type));
    if (params && params.kind) qs.push("kind=" + encodeURIComponent(params.kind));
    if (params && params.query && typeof params.query === "string") qs.push(params.query);
    if (qs.length) hash += "?" + qs.join("&");
    if (!opts || !opts.replaceState) {
      navHistory = navHistory.slice(0, navPointer + 1);
      navHistory.push(hash);
      navPointer = navHistory.length - 1;
    }
    if (window.location.hash === hash) {
      renderCurrentView();
    } else {
      window.location.hash = hash;
    }
  }

  window.addEventListener("hashchange", function () {
    var h = window.location.hash;
    var existing = navHistory.indexOf(h);
    if (existing !== -1) {
      navPointer = existing;
    } else {
      navHistory = navHistory.slice(0, navPointer + 1);
      navHistory.push(h);
      navPointer = navHistory.length - 1;
    }
    app.route = parseHash();
    renderCurrentView();
  });

  /* =======================================================
   * Sidebar
   * ======================================================= */
  function renderSidebar() {
    var nav = $("#sidebar-nav");
    var footer = $("#sidebar-footer");
    var counts = repo.getTracks().length;
    var albums = repo.getAlbums().length;
    var artists = repo.getArtists().length;
    var playlists = repo.getPlaylists();
    var r = app.route;

    function item(name, label, icon, params, count) {
      var active = r.name === name || (name === "albums" && r.name === "album") ||
        (name === "artists" && r.name === "artist") || (name === "playlists" && r.name === "playlist");
      return (
        '<a href="#/' + name + (params && params.id ? "/" + params.id : "") + '" class="nav-item' + (active ? " is-active" : "") + '" data-nav="' + name + '">' +
        '<span class="nav-icon">' + svgIcon(icon, 18) + "</span>" +
        '<span class="nav-label">' + escapeHtml(label) + "</span>" +
        (count != null ? '<span class="nav-count">' + formatCount(count) + "</span>" : "") +
        "</a>"
      );
    }

    nav.innerHTML =
      '<div class="nav-group">' +
      item("now", "现在播放", "music", null, null) +
      "</div>" +
      '<div class="nav-group">' +
      '<div class="nav-group-head"><span>曲库</span></div>' +
      item("songs", "全部歌曲", "music", null, counts) +
      item("albums", "专辑", "folder", null, albums) +
      item("artists", "艺术家", "music", null, artists) +
      "</div>" +
      (function () {
        try {
          if (!window.XPlayerSources || !window.XPlayerSources.browseAvailable()) return "";
        } catch (e) { return ""; }
        return '<div class="nav-group">' +
          '<div class="nav-group-head"><span>在线</span></div>' +
          item("online", "在线曲库", "folder", null, null) +
          "</div>";
      })() +      '<div class="nav-group">' +
      '<div class="nav-group-head"><span>歌单</span></div>' +
      playlists
        .map(function (pl) {
          return (
            '<a href="#/playlist/' + pl.id + '" class="nav-item' + (r.name === "playlist" && r.params.id === pl.id ? " is-active" : "") + '">' +
            '<span class="nav-icon">' + svgIcon("queue", 18) + "</span>" +
            '<span class="nav-label">' + escapeHtml(pl.name) + "</span>" +
            '<span class="nav-count">' + pl.trackIds.filter(function (id) { return !!repo.getTrack(id); }).length + "</span>" +
            "</a>"
          );
        })
        .join("") +
      "</div>";

    footer.innerHTML =
      '<a href="#/settings" class="nav-item' + (r.name === "settings" ? " is-active" : "") + '">' +
      '<span class="nav-icon">' + svgIcon("info", 18) + "</span>" +
      '<span class="nav-label">设置</span>' +
      "</a>";

    nav.querySelectorAll(".nav-item, .sidebar-footer .nav-item").forEach(function (node) {
      node.addEventListener("click", function () {
        if ($("#sidebar").classList.contains("is-collapsed") && window.innerWidth < 1280) {
          // keep collapsed; navigation still works
        }
      });
    });
  }

  $("#btn-toggle-sidebar").addEventListener("click", function () {
    $("#sidebar").classList.toggle("is-collapsed");
  });

  $("#btn-nav-back").addEventListener("click", function () {
    if (navPointer > 0) {
      navPointer -= 1;
      window.location.hash = navHistory[navPointer];
    }
  });

  $("#btn-nav-forward").addEventListener("click", function () {
    if (navPointer < navHistory.length - 1) {
      navPointer += 1;
      window.location.hash = navHistory[navPointer];
    }
  });

  /* =======================================================
   * TopBar
   * ======================================================= */
  var searchInput = $("#search-input");
  var searchBox = $("#search-box");
  var searchDebounce = null;

  searchInput.addEventListener("input", function () {
    searchBox.classList.toggle("has-value", searchInput.value.length > 0);
    clearTimeout(searchDebounce);
    searchDebounce = setTimeout(function () {
      var q = searchInput.value.trim();
      if (!q) {
        navigate("songs");
        return;
      }
      app.searchQuery = q;
      window.location.hash = "#/search?q=" + encodeURIComponent(q);
    }, 250);
  });

  searchInput.addEventListener("keydown", function (e) {
    if (e.key === "Enter") {
      e.preventDefault();
      clearTimeout(searchDebounce);
      var q = searchInput.value.trim();
      if (q) window.location.hash = "#/search?q=" + encodeURIComponent(q);
      else navigate("songs");
      return;
    }
    if (e.key === "Escape") {
      searchInput.value = "";
      searchBox.classList.remove("has-value");
      searchInput.blur();
      navigate("songs");
    }
  });

  $("#btn-search-clear").addEventListener("click", function () {
    searchInput.value = "";
    searchBox.classList.remove("has-value");
    searchInput.focus();
    navigate("songs");
  });

  function renderTopbarRight() {
    var host = $("#topbar-right");
    var html = "";
    if (app.scanActive) {
      html +=
        '<span class="scan-chip"><span class="scan-dot"></span>正在扫描 ' +
        formatCount(Math.round(1204 * (app.scanProgress / 100))) +
        " / " + formatCount(repo.getTracks().length) + "</span>";
    }
    html +=
      '<button type="button" class="icon-btn" id="btn-new-playlist" title="新建歌单" aria-label="新建歌单">' + svgIcon("plus", 18) + "</button>" +
      '<button type="button" class="icon-btn" id="btn-toggle-scan" title="模拟/停止扫描" aria-label="模拟或停止扫描">' + svgIcon("folder", 18) + "</button>";
    host.innerHTML = html;

    $("#btn-new-playlist").addEventListener("click", function () { promptCreatePlaylist(null); });
    $("#btn-toggle-scan").addEventListener("click", toggleScan);
  }

  function toggleScan() {
    app.scanActive = !app.scanActive;
    var bar = $("#scan-progress");
    if (app.scanActive) {
      bar.classList.add("is-active");
      bar.setAttribute("aria-valuenow", String(Math.round(app.scanProgress)));
      if (!app.scanTimer) {
        app.scanTimer = setInterval(function () {
          app.scanProgress = Math.min(100, app.scanProgress + 3);
          $("#scan-progress-fill").style.width = app.scanProgress + "%";
          $("#scan-progress").setAttribute("aria-valuenow", String(Math.round(app.scanProgress)));
          renderTopbarRight();
          if (app.scanProgress >= 100) {
            clearInterval(app.scanTimer);
            app.scanTimer = null;
            app.scanActive = false;
            $("#scan-progress").classList.remove("is-active");
            renderTopbarRight();
            toast("扫描完成，已更新曲库索引", { type: "success" });
          }
        }, 260);
      }
    } else {
      bar.classList.remove("is-active");
      if (app.scanTimer) {
        clearInterval(app.scanTimer);
        app.scanTimer = null;
      }
    }
    renderTopbarRight();
  }

  /* =======================================================
   * Views
   * ======================================================= */
  var viewHost = $("#view-host");
  var currentVirtualList = null;

  function setTopbarTitle(title) {
    $("#topbar-title").textContent = title;
  }

  function mount(html) {
    viewHost.innerHTML = html;
    currentVirtualList = null;
    activeRefresh = null;
    lyricCacheKey = null;
  }

  /* Delegated click handler bound to the fresh view root each mount,
   * so repeated navigation never stacks listeners on viewHost itself. */
  function onView(handler) {
    var root = viewHost.firstElementChild;
    if (root) root.addEventListener("click", handler);
  }

  function afterMount(fn) {
    setTimeout(fn, 0);
  }

  /* ---------- P1 Songs ---------- */
  /** 曲库还在解析（壳授权恢复 / 示例曲库拉取）：显示载入中，而不是 5000 首原型数据 */
  function libraryPending() {
    var library = window.XPlayerLibrary;
    return !!(library && library.state && library.state.pending);
  }

  function renderSongsView() {
    setTopbarTitle("全部歌曲");
    if (libraryPending()) {
      mount(emptyState({
        icon: "music",
        title: "正在载入曲库…",
        desc: "正在恢复授权目录 / 载入内置示例曲库，稍等一下。"
      }));
      return;
    }
    var list = getSortedTracks(repo.getTracks());
    if (!list.length) {
      mount(emptyState({
        icon: "folder",
        title: "还没有音乐",
        desc: "去设置里把曲库文件夹指给我们就行。",
        actionId: "btn-empty-folder",
        actionLabel: "选择文件夹"
      }));
      afterMount(function () {
        var b = $("#btn-empty-folder");
        if (b) b.addEventListener("click", function () { navigate("settings"); });
      });
      return;
    }

    var compact = app.density === "compact";
    mount(
      '<div class="songs-view' + (compact ? " track-list-compact" : "") + '">' +
      '<div class="track-table-head" id="songs-head"></div>' +
      '<div class="vlist-viewport" id="songs-vlist" tabindex="0"></div>' +
      '<div class="list-footer">' +
      "<span>共 " + formatCount(list.length) + " 首 · " + formatCount(repo.getAlbums().length) + " 张专辑</span>" +
      "<span>双击播放 · 右键更多操作</span>" +
      "</div>" +
      "</div>"
    );

    renderSongsHead();
    var vlist = createVirtualList({
      viewport: $("#songs-vlist"),
      rowHeight: compact ? 36 : 44,
      renderRow: function (track, index) { return rowsFromHtml(trackRowHtml(track, index, {})); }
    });
    currentVirtualList = vlist;
    vlist.setItems(list, { resetScroll: false });
    activeRefresh = function () { vlist.refresh(); };
    bindTrackListInteractions($("#songs-vlist"), function () { return vlist.getItems(); });
  }

  function renderSongsHead() {
    var head = $("#songs-head");
    if (!head) return;
    var cols = [
      { key: "default", label: "#", cls: "" },
      { key: "title", label: "标题", cls: "" },
      { key: "album", label: "专辑", cls: "" },
      { key: "duration", label: "时长", cls: "th-right" },
      { key: "format", label: "格式", cls: "th-right" }
    ];
    head.innerHTML = cols
      .map(function (c) {
        var sorted = app.sorting.key === c.key;
        var arrow = sorted ? (app.sorting.dir === "asc" ? " ▲" : " ▼") : "";
        return (
          '<button type="button" class="th-btn ' + c.cls + (sorted ? " is-sorted" : "") + '" data-sort="' + c.key + '">' +
          escapeHtml(c.label) + arrow + "</button>"
        );
      })
      .join("");
    head.querySelectorAll("[data-sort]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var key = btn.dataset.sort;
        if (app.sorting.key === key) {
          app.sorting.dir = app.sorting.dir === "asc" ? "desc" : "asc";
        } else {
          app.sorting.key = key;
          app.sorting.dir = "asc";
        }
        renderSongsHead();
        var vlist = currentVirtualList;
        if (vlist) vlist.setItems(getSortedTracks(repo.getTracks()), { resetScroll: true });
      });
    });
  }

  function getSortedTracks(source) {
    var list = source.slice();
    var s = app.sorting;
    if (s.key === "default") {
      return list;
    }
    var dir = s.dir === "asc" ? 1 : -1;
    list.sort(function (a, b) {
      var va, vb;
      switch (s.key) {
        case "title":
          va = a.title.toLowerCase(); vb = b.title.toLowerCase(); break;
        case "album":
          va = a.album.toLowerCase(); vb = b.album.toLowerCase(); break;
        case "duration":
          va = a.durationMs; vb = b.durationMs; break;
        case "format":
          va = a.format; vb = b.format; break;
        default:
          va = a.title; vb = b.title;
      }
      if (va < vb) return -1 * dir;
      if (va > vb) return 1 * dir;
      return 0;
    });
    return list;
  }

  function rowsFromHtml(html) {
    var wrap = document.createElement("div");
    wrap.innerHTML = html;
    return wrap.firstElementChild;
  }

  /* ---------- P2 Albums ---------- */
  function renderAlbumsView() {
    setTopbarTitle("专辑");
    var albums = repo.getAlbums();
    var html = '<div class="page-scroll"><div class="page-header"><div>' +
      '<h1 class="page-title">专辑</h1>' +
      '<p class="page-subtitle">' + formatCount(albums.length) + " 张专辑</p>" +
      "</div></div>" +
      '<div class="album-grid">' +
      albums.map(albumCardHtml).join("") +
      "</div></div>";
    mount(html);
    bindAlbumGrid($(".album-grid"));
  }

  function albumCardHtml(album, opts) {
    var o = opts || {};
    var sub = album.artist + (album.year ? " · " + album.year : "");
    var titleHtml = o.query ? highlightText(album.title, o.query) : escapeHtml(album.title);
    return (
      '<div class="album-card' + (o.small ? " is-sm" : "") + '" data-album="' + album.id + '" tabindex="0" data-testid="album-card">' +
      '<div class="album-cover-wrap">' +
      coverBox({
        key: album.coverId || album.title,
        label: album.title,
        hasArt: Boolean(album.coverId || album.coverUrl),
        url: album.coverUrl || ""
      }) +
      '<button type="button" class="album-play-fab js-album-play" data-album="' + album.id + '" title="播放全部" aria-label="播放 ' + escapeHtml(album.title) + '">' + svgIcon("play", 16) + "</button>" +
      "</div>" +
      '<div class="album-meta">' +
      '<span class="album-title">' + titleHtml + "</span>" +
      '<span class="album-artist">' + escapeHtml(sub) + "</span>" +
      "</div>" +
      "</div>"
    );
  }

  function bindAlbumGrid(grid) {
    if (!grid) return;
    grid.addEventListener("click", function (e) {
      var playBtn = e.target.closest(".js-album-play");
      if (playBtn) {
        e.stopPropagation();
        playAlbum(playBtn.dataset.album);
        return;
      }
      var card = e.target.closest(".album-card");
      if (card) navigate("album", { id: card.dataset.album });
    });
    grid.addEventListener("keydown", function (e) {
      if (e.key === "Enter") {
        var card = e.target.closest(".album-card");
        if (card) navigate("album", { id: card.dataset.album });
      }
    });
  }

  function playAlbum(albumId) {
    var tracks = repo.getAlbumTracks(albumId).filter(function (t) { return !t.missing; });
    if (!tracks.length) {
      toast("这张专辑暂无可播放的音轨", { type: "warn" });
      return;
    }
    player.playTrack(tracks[0].id, tracks.map(function (t) { return t.id; }));
    toast("正在播放专辑「" + repo.getAlbum(albumId).title + "」", { type: "success" });
  }

  /* ---------- P3 Album Detail ---------- */
  function renderAlbumDetail(id) {
    var album = repo.getAlbum(id);
    if (!album) {
      mount(emptyState({ icon: "warn", title: "找不到这张专辑", desc: "它可能已经不在曲库里了。", tone: "danger" }));
      return;
    }
    setTopbarTitle(album.title);
    var tracks = repo.getAlbumTracks(id);
    var others = repo.getAlbums().filter(function (a) { return a.id !== id; }).slice(0, 10);
    var onlineTracks = tracks.filter(function (t) {
      return t.source && t.source !== "local" && t.source !== "demo" && !t.offline;
    });
    var downloadTracks = onlineTracks.filter(function (t) { return !t.previewOnly; });
    var previewCount = tracks.filter(function (t) { return t.previewOnly; }).length;
    var savedCount = tracks.filter(function (t) {
      return window.XPlayerLibrary && window.XPlayerLibrary.isSaved(t.id);
    }).length;
    var albumHint = "";
    if (previewCount && !downloadTracks.length) {
      albumHint = "这 " + previewCount + " 首来自试听源，只有 30 秒片段；点「直接下载整张（自动换源）」会自动找可下载的整曲，下载后替换这些试听收藏。";
    } else if (previewCount) {
      albumHint = "其中 " + previewCount + " 首只有 30 秒试听；下载整张会自动跳过它们。";
    }
    var html =
      '<div class="page-scroll">' +
      '<div class="detail-hero">' +
      '<div class="detail-cover">' + coverBox({
        key: album.coverId || album.title,
        label: album.title,
        hasArt: Boolean(album.coverId || album.coverUrl),
        url: album.coverUrl || ""
      }) + "</div>" +
      '<div class="detail-info">' +
      '<span class="detail-kicker">专辑</span>' +
      '<h1 class="detail-title">' + escapeHtml(album.title) + "</h1>" +
      '<div class="detail-meta"><span>' + escapeHtml(album.artist) + "</span>" +
      (album.year ? "<span>·</span><span>" + album.year + "</span>" : "") +
      "<span>·</span><span>" + tracks.length + " 首</span><span>·</span><span>" + formatLongDuration(album.durationMs) + "</span></div>" +
      '<div class="detail-actions">' +
      '<button type="button" class="btn btn-primary js-album-play" data-album="' + album.id + '">' + svgIcon("play", 16) + "播放全部</button>" +
      '<button type="button" class="btn js-album-enqueue" data-album="' + album.id + '">' + svgIcon("plus", 16) + "加入队列</button>" +
      (downloadTracks.length
        ? '<button type="button" class="btn js-album-download" data-album="' + album.id + '">下载整张</button>'
        : "") +
      (previewCount && !downloadTracks.length
        ? '<button type="button" class="btn js-album-redownload" data-album="' + album.id + '">直接下载整张（自动换源）</button>'
        : "") +
      (savedCount
        ? '<button type="button" class="btn js-album-remove" data-album="' + album.id + '">移除整张</button>'
        : "") +
      "</div>" +
      (albumHint ? '<div class="settings-row-desc" style="margin-top:var(--s-3)">' + escapeHtml(albumHint) + "</div>" : "") +
      "</div>" +
      "</div>" +
      '<div class="songs-view"><div class="track-table-head no-album" id="album-head">' +
      '<span class="th-btn">#</span><span class="th-btn">标题</span><span class="th-btn th-right">时长</span><span class="th-btn th-right">格式</span>' +
      "</div>" +
      '<div class="vlist-viewport" id="album-vlist"></div></div>' +
      '<div class="related-shelf"><div class="section-header"><h2 class="section-title">相关专辑</h2></div>' +
      '<div class="h-scroll-row">' +
      others.map(function (a) { return albumCardHtml(a, { small: true }); }).join("") +
      "</div></div>" +
      "</div>";
    mount(html);

    var vlist = createVirtualList({
      viewport: $("#album-vlist"),
      rowHeight: 44,
      renderRow: function (track, index) { return rowsFromHtml(trackRowHtml(track, index, { noAlbum: true })); }
    });
    currentVirtualList = vlist;
    vlist.setItems(tracks, { resetScroll: true });
    activeRefresh = function () { vlist.refresh(); };
    bindTrackListInteractions($("#album-vlist"), function () { return vlist.getItems(); });

    onView(function (e) {
      if (e.target.closest(".js-album-play")) {
        playAlbum(album.id);
        return;
      }
      if (e.target.closest(".js-album-enqueue")) {
        var n = player.appendQueue(tracks.map(function (t) { return t.id; }));
        toast("已加入 " + n + " 首到队列", { type: "success" });
        return;
      }
      if (e.target.closest(".js-album-download")) {
        downloadOnlineTracks(downloadTracks, album.title);
        return;
      }
      if (e.target.closest(".js-album-redownload")) {
        redownloadAlbumOnline(album);
        return;
      }
      if (e.target.closest(".js-album-remove")) {
        removeAlbumFromLibrary(album);
      }
    });
    bindAlbumGrid($(".h-scroll-row"));
  }

  /* ---------- P4 Artists ---------- */
  function renderArtistsView() {
    setTopbarTitle("艺术家");
    var artists = repo.getArtists();
    mount(
      '<div class="page-scroll"><div class="page-header"><div>' +
      '<h1 class="page-title">艺术家</h1>' +
      '<p class="page-subtitle">' + formatCount(artists.length) + " 位艺术家</p></div></div>" +
      '<div class="artist-grid">' +
      artists.map(artistCardHtml).join("") +
      "</div></div>"
    );
    bindArtistGrid($(".artist-grid"));
  }

  function artistCardHtml(artist, opts) {
    var o = opts || {};
    var nameHtml = o.query ? highlightText(artist.name, o.query) : escapeHtml(artist.name);
    return (
      '<div class="artist-card" data-artist="' + artist.id + '" tabindex="0" data-testid="artist-card">' +
      '<div class="artist-avatar">' + coverBox({
        key: artist.coverId || artist.name,
        label: artist.name,
        round: true,
        hasArt: Boolean(artist.coverId || artist.coverUrl),
        url: artist.coverUrl || ""
      }) +
      '<button type="button" class="card-play-fab js-artist-play" data-artist="' + artist.id +
      '" title="播放热门歌曲" aria-label="播放 ' + escapeHtml(artist.name) + ' 的热门歌曲">' + svgIcon("play", 14) + "</button>" +
      "</div>" +
      '<div class="artist-card-info">' +
      '<span class="artist-name">' + nameHtml + "</span>" +
      '<span class="artist-stats">' + artist.albumCount + " 张专辑 · " + formatCount(artist.trackCount) + " 首歌曲</span>" +
      "</div>" +
      "</div>"
    );
  }

  function renderArtistDetail(id) {
    var artist = repo.getArtist(id);
    if (!artist) {
      mount(emptyState({ icon: "warn", title: "找不到这位艺术家", desc: "它可能已经不在曲库里了。", tone: "danger" }));
      return;
    }
    setTopbarTitle(artist.name);
    var topTracks = repo.getArtistTracks(id).filter(function (t) { return !t.missing; }).slice(0, 10);
    var albums = repo.getArtistAlbums(id);
    mount(
      '<div class="page-scroll">' +
      '<div class="detail-hero">' +
      '<div class="artist-avatar-lg">' + coverBox({
        key: artist.coverId || artist.name,
        label: artist.name,
        round: true,
        hasArt: Boolean(artist.coverId || artist.coverUrl),
        url: artist.coverUrl || ""
      }) + "</div>" +
      '<div class="detail-info">' +
      '<span class="detail-kicker">艺术家</span>' +
      '<h1 class="detail-title">' + escapeHtml(artist.name) + "</h1>" +
      '<div class="detail-meta"><span>' + artist.albumCount + " 张专辑</span><span>·</span><span>" + formatCount(artist.trackCount) + " 首歌曲</span></div>" +
      '<div class="detail-actions"><button type="button" class="btn btn-primary js-artist-play" data-artist="' + artist.id + '">' + svgIcon("play", 16) + "播放热门歌曲</button></div>" +
      "</div></div>" +
      '<div class="songs-view"><div class="section-header"><h2 class="section-title">热门歌曲</h2></div>' +
      '<div class="track-table-head no-album"><span class="th-btn">#</span><span class="th-btn">标题</span><span class="th-btn th-right">时长</span><span class="th-btn th-right">格式</span></div>' +
      '<div class="vlist-viewport" id="artist-vlist"></div></div>' +
      '<div class="related-shelf"><div class="section-header"><h2 class="section-title">专辑</h2></div>' +
      '<div class="album-grid">' + albums.map(function (a) { return albumCardHtml(a); }).join("") + "</div></div>" +
      "</div>"
    );

    var vlist = createVirtualList({
      viewport: $("#artist-vlist"),
      rowHeight: 44,
      renderRow: function (track, index) { return rowsFromHtml(trackRowHtml(track, index, { noAlbum: true })); }
    });
    currentVirtualList = vlist;
    vlist.setItems(topTracks, { resetScroll: true });
    activeRefresh = function () { vlist.refresh(); };
    bindTrackListInteractions($("#artist-vlist"), function () { return vlist.getItems(); });
    bindAlbumGrid($(".album-grid"));

    onView(function (e) {
      if (e.target.closest(".js-artist-play")) {
        playArtist(id);
      }
    });
  }

  /* ---------- P5 Playlists ---------- */
  function renderPlaylistsView() {
    setTopbarTitle("歌单");
    var playlists = repo.getPlaylists();
    mount(
      '<div class="page-scroll"><div class="page-header"><div>' +
      '<h1 class="page-title">歌单</h1>' +
      '<p class="page-subtitle">' + formatCount(playlists.length) + " 个歌单</p>" +
      "</div>" +
      '<button type="button" class="btn btn-primary" id="btn-playlist-new">' + svgIcon("plus", 16) + "新建歌单</button>" +
      "</div>" +
      '<div class="album-grid">' +
      playlists.map(playlistCardHtml).join("") +
      "</div></div>"
    );
    $("#btn-playlist-new").addEventListener("click", function () { promptCreatePlaylist(null); });
    bindPlaylistGrid($(".album-grid"));
  }

  function playlistCardHtml(pl, opts) {
    var o = opts || {};
    var nameHtml = o.query ? highlightText(pl.name, o.query) : escapeHtml(pl.name);
    var coverKeys = pl.trackIds
      .slice(0, 4)
      .map(function (id) {
        var t = repo.getTrack(id);
        return t ? t.coverId || t.album : null;
      });
    var cover;
    if (!pl.trackIds.length) {
      cover = '<div class="cover-box cover-g-' + colorIdx(pl.name) + '"><span class="cover-empty-label">空歌单</span></div>';
    } else {
      cover = coverBox({ mosaic: coverKeys, key: pl.name });
    }
    var available = pl.trackIds.filter(function (id) { return !!repo.getTrack(id); }).length;
    return (
      '<div class="album-card" data-playlist="' + pl.id + '" tabindex="0" data-testid="playlist-card">' +
      '<div class="album-cover-wrap">' + cover +
      '<button type="button" class="card-play-fab js-playlist-play" data-playlist="' + pl.id +
      '" title="播放歌单" aria-label="播放歌单 ' + escapeHtml(pl.name) + '">' + svgIcon("play", 14) + "</button>" +
      "</div>" +
      '<div class="album-meta">' +
      '<span class="album-title">' + nameHtml + "</span>" +
      '<span class="album-artist">' + available + " 首歌曲</span>" +
      "</div>" +
      "</div>"
    );
  }

  function renderPlaylistDetail(id) {
    var pl = repo.getPlaylist(id);
    if (!pl) {
      mount(emptyState({ icon: "warn", title: "找不到这个歌单", desc: "它可能已经被删除了。", tone: "danger" }));
      return;
    }
    setTopbarTitle(pl.name);
    var tracks = pl.trackIds.map(function (tid) { return repo.getTrack(tid); }).filter(Boolean);

    mount(
      '<div class="page-scroll">' +
      '<div class="detail-hero">' +
      '<div class="detail-cover">' + coverBox({ key: pl.name, label: pl.name }) + "</div>" +
      '<div class="detail-info">' +
      '<span class="detail-kicker">歌单</span>' +
      '<h1 class="detail-title">' + escapeHtml(pl.name) + "</h1>" +
      '<div class="detail-meta"><span>' + tracks.length + " 首歌曲" +
      (pl.trackIds.length > tracks.length ? "（" + (pl.trackIds.length - tracks.length) + " 首不可用）" : "") +
      "</span><span>·</span><span>更新于 " + new Date(pl.updatedAt).toLocaleDateString("zh-CN") + "</span></div>" +
      '<div class="detail-actions">' +
      '<button type="button" class="btn btn-primary js-playlist-play">' + svgIcon("play", 16) + "播放全部</button>" +
      '<button type="button" class="btn js-playlist-rename">' + svgIcon("edit", 16) + "重命名</button>" +
      '<button type="button" class="btn btn-danger js-playlist-delete">' + svgIcon("trash", 16) + "删除歌单</button>" +
      "</div></div></div>" +
      '<div class="playlist-hint" style="margin-bottom:12px">' + svgIcon("grip", 14) + "按住行首拖拽可调整顺序</div>" +
      '<div class="songs-view playlist-view"><div class="track-table-head no-album"><span class="th-btn">&nbsp;</span><span class="th-btn">#</span><span class="th-btn">标题</span><span class="th-btn th-right">时长</span><span class="th-btn th-right">格式</span></div>' +
      '<div class="vlist-viewport" id="playlist-vlist"></div></div>' +
      "</div>"
    );

    if (!tracks.length) {
      var vs = $("#playlist-vlist");
      vs.innerHTML = emptyState({
        icon: "queue",
        title: "空歌单",
        desc: "在搜索结果或曲库里右键「添加到歌单」，把喜欢的歌收进来。",
        actionId: "btn-goto-songs",
        actionLabel: "去曲库添加"
      });
      $("#btn-goto-songs").addEventListener("click", function () { navigate("songs"); });
    } else {
      var vlist = createVirtualList({
      viewport: $("#playlist-vlist"),
      rowHeight: 44,
      renderRow: function (track, index) {
        var node = rowsFromHtml(trackRowHtml(track, index, { noAlbum: true }));
        var handle = el("span", "drag-handle");
        handle.innerHTML = svgIcon("grip", 14);
        var firstCol = node.querySelector(".tr-num");
        node.insertBefore(handle, firstCol);
        node.setAttribute("draggable", "true");
        node.addEventListener("dragstart", function (ev) {
          ev.dataTransfer.setData("text/xp-index", String(index));
          ev.dataTransfer.effectAllowed = "move";
          node.classList.add("is-dragging");
        });
        node.addEventListener("dragend", function () { node.classList.remove("is-dragging"); });
        node.addEventListener("dragover", function (ev) {
          ev.preventDefault();
          var rect = node.getBoundingClientRect();
          var before = ev.clientY < rect.top + rect.height / 2;
          node.classList.toggle("drop-before", before);
          node.classList.toggle("drop-after", !before);
        });
        node.addEventListener("dragleave", function () {
          node.classList.remove("drop-before", "drop-after");
        });
        node.addEventListener("drop", function (ev) {
          ev.preventDefault();
          node.classList.remove("drop-before", "drop-after");
          var from = Number(ev.dataTransfer.getData("text/xp-index"));
          var rect = node.getBoundingClientRect();
          var before = ev.clientY < rect.top + rect.height / 2;
          var to = before ? index : index + 1;
          if (from === to || from === to - 1) return;
          repo.reorderPlaylist(pl.id, from, to > from ? to - 1 : to);
          renderPlaylistDetail(pl.id);
          toast("已调整播放顺序", { type: "success" });
        });
        return node;
      }
    });
    vlist.setItems(tracks, { resetScroll: true });
    currentVirtualList = vlist;
    activeRefresh = function () { vlist.refresh(); };
    bindTrackListInteractions($("#playlist-vlist"), function () { return vlist.getItems(); }, { playlistId: pl.id });
    }

    onView(function (e) {
      if (e.target.closest(".js-playlist-play")) {
        var playable = tracks.filter(function (t) { return !t.missing; });
        if (playable.length) player.playTrack(playable[0].id, playable.map(function (t) { return t.id; }));
        else toast("这个歌单里没有可播放的歌曲", { type: "warn" });
      }
      if (e.target.closest(".js-playlist-rename")) {
        openDialog({
          title: "重命名歌单",
          renderBody: function (body) {
            var field = el("label", "field-label");
            field.appendChild(document.createTextNode("歌单名称"));
            var input = el("input", "text-input");
            input.type = "text";
            input.value = pl.name;
            field.appendChild(input);
            body.appendChild(field);
            setTimeout(function () { input.focus(); input.select(); }, 30);
          },
          actions: [
            { label: "取消" },
            {
              label: "保存",
              variant: "primary",
              onClick: function () {
                var input = dialogBox.querySelector(".text-input");
                if (repo.renamePlaylist(pl.id, input.value)) {
                  toast("已重命名", { type: "success" });
                  renderSidebar();
                  renderPlaylistDetail(pl.id);
                } else {
                  toast("名称不能为空", { type: "error" });
                  return true;
                }
              }
            }
          ]
        });
      }
      if (e.target.closest(".js-playlist-delete")) {
        confirmDialog({
          title: "删除歌单",
          message: "「" + pl.name + "」将被永久删除，其中的歌曲本身不会被删除。",
          confirmLabel: "删除歌单",
          danger: true,
          onConfirm: function () {
            repo.deletePlaylist(pl.id);
            toast("已删除歌单", { type: "success" });
            renderSidebar();
            navigate("playlists");
          }
        });
      }
    });
  }

  /* ---------- P6 Search ---------- */
  /* ---------- 在线结果：行/卡片的统一渲染与绑定 ---------- */

  function isSavedTrack(t) {
    var L = window.XPlayerLibrary;
    return !!(L && typeof L.isSaved === "function" && L.isSaved(t && t.id));
  }

  function onlineErrorsHtml(errors) {
    if (!errors || !errors.length) return "";
    return '<div class="online-errors" data-testid="online-errors">部分音源失败：' +
      errors.map(function (e) {
        return escapeHtml(e.name || e.source) + " " + escapeHtml(e.code || "");
      }).join("、") + "（其它源的结果照常显示）</div>";
  }

  function onlineRowHtml(t, i, opts) {
    var o = opts || {};
    var badge = t.previewOnly ? '<span class="online-badge">试听</span>' : "";
    var savedTrack = window.XPlayerLibrary && window.XPlayerLibrary.state && window.XPlayerLibrary.state.byId
      ? window.XPlayerLibrary.state.byId[t.id] : null;
    var saved = isSavedTrack(t)
      ? '<span class="online-badge is-saved">' + (savedTrack && savedTrack.offline ? "已下载" : "仅收藏") + "</span>"
      : "";
    var cover = t.coverUrl
      ? '<img class="online-cover" src="' + escapeHtml(t.coverUrl) + '" alt="" loading="lazy" ' +
        'onerror="this.style.display=\'none\';this.parentNode.classList.add(\'is-fb\')">'
      : "";
    var meta = [t.artist || "未知艺术家", t.album].filter(Boolean).join(" · ");
    var quality = (t.quality && !/^mp3$|^preview$/i.test(t.quality))
      ? '<span class="online-q">' + escapeHtml(t.quality) + "</span>" : "";
    var platform = t.platform ? '<span class="online-q">' + escapeHtml(t.platform) + "</span>" : "";
    return '<div class="online-row' + (t.previewOnly ? " is-preview" : "") +
      (t.coverUrl ? "" : " is-fb") + '" data-i="' + i + '" data-testid="online-row">' +
      '<span class="online-cover-wrap">' + cover + '<span class="online-cover-fb">♪</span></span>' +
      '<div class="online-main">' +
      '<div class="online-title">' + badge + saved + escapeHtml(t.title) + "</div>" +
      '<div class="online-sub">' + escapeHtml(meta) + "</div>" +
      '<div class="online-tags"><span class="online-src">' + escapeHtml(t.sourceName || t.source || "") + "</span>" + platform + quality + "</div>" +
      "</div>" +
      '<div class="online-acts">' +
      '<button type="button" class="btn btn-sm" data-online-act="queue" title="加入队列" aria-label="加入队列">＋</button>' +
      '<button type="button" class="btn btn-sm" data-online-act="menu" title="更多" aria-label="更多操作">⋯</button>' +
      "</div>" +
      '<div class="online-dur">' + (t.durationMs ? formatDuration(t.previewOnly ? Math.min(t.durationMs, 30000) : t.durationMs) : "—") + "</div></div>";
  }

  function bindOnlineRows(box, tracks, opts) {
    if (!box) return;
    Array.prototype.forEach.call(box.querySelectorAll(".online-row"), function (row) {
      var track = tracks[Number(row.getAttribute("data-i"))];
      if (!track) return;
      row.addEventListener("click", function (e) {
        if (e.target.closest("[data-online-act]")) return;
        playOnlineTrack(track, opts);
      });
    });
    Array.prototype.forEach.call(box.querySelectorAll("[data-online-act]"), function (btn) {
      btn.addEventListener("click", function (e) {
        e.stopPropagation();
        var row = btn.closest(".online-row");
        if (!row) return;
        var track = tracks[Number(row.getAttribute("data-i"))];
        if (!track) return;
        if (btn.getAttribute("data-online-act") === "queue") {
          enqueueOnlineTrack(track);
          return;
        }
        var rect = btn.getBoundingClientRect();
        openOnlineMenu(track, rect.left, rect.bottom + 4);
      });
    });
  }

  /** 把在线专辑/艺术家/歌单卡片绑到详情路由；卡片上的播放按钮直接播整张。 */
  function bindOnlineCards(box) {
    if (!box) return;
    Array.prototype.forEach.call(box.querySelectorAll(".js-online-play"), function (btn) {
      btn.addEventListener("click", function (e) {
        e.stopPropagation();
        var card = btn.closest(".album-card");
        var kind = btn.getAttribute("data-online-kind");
        var title = btn.getAttribute("data-online-title");
        if (card && card.hasAttribute("data-online-synthetic")) {
          playOnlineGroup(kind, card.getAttribute("data-online-key"), title);
          return;
        }
        quickPlayOnline(kind, btn.getAttribute("data-online-id"), title);
      });
    });
    Array.prototype.forEach.call(box.querySelectorAll("[data-online-id]"), function (card) {
      card.addEventListener("click", function (e) {
        if (e.target.closest(".js-online-play")) return;
        var kind = card.getAttribute("data-online-kind");
        if (card.hasAttribute("data-online-synthetic")) {
          showOnlineGroup(kind, card.getAttribute("data-online-key"));
          return;
        }
        openOnlineDetail(kind, card.getAttribute("data-online-id"));
      });
    });
  }

  function detailKindOf(kind) {
    if (kind === "albums") return "album";
    if (kind === "artists") return "artist";
    if (kind === "playlists") return "playlist";
    return kind;
  }

  function openOnlineDetail(kind, id) {
    var k = detailKindOf(kind);
    navigate("online", { query: "kind=" + encodeURIComponent(k) + "&id=" + encodeURIComponent(id) });
  }

  function quickPlayOnline(kind, id, title) {
    var fallback = kind === "playlists" ? "在线歌单" : kind === "artists" ? "在线艺术家" : "在线专辑";
    playOnlineCollection(detailKindOf(kind), id, title || fallback);
  }

  function playOnlineCollection(kind, id, label) {
    var S = window.XPlayerSources;
    var fn = kind === "artist" ? S.getArtist : kind === "playlist" ? S.getPlaylist : S.getAlbum;
    toast("正在加载「" + (label || "在线条目") + "」…");
    return Promise.resolve(fn.call(S, id)).then(function (res) {
      var tracks = ((res && res.tracks) || []).filter(function (t) { return t && t.id; });
      if (!tracks.length) {
        toast("这个在线条目里没有可播放的曲目", { type: "warn" });
        return;
      }
      window.XPlayerLibrary.addTracks(tracks);
      playOnlineTrack(tracks[0], { queue: tracks.map(function (t) { return t.id; }), label: label });
    }).catch(function (e) {
      toast("加载失败：" + ((e && e.message) || e), { type: "error" });
    });
  }

  /* ---------- 入库 / 移出曲库（入库 = 下载保存到本地） ---------- */

  function savedMeta(t, extra) {
    var meta = {
      id: t.id,
      source: t.source,
      sourceId: t.sourceId,
      sourceName: t.sourceName,
      title: t.title,
      artist: t.artist,
      album: t.album,
      albumId: t.albumId,
      artistId: t.artistId,
      durationMs: t.durationMs,
      coverUrl: t.coverUrl,
      quality: t.quality,
      previewOnly: t.previewOnly,
      year: t.year
    };
    if (extra) Object.assign(meta, extra);
    return meta;
  }

  /** 把在线曲目下载到应用私有目录（library/media），返回下载结果。 */
  function downloadOnlineTrack(t) {
    var cache = window.XPlayerCache;
    if (!cache || typeof cache.storePinned !== "function" || !cache.available()) {
      return Promise.resolve({ ok: false, code: "NOCAP", reason: "当前环境不能下载（需要 XShell v0.3 的 net.download）" });
    }
    var resolvedMime = "";
    var resolvedBitrate = 0;
    var resolvedPreview = false;
    return Promise.resolve(window.XPlayerSources.resolve(t)).then(function (r) {
      if (!r || !r.url) return { ok: false, reason: "没有可下载地址" };
      resolvedMime = r.mime || "";
      resolvedBitrate = Number(r.bitrate) || 0;
      resolvedPreview = !!r.previewOnly;
      return cache.storePinned(
        { id: t.id, source: t.source, sourceId: t.sourceId, title: t.title },
        r.url,
        r.mime
      );
    }).then(function (res) {
      if (!res || !res.ok) return { ok: false, reason: (res && res.error) || "下载失败" };
      return {
        ok: true,
        size: res.size,
        rel: res.rel,
        mime: resolvedMime,
        bitrate: resolvedBitrate,
        previewOnly: resolvedPreview
      };
    }).catch(function (e) {
      return { ok: false, reason: (e && e.message) || "下载失败" };
    });
  }

  function formatFromMime(mime) {
    var m = String(mime || "").toLowerCase();
    if (m.indexOf("flac") !== -1) return "FLAC";
    if (m.indexOf("mp4") !== -1 || m.indexOf("aac") !== -1 || m.indexOf("m4a") !== -1) return "M4A";
    if (m.indexOf("ogg") !== -1) return "OGG";
    if (m.indexOf("wav") !== -1) return "WAV";
    return "MP3";
  }

  /**
   * 单曲入库 = 下载保存到本地。
   * 能下载：先下载，成功才写曲库（offline=true）。
   * 不能下载（纯浏览器）：降级为「仅收藏」，并明确告知联网播放。
   */
  function saveOnlineTrack(t) {
    var L = window.XPlayerLibrary;
    if (!L || typeof L.saveTrack !== "function") {
      toast("当前环境不支持入库", { type: "warn" });
      return false;
    }
    if (L.isSaved(t.id)) {
      var cur = L.state.byId[t.id];
      if (cur && !cur.offline) return downloadSavedTrack(cur);
      toast("已经在「我的曲库」里了", { type: "warn" });
      return false;
    }

    var cache = window.XPlayerCache;
    var canDownload = !!(cache && typeof cache.storePinned === "function" && cache.available());
    if (!canDownload) {
      var fallbackOk = L.saveTrack(savedMeta(t, { offline: false }));
      if (fallbackOk) {
        toast("已收藏到曲库（当前环境不能下载，联网播放）", { type: "warn" });
        refreshAfterLibraryChange();
      }
      return fallbackOk;
    }

    toast("正在下载「" + t.title + "」…");
    downloadOnlineTrack(t).then(function (res) {
      if (!res.ok) {
        toast("入库失败：" + (res.reason || "下载没成功"), { type: "error" });
        return;
      }
      var ok = L.saveTrack(savedMeta(t, {
        offline: true,
        fileSize: res.size || 0,
        format: formatFromMime(res.mime),
        bitrate: res.bitrate || 0,
        quality: res.bitrate ? res.bitrate + "kbps" : (t.quality || ""),
        previewOnly: !!(t.previewOnly || res.previewOnly)
      }));
      if (!ok && L.isSaved(t.id)) {
        L.markSavedOffline(t.id, { size: res.size });
        ok = true;
      }
      if (!ok) {
        toast("入库失败（条目缺少来源信息）", { type: "error" });
        return;
      }
      toast((res.previewOnly ? "只找到试听片段，已保存 30 秒到本地" : "已入库并下载到本地") + "：" + t.title, { type: "success" });
      refreshAfterLibraryChange();
    });
    return true;
  }

  /** 已入库但还没下载的条目：补下载。 */
  function downloadSavedTrack(track) {
    var L = window.XPlayerLibrary;
    if (!track) return false;
    if (track.offline) {
      toast("这首已经在本地了", { type: "warn" });
      return false;
    }
    toast("正在下载「" + track.title + "」…");
    downloadOnlineTrack(track).then(function (res) {
      if (!res.ok) {
        toast("下载失败：" + (res.reason || "未知原因"), { type: "error" });
        return;
      }
      L.markSavedOffline(track.id, { size: res.size });
      toast("已下载到本地：" + track.title, { type: "success" });
      refreshAfterLibraryChange();
    });
    return true;
  }

  /** 整张/整单：逐首下载到本地（先确认，已下载的跳过）。 */
  function normAlbumLabel(s) {
    return String(s || "").toLowerCase()
      .replace(/[~～〜\-—–_\s·・:：,，.。!！?？'"“”‘’()（）\[\]【】]/g, "");
  }

  function pickOnlineAlbum(list, album) {
    var want = normAlbumLabel(album.title);
    var artist = normAlbumLabel(album.artist);
    var best = null;
    var bestScore = -1;
    (list || []).forEach(function (a) {
      var t = normAlbumLabel(a.title);
      if (!t) return;
      var score;
      if (t === want) score = 100;
      else if (t.indexOf(want) >= 0 || want.indexOf(t) >= 0) score = 60;
      else return;
      var ar = normAlbumLabel(a.artist);
      if (artist && ar && ar !== artist) {
        if (ar.indexOf(artist) >= 0 || artist.indexOf(ar) >= 0) score += 5;
        else score -= 40;
      }
      score += Math.min(Number(a.trackCount) || 0, 60) / 100;
      if (score > bestScore) {
        bestScore = score;
        best = a;
      }
    });
    return bestScore >= 20 ? best : null;
  }

  /** 本地专辑「直接下载整张」：自动在线搜同名专辑 → 详情 → 下载 → 替换旧收藏。 */
  function redownloadAlbumOnline(album) {
    var S = window.XPlayerSources;
    var L = window.XPlayerLibrary;
    if (!S || typeof S.search !== "function") {
      toast("当前没有可用的在线音源", { type: "warn" });
      return;
    }
    toast("正在查找可下载的整曲…");
    S.search(album.title + " " + album.artist, { limit: 200, timeoutMs: 12000 }).then(function (r) {
      var pick = pickOnlineAlbum(r.albums, album);
      var loaded = pick
        ? Promise.resolve(S.getAlbum(pick.id)).then(function (d) {
          return { title: pick.title, tracks: (d && d.tracks) || [] };
        }).catch(function () { return null; })
        : Promise.resolve(null);
      return loaded.then(function (found) {
        var tracks = found && found.tracks.length
          ? found.tracks
          : (r.tracks || []).filter(function (t) {
            return normAlbumLabel(t.album) === normAlbumLabel(album.title);
          });
        var list = tracks.filter(function (t) { return !t.previewOnly; });
        if (!list.length) {
          toast("没找到可下载的整曲：源可能只提供试听，或私有源还没启用", { type: "warn" });
          return;
        }
        var oldIds = repo.getAlbumTracks(album.id).map(function (t) { return t.id; });
        confirmDialog({
          title: "直接下载整张",
          message: "找到《" + (found ? found.title : album.title) + "》" + list.length +
            " 首可下载。下载成功后移除现有 " + oldIds.length + " 首旧收藏（含试听片段）？",
          confirmLabel: "下载并替换",
          onConfirm: function () {
            downloadOnlineTracks(list, album.title, {
              noConfirm: true,
              onDone: function (done, fail) {
                if (done > 0) {
                  var newIds = Object.create(null);
                  list.forEach(function (t) { newIds[t.id] = 1; });
                  oldIds.forEach(function (id) {
                    if (!newIds[id] && L.isSaved(id)) L.removeSavedTrack(id);
                  });
                }
                toast("已下载 " + done + " 首" + (fail ? "，失败 " + fail + " 首" : "") +
                  (done ? "，并移除旧条目" : ""), { type: done ? "success" : "warn" });
                navigate("albums");
              }
            });
          }
        });
      });
    }).catch(function (e) {
      toast("在线查找失败：" + ((e && e.message) || e), { type: "error" });
    });
  }

  function removeAlbumFromLibrary(album) {
    var L = window.XPlayerLibrary;
    var tracks = repo.getAlbumTracks(album.id);
    var saved = tracks.filter(function (t) { return L && L.isSaved(t.id); });
    if (!saved.length) {
      toast("这张专辑是本地文件，不能从曲库移除", { type: "warn" });
      return;
    }
    confirmDialog({
      title: "移除整张专辑",
      message: "从曲库移除《" + album.title + "》的 " + saved.length +
        " 首？已下载的本地文件会一起删除，歌单里的引用也会摘除。",
      confirmLabel: "移除",
      danger: true,
      onConfirm: function () {
        var n = 0;
        saved.forEach(function (t) {
          if (L.removeSavedTrack(t.id)) n += 1;
        });
        toast("已移除 " + n + " 首", { type: "success" });
        navigate("albums");
      }
    });
  }

  function downloadOnlineTracks(list, label, opts) {
    var L = window.XPlayerLibrary;
    var o = opts || {};
    var items = (list || []).filter(function (t) { return t && t.id; });
    if (!items.length) {
      toast("没有可下载的曲目", { type: "warn" });
      return;
    }
    var pending = items.filter(function (t) {
      var saved = L && L.state && L.state.byId ? L.state.byId[t.id] : null;
      return !saved || !saved.offline;
    });
    if (!pending.length) {
      toast("这些曲目都已经下载到本地了", { type: "warn" });
      return;
    }
    function start() {
      var done = 0;
      var fail = 0;
      var i = 0;
      toast("开始下载 " + pending.length + " 首…");
      function next() {
        if (i >= pending.length) {
          toast("下载完成：成功 " + done + " 首" + (fail ? "，失败 " + fail + " 首" : ""),
            { type: fail ? "warn" : "success" });
          if (typeof o.onDone === "function") o.onDone(done, fail);
          else refreshAfterLibraryChange();
          return;
        }
        var t = pending[i++];
        downloadOnlineTrack(t).then(function (res) {
          if (res.ok) {
            var saved = L.saveTrack(savedMeta(t, {
              offline: true,
              fileSize: res.size || 0,
              format: formatFromMime(res.mime),
              bitrate: res.bitrate || 0,
              quality: res.bitrate ? res.bitrate + "kbps" : (t.quality || ""),
              previewOnly: !!(t.previewOnly || res.previewOnly)
            }));
            if (!saved && L.isSaved(t.id)) {
              L.markSavedOffline(t.id, { size: res.size });
              saved = true;
            }
            if (saved) done += 1;
            else fail += 1;
          } else {
            fail += 1;
          }
          next();
        });
      }
      next();
    }
    if (o.noConfirm) {
      start();
      return;
    }
    confirmDialog({
      title: "下载到本地",
      message: "将逐首下载 " + pending.length + " 首" + (label ? "（" + label + "）" : "") +
        "到本地，文件可能较大；已下载的会自动跳过。",
      confirmLabel: "开始下载",
      onConfirm: start
    });
  }

  /** 整张/整位/歌单：只收藏（不自动下载整张），单曲仍走「入库=下载」。 */
  function saveOnlineTracks(list, label) {
    var L = window.XPlayerLibrary;
    if (!L || typeof L.saveTrack !== "function") return;
    var n = 0;
    var previews = 0;
    (list || []).forEach(function (t) {
      if (!t || !t.id) return;
      if (t.previewOnly) previews += 1;
      if (!L.isSaved(t.id) && saveOnlineTrackSilent(t)) n += 1;
    });
    var previewNote = previews
      ? "；其中 " + previews + " 首只有 30 秒试听片段"
      : "";
    toast(
      n
        ? "已收藏 " + n + " 首到曲库" + (label ? "（" + label + "）" : "") + previewNote +
          "；单曲可用「入库」下载到本地"
        : "这些曲目已经在曲库里了" + previewNote,
      { type: n ? "success" : "warn" }
    );
    refreshAfterLibraryChange();
  }

  function saveOnlineTrackSilent(t) {
    var L = window.XPlayerLibrary;
    return L.saveTrack(savedMeta(t, { offline: false }));
  }

  /** 同名歌单自动加序号，避免把「ZARD」保存两次后变成两个一模一样名字。 */
  function uniquePlaylistName(base) {
    var name = String(base || "").trim() || "在线歌单";
    var used = Object.create(null);
    repo.getPlaylists().forEach(function (pl) { used[pl.name] = true; });
    if (!used[name]) return name;
    for (var i = 2; i < 1000; i += 1) {
      var cand = name + "（" + i + "）";
      if (!used[cand]) return cand;
    }
    return name + "（" + Date.now().toString(36) + "）";
  }

  /**
   * 在线歌单 → 我的歌单：曲目先按「收藏（联网播放）」落进曲库，再建同名歌单。
   * 这样就算不下载整张，歌单也能在侧栏里长期存在、点开就能播（播放时再解析）。
   */
  function saveOnlinePlaylist(tracks, fallbackName, opts) {
    var L = window.XPlayerLibrary;
    if (!L || typeof L.saveTrack !== "function") {
      toast("当前环境不支持保存歌单", { type: "warn" });
      return;
    }
    var items = [];
    var seen = Object.create(null);
    (tracks || []).forEach(function (t) {
      if (!t || !t.id || seen[t.id]) return;
      seen[t.id] = true;
      items.push(t);
    });
    if (!items.length) {
      toast("这个歌单没有可保存的曲目", { type: "warn" });
      return;
    }

    items.forEach(function (t) {
      if (!L.isSaved(t.id)) saveOnlineTrackSilent(t);
    });
    var pl = repo.createPlaylist(uniquePlaylistName(fallbackName));
    if (!pl) {
      toast("歌单名称不能为空", { type: "error" });
      return;
    }
    var n = 0;
    items.forEach(function (t) {
      if (repo.addTrackToPlaylist(pl.id, t.id)) n += 1;
    });
    renderSidebar();
    var total = Number(opts && opts.trackCount) || 0;
    var tail = total > n ? "（只保存已载入的 " + n + " / 共 " + total + " 首，可继续滚动加载后再存）" : "";
    toast('已保存「' + pl.name + "」到我的歌单" + tail, {
      type: "success",
      actionLabel: "查看",
      onAction: function () { navigate("playlist", { id: pl.id }); }
    });
    refreshAfterLibraryChange();
  }

  function refreshAfterLibraryChange() {
    renderSidebar();
    if (app.route.name === "search") {
      renderSearchView(app.route.params.q || app.searchQuery, { type: app.route.params.type || "" });
    } else if (app.route.name === "online") {
      if (app.route.params.kind && app.route.params.id) {
        renderOnlineDetail(app.route.params.kind, app.route.params.id);
      } else {
        renderOnlineView();
      }
    } else if (app.route.name === "songs" || app.route.name === "albums" ||
      app.route.name === "album" || app.route.name === "artists" || app.route.name === "artist" ||
      app.route.name === "playlists" || app.route.name === "playlist") {
      renderCurrentView();
    }
  }

  function removeSavedTrack(track) {
    var L = window.XPlayerLibrary;
    if (!L || !track || !track.saved) return;
    confirmDialog({
      title: "从我的曲库移除",
      message: "「" + track.title + "」会从曲库和相关歌单移除，已下载的本地副本也会删除；不会影响源站文件。",
      confirmLabel: "移除",
      danger: true,
      onConfirm: function () {
        var removed = L.removeSavedTrack(track.id);
        if (!removed) {
          toast("这首曲目不在我的曲库里", { type: "warn" });
          return;
        }
        toast("已移出曲库", {
          type: "success",
          actionLabel: "撤销",
          onAction: function () {
            L.saveTrack(Object.assign({}, removed, { offline: false, fileSize: 0 }));
            refreshAfterLibraryChange();
          }
        });
        refreshAfterLibraryChange();
      }
    });
  }

  /* ---------- 在线搜索入口 ---------- */

  function bindOnlineSearch(query) {
    var btn = $("#btn-online-search");
    if (!btn) return;
    btn.addEventListener("click", function () {
      var box = $("#online-results");
      if (!box) return;
      btn.disabled = true;
      btn.textContent = "搜索中…";
      box.innerHTML = '<div class="settings-row-desc">正在搜索「' + escapeHtml(query) + "」…</div>";
      window.XPlayerSources.search(query, { limit: 200, timeoutMs: 12000 }).then(function (r) {
        btn.disabled = false;
        btn.textContent = "重新搜索";
        app.online = app.online || {};
        app.online.lastQuery = query;
        app.online.lastResult = r;
        app.online.expand = {};
        renderOnlineResults(query, r);
      }).catch(function (err) {
        btn.disabled = false;
        btn.textContent = "重试在线搜索";
        box.innerHTML = '<div class="online-errors" data-testid="online-error">搜索失败：' +
          escapeHtml((err && err.code ? err.code + " " : "") + ((err && err.message) || err)) +
          '。<button type="button" class="btn btn-sm" data-online-retry>重试</button></div>';
        var retry = box.querySelector("[data-online-retry]");
        if (retry) retry.addEventListener("click", function () { btn.click(); });
      });
    });
  }

  function restoreOnlineResults(query) {
    if (!app.online || app.online.lastQuery !== query || !app.online.lastResult) return;
    renderOnlineResults(query, app.online.lastResult);
  }

  /* ---------- 只有歌曲结果的源：从命中曲目派生专辑/艺术家分组 ---------- */

  function albumKeyOf(t) {
    if (!t || !t.album) return "";
    return t.source + "|" + (t.albumId || t.album);
  }

  function artistKeyOf(t) {
    if (!t || !t.artist) return "";
    return t.source + "|" + (t.artistId || t.artist);
  }

  function deriveOnlineAlbums(tracks) {
    var map = Object.create(null);
    (tracks || []).forEach(function (t) {
      var key = albumKeyOf(t);
      if (!key) return;
      var one = map[key];
      if (!one) {
        one = {
          id: "synth_al_" + key,
          key: key,
          synthetic: true,
          title: t.album,
          artist: t.artist || "",
          year: t.year || 0,
          trackCount: 0,
          coverUrl: t.coverUrl || "",
          sourceName: t.sourceName || t.source
        };
        map[key] = one;
      }
      one.trackCount += 1;
      if (!one.coverUrl && t.coverUrl) one.coverUrl = t.coverUrl;
    });
    return Object.keys(map).map(function (k) { return map[k]; });
  }

  function deriveOnlineArtists(tracks) {
    var map = Object.create(null);
    (tracks || []).forEach(function (t) {
      var key = artistKeyOf(t);
      if (!key) return;
      var one = map[key];
      if (!one) {
        one = {
          id: "synth_ar_" + key,
          key: key,
          synthetic: true,
          name: t.artist,
          albumCount: 0,
          trackCount: 0,
          coverUrl: t.coverUrl || "",
          sourceName: t.sourceName || t.source,
          _albums: Object.create(null)
        };
        map[key] = one;
      }
      one.trackCount += 1;
      var ak = albumKeyOf(t);
      if (ak) one._albums[ak] = 1;
    });
    return Object.keys(map).map(function (k) {
      var it = map[k];
      it.albumCount = Object.keys(it._albums).length;
      delete it._albums;
      return it;
    });
  }

  function mergeOnlineArtists(list) {
    var map = Object.create(null);
    var out = [];
    (list || []).forEach(function (ar) {
      var key = String(ar.name || "").replace(/\s+/g, " ").trim().toLowerCase();
      if (!key) return;
      var one = map[key];
      if (!one) {
        one = Object.assign({}, ar);
        one.albumCount = Number(ar.albumCount) || 0;
        one.trackCount = Number(ar.trackCount) || 0;
        map[key] = one;
        out.push(one);
        return;
      }
      one.albumCount = Math.max(one.albumCount, Number(ar.albumCount) || 0);
      one.trackCount = Math.max(one.trackCount, Number(ar.trackCount) || 0);
      one.coverUrl = one.coverUrl || ar.coverUrl;
    });
    return out;
  }

  function onlineGroupTracks(kind, key) {
    var tracks = (app.online && app.online.lastResult && app.online.lastResult.tracks) || [];
    return tracks.filter(function (t) {
      return (kind === "artists" || kind === "artist" ? artistKeyOf(t) : albumKeyOf(t)) === key;
    });
  }

  function onlineGroupLabel(kind, tracks) {
    if (!tracks.length) return kind === "artists" ? "艺术家" : "专辑";
    return kind === "artists" || kind === "artist" ? tracks[0].artist : tracks[0].album;
  }

  function playOnlineGroup(kind, key, label) {
    var tracks = onlineGroupTracks(kind, key);
    if (!tracks.length) {
      toast("这一组没有可播放的曲目", { type: "warn" });
      return;
    }
    window.XPlayerLibrary.addTracks(tracks);
    playOnlineTrack(tracks[0], { queue: tracks.map(function (t) { return t.id; }), label: label || onlineGroupLabel(kind, tracks) });
  }

  function showOnlineGroup(kind, key, title) {
    var tracks = onlineGroupTracks(kind, key);
    var box = $("#online-results");
    if (!box) return;
    var label = title || onlineGroupLabel(kind, tracks);
    box.innerHTML =
      '<div class="online-group-head"><span>' + escapeHtml(label) + '</span>' +
      '<span class="online-group-count">' + tracks.length + " 条 · 来自本次搜索</span>" +
      '<span style="flex:1"></span>' +
      '<button type="button" class="btn btn-sm" data-online-group-play>播放全部</button>' +
      '<button type="button" class="btn btn-sm btn-ghost" data-online-group-back>‹ 返回全部结果</button></div>' +
      (tracks.length
        ? tracks.map(function (t, i) { return onlineRowHtml(t, i); }).join("")
        : '<div class="settings-row-desc">这一组没有曲目</div>');
    bindOnlineRows(box, tracks);
    var playBtn = box.querySelector("[data-online-group-play]");
    if (playBtn) {
      playBtn.addEventListener("click", function () {
        playOnlineGroup(kind, key, label);
      });
    }
    var back = box.querySelector("[data-online-group-back]");
    if (back) {
      back.addEventListener("click", function () {
        if (app.online && app.online.lastQuery) renderOnlineResults(app.online.lastQuery, app.online.lastResult);
      });
    }
  }

  function renderOnlineResults(query, r) {
    var box = $("#online-results");
    if (!box) return;
    var html = "";
    var tracks = (r && r.tracks) || [];
    if (tracks.length) {
      html += '<div class="online-group-head"><span>歌曲</span><span class="online-group-count">' + tracks.length + " 条</span></div>";
      html += tracks.map(function (t, i) { return onlineRowHtml(t, i); }).join("");
    }
    var albums = (r && r.albums) || [];
    var artists = (r && r.artists) || [];
    var playlists = (r && r.playlists) || [];
    // 源只返回歌曲（没有 albums/artists 能力）时，从命中曲目派生分组，
    // 卡片点进去看的是「本次搜索命中的这一组」，不假装是完整专辑/艺术家目录。
    if (!albums.length && tracks.length) albums = deriveOnlineAlbums(tracks);
    if (!artists.length && tracks.length) artists = deriveOnlineArtists(tracks);
    artists = mergeOnlineArtists(artists);
    var expand = (app.online && app.online.expand) || {};
    [["albums", "专辑", albums], ["artists", "艺术家", artists], ["playlists", "歌单", playlists]].forEach(function (g) {
      var kind = g[0];
      var label = g[1];
      var items = g[2];
      if (!items.length) return;
      var expanded = !!expand[kind];
      var shown = expanded ? items : items.slice(0, 12);
      var more = items.length > 12
        ? '<button type="button" class="btn btn-sm btn-ghost" data-online-more="' + kind + '">' +
          (expanded ? "收起" : "查看全部 " + items.length) + "</button>"
        : "";
      html += '<div class="online-group-head"><span>' + label + '</span><span class="online-group-count">' +
        items.length + " 条" + (kind !== "playlists" && !((r && r[kind]) || []).length ? " · 来自搜索结果" : "") + "</span>" +
        '<span style="flex:1"></span>' + more + "</div>" +
        '<div class="album-grid">' +
        shown.map(function (it) { return onlineCardHtml(it, kind); }).join("") +
        "</div>";
    });
    html += onlineErrorsHtml(r && r.errors);
    var playlistCapable = window.XPlayerSources && window.XPlayerSources.list
      ? window.XPlayerSources.list().some(function (s) { return (s.capabilities || []).indexOf("playlists") !== -1; })
      : false;
    if (!playlists.length && tracks.length && playlistCapable) {
      html += '<div class="settings-row-desc">这次没有搜到歌单（源端歌单结果为空），换个关键词试试。</div>';
    }
    if (!html) {
      html = '<div class="settings-row-desc">没有结果' +
        (r && r.errors && r.errors.length ? "（" + r.errors.map(function (e) { return e.name || e.source; }).join("、") + " 失败）" : "") +
        "</div>";
    }
    box.innerHTML = html;
    bindOnlineRows(box, tracks);
    bindOnlineCards(box);
    Array.prototype.forEach.call(box.querySelectorAll("[data-online-more]"), function (btn) {
      btn.addEventListener("click", function () {
        var kind = btn.getAttribute("data-online-more");
        if (!app.online) app.online = {};
        app.online.expand = app.online.expand || {};
        app.online.expand[kind] = !app.online.expand[kind];
        renderOnlineResults(query, r);
      });
    });
  }

  /** 在线搜索入口按钮的文案（源名动态）。 */
  function onlineSearchLabel(canOnline) {
    if (!canOnline) return "去设置 · 音源";
    var list = window.XPlayerSources && window.XPlayerSources.list ? window.XPlayerSources.list() : [];
    return list.length === 1 ? "在 " + list[0].name + " 搜索" : "在线搜索（" + list.length + " 个源）";
  }

  /** 在线曲目的专辑/艺术家归并键：同一张专辑的歌落在同一个 id 上。 */
  function onlineGroupKey(source, kind, rawId, rawName) {
    return "src_" + source + "_" + kind + "_" + String(rawId || rawName || "unknown");
  }

  /** 把在线曲目解析成可交给播放器的 track（优先进本地缓存）。 */
  function buildOnlineTrack(t, url, mime, cached, meta) {
    var m = meta || {};
    var format = formatFromMime(mime);
    var bitrate = Number(m.bitrate) || 0;
    return {
      id: t.id,
      sourceId: t.sourceId,
      sourceName: t.sourceName || "",
      platform: t.platform || "",
      title: t.title,
      artist: t.artist || "未知艺术家",
      album: t.album || "在线",
      albumId: onlineGroupKey(t.source, "al", t.albumId, t.album),
      artistId: onlineGroupKey(t.source, "ar", t.artistId, t.artist),
      albumArtist: t.albumArtist || t.artist || "",
      year: t.year || 0,
      durationMs: t.previewOnly ? Math.min(t.durationMs || 30000, 30000) : (t.durationMs || 0),
      format: format,
      bitrate: bitrate,
      quality: t.quality || (bitrate ? bitrate + "kbps" : ""),
      size: Number(m.size) || 0,
      coverId: null,
      coverUrl: t.coverUrl || "",
      source: t.source,
      src: url,
      cached: !!cached,
      previewOnly: !!(t.previewOnly || m.previewOnly),
      saved: false,
      addedAt: Date.now()
    };
  }

  function rememberOnlineTrack(tr) {
    var existing = window.XPlayerLibrary && XPlayerLibrary.state && XPlayerLibrary.state.byId
      ? XPlayerLibrary.state.byId[tr.id] : null;
    if (existing) {
      existing.src = tr.src;
      existing.cached = tr.cached;
      if (tr.durationMs) existing.durationMs = tr.durationMs;
    } else if (window.XPlayerLibrary && typeof XPlayerLibrary.addTracks === "function") {
      XPlayerLibrary.addTracks([tr]);
    }
    return tr;
  }

  function ensureOnlineTrack(t) {
    var cache = window.XPlayerCache;
    var cachedTry = (cache && typeof cache.tryOpen === "function")
      ? cache.tryOpen(t).catch(function () { return null; })
      : Promise.resolve(null);

    return cachedTry.then(function (hit) {
      if (hit && hit.url) return rememberOnlineTrack(buildOnlineTrack(t, hit.url, hit.mime, true, hit));
      return window.XPlayerSources.resolve(t).then(function (r) {
        // 解析成功后后台落盘：不阻塞播放，失败只记警告
        if (cache && typeof cache.store === "function") {
          try { cache.store(t, r.url, r.mime); } catch (e) { /* 忽略 */ }
        }
        return rememberOnlineTrack(buildOnlineTrack(t, r.url, r.mime, false, r));
      });
    });
  }

  /** 换源：在其它已启用源里找同名版本并播放。
   *  silent = 自动兜底：**不接受 30 秒试听**（只有用户主动换源才允许）。 */
  function switchSourcePlay(t, silent) {
    return window.XPlayerSources.findAlternatives(t, { max: 5, allowPreview: !silent }).then(function (list) {
      if (!list.length) {
        if (!silent) toast("没有找到其它可播的版本", { type: "warn" });
        return false;
      }
      var best = list[0];
      toast("换到「" + best.sourceName + "」：" + best.title + (best.previewOnly ? "（30 秒试听）" : ""), { type: "success" });
      return ensureOnlineTrack(best).then(function (tr) {
        player.playTrack(tr.id, [tr.id]);
        return true;
      });
    }).catch(function () { return false; });
  }

  /** 曲目来源名（本地/内置示例/各音源插件） */
  function sourceNameOf(id) {
    if (!id) return "";
    if (id === "local") return "本地";
    if (id === "demo") return "内置示例";
    var list = (window.XPlayerSources && window.XPlayerSources.list) ? window.XPlayerSources.list() : [];
    for (var i = 0; i < list.length; i++) {
      if (list[i].id === id) return list[i].name;
    }
    return id;
  }

  /** 播放条/正在播放的来源徽标：在线曲目才显示，点一下可换源 */
  function sourceBadgeHtml(track) {
    if (!track || !track.source || track.source === "local" || track.source === "demo") return "";
    var parts = [sourceNameOf(track.source)];
    if (track.previewOnly) parts.push("试听");
    if (track.offline) parts.push("本地");
    else if (track.cached) parts.push("已缓存");
    var cls = "pb-source" + (track.previewOnly ? " is-preview" : "") + (track.cached || track.offline ? " is-cached" : "");
    return '<button type="button" class="' + cls + ' js-source-switch" title="换源（在其它音源里找同款）">' +
      escapeHtml(parts.join(" · ")) + "</button>";
  }

  /** 把当前播放的曲目交给「换源」流程 */
  function switchSourceFromState() {
    var st = player.getState();
    var track = st.trackId ? repo.getTrack(st.trackId) : null;
    if (!track || !track.source || track.source === "local" || track.source === "demo") {
      toast("本地曲目不需要换源", { type: "warn" });
      return;
    }
    switchSourcePlay(track);
  }

  function playOnlineTrack(t, opts) {
    opts = opts || {};
    if (!opts.silent) toast("正在解析「" + t.title + "」…");
    ensureOnlineTrack(t).then(function (tr) {
      var queue = (opts.queue && opts.queue.length) ? opts.queue.slice() : [tr.id];
      var idx = queue.indexOf(tr.id);
      if (idx > 0) {
        queue.splice(idx, 1);
        queue.unshift(tr.id);
      }
      player.playTrack(tr.id, queue);
      var note = tr.cached ? "（本地缓存）" : (t.previewOnly ? "（30 秒试听）" : "");
      var q = tr.bitrate ? " · " + tr.bitrate + "kbps" : "";
      toast("正在播放" + (opts.label ? "「" + opts.label + "」" : "「" + t.title + "」") + note + q, { type: "success" });
    }).catch(function (err) {
      var why = (err && err.message) || "解析失败";
      toast("这个源播不了：" + why, { type: "warn" });
      // 兜底只找**整曲**替代；找不到就直说，绝不偷偷把整曲换成 30 秒试听
      switchSourcePlay(t, true).then(function (ok) {
        if (ok) return;
        toast("没有找到可播的整曲版本；想听 30 秒试听，请在搜索结果里直接点试听源那一条", { type: "warn" });
      });
    });
  }

  function enqueueOnlineTrack(t) {
    toast("正在解析「" + t.title + "」…");
    ensureOnlineTrack(t).then(function (tr) {
      var n = player.appendQueue([tr.id]);
      toast(n ? "已加入队列：" + t.title : "已在队列里：" + t.title, { type: n ? "success" : "warn" });
    }).catch(function (err) {
      toast("解析失败：" + (err.code || "") + " " + err.message, { type: "error" });
    });
  }

  /** 在线曲目加入歌单：歌单里的曲目要能从曲库按 id 找到，所以先「收藏（联网播放）」。 */
  function addOnlineTrackToPlaylist(t, plId) {
    if (!t || !t.id) return false;
    var pl = repo.getPlaylist(plId);
    if (!pl || pl.trackIds.indexOf(t.id) !== -1) return false;
    if (!isSavedTrack(t)) {
      saveOnlineTrackSilent(t);
      if (!isSavedTrack(t)) return false;
    }
    return repo.addTrackToPlaylist(plId, t.id);
  }

  /** 在线结果行的「⋯」菜单：比本地面板菜单多「换源」「入库」。 */
  function openOnlineMenu(t, x, y) {
    var L = window.XPlayerLibrary;
    var saved = isSavedTrack(t);
    var savedTrack = saved && L && L.state && L.state.byId ? L.state.byId[t.id] : null;
    var canDownload = !!(window.XPlayerCache && window.XPlayerCache.available && window.XPlayerCache.available());
    var items = [
      { label: "播放", onSelect: function () { playOnlineTrack(t); } },
      { label: "加入队列", onSelect: function () { enqueueOnlineTrack(t); } },
      { label: "换源播放", onSelect: function () { switchSourcePlay(t); } },
      { separator: true },
      { sublabel: "添加到歌单" }
    ];
    repo.getPlaylists().forEach(function (pl) {
      items.push({
        label: pl.name,
        hint: String(pl.trackIds.length),
        onSelect: function () {
          var cur = repo.getPlaylist(pl.id);
          if (cur && cur.trackIds.indexOf(t.id) !== -1) {
            toast("这首已经在「" + pl.name + "」里了", { type: "warn" });
            return;
          }
          if (addOnlineTrackToPlaylist(t, pl.id)) {
            renderSidebar();
            toast('已添加到「' + pl.name + '」（联网播放）', { type: "success" });
          } else {
            toast("添加失败：曲目没能收进曲库", { type: "error" });
          }
        }
      });
    });
    items.push({
      label: "新建歌单…",
      onSelect: function () {
        // 歌单里只存曲目 id：先把在线曲目落成曲库条目，新建时才能挂进去
        if (!isSavedTrack(t)) saveOnlineTrackSilent(t);
        promptCreatePlaylist(t.id);
      }
    });
    items.push({ separator: true });
    if (!saved) {
      items.push({
        label: canDownload ? "入库（下载到本地）" : "收藏到我的曲库（不能下载）",
        onSelect: function () { saveOnlineTrack(t); }
      });
    } else if (!savedTrack || !savedTrack.offline) {
      if (canDownload) {
        items.push({
          label: "下载到本地",
          onSelect: function () { downloadSavedTrack(savedTrack || t); }
        });
      }
      items.push({
        label: "从我的曲库移除",
        danger: true,
        onSelect: function () { if (savedTrack) removeSavedTrack(savedTrack); }
      });
    } else {
      items.push({
        label: "已下载（从曲库移除）",
        danger: true,
        onSelect: function () { if (savedTrack) removeSavedTrack(savedTrack); }
      });
    }
    items.push({ separator: true });
    items.push({
      label: "查看曲目详情",
      onSelect: function () {
        ensureOnlineTrack(t).then(function (tr) {
          window.location.hash = "#/now";
          void tr;
        }).catch(function () {});
      }
    });
    openMenu(items, x, y);
  }

  /* ---------- 搜索视图（分组 / 查看全部 / 卡片） ---------- */

  var SEARCH_SORT_KEY = "xplayer.searchSort";
  var searchSortValue = null;

  function getSearchSort() {
    if (searchSortValue) return searchSortValue;
    var v = "";
    try { v = localStorage.getItem(SEARCH_SORT_KEY) || ""; } catch (e) { /* 忽略 */ }
    searchSortValue = (v === "duration" || v === "format" || v === "title") ? v : "relevance";
    return searchSortValue;
  }

  function setSearchSort(v) {
    searchSortValue = v;
    try { localStorage.setItem(SEARCH_SORT_KEY, v); } catch (e) { /* 忽略 */ }
  }

  function sortSearchTracks(list) {
    var arr = (list || []).slice();
    var key = getSearchSort();
    if (key === "relevance") return arr;
    arr.sort(function (a, b) {
      if (key === "duration") return (a.durationMs || 0) - (b.durationMs || 0);
      if (key === "format") return String(a.format || "").localeCompare(String(b.format || ""));
      return String(a.title || "").localeCompare(String(b.title || ""), "zh-CN");
    });
    return arr;
  }

  function searchSortSelect() {
    var cur = getSearchSort();
    var opts = [["relevance", "相关度"], ["duration", "时长"], ["format", "格式"], ["title", "标题"]];
    return '<select class="sort-select" id="search-sort" data-testid="search-sort" aria-label="搜索结果排序">' +
      opts.map(function (o) {
        return '<option value="' + o[0] + '"' + (cur === o[0] ? " selected" : "") + ">" + o[1] + "</option>";
      }).join("") + "</select>";
  }

  function searchEmptyBlock(query, canNet, canOnline) {
    var why = canOnline
      ? "可以在线搜一下，或换个关键词。"
      : canNet
        ? "还没有启用在线音源；启用后再搜，或换个关键词。"
        : "当前浏览器没有出网能力：在线搜索需要 XShell v0.3（net.fetch）。本地曲库照常可用。";
    return '<div class="search-empty" data-testid="search-empty">' +
      '<span class="state-icon">' + svgIcon("warn", 24) + "</span>" +
      '<h2 class="state-title">没有找到“' + escapeHtml(query) + "”</h2>" +
      '<p class="state-desc">本地曲库没有匹配项。' + why + "</p>" +
      '<div class="search-empty-actions">' +
      (canOnline
        ? '<button type="button" class="btn btn-sm btn-primary" data-search-online-cta data-testid="search-online-cta">在线搜索</button>'
        : '<button type="button" class="btn btn-sm btn-primary" data-go-sources data-testid="go-sources-empty">去设置 · 音源</button>') +
      '<button type="button" class="btn btn-sm" data-focus-search>换个关键词</button>' +
      "</div></div>";
  }

  function onlineSectionHtml(query, canNet, canOnline) {
    var label = escapeHtml(onlineSearchLabel(canOnline));
    var head = '<div class="section-header"><h2 class="section-title">在线</h2><div class="group-actions">' +
      (canOnline
        ? '<button type="button" class="btn btn-sm" id="btn-online-search" data-testid="online-search">' + label + "</button>"
        : '<button type="button" class="btn btn-sm" data-go-sources data-testid="go-sources">去设置 · 音源</button>') +
      "</div></div>";
    var body = canOnline
      ? '<div class="settings-row-desc" id="online-hint">点按钮在线搜「' + escapeHtml(query) + "」（试听/个人库；不会自动播放）</div>"
      : '<div class="settings-row-desc">' +
        (canNet ? "还没有启用任何在线音源（设置 → 音源）" : "浏览器模式没有出网能力；在线搜索需要 XShell v0.3（net.fetch）。") +
        "</div>";
    return '<div class="search-group" id="search-online" data-testid="search-group-online">' +
      head + '<div id="online-results">' + body + "</div></div>";
  }

  function searchGroupHead(label, count, type, query, withPlay) {
    var href = "#/search?q=" + encodeURIComponent(query) + "&type=" + type;
    return '<div class="section-header"><h2 class="section-title">' + label +
      ' <span class="group-count" data-testid="count-' + type + '">' + count + "</span></h2>" +
      '<div class="group-actions">' +
      (withPlay ? '<button type="button" class="btn btn-sm" data-search-play="' + type + '">播放全部</button>' : "") +
      '<a class="btn btn-sm btn-ghost" href="' + href + '" data-testid="view-all-' + type + '">查看全部</a>' +
      "</div></div>";
  }

  function songsGroupHtml(query, tracks) {
    return '<div class="search-group" id="search-songs" data-testid="search-group-songs">' +
      '<div class="section-header"><h2 class="section-title">歌曲 ' +
      '<span class="group-count" data-testid="count-songs">' + tracks.length + "</span></h2>" +
      '<div class="group-actions">' + searchSortSelect() +
      '<button type="button" class="btn btn-sm" data-search-play="songs" data-testid="play-songs">播放全部</button>' +
      '<a class="btn btn-sm btn-ghost" href="#/search?q=' + encodeURIComponent(query) + '&type=songs" data-testid="view-all-songs">查看全部</a>' +
      "</div></div>" +
      '<div class="songs-view"><div class="track-table-head no-album"><span class="th-btn">#</span><span class="th-btn">标题</span><span class="th-btn th-right">时长</span><span class="th-btn th-right">格式</span></div>' +
      '<div class="vlist-viewport" id="search-tracks" style="max-height:320px" data-testid="search-tracks"></div></div></div>';
  }

  function albumsGroupHtml(query, albums) {
    return '<div class="search-group" id="search-albums" data-testid="search-group-albums">' +
      searchGroupHead("专辑", albums.length, "albums", query, true) +
      '<div class="album-grid">' + albums.slice(0, 6).map(function (a) {
        return albumCardHtml(a, { query: query });
      }).join("") + "</div></div>";
  }

  function artistsGroupHtml(query, artists) {
    return '<div class="search-group" id="search-artists" data-testid="search-group-artists">' +
      searchGroupHead("艺术家", artists.length, "artists", query, true) +
      '<div class="artist-grid">' + artists.slice(0, 3).map(function (a) {
        return artistCardHtml(a, { query: query });
      }).join("") + "</div></div>";
  }

  function playlistsGroupHtml(query, playlists) {
    return '<div class="search-group" id="search-playlists" data-testid="search-group-playlists">' +
      searchGroupHead("歌单", playlists.length, "playlists", query, true) +
      '<div class="album-grid">' + playlists.slice(0, 6).map(function (pl) {
        return playlistCardHtml(pl, { query: query });
      }).join("") + "</div></div>";
  }

  function highlightText(text, query) {
    var q = String(query || "");
    if (!q) return escapeHtml(text);
    var re = new RegExp("(" + escapeReg(escapeHtml(q)) + ")", "ig");
    return escapeHtml(text).replace(re, '<span class="hl">$1</span>');
  }

  function renderSearchView(q, opts) {
    setTopbarTitle("搜索");
    var query = String(q || "");
    searchInput.value = query;
    searchBox.classList.toggle("has-value", query.length > 0);
    app.searchQuery = query;

    if (!query) {
      mount(emptyState({ icon: "info", title: "输入关键词开始搜索", desc: "可以搜歌曲名、艺术家、专辑或歌单。" }));
      return;
    }

    var type = (opts && opts.type) || "";
    var res = repo.search(query);
    if (type) {
      renderSearchAll(query, type, res);
      return;
    }

    var canNet = !!(window.XPlayerSources &&
      typeof window.XPlayerSources.isAvailable === "function" &&
      window.XPlayerSources.isAvailable());
    var sourceCount = (canNet && window.XPlayerSources.list) ? window.XPlayerSources.list().length : 0;
    var canOnline = canNet && sourceCount > 0;

    var tracks = sortSearchTracks(res.tracks || []);
    var albums = res.albums || [];
    var artists = res.artists || [];
    var playlists = res.playlists || [];
    var hasLocal = tracks.length + albums.length + artists.length + playlists.length > 0;

    var html = '<div class="page-scroll search-view" data-testid="search-view">';
    if (!hasLocal) html += searchEmptyBlock(query, canNet, canOnline);
    if (tracks.length) html += songsGroupHtml(query, tracks);
    if (albums.length) html += albumsGroupHtml(query, albums);
    if (artists.length) html += artistsGroupHtml(query, artists);
    if (playlists.length) html += playlistsGroupHtml(query, playlists);
    html += onlineSectionHtml(query, canNet, canOnline);
    html += "</div>";
    mount(html);

    if (tracks.length) {
      var vlist = createVirtualList({
        viewport: $("#search-tracks"),
        rowHeight: 44,
        renderRow: function (track, index) {
          var node = rowsFromHtml(trackRowHtml(track, index, { noAlbum: true }));
          var t = node.querySelector(".tr-title");
          if (t) t.innerHTML = highlightText(track.title, query);
          return node;
        }
      });
      currentVirtualList = vlist;
      vlist.setItems(tracks, { resetScroll: true });
      activeRefresh = function () { vlist.refresh(); };
      bindTrackListInteractions($("#search-tracks"), function () { return vlist.getItems(); });
    }

    bindAlbumGrid($("#search-albums .album-grid"));
    bindArtistGrid($("#search-artists .artist-grid"));
    bindPlaylistGrid($("#search-playlists .album-grid"));
    bindOnlineSearch(query);
    restoreOnlineResults(query);
    bindSearchViewActions(query, { tracks: tracks, albums: albums, artists: artists, playlists: playlists });
    updateTopbarActiveNav();
  }

  function bindSearchViewActions(query, data) {
    Array.prototype.forEach.call(viewHost.querySelectorAll("[data-go-sources]"), function (btn) {
      btn.addEventListener("click", goToSources);
    });
    Array.prototype.forEach.call(viewHost.querySelectorAll("[data-focus-search]"), function (btn) {
      btn.addEventListener("click", function () { searchInput.focus(); searchInput.select(); });
    });
    var cta = viewHost.querySelector("[data-search-online-cta]");
    if (cta) {
      cta.addEventListener("click", function () {
        var b = $("#btn-online-search");
        if (b) b.click();
      });
    }
    var back = viewHost.querySelector("[data-back-search]");
    if (back) {
      back.addEventListener("click", function () { navigate("search", { q: query }); });
    }
    var sortSel = $("#search-sort");
    if (sortSel) {
      sortSel.addEventListener("change", function () {
        setSearchSort(sortSel.value);
        renderSearchView(query, { type: app.route.params.type || "" });
      });
    }
    Array.prototype.forEach.call(viewHost.querySelectorAll("[data-search-play]"), function (btn) {
      btn.addEventListener("click", function () {
        playSearchGroup(btn.getAttribute("data-search-play"), data, query);
      });
    });
  }

  function playSearchGroup(type, data, query) {
    if (type === "albums") return playTracks(tracksOfAlbums(data.albums), "「" + query + "」的专辑");
    if (type === "artists") return playTracks(tracksOfArtists(data.artists), "「" + query + "」的艺术家");
    if (type === "playlists") return playTracks(tracksOfPlaylists(data.playlists), "「" + query + "」的歌单");
    return playTracks(data.tracks, "「" + query + "」的歌曲");
  }

  function tracksOfAlbums(albums) {
    var out = [];
    (albums || []).forEach(function (a) {
      out = out.concat(repo.getAlbumTracks(a.id));
    });
    return out;
  }

  function tracksOfArtists(artists) {
    var out = [];
    (artists || []).forEach(function (a) {
      out = out.concat(repo.getArtistTracks(a.id));
    });
    return out;
  }

  function tracksOfPlaylists(playlists) {
    var out = [];
    (playlists || []).forEach(function (pl) {
      (pl.trackIds || []).forEach(function (id) {
        var t = repo.getTrack(id);
        if (t) out.push(t);
      });
    });
    return out;
  }

  function playTracks(list, label) {
    var playable = (list || []).filter(function (t) { return t && !t.missing; });
    if (!playable.length) {
      toast("没有可播放的曲目", { type: "warn" });
      return;
    }
    player.playTrack(playable[0].id, playable.map(function (t) { return t.id; }));
    toast("正在播放" + (label || ""), { type: "success" });
  }

  function playArtist(id) {
    var artist = repo.getArtist(id);
    playTracks(repo.getArtistTracks(id), "艺术家「" + (artist ? artist.name : "") + "」");
  }

  function playPlaylist(id) {
    var pl = repo.getPlaylist(id);
    if (!pl) return;
    playTracks(tracksOfPlaylists([pl]), "歌单「" + pl.name + "」");
  }

  /** 「查看全部」：带 q 的完整结果页（不再把用户丢回整个曲库）。 */
  function renderSearchAll(query, type, res) {
    var labels = { songs: "歌曲", albums: "专辑", artists: "艺术家", playlists: "歌单" };
    var label = labels[type];
    if (!label) { renderSearchView(query); return; }
    setTopbarTitle(label);
    var items = type === "songs" ? sortSearchTracks(res.tracks || [])
      : type === "albums" ? (res.albums || [])
        : type === "artists" ? (res.artists || [])
          : (res.playlists || []);

    var data = {
      tracks: type === "songs" ? items : sortSearchTracks(res.tracks || []),
      albums: res.albums || [],
      artists: res.artists || [],
      playlists: res.playlists || []
    };

    var html = '<div class="page-scroll search-view" data-testid="search-all">' +
      '<div class="page-header"><div>' +
      '<button type="button" class="btn btn-sm" data-back-search data-testid="back-search">‹ 返回搜索结果</button>' +
      '<h1 class="page-title" style="margin-top:var(--s-3)">' + escapeHtml(query) + " · " + label + "</h1>" +
      '<p class="page-subtitle">共 ' + items.length + " 条</p></div>" +
      '<div class="group-actions">' +
      (items.length ? '<button type="button" class="btn btn-sm btn-primary" data-search-play="' + type + '">播放全部</button>' : "") +
      "</div></div>";

    if (!items.length) {
      html += '<div class="settings-row-desc">这个关键词下没有' + label + "。</div>";
    } else if (type === "songs") {
      html += '<div class="songs-view"><div class="track-table-head no-album">' +
        '<span class="th-btn">#</span><span class="th-btn">标题</span><span class="th-btn th-right">时长</span><span class="th-btn th-right">格式</span>' +
        "</div><div class=\"vlist-viewport\" id=\"search-tracks\" style=\"max-height:calc(100vh - 260px)\" data-testid=\"search-tracks\"></div></div>";
    } else if (type === "albums") {
      html += '<div class="album-grid">' + items.map(function (a) { return albumCardHtml(a, { query: query }); }).join("") + "</div>";
    } else if (type === "artists") {
      html += '<div class="artist-grid">' + items.map(function (a) { return artistCardHtml(a, { query: query }); }).join("") + "</div>";
    } else {
      html += '<div class="album-grid">' + items.map(function (pl) { return playlistCardHtml(pl, { query: query }); }).join("") + "</div>";
    }
    html += "</div>";
    mount(html);

    if (type === "songs" && items.length) {
      var vlist = createVirtualList({
        viewport: $("#search-tracks"),
        rowHeight: 44,
        renderRow: function (track, index) {
          var node = rowsFromHtml(trackRowHtml(track, index, { noAlbum: true }));
          var t = node.querySelector(".tr-title");
          if (t) t.innerHTML = highlightText(track.title, query);
          return node;
        }
      });
      currentVirtualList = vlist;
      vlist.setItems(items, { resetScroll: true });
      activeRefresh = function () { vlist.refresh(); };
      bindTrackListInteractions($("#search-tracks"), function () { return vlist.getItems(); });
    }
    if (type === "albums") bindAlbumGrid(viewHost.querySelector(".album-grid"));
    else if (type === "playlists") bindPlaylistGrid(viewHost.querySelector(".album-grid"));
    else if (type === "artists") bindArtistGrid(viewHost.querySelector(".artist-grid"));
    bindSearchViewActions(query, data);
  }

  function bindArtistGrid(grid) {
    if (!grid) return;
    grid.addEventListener("click", function (e) {
      var playBtn = e.target.closest(".js-artist-play");
      if (playBtn) {
        e.stopPropagation();
        playArtist(playBtn.getAttribute("data-artist"));
        return;
      }
      var card = e.target.closest("[data-artist]");
      if (card) navigate("artist", { id: card.getAttribute("data-artist") });
    });
    grid.addEventListener("keydown", function (e) {
      if (e.key !== "Enter") return;
      var card = e.target.closest("[data-artist]");
      if (card) navigate("artist", { id: card.getAttribute("data-artist") });
    });
  }

  function bindPlaylistGrid(grid) {
    if (!grid) return;
    grid.addEventListener("click", function (e) {
      var playBtn = e.target.closest(".js-playlist-play");
      if (playBtn) {
        e.stopPropagation();
        playPlaylist(playBtn.getAttribute("data-playlist"));
        return;
      }
      var card = e.target.closest("[data-playlist]");
      if (card) navigate("playlist", { id: card.getAttribute("data-playlist") });
    });
    grid.addEventListener("keydown", function (e) {
      if (e.key !== "Enter") return;
      var card = e.target.closest("[data-playlist]");
      if (card) navigate("playlist", { id: card.getAttribute("data-playlist") });
    });
  }

  /* ---------- 在线曲库（专辑 / 艺术家 / 歌单） ---------- */

  function onlineCardHtml(item, kind) {
    var title = item.title || item.name || "";
    var sub;
    if (kind === "albums") {
      sub = [item.artist, item.year || ""].filter(Boolean).join(" · ");
    } else if (kind === "artists") {
      sub = item.albumCount ? item.albumCount + " 张专辑" : "";
    } else {
      sub = item.trackCount ? item.trackCount + " 首" : "";
      if (sub && item.sourceName) sub += " · " + item.sourceName;
    }
    if (!sub) sub = item.sourceName || "";
    var synth = item.synthetic
      ? ' data-online-synthetic="1" data-online-key="' + escapeHtml(item.key || "") + '"'
      : "";
    var play = '<button type="button" class="card-play-fab js-online-play" data-online-kind="' + kind +
      '" data-online-id="' + escapeHtml(item.id) + '" data-online-title="' + escapeHtml(title) + '"' + synth +
      ' title="播放全部" aria-label="播放 ' + escapeHtml(title) + '">' + svgIcon("play", 14) + "</button>";
    return '<div class="album-card is-online" data-online-kind="' + kind + '" data-online-id="' + escapeHtml(item.id) + '"' + synth +
      ' tabindex="0" data-testid="online-card">' +
      '<div class="album-cover-wrap">' + coverBox({ key: item.id, label: title, hasArt: true, url: item.coverUrl || "" }) + play + "</div>" +
      '<div class="album-meta">' +
      '<span class="album-title">' + escapeHtml(title) + "</span>" +
      '<span class="album-artist">' + escapeHtml(sub) + "</span>" +
      "</div></div>";
  }

  function onlineTabsHtml(tabs, tab) {
    return '<div style="display:flex;gap:var(--s-2)">' + tabs.map(function (t) {
      return '<button type="button" class="btn btn-sm' + (tab === t[0] ? " btn-primary" : "") +
        '" data-online-tab="' + t[0] + '">' + t[1] + "</button>";
    }).join("") + "</div>";
  }

  function renderOnlineView() {
    var kind = app.route.params.kind;
    var id = app.route.params.id;
    if (kind && id) {
      renderOnlineDetail(kind, id);
      return;
    }
    setTopbarTitle("在线");
    var S = window.XPlayerSources;
    if (!S || !S.browseAvailable) {
      mount(emptyState({ icon: "info", title: "还没有在线音源", desc: "去 设置 → 音源 启用一个。" }));
      return;
    }
    if (!S.browseAvailable()) {
      mount(emptyState({
        icon: "info",
        title: "当前音源不支持浏览",
        desc: "只有声明了 albums / artists / playlists 能力的音源才会出现在这里。搜索页仍然可以在线搜歌。"
      }));
      return;
    }

    var caps = S.browseCaps();
    if (!app.online) app.online = {};
    var tabs = [];
    if (caps.albums) tabs.push(["albums", "专辑"]);
    if (caps.artists) tabs.push(["artists", "艺术家"]);
    if (caps.playlists) tabs.push(["playlists", "歌单"]);
    if (!app.online.tab || !tabs.some(function (t) { return t[0] === app.online.tab; })) {
      app.online.tab = tabs[0][0];
    }
    var tab = app.online.tab;

    // 源声明了 playlists 但没有列表接口：给「搜歌单」，不要显示一个永远空的列表
    if (tab === "playlists" && !S.supports("listPlaylists")) {
      var plSources = S.capSources("playlists");
      mount(
        '<div class="page-scroll">' +
        '<div class="page-header"><div><h1 class="page-title">在线</h1>' +
        '<p class="page-subtitle">在支持歌单的源里按关键词搜歌单 · 也可以直接在搜索页搜</p></div>' +
        onlineTabsHtml(tabs, tab) + "</div>" +
        '<div class="online-playlist-search">' +
        '<input type="text" class="text-input" id="online-playlist-q" data-testid="online-playlist-search" ' +
        'placeholder="搜歌单，例如：ZARD / 摇滚 / 深夜" autocomplete="off" aria-label="搜在线歌单" />' +
        '<button type="button" class="btn btn-primary" id="online-playlist-search-btn">搜歌单</button>' +
        "</div>" +
        '<div id="online-grid" class="album-grid"><div class="settings-row-desc">输入关键词后搜歌单；结果点卡片进在线歌单详情。</div></div>' +
        "</div>"
      );
      var plGrid = $("#online-grid");
      var plInput = $("#online-playlist-q");
      function runPlaylistSearch() {
        var q = String(plInput.value || "").trim();
        if (!q) {
          plGrid.innerHTML = '<div class="settings-row-desc">先输入关键词</div>';
          return;
        }
        plGrid.innerHTML = '<div class="settings-row-desc">正在搜「' + escapeHtml(q) + "」…</div>";
        window.XPlayerSources.search(q, { sources: plSources, limit: 200, timeoutMs: 12000 }).then(function (r) {
          var list = (r && r.playlists) || [];
          if (!list.length) {
            plGrid.innerHTML = '<div class="settings-row-desc">没有搜到歌单' +
              (r && r.errors && r.errors.length ? "（部分源失败）" : "") + "，换个关键词试试。</div>";
            return;
          }
          plGrid.innerHTML = list.map(function (it) { return onlineCardHtml(it, "playlists"); }).join("");
          bindOnlineCards(plGrid);
        }).catch(function (e) {
          plGrid.innerHTML = '<div class="settings-row-desc">搜索失败：' + escapeHtml((e && e.message) || e) + "</div>";
        });
      }
      $("#online-playlist-search-btn").addEventListener("click", runPlaylistSearch);
      plInput.addEventListener("keydown", function (e) { if (e.key === "Enter") runPlaylistSearch(); });
      onView(function (e) {
        var t = e.target.closest("[data-online-tab]");
        if (t) {
          app.online.tab = t.getAttribute("data-online-tab");
          renderOnlineView();
        }
      });
      return;
    }

    mount(
      '<div class="page-scroll">' +
      '<div class="page-header"><div><h1 class="page-title">在线</h1>' +
      '<p class="page-subtitle">来自已启用的在线音源 · 支持直接搜索（搜索页「在线」分组）</p></div>' +
      onlineTabsHtml(tabs, tab) +
      "</div>" +
      '<div id="online-grid" class="album-grid"><div class="settings-row-desc">加载中…</div></div>' +
      "</div>"
    );

    var grid = $("#online-grid");
    var load = tab === "albums" ? S.listAlbums({ limit: 60 })
      : tab === "artists" ? S.listArtists()
        : S.listPlaylists();

    load.then(function (items) {
      if (!grid) return;
      if (!items.length) {
        grid.innerHTML = '<div class="settings-row-desc">这个音源没有返回条目（可能是空库或接口受限）</div>';
        return;
      }
      grid.innerHTML = items.map(function (it) { return onlineCardHtml(it, tab); }).join("");
      bindOnlineCards(grid);
    }).catch(function (e) {
      if (grid) grid.innerHTML = '<div class="settings-row-desc">加载失败：' + escapeHtml(e.message || String(e)) + "</div>";
    });

    onView(function (e) {
      var t = e.target.closest("[data-online-tab]");
      if (t) {
        app.online.tab = t.getAttribute("data-online-tab");
        renderOnlineView();
      }
    });
  }

  function onlineBack() {
    var q = app.online && app.online.lastQuery;
    if (q) navigate("search", { q: q });
    else navigate("online");
  }

  function renderOnlineDetail(kind, id) {
    var S = window.XPlayerSources;
    var isPlaylist = kind === "playlist" || kind === "playlists";
    var sourceId = String(id || "").split(":")[0];
    var sourceName = sourceNameOf(sourceId);
    setTopbarTitle(isPlaylist ? "在线歌单" : "在线");
    var fn = kind === "artists" || kind === "artist" ? S.getArtist
      : isPlaylist ? S.getPlaylist
        : S.getAlbum;

    var state = {
      info: {},
      tracks: [],
      seen: Object.create(null),
      page: 1,
      total: 0,
      hasMore: false,
      loading: false,
      paged: false,
      fillBudget: 0,
      mounted: false
    };

    function currentTitle() {
      return state.info.title || state.info.name || "详情";
    }
    function isActiveView() {
      return app.route.name === "online" && app.route.params.id === id;
    }

    function paintError(msg) {
      mount('<div class="page-scroll" data-testid="online-detail-error">' +
        '<div class="page-header"><div>' +
        '<button type="button" class="btn btn-sm" data-online-back>‹ 返回</button>' +
        '<h1 class="page-title" style="margin-top:var(--s-3)">在线条目加载失败</h1>' +
        '<p class="page-subtitle">' + escapeHtml(msg) + "</p></div></div>" +
        '<div class="detail-actions"><button type="button" class="btn btn-primary" data-online-retry>重试</button></div>' +
        "</div>");
      onView(function (e) {
        if (e.target.closest("[data-online-back]")) onlineBack();
        else if (e.target.closest("[data-online-retry]")) renderOnlineDetail(kind, id);
      });
    }

    function fetchPage(page) {
      return Promise.resolve(fn.call(S, id, page > 1 ? { page: page } : undefined));
    }

    /** 头部元信息：歌单显示「已载入 X / 共 N 首」，专辑/艺术家保持原有信息。 */
    function metaPieces() {
      var tracks = state.tracks;
      var pieces = [];
      if (isPlaylist) {
        var total = state.total || tracks.length;
        pieces.push(tracks.length < total ? "已载入 " + tracks.length + " / 共 " + total + " 首" : total + " 首");
      } else {
        if (state.info.artist) pieces.push(state.info.artist);
        if (state.info.year) pieces.push(String(state.info.year));
        pieces.push(tracks.length + " 首");
      }
      if (sourceName) pieces.push(sourceName);
      return pieces;
    }

    function updateMeta() {
      var node = $("#online-detail-meta");
      if (!node) return;
      node.innerHTML = metaPieces().map(function (x) {
        return "<span>" + escapeHtml(x) + "</span>";
      }).join("<span>·</span>");
    }

    function appendTracks(list) {
      var rowsBox = $("#online-detail-rows");
      if (!rowsBox) return 0;
      var html = "";
      var added = 0;
      (list || []).forEach(function (t) {
        if (!t || !t.id || state.seen[t.id]) return;
        state.seen[t.id] = true;
        html += onlineRowHtml(t, state.tracks.length, { detail: true });
        state.tracks.push(t);
        added += 1;
      });
      if (!added) return 0;
      if (state.tracks.length === added) rowsBox.innerHTML = ""; // 去掉「没有曲目」占位
      var wrap = document.createElement("div");
      wrap.innerHTML = html;
      bindOnlineRows(wrap, state.tracks);
      while (wrap.firstChild) rowsBox.appendChild(wrap.firstChild);
      return added;
    }

    function updateActionsDisabled() {
      Array.prototype.forEach.call(
        viewHost.querySelectorAll("[data-online-detail-play],[data-online-detail-queue],[data-online-detail-saveplaylist],[data-online-detail-download],[data-online-detail-save]"),
        function (btn) { btn.disabled = !state.tracks.length; }
      );
    }

    function updateFoot() {
      var foot = $("#online-detail-foot");
      if (!foot) return;
      if (state.hasMore) {
        state.paged = true;
        foot.setAttribute("data-online-load-more", "1");
        foot.innerHTML = '<div class="online-load-more">' +
          '<button type="button" class="btn btn-sm" data-online-load-more-btn' + (state.loading ? " disabled" : "") + ">" +
          (state.loading ? "加载中…" : "加载更多") + "</button>" +
          '<span class="settings-row-desc" data-testid="online-playlist-truncated">已载入 ' + state.tracks.length +
          " / 共 " + (state.total || "?") + " 首 · 滚动到底会自动加载</span></div>";
      } else {
        foot.removeAttribute("data-online-load-more");
        foot.innerHTML = state.paged
          ? '<div class="settings-row-desc">已全部载入（' + state.tracks.length + " 首）</div>"
          : "";
      }
    }

    /** 「加载更多」是否已经滚到视口附近（含 300px 预取）。 */
    function footNearViewport() {
      var foot = $("#online-detail-foot");
      if (!foot || typeof foot.getBoundingClientRect !== "function") return false;
      var r = foot.getBoundingClientRect();
      return r.top < (window.innerHeight || 0) + 300;
    }

    /** 首屏/翻页后如果「加载更多」已经在眼前，自动补几页（短列表不必等用户滚动）。 */
    function autoFill() {
      if (!state.hasMore || state.loading || !isActiveView()) return;
      if (state.fillBudget >= 5) return;
      if (!footNearViewport()) return;
      state.fillBudget = (state.fillBudget || 0) + 1;
      setTimeout(function () {
        if (!isActiveView() || !state.hasMore || state.loading) return;
        if (!footNearViewport()) return;
        loadMore();
      }, 60);
    }

    function loadMore() {
      if (state.loading || !state.hasMore || !state.mounted) return;
      if (!isActiveView()) return;
      state.loading = true;
      updateFoot();
      var next = state.page + 1;
      fetchPage(next).then(function (res) {
        if (!isActiveView() || !$("#online-detail-rows")) return;
        state.page = Number(res && res.page) || next;
        state.total = Number(res && res.total) || state.total;
        var added = appendTracks((res && res.tracks) || []);
        // 源不认 page 或重复返回同一页时，别死循环
        state.hasMore = !!(res && res.hasMore) && added > 0;
        state.loading = false;
        updateMeta();
        updateActionsDisabled();
        updateFoot();
        autoFill();
      }).catch(function (e) {
        if (!isActiveView()) return;
        state.loading = false;
        updateFoot();
        toast("加载下一页失败：" + ((e && e.message) || e), { type: "error" });
      });
    }

    function playLoadedTracks() {
      if (!state.tracks.length) {
        toast("这个在线条目里没有可播放的曲目", { type: "warn" });
        return;
      }
      window.XPlayerLibrary.addTracks(state.tracks);
      playOnlineTrack(state.tracks[0], {
        queue: state.tracks.map(function (t) { return t.id; }),
        label: currentTitle()
      });
    }

    function queueLoadedTracks() {
      if (!state.tracks.length) {
        toast("这个在线条目里没有可播放的曲目", { type: "warn" });
        return;
      }
      window.XPlayerLibrary.addTracks(state.tracks);
      var n = player.appendQueue(state.tracks.map(function (t) { return t.id; }));
      toast(n ? "已加入 " + n + " 首到队列" : "已经在队列里了", { type: n ? "success" : "warn" });
    }

    function onDetailClick(e) {
      if (e.target.closest("[data-online-back]")) { onlineBack(); return; }
      if (e.target.closest("[data-online-load-more-btn]")) { state.fillBudget = 0; loadMore(); return; }
      if (e.target.closest("[data-online-detail-play]")) { playLoadedTracks(); return; }
      if (e.target.closest("[data-online-detail-queue]")) { queueLoadedTracks(); return; }
      if (e.target.closest("[data-online-detail-saveplaylist]")) {
        saveOnlinePlaylist(state.tracks, currentTitle(), { trackCount: state.total });
        return;
      }
      if (e.target.closest("[data-online-detail-download]")) {
        downloadOnlineTracks(state.tracks, currentTitle());
        return;
      }
      if (e.target.closest("[data-online-detail-save]")) {
        saveOnlineTracks(state.tracks, currentTitle());
      }
    }

    function mountShell() {
      var info = state.info;
      var title = currentTitle();
      var back = '<button type="button" class="btn btn-sm" data-online-back data-testid="online-back">‹ 返回</button>';
      var actions = '<div class="detail-actions" data-testid="online-detail-actions">' +
        '<button type="button" class="btn btn-primary" data-online-detail-play disabled>' + svgIcon("play", 16) + "播放全部</button>" +
        '<button type="button" class="btn" data-online-detail-queue disabled>加入队列</button>';
      if (isPlaylist) {
        actions += '<button type="button" class="btn btn-primary" data-online-detail-saveplaylist disabled' +
          ' title="把整个歌单存进「我的歌单」，之后不用再找它">' + svgIcon("plus", 16) + "保存为我的歌单</button>" +
          '<button type="button" class="btn" data-online-detail-download disabled title="逐首下载到本地（会先确认）">下载整个歌单</button>' +
          '<button type="button" class="btn" data-online-detail-save disabled title="只收藏到曲库，不下载；单曲可在 ⋯ 菜单里入库下载">收藏到曲库</button>';
      } else {
        actions += '<button type="button" class="btn" data-online-detail-download disabled title="逐首下载到本地（会先确认）">下载整张</button>' +
          '<button type="button" class="btn" data-online-detail-save disabled title="只收藏到曲库，不下载整张；单曲可在 ⋯ 菜单里入库下载">收藏整张</button>';
      }
      actions += "</div>";

      var header;
      if (isPlaylist) {
        header = '<div style="margin-bottom:var(--s-3)">' + back + "</div>" +
          '<div class="detail-hero">' +
          '<div class="detail-cover" data-testid="online-detail-cover">' +
          coverBox({ key: id, label: title, hasArt: !!info.coverUrl, url: info.coverUrl || "" }) + "</div>" +
          '<div class="detail-info">' +
          '<span class="detail-kicker">在线歌单</span>' +
          '<h1 class="detail-title">' + escapeHtml(title) + "</h1>" +
          '<div class="detail-meta" id="online-detail-meta"></div>' +
          actions +
          "</div></div>";
      } else {
        header = '<div class="page-header"><div>' + back +
          '<h1 class="page-title" style="margin-top:var(--s-3)">' + escapeHtml(title) + "</h1>" +
          '<p class="page-subtitle" id="online-detail-meta"></p></div>' + actions + "</div>";
      }

      mount('<div class="page-scroll" data-testid="online-detail"' + (isPlaylist ? ' data-online-kind="playlist"' : "") + ">" +
        header +
        '<div id="online-detail-rows"></div>' +
        '<div id="online-detail-foot"></div>' +
        '<div class="settings-row-desc" style="margin-top:var(--s-4)">在线条目只提供试听或你自己的服务器流；播放失败时可在播放条点来源换源。' +
        (isPlaylist ? "「保存为我的歌单」不下载文件，只保存已载入的曲目，播放时按需解析。" : "") + "</div>" +
        "</div>");
      state.mounted = true;
      onView(onDetailClick);
      // 滚动到底自动加载下一页（page-scroll 自己滚动，不依赖 window 滚动）
      var scroller = viewHost.querySelector(".page-scroll");
      if (scroller) {
        scroller.addEventListener("scroll", function () {
          if (!isActiveView() || state.loading || !state.hasMore) return;
          state.fillBudget = 0;
          if (!footNearViewport()) return;
          loadMore();
        }, { passive: true });
      }
    }

    mount('<div class="page-scroll"><div class="settings-row-desc">加载中…</div></div>');

    function loadDetail(attempt) {
      fetchPage(1).then(function (res) {
        if (!isActiveView()) return;
        state.info = (res && res.info) || {};
        state.page = Number(res && res.page) || 1;
        state.total = Number(res && res.total) || Number(state.info.trackCount) || 0;
        state.hasMore = !!(res && res.hasMore);
        mountShell();
        appendTracks((res && res.tracks) || []);
        var rowsBox = $("#online-detail-rows");
        if (rowsBox && !state.tracks.length) {
          rowsBox.innerHTML = '<div class="settings-row-desc">没有曲目</div>';
        }
        updateMeta();
        updateActionsDisabled();
        updateFoot();
        autoFill();
      }).catch(function (e) {
        var msg = (e && e.message) || String(e);
        // 冷启动直接打开分享链接时，插件注册可能还没完成：短暂重试，别把用户丢到错误页
        if (attempt < 12 && /没启用|ENOENT|EUNSUPPORTED/.test(msg) &&
            app.route.name === "online" && app.route.params.id === id) {
          setTimeout(function () { loadDetail(attempt + 1); }, 300);
          return;
        }
        paintError(msg);
      });
    }
    loadDetail(0);
  }

  function goToSources() {
    navigate("settings");
    setTimeout(function () {
      var node = document.getElementById("plugins-card-body");
      if (node && node.scrollIntoView) node.scrollIntoView({ block: "center" });
    }, 80);
  }

  /* ---------- P7 Now Playing ---------- */

  /**
   * 取歌词：本地曲库同步取；在线曲目异步问插件（拿到后自动重渲染）。
   * 失败/没有时间戳的歌词会被 lyric.js 记成 miss，不会反复请求。
   */
  function lyricOf(track) {
    if (!track) return null;
    var local = repo.getLyric(track.id);
    if (local && local.lines && local.lines.length) return local;
    if (!window.XPlayerLyric) return local;

    var hit = window.XPlayerLyric.cached(track);
    if (hit) return hit;

    window.XPlayerLyric.fetchFor(track).then(function (ly) {
      if (!ly) return;
      var st = player.getState();
      if (st.trackId !== track.id) return;
      if (app.route.name === "now") renderNowView();
      if (app.miniOverlayOpen) renderMiniOverlay();
    });
    return local;
  }

  function renderNowView() {
    setTopbarTitle("现在播放");
    var st = player.getState();
    var track = st.trackId ? repo.getTrack(st.trackId) : null;
    var lyric = lyricOf(track);

    var leftHtml =
      '<div class="now-left">' +
      '<div class="now-cover-frame">' +
      (track ? coverBox({ key: track.coverId || track.album, label: track.album, hasArt: Boolean(track.coverId), url: track.coverUrl || '' }) : coverBox({ key: "empty", label: "♪" })) +
      "</div>" +
      '<div class="now-meta">' +
      '<h1 class="now-title">' + escapeHtml(track ? track.title : "未在播放") + "</h1>" +
      (track
        ? '<span class="now-sub">' + escapeHtml(track.artist) + '<span>·</span><a class="tr-link js-album-link" data-album="' + track.albumId + '">' + escapeHtml(track.album) + "</a><span>·</span><span>" + track.format + "</span></span>" + sourceBadgeHtml(track)
        : '<span class="now-sub">从曲库挑一首歌开始吧</span>') +
      '<div class="now-actions">' +
      '<button type="button" class="btn btn-primary js-now-toggle">' + svgIcon(st.status === "playing" ? "pause" : "play", 16) + (st.status === "playing" ? "暂停" : "播放") + "</button>" +
      '<button type="button" class="btn js-now-enqueue">' + svgIcon("plus", 16) + "加入队列</button>" +
      "</div></div></div>";

    var rightHtml =
      '<div class="now-right">' +
      '<div class="now-lyric-toolbar">' +
      '<button type="button" class="icon-btn icon-btn-sm js-overlay-toggle" title="桌面歌词 (L)">' + svgIcon("lyrics", 16) + "</button>" +
      "</div>" +
      '<div class="lyric-viewport" id="lyric-viewport"><div class="lyric-track" id="lyric-track"></div></div>' +
      "</div>";

    mount('<div class="now-view">' + leftHtml + rightHtml + "</div>");
    renderLyricPane(lyric, st);

    onView(function (e) {
      var line = e.target.closest(".lyric-line");
      if (line && line.dataset.t != null) {
        player.seek(Number(line.dataset.t));
        return;
      }
      if (e.target.closest(".js-now-toggle")) {
        player.togglePlay();
        renderNowView();
        return;
      }
      if (e.target.closest(".js-now-enqueue")) {
        var s = player.getState();
        if (s.trackId) {
          player.appendQueue([s.trackId]);
          toast("已加入队列", { type: "success" });
        }
      }
      if (e.target.closest(".js-overlay-toggle")) {
        toggleMiniOverlay();
      }
    });
  }

  var lyricCacheKey = null;

  /** 这一行走逐字填充还是整行扫光——渲染和更新进度必须同一口径。 */
  function lyricLineUsesWords(lyric, line) {
    return !!(lyric && lyric.hasWordLevel && line && line.words && line.words.length);
  }

  function renderLyricPane(lyric, st) {
    var trackEl = $("#lyric-track");
    if (!trackEl) return;

    if (!lyric) {
      trackEl.innerHTML =
        '<div class="lyric-placeholder">' + svgIcon("lyrics", 36) + "<p>暂无歌曲</p></div>";
      return;
    }
    if (lyric.lines.length === 0) {
      trackEl.innerHTML =
        '<div class="lyric-placeholder">' + svgIcon("music", 36) + "<p>纯音乐，请欣赏</p></div>";
      return;
    }

    var cacheKey = st.trackId + "|" + lyric.lines.length;
    if (lyricCacheKey !== cacheKey) {
      lyricCacheKey = cacheKey;
      var html = "";
      lyric.lines.forEach(function (line, i) {
        var inner;
        if (lyricLineUsesWords(lyric, line)) {
          inner = line.words.map(function (w) {
            return '<span class="lrc-word" data-wt="' + w.t + '" data-wd="' + w.d + '" style="--wp:0%">' + escapeHtml(w.w) + "</span>";
          }).join("");
        } else {
          inner = '<span class="lrc-line-sweep" style="--lp:0%">' + escapeHtml(line.text) + "</span>";
        }
        html +=
          '<div class="lyric-line" data-index="' + i + '" data-t="' + line.t + '">' +
          inner +
          (line.tr ? '<span class="lyric-tr">' + escapeHtml(line.tr) + "</span>" : "") +
          "</div>";
      });
      trackEl.innerHTML = html;
    }

    updateLyricPaneProgress(lyric, st);
  }

  function updateLyricPaneProgress(lyric, st) {
    var trackEl = $("#lyric-track");
    var viewport = $("#lyric-viewport");
    if (!trackEl || !viewport || !lyric || !lyric.lines.length) return;

    var pos = st.positionMs;
    var lines = lyric.lines;
    var activeIdx = -1;
    for (var i = lines.length - 1; i >= 0; i--) {
      if (pos >= lines[i].t) { activeIdx = i; break; }
    }
    if (activeIdx === -1) activeIdx = 0;

    var lineNodes = trackEl.children;
    for (var k = 0; k < lineNodes.length; k++) {
      lineNodes[k].classList.toggle("is-active", k === activeIdx);
    }

    // Word-level or line-level progress on active line
    var activeNode = lineNodes[activeIdx];
    var activeLine = lines[activeIdx];
    if (activeNode) {
      if (lyricLineUsesWords(lyric, activeLine)) {
        var words = activeNode.querySelectorAll(".lrc-word");
        words.forEach(function (w) {
          var wt = Number(w.dataset.wt);
          var wd = Number(w.dataset.wd) || 1;
          var pct = Math.max(0, Math.min(1, (pos - wt) / wd)) * 100;
          w.style.setProperty("--wp", pct + "%");
        });
      } else {
        var sweep = activeNode.querySelector(".lrc-line-sweep");
        if (sweep && window.XPlayerLyric && window.XPlayerLyric.lineFill) {
          // 整行 LRC：按估算演唱时长左→右填满，唱完停住（不跟到下一句）
          var lp = window.XPlayerLyric.lineFill(activeLine, lines[activeIdx + 1] || null, pos) * 100;
          sweep.style.setProperty("--lp", lp + "%");
        }
      }

      // Center active line via transform (never scrollTop animation)
      var offset = activeNode.offsetTop + activeNode.offsetHeight / 2 - viewport.clientHeight / 2;
      trackEl.style.transform = "translateY(" + -Math.max(0, offset) + "px)";
    }
  }

  /* ---------- P8 Settings ---------- */
  /* ---------- 启动界面偏好 ---------- */
  var STARTUP_KEY = "xplayer.startupMode";

  function getStartupMode() {
    try {
      var saved = localStorage.getItem(STARTUP_KEY);
      if (saved) return saved;
    } catch (e) { /* 隐私模式下忽略 */ }
    // 没设过：默认「记住上次」——壳与浏览器同一口径（与 index.html 的启动判断一致）
    return "last";
  }

  function setStartupMode(mode) {
    try {
      localStorage.setItem(STARTUP_KEY, mode);
    } catch (e) {
      /* 忽略 */
    }
  }

  function renderSettingsView() {
    setTopbarTitle("设置");
    var libSupported = !!(window.XPlayerLibrary && window.XPlayerLibrary.supported);
    var dirs = repo.getDirectories();
    var prefs = app.preferences;

    function toggleRow(title, desc, key) {
      return (
        '<div class="settings-row"><div class="settings-row-info"><span class="settings-row-title">' + escapeHtml(title) + "</span>" +
        '<span class="settings-row-desc">' + escapeHtml(desc) + "</span></div>" +
        '<button type="button" class="toggle" role="switch" aria-checked="' + (prefs[key] ? "true" : "false") + '" data-pref="' + key + '"></button></div>'
      );
    }

    mount(
      '<div class="page-scroll"><div class="settings-wrap">' +
      '<div><h1 class="page-title">设置</h1><p class="page-subtitle">曲库、播放、歌词与外观</p></div>' +

      '<section class="settings-card"><div class="settings-card-head"><h2 class="section-title">曲库目录</h2>' +
      '<button type="button" class="btn btn-sm" id="btn-add-dir">' + svgIcon("plus", 14) + (libSupported ? "选择音乐文件夹" : "添加文件夹") + "</button></div>" +
      dirs.map(function (d) {
        var broken = d.status === "broken";
        return (
          '<div class="settings-row' + (broken ? " is-broken" : "") + '" data-dir="' + d.id + '">' +
          '<div class="settings-row-info">' +
          '<span class="settings-row-title"><span class="status-dot ' + (broken ? "is-warn" : "is-ok") + '"></span>' +
          '<span class="dir-path">' + escapeHtml(d.path) + "</span>" +
          '<span class="dir-tag">' + escapeHtml(d.type) + "</span></span>" +
          (broken
            ? '<span class="settings-row-warn">这个文件夹找不到了，可能被移动或重命名。</span>'
            : '<span class="settings-row-desc">' + formatCount(d.trackCount) + " 首歌曲</span>") +
          "</div>" +
          '<div class="settings-actions">' +
          '<button type="button" class="btn btn-sm js-dir-recheck" data-dir="' + d.id + '">重新检查</button>' +
          '<button type="button" class="btn btn-sm js-dir-remove" data-dir="' + d.id + '">移除</button>' +
          "</div></div>"
        );
      }).join("") +
      "</section>" +

      '<section class="settings-card"><div class="settings-card-head"><h2 class="section-title">运行环境</h2>' +
      '<div style="display:flex;gap:var(--s-2)">' +
      '<a class="btn btn-sm" href="source-check.html">音源自检</a>' +
      '<a class="btn btn-sm" id="btn-host-check" href="host-check.html">接入自检</a></div></div>' +
      '<div id="host-card-body"><div class="settings-row"><div class="settings-row-info">' +
      '<span class="settings-row-desc">正在检测宿主能力…</span></div></div></div>' +
      "</section>" +

      '<section class="settings-card"><div class="settings-card-head"><h2 class="section-title">音源</h2>' +
      '<div style="display:flex;gap:var(--s-2)">' +
      '<a class="btn btn-sm" href="plugin-check.html">诊断</a>' +
      '<button type="button" class="btn btn-sm" id="btn-plugins-rescan">重新扫描</button></div></div>' +
      '<div id="plugins-card-body"></div></section>' +

      '<section class="settings-card"><div class="settings-card-head"><h2 class="section-title">播放</h2></div>' +
      '<div class="settings-row"><div class="settings-row-info"><span class="settings-row-title">启动时打开</span>' +
      '<span class="settings-row-desc">「记住上次」= 上次停在哪个界面，下次就开哪个</span></div>' +
      '<select class="select-input" id="select-startup">' +
      '<option value="last">记住上次</option>' +
      '<option value="main">完整界面</option>' +
      '<option value="mini">迷你播放器</option>' +
      "</select></div>" +
      toggleRow("无缝播放", "在曲目之间消除间隙", "gapless") +
      toggleRow("音量归一化", "统一不同曲目的响度", "normalize") +
      toggleRow("淡入淡出", "切歌时平滑过渡", "fade") +
      "</section>" +

      '<section class="settings-card"><div class="settings-card-head"><h2 class="section-title">歌词</h2></div>' +
      '<div class="settings-row"><div class="settings-row-info"><span class="settings-row-title">迷你播放器窗</span>' +
      '<span class="settings-row-desc">独立小窗，常驻桌面；主窗口可以最小化</span></div>' +
      '<div class="settings-actions"><button type="button" class="btn btn-sm" id="btn-open-mini-settings">打开</button></div></div>' +
      toggleRow("启用桌面歌词窗", "独立桌面歌词窗；Ctrl+Alt+O 切换编辑 / 穿透", "desktopLyric") +
      '<div class="settings-row"><div class="settings-row-info"><span class="settings-row-title">桌面歌词字号</span>' +
      '<span class="settings-row-desc">当前 ' + prefs.overlayFontSize + "px（范围 24–72）</span></div>" +
      '<div class="settings-actions"><input type="range" min="24" max="72" value="' + prefs.overlayFontSize + '" id="range-overlay-size" style="width:160px"></div></div>' +
      '<div class="settings-row"><div class="settings-row-info"><span class="settings-row-title">桌面歌词样式</span>' +
      '<span class="settings-row-desc">选择显示的行数</span></div>' +
      '<select class="select-input" id="select-overlay-style">' +
      '<option value="two-line"' + (prefs.overlayStyle === "two-line" ? " selected" : "") + ">两行模式</option>" +
      '<option value="single-line"' + (prefs.overlayStyle === "single-line" ? " selected" : "") + ">单行模式</option>" +
      "</select></div>" +
      "</section>" +

      '<section class="settings-card"><div class="settings-card-head"><h2 class="section-title">外观</h2></div>' +
      '<div class="settings-row"><div class="settings-row-info"><span class="settings-row-title">主题</span>' +
      '<span class="settings-row-desc">浅色主题将在二期提供</span></div>' +
      '<select class="select-input" id="select-theme"><option value="dark">深色</option><option value="light" disabled>浅色（即将推出）</option></select></div>' +
      '<div class="settings-row"><div class="settings-row-info"><span class="settings-row-title">列表密度</span>' +
      '<span class="settings-row-desc">影响曲库列表的行高</span></div>' +
      '<select class="select-input" id="select-density"><option value="comfortable"' + (prefs.density === "comfortable" ? " selected" : "") + ">舒适</option><option value=\"compact\"" + (prefs.density === "compact" ? " selected" : "") + ">紧凑</option></select></div>" +
      "</section>" +

      '<section class="settings-card"><div class="settings-card-head"><h2 class="section-title">快捷键</h2></div>' +
      '<div class="kbd-table">' +
      [["播放 / 暂停", "Space"], ["快进 / 快退 5 秒", "← / →"], ["上一首 / 下一首", "Ctrl + ← / →"],
       ["音量 ±5%", "↑ / ↓"], ["静音", "M"], ["聚焦搜索", "/ 或 Ctrl+F"],
       ["关闭弹层 / 清空搜索", "Esc"], ["开关桌面歌词", "L"], ["进入正在播放", "F"],
       ["列表内移动选中", "Alt + ↑ / ↓"]]
        .map(function (r) {
          return '<div class="kbd-row"><span>' + r[0] + '</span><span class="kbd-key">' + r[1] + "</span></div>";
        }).join("") +
      "</div></section>" +

      '<section class="settings-card"><div class="settings-card-head"><h2 class="section-title">关于</h2></div>' +
      '<div class="settings-row"><div class="settings-row-info"><span class="settings-row-title">音匣 XPlayer</span>' +
      '<span class="settings-row-desc">PWA · 真实 &lt;audio&gt; 播放 · XShell v0.2 集成（持久曲库 / 迷你窗 / 桌面歌词）。</span></div></div>' +
      '<div class="settings-row"><div class="settings-row-info"><span class="settings-row-title">示例曲库来源</span>' +
      '<a class="settings-row-desc" href="demo/ATTRIBUTION.md" target="_blank" rel="noopener">公有领域录音 · Wikimedia Commons（查看来源与许可）</a></div></div>' +
      "</section>" +
      "</div></div>"
    );

    bindSettings();
    paintHostCard();
    renderPluginsCard();
  }

  /* ---------- 音源（插件）管理卡片 ---------- */

  var PLUGIN_STATUS = {
    ready: { label: "可用", color: "var(--success)" },
    disabled: { label: "已停用", color: "var(--text-3)" },
    "need-confirm": { label: "需确认", color: "var(--warn)" },
    "need-config": { label: "需要配置", color: "var(--warn)" },
    "host-denied": { label: "主机未授权", color: "var(--warn)" },
    "pending-load": { label: "加载中", color: "var(--text-2)" },
    loading: { label: "加载中", color: "var(--text-2)" },
    discovered: { label: "待处理", color: "var(--text-3)" },
    error: { label: "出错", color: "var(--danger)" },
    invalid: { label: "无效", color: "var(--danger)" }
  };

  function pluginStatusHtml(st, error) {
    var s = PLUGIN_STATUS[st] || { label: st, color: "var(--text-3)" };
    return '<span class="settings-row-desc" style="color:' + s.color + '">● ' + escapeHtml(s.label) +
      (error ? " · " + escapeHtml(String(error).slice(0, 80)) : "") + "</span>";
  }

  function pluginConfigHtml(p) {
    var tpl = p.config || [];
    if (!tpl.length) return "";
    var missing = (p.missingConfig || []).length;
    return '<div class="plg-config" data-plg-config="' + escapeHtml(p.id) + '" hidden>' +
      '<div class="plg-config-head">配置 <span class="settings-row-desc">' +
      (missing ? "还缺 " + missing + " 项必填" : "已填写") + "</span></div>" +
      '<div style="display:grid;gap:var(--s-2)">' +
      tpl.map(function (f) {
        var val = p.configValues && p.configValues[f.key] != null ? p.configValues[f.key] : "";
        var id = "plg-" + p.id + "-" + f.key;
        var input;
        if (f.type === "checkbox") {
          input = '<input type="checkbox" id="' + id + '" data-plg-field="' + escapeHtml(f.key) + '"' + (val ? " checked" : "") + ">";
        } else if (f.type === "select") {
          input = '<select class="select-input" id="' + id + '" data-plg-field="' + escapeHtml(f.key) + '">' +
            (f.options || []).map(function (o) {
              var ov = typeof o === "string" ? o : o.value;
              var ol = typeof o === "string" ? o : o.label;
              return '<option value="' + escapeHtml(ov) + '"' + (String(val) === String(ov) ? " selected" : "") + ">" + escapeHtml(ol) + "</option>";
            }).join("") + "</select>";
        } else {
          input = '<input class="select-input" type="' + (f.type === "password" ? "password" : f.type === "number" ? "number" : "text") +
            '" id="' + id + '" data-plg-field="' + escapeHtml(f.key) + '" value="' + escapeHtml(String(val)) +
            '" placeholder="' + escapeHtml(f.placeholder || "") + '"' + (f.required ? " required" : "") + ">";
        }
        return '<label class="plg-field">' +
          '<span class="plg-field-label">' + escapeHtml(f.label || f.key) + (f.required ? " *" : "") + "</span>" +
          '<span class="plg-field-input">' + input +
          (f.help ? '<span class="settings-row-desc">' + escapeHtml(f.help) + "</span>" : "") +
          "</span></label>";
      }).join("") + "</div></div>";
  }

  function pluginRowHtml(p) {
    var actions = [];
    if (p.status === "need-confirm") {
      actions.push('<button type="button" class="btn btn-sm btn-primary" data-plg-act="confirm" data-plg-id="' + p.id + '">确认并启用</button>');
    } else if (p.enabled && p.status === "ready") {
      actions.push('<button type="button" class="btn btn-sm" data-plg-act="disable" data-plg-id="' + p.id + '">停用</button>');
    } else if (!p.enabled) {
      actions.push('<button type="button" class="btn btn-sm" data-plg-act="enable" data-plg-id="' + p.id + '">启用</button>');
    } else {
      actions.push('<button type="button" class="btn btn-sm" data-plg-act="enable" data-plg-id="' + p.id + '">重试</button>');
    }
    if ((p.config || []).length) {
      actions.push('<button type="button" class="btn btn-sm" data-plg-act="config" data-plg-id="' + p.id + '">配置</button>');
      actions.push('<button type="button" class="btn btn-sm" data-plg-act="save" data-plg-id="' + p.id + '">保存</button>');
      actions.push('<button type="button" class="btn btn-sm" data-plg-act="test" data-plg-id="' + p.id + '">测试</button>');
    }
    if (p.autoDiscover) {
      actions.push('<button type="button" class="btn btn-sm" data-plg-act="discover" data-plg-id="' + p.id + '">自动查找</button>');
    }
    if (p.origin === "private") {
      actions.push('<button type="button" class="btn btn-sm" data-plg-act="remove" data-plg-id="' + p.id + '">删除</button>');
    }

    var badges = '<span class="pill' + (p.origin === "builtin" ? "" : " warn") + '">' +
      (p.origin === "builtin" ? "内置" : "私有目录") + "</span>";
    if (p.unofficial) badges += ' <span class="pill warn">未授权·自用</span>';

    return '<div class="settings-row" data-plg-row="' + p.id + '">' +
      '<div class="settings-row-info">' +
      '<span class="settings-row-title">' + escapeHtml(p.name) +
      (p.version ? ' <span class="settings-row-desc">v' + escapeHtml(p.version) + "</span>" : "") + " " + badges + "</span>" +
      pluginStatusHtml(p.status, p.error) +
      (p.notice ? '<span class="settings-row-desc" style="color:var(--warn)">⚠ ' + escapeHtml(p.notice) + "</span>" : "") +
      '</div>' +
      '<div class="settings-actions">' + actions.join("") + "</div>" +
      "</div>" +
      pluginConfigHtml(p);
  }

  function formatBytes(n) {
    var v = Number(n) || 0;
    if (v < 1024) return v + " B";
    if (v < 1024 * 1024) return (v / 1024).toFixed(1) + " KB";
    if (v < 1024 * 1024 * 1024) return (v / 1024 / 1024).toFixed(1) + " MB";
    return (v / 1024 / 1024 / 1024).toFixed(2) + " GB";
  }

  function cacheRowHtml() {
    var C = window.XPlayerCache;
    if (!C || typeof C.available !== "function" || !C.available()) {
      return '<div class="settings-row"><div class="settings-row-info">' +
        '<span class="settings-row-title">试听缓存</span>' +
        '<span class="settings-row-desc">需要 XShell v0.3 并批准 net.download；批准后播过的在线曲目会落盘，二次播放不联网</span>' +
        "</div></div>";
    }
    var s = C.stats();
    var pinned = typeof C.pinnedStats === "function" ? C.pinnedStats() : { count: 0, bytes: 0 };
    return '<div class="settings-row"><div class="settings-row-info">' +
      '<span class="settings-row-title">试听缓存</span>' +
      '<span class="settings-row-desc">已缓存 ' + s.count + " 首 · " + formatBytes(s.bytes) +
      " / 上限 " + formatBytes(s.maxBytes) + "（超了自动删最旧的）；播过的在线曲目存在本机，二次播放不联网</span>" +
      '</div><div class="settings-actions">' +
      '<button type="button" class="btn btn-sm" data-cache-act="clear"' + (s.count ? "" : " disabled") + ">清理</button>" +
      "</div></div>" +
      '<div class="settings-row"><div class="settings-row-info">' +
      '<span class="settings-row-title">入库下载</span>' +
      '<span class="settings-row-desc">已下载 ' + pinned.count + " 首 · " + formatBytes(pinned.bytes) +
      "（「入库」保存的本地副本，不参与试听缓存清理；在曲库移除时删除）</span></div></div>";
  }

  function bindCacheRow(box) {
    var btn = box.querySelector('[data-cache-act="clear"]');
    if (!btn) return;
    btn.addEventListener("click", function () {
      if (!window.confirm("清空试听缓存？已缓存的在线曲目下次播放需要重新联网。")) return;
      btn.disabled = true;
      window.XPlayerCache.clear().then(function () {
        toast("已清空试听缓存", { type: "success" });
        renderPluginsCard();
      }).catch(function (e) {
        btn.disabled = false;
        toast("清理失败：" + (e.message || e), { type: "error" });
      });
    });
  }

  function renderPluginsCard() {
    var box = $("#plugins-card-body");
    if (!box) return;
    var P = window.XPlayerPlugins;
    if (!P) {
      box.innerHTML = '<div class="settings-row"><div class="settings-row-info"><span class="settings-row-desc">插件加载器未就绪。</span></div></div>';
      return;
    }
    var list;
    try { list = P.list(); } catch (e) { list = []; }
    if (!list.length) {
      var canScan = window.XPlayerHost && XPlayerHost.has("fs.list");
      box.innerHTML = '<div class="settings-row"><div class="settings-row-info">' +
        '<span class="settings-row-title">还没有音源</span>' +
        '<span class="settings-row-desc">' + (canScan
          ? "把插件目录放进应用数据目录的 plugins/ 下（壳托盘 → 应用 → 打开数据目录），然后点「重新扫描」。"
          : "在线音源需要装进 XShell v0.3 并批准 net.fetch。") +
        "</span></div></div>" + cacheRowHtml();
      bindCacheRow(box);
      return;
    }
    box.innerHTML = list.map(pluginRowHtml).join("") + cacheRowHtml();
    bindPluginRows(box);
    bindCacheRow(box);

    var rescan = $("#btn-plugins-rescan");
    if (rescan && !rescan.dataset.bound) {
      rescan.dataset.bound = "1";
      rescan.addEventListener("click", function () {
        rescan.disabled = true;
        P.rescan().then(function () {
          rescan.disabled = false;
          renderPluginsCard();
          toast("已重新扫描", { type: "success" });
        }).catch(function (e) {
          rescan.disabled = false;
          toast("扫描失败：" + (e.message || e), { type: "error" });
        });
      });
    }
  }

  /**
   * 自动发现本机引擎：候选端口 → 请求主机授权 → 用 /api/ai/index 验证 → 回填并保存。
   * 只对声明了 autoDiscover 的插件出现这个按钮（见 plugin.json）。
   */
  function discoverEngine(id, btn, box) {
    var P = window.XPlayerPlugins;
    var H = window.XPlayerHost;
    var p = P.list().filter(function (x) { return x.id === id; })[0];
    var spec = (p && p.autoDiscover) || {};
    var ports = spec.ports || [8080];
    var path = spec.path || "";
    var i = 0;

    if (!H || !H.has("net.fetch") || !H.has("net.hosts.request")) {
      toast("当前宿主不支持自动查找（需要 net.fetch + net.hosts.request）", { type: "warn" });
      return;
    }

    btn.disabled = true;
    btn.textContent = "查找中…";

    function done(msg, type) {
      btn.disabled = false;
      btn.textContent = "自动查找";
      toast(msg, { type: type || "warn" });
    }

    function next() {
      if (i >= ports.length) return done("没在本机找到引擎；确认它已经启动（music-dl web）");
      var port = ports[i++];
      var base = "http://127.0.0.1:" + port + path;
      return H.call("net.hosts.request", { host: "127.0.0.1", port: port, scheme: "http" })
        .then(function (appr) {
          if (!appr || appr.approved === false) return next();
          return H.call("net.fetch", { url: base + "/api/ai/index", timeoutMs: 6000 })
            .then(function (r) {
              var ok = r && r.status < 400 && /capability index|music-dl|endpoints/i.test(r.body || "");
              if (!ok) return next();
              var row = box.querySelector('[data-plg-row="' + id + '"]');
              var input = row ? row.querySelector('[data-plg-field="baseUrl"]') : null;
              if (input) input.value = base;
              return P.configure(id, { baseUrl: base }).then(function () {
                btn.disabled = false;
                btn.textContent = "自动查找";
                toast("找到引擎：" + base, { type: "success" });
                renderPluginsCard();
              });
            }, function () { return next(); });
        }, function () { return next(); });
    }
    next();
  }

  function bindPluginRows(box) {
    var P = window.XPlayerPlugins;
    Array.prototype.forEach.call(box.querySelectorAll("[data-plg-act]"), function (btn) {
      btn.addEventListener("click", function () {
        var id = btn.getAttribute("data-plg-id");
        var act = btn.getAttribute("data-plg-act");
        if (act === "config") {
          var panel = box.querySelector('[data-plg-config="' + id + '"]');
          if (panel) {
            panel.hidden = !panel.hidden;
            if (!panel.hidden) {
              var first = panel.querySelector("input:not([type=checkbox]), select");
              if (first) first.focus();
            }
          }
          return;
        }
        if (act === "save") {
          var row = box.querySelector('[data-plg-row="' + id + '"]');
          var vals = {};
          Array.prototype.forEach.call(row.querySelectorAll("[data-plg-field]"), function (inp) {
            vals[inp.getAttribute("data-plg-field")] = inp.type === "checkbox" ? inp.checked : inp.value;
          });
          P.configure(id, vals).then(function () {
            toast("已保存：" + id, { type: "success" });
            renderPluginsCard();
          }).catch(function (e) { toast("保存失败：" + (e.message || e), { type: "error" }); });
          return;
        }
        if (act === "discover") {
          discoverEngine(id, btn, box);
          return;
        }
        if (act === "test") {
          btn.disabled = true;
          P.test(id).then(function (r) {
            btn.disabled = false;
            toast((r && r.ok ? "✓ " : "✕ ") + id + "：" + ((r && r.message) || ""), { type: r && r.ok ? "success" : "error" });
          });
          return;
        }
        if (act === "confirm") {
          var p = P.list().filter(function (x) { return x.id === id; })[0];
          var lines = ["插件：" + (p ? p.name : id), "来源：" + (p && p.origin === "builtin" ? "内置" : "私有目录")];
          if (p && p.hosts && p.hosts.length) lines.push("需要联网的域名：" + p.hosts.join("、"));
          if (p && p.unofficial) lines.push("⚠ 未授权音源：" + (p.notice || "仅供本人自用，不得分发"));
          lines.push("", "插件是代码，运行后可以读写本应用的数据。确认启用吗？");
          if (!window.confirm(lines.join("\n"))) return;
          P.confirm(id).then(function () { renderPluginsCard(); });
          return;
        }
        var fn = P[act];
        if (typeof fn !== "function") return;
        btn.disabled = true;
        fn.call(P, id).then(function () {
          btn.disabled = false;
          renderPluginsCard();
        }).catch(function (e) {
          btn.disabled = false;
          toast("操作失败：" + (e.message || e), { type: "error" });
          renderPluginsCard();
        });
      });
    });
  }

  window.addEventListener("xplayer:plugins", function () {
    if (app.route && app.route.name === "settings") renderPluginsCard();
  });

  window.addEventListener("xplayer:cache", function () {
    if (app.route && app.route.name === "settings") renderPluginsCard();
  });

  // 来源徽标 = 换源入口（播放条 / 正在播放页都可能出现）
  document.addEventListener("click", function (e) {
    if (e.target && e.target.closest && e.target.closest(".js-source-switch")) {
      e.preventDefault();
      e.stopPropagation();
      switchSourceFromState();
    }
  });

  /* ---------- 运行环境 / 宿主适配 ---------- */
  function browserLabel() {
    var ua = navigator.userAgent;
    if (/Edg\//.test(ua)) return "Edge";
    if (/OPR\//.test(ua)) return "Opera";
    if (/Firefox\//.test(ua)) return "Firefox";
    if (/Chrome\//.test(ua)) return "Chrome";
    if (/Safari\//.test(ua)) return "Safari";
    return "浏览器";
  }

  function paintHostCard() {
    var body = $("#host-card-body");
    if (!body) return;

    var host = window.XPlayerHost;
    var pwa = window.XPlayerPWA;

    if (!host) {
      body.innerHTML =
        '<div class="settings-row"><div class="settings-row-info"><span class="settings-row-desc">' +
        "宿主适配层（js/host.js）没有加载，运行环境未知。</span></div></div>";
      return;
    }

    var st = host.state;
    if (st.kind === "xshell" && !st.info && !st.error) {
      host.ready.then(function () {
        if (app.route.name === "settings") paintHostCard();
      });
      return;
    }

    var runtime =
      st.kind === "xshell"
        ? "XShell " + escapeHtml(st.shellVersion || "") + " · 桌面宿主"
        : st.kind === "file"
          ? "本地文件（file://）· 无 Service Worker"
          : browserLabel() + " · 浏览器";

    var chips = host
      .capabilities()
      .map(function (cap) {
        return (
          '<span class="host-chip ' + (cap.available ? "is-ok" : "is-missing") + '" title="' +
          (cap.available ? "可用" : "当前宿主不提供 " + cap.name + "（需 XShell v0.2）") + '">' +
          escapeHtml(cap.label) + "</span>"
        );
      })
      .join("");

    var canPick = host.has("fs.dir.pick");
    var rows = "";

    rows +=
      '<div class="settings-row"><div class="settings-row-info"><span class="settings-row-title">运行方式</span>' +
      '<span class="settings-row-desc">' + escapeHtml(runtime) + "</span></div></div>";

    rows +=
      '<div class="settings-row"><div class="settings-row-info"><span class="settings-row-title">宿主能力</span>' +
      '<div class="host-chips">' + chips + "</div>" +
      '<span class="settings-row-desc">' +
      (canPick
        ? "已可直读本地目录：在壳里选择一次音乐文件夹，重启后授权仍然有效。"
        : "当前宿主不支持直读目录；桌面版需要 XShell v0.2（fs.dir.pick / media.open / win.create）。") +
      "</span></div>" +
      (canPick
        ? '<div class="settings-actions"><button type="button" class="btn btn-sm" id="btn-host-pick">选择音乐目录</button></div>'
        : "") +
      "</div>";

    if (st.kind === "xshell") {
      var missing = [];
      if (!host.hasPerm("fs.dir.external")) missing.push("fs.dir.external（直读音乐目录）");
      if (!host.hasPerm("window.frameless")) missing.push("window.frameless（隐藏系统标题栏）");
      if (missing.length) {
        rows +=
          '<div class="settings-row is-broken"><div class="settings-row-info">' +
          '<span class="settings-row-title">权限待批准</span>' +
          '<span class="settings-row-warn">壳里还缺：' + escapeHtml(missing.join("、")) +
          "。托盘面板 → 音匣 → 检查更新 → 批准后重新打开应用。</span></div></div>";
      }
      var libState = window.XPlayerLibrary && window.XPlayerLibrary.state;
      var grantText = "未授权";
      if (libState && libState.active) {
        grantText = (libState.displayPath || libState.rootName || "曲库") + " · " + libState.tracks.length + " 首";
      } else {
        try {
          var savedGrant = JSON.parse(localStorage.getItem("xplayer.libGrant") || "null");
          if (savedGrant && savedGrant.grant_id) {
            grantText = "已授权 · " + (savedGrant.display_path || savedGrant.label || savedGrant.grant_id);
          }
        } catch (e) { /* 忽略 */ }
      }
      rows +=
        '<div class="settings-row"><div class="settings-row-info"><span class="settings-row-title">曲库授权</span>' +
        '<span class="settings-row-desc">' + escapeHtml(grantText) + (host.hasPerm("fs.dir.external") ? "（一次授权，重启自动恢复）" : "（需要先批准 fs.dir.external）") + "</span></div></div>";
    }

    if (pwa) {
      var installText;
      var installBtn = "";
      var inShell = typeof pwa.inShell === "function" && pwa.inShell();
      if (pwa.state.standalone) {
        installText = "已作为独立应用运行，界面与曲库缓存都会离线可用。";
      } else if (pwa.state.canInstall) {
        installText = "可以安装到桌面 / 开始菜单，像普通应用一样启动。";
        installBtn =
          '<div class="settings-actions"><button type="button" class="btn btn-sm" id="btn-pwa-install">安装到桌面</button></div>';
      } else if (inShell) {
        installText = "由 XShell 托管，安装入口在壳的面板里，不需要浏览器安装。";
      } else {
        installText = "用 Chrome / Edge 打开本页可安装到桌面；装好后可从开始菜单启动。";
      }
      rows +=
        '<div class="settings-row"><div class="settings-row-info"><span class="settings-row-title">安装</span>' +
        '<span class="settings-row-desc">' + escapeHtml(installText) + "</span></div>" + installBtn + "</div>";
    }

    body.innerHTML = rows;

    var pick = $("#btn-host-pick");
    if (pick) {
      pick.addEventListener("click", function () {
        pick.disabled = true;
        host
          .pickDir("音乐库", "ro")
          .then(function (grant) {
            if (!grant || grant.cancelled) {
              toast("已取消选择目录", { type: "warn" });
              return;
            }
            toast("已授权「" + (grant.display_path || grant.label || grant.grant_id) + "」", { type: "success" });
          })
          .catch(function (err) {
            toast("选择目录失败：" + (err.code || "EERROR") + " " + (err.message || ""), { type: "error" });
          })
          .then(function () {
            pick.disabled = false;
          });
      });
    }

    var install = $("#btn-pwa-install");
    if (install) {
      install.addEventListener("click", function () {
        pwa.install();
      });
    }
  }

  /* ---------- 无边框窗口：自绘标题栏 ---------- */
  function setupTitlebar() {
    var bar = document.getElementById("app-titlebar");
    if (!bar) return;
    var host = window.XPlayerHost;
    var frameless = document.documentElement.getAttribute("data-frameless") === "1";
    bar.hidden = !frameless;
    if (!frameless || bar.dataset.bound === "1") return;
    bar.dataset.bound = "1";

    function callHost(method) {
      if (host && typeof host[method] === "function") {
        host[method]().catch(function (err) {
          toast("窗口操作失败：" + (err && err.message ? err.message : err), { type: "error" });
        });
      }
    }

    bar.addEventListener("mousedown", function (e) {
      if (e.button !== 0) return;
      if (e.target.closest && e.target.closest(".titlebar-btn")) return;
      e.preventDefault();
      if (host && typeof host.startDrag === "function") host.startDrag().catch(function () {});
    });

    bar.addEventListener("dblclick", function (e) {
      if (e.target.closest && e.target.closest(".titlebar-btn")) return;
      callHost("toggleMaximize");
    });

    var miniBtn = $("#tb-mini");
    if (miniBtn) {
      miniBtn.addEventListener("click", function () { openMiniWindow(); });
    }
    var min = $("#tb-min");
    if (min) {
      min.addEventListener("click", function () {
        var h = window.XPlayerHost;
        if (h && typeof h.hideToTray === "function") {
          h.hideToTray().catch(function () { callHost("minimize"); });
        } else {
          callHost("minimize");
        }
      });
    }
    var max = $("#tb-max");
    if (max) max.addEventListener("click", function () { callHost("toggleMaximize"); });
    var close = $("#tb-close");
    if (close) close.addEventListener("click", function () { callHost("closeWindow"); });
  }

  /* ---------- 浮层窗口：共享工具 ---------- */
  function refreshRemoteWindowCount() {
    var host = window.XPlayerHost;
    if (!host || !host.has("win.list")) {
      window.__xplayerRemoteWindows = 0;
      return Promise.resolve(0);
    }
    return host.listWindows().then(function (list) {
      var n = (list || []).filter(function (w) {
        return String(w.window_id || "").indexOf("overlay:") === 0;
      }).length;
      window.__xplayerRemoteWindows = n;
      return n;
    }).catch(function () {
      window.__xplayerRemoteWindows = 0;
      return 0;
    });
  }

  function findOverlayWindow(name) {
    var host = window.XPlayerHost;
    if (!host || !host.has("win.list")) return Promise.resolve(null);
    return host.listWindows().then(function (list) {
      for (var i = 0; i < list.length; i += 1) {
        if (String(list[i].window_id || "") === "overlay:" + name) return list[i];
      }
      return null;
    }).catch(function () { return null; });
  }

  /* ---------- 迷你播放器（= 应用窗口本身） ---------- */
  /* 迷你档位尺寸（与 mini.js 的 MODES 一致）：列表展开 = 整窗变宽，不是挤在一格里 */
  var MINI_MODE_SIZE = {
    bar: { w: 660, h: 96 },
    player: { w: 360, h: 560 },
    "player-list": { w: 800, h: 560 }
  };
  var MAIN_SIZE_KEY = "xplayer.main.size";
  var MAIN_SIZE_DEFAULT = { w: 1200, h: 800 };

  function miniWindowSize() {
    var mode = "player";
    try {
      var saved = JSON.parse(localStorage.getItem("xplayer.mini.prefs") || "null");
      if (saved && MINI_MODE_SIZE[saved.mode]) mode = saved.mode;
    } catch (e) { /* 隐私模式下忽略 */ }
    return MINI_MODE_SIZE[mode];
  }

  /** 完整界面该占多大：记住用户上次把大窗口拖成的大小。 */
  function mainWindowSize() {
    try {
      var saved = JSON.parse(localStorage.getItem(MAIN_SIZE_KEY) || "null");
      if (saved && saved.w >= 700 && saved.h >= 500) return { w: saved.w, h: saved.h };
    } catch (e) { /* 忽略 */ }
    return { w: MAIN_SIZE_DEFAULT.w, h: MAIN_SIZE_DEFAULT.h };
  }

  function saveMainWindowSize(w, h) {
    if (w < 700 || h < 500) return; // 迷你档位不覆盖完整界面的尺寸
    try { localStorage.setItem(MAIN_SIZE_KEY, JSON.stringify({ w: Math.round(w), h: Math.round(h) })); } catch (e) { /* 忽略 */ }
  }

  function isShellMainWindow() {
    // index.html 只会跑在主窗口里，所以「在壳里」就等于「壳的主窗口」
    return !!(window.__XSHELL__ && typeof window.__XSHELL__.call === "function");
  }

  /**
   * 切到迷你播放器：壳里就是同一个窗口换页面（先把窗口缩到迷你档位，再跳）；
   * 浏览器里维持原来的独立小窗。
   */
  function openMiniWindow() {
    var host = window.XPlayerHost;
    if (isShellMainWindow() && host && typeof host.setMainSize === "function" && host.has("win.chrome")) {
      var mini = miniWindowSize();
      saveMainWindowSize(window.innerWidth, window.innerHeight);
      return host.setMainSize(mini.w, mini.h, "east")
        .catch(function () { /* 老壳不改尺寸：页面照样切过去 */ })
        .then(function () {
          location.href = "mini.html?win=1";
          return true;
        });
    }
    var m0 = miniWindowSize();
    window.open("mini.html?win=1", "xplayer-mini", "width=" + m0.w + ",height=" + m0.h + ",menubar=no,toolbar=no,location=no,status=no,resizable=yes");
    return Promise.resolve(false);
  }

  /* ---------- 桌面歌词浮层（win.create + ev.publish） ---------- */
  var LYRIC_HOTKEY = "Ctrl+Alt+O";

  function findLyricWindow() {
    return findOverlayWindow("lyric");
  }

  function ensureLyricHotkey() {
    var host = window.XPlayerHost;
    if (!host || !host.has("hotkey.bind")) return Promise.resolve(false);
    return host.listHotkeys().then(function (list) {
      var has = (list || []).some(function (b) { return b.action === "toggle-lyric-edit"; });
      if (has) return true;
      return host.bindHotkey(LYRIC_HOTKEY, "toggle-lyric-edit", "歌词窗编辑/穿透").then(function () { return true; });
    }).catch(function () { return false; });
  }

  function openLyricWindow() {
    var host = window.XPlayerHost;
    if (!host || !host.has("win.create")) {
      toast("桌面歌词需要 XShell v0.2 与 win.overlay 权限", { type: "warn" });
      return Promise.resolve(false);
    }
    // 先绑热键（浮层启动时会检测它是否可用，决定要不要进入「锁定 + 穿透」）
    return ensureLyricHotkey()
      .then(function () { return findLyricWindow(); })
      .then(function (existing) {
        if (existing) return host.setOverlay(existing.window_id, { visible: true }).then(function () { return true; });
        var w = 720;
        var h = 180;
        var dpr = window.devicePixelRatio || 1;
        var x = Math.round(((screen.availWidth - w) / 2) * dpr);
        var y = Math.round((screen.availHeight - h - 96) * dpr);
        window.__xplayerRemoteWindows = 1;
        return host.openOverlay("lyric", "overlay.html", {
          width: w,
          height: h,
          x: x,
          y: y,
          transparent: true,
          topmost: true,
          frameless: true,
          skip_taskbar: true,
          click_through: false,
          resizable: true
        });
      })
      .catch(function (err) {
        toast("打开歌词窗失败：" + (err.code || "EERROR") + " " + (err.message || ""), { type: "error" });
        return false;
      });
  }

  function closeLyricWindow() {
    var host = window.XPlayerHost;
    if (!host || !host.has("win.close")) return Promise.resolve(false);
    return findLyricWindow().then(function (w) {
      if (!w) return refreshRemoteWindowCount().then(function () { return false; });
      return host.closeOverlay(w.window_id).then(function () {
        return refreshRemoteWindowCount().then(function () { return true; });
      });
    }).catch(function () { return false; });
  }

  /* ---------- 无边框窗口：边缘拖拽改尺寸 ---------- */
  function setupResizeFrame() {
    var frame = document.getElementById("resize-frame");
    if (!frame) return;
    var host = window.XPlayerHost;
    var frameless = document.documentElement.getAttribute("data-frameless") === "1";
    frame.hidden = !frameless;
    if (!frameless || frame.dataset.bound === "1") return;
    frame.dataset.bound = "1";
    frame.addEventListener("mousedown", function (e) {
      var node = e.target && e.target.closest ? e.target.closest(".rf") : null;
      if (!node) return;
      e.preventDefault();
      if (host && typeof host.startResize === "function") {
        host.startResize(node.dataset.dir || "south_east").catch(function () {});
      }
    });
  }

  function bindSettings() {
    viewHost.querySelectorAll(".toggle").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var key = btn.dataset.pref;
        app.preferences[key] = !app.preferences[key];
        btn.setAttribute("aria-checked", app.preferences[key] ? "true" : "false");
        if (key === "desktopLyric") {
          if (app.preferences.desktopLyric) {
            openLyricWindow().then(function (ok) {
              if (!ok) {
                app.preferences.desktopLyric = false;
                if (app.route.name === "settings") renderSettingsView();
              }
            });
          } else {
            closeLyricWindow();
            toast("桌面歌词窗已关闭", { type: "success" });
          }
        }
      });
    });

    viewHost.querySelectorAll(".js-dir-recheck").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var d = repo.recheckDirectory(btn.dataset.dir);
        if (d) {
          toast("「" + d.path + "」已重新建立索引", { type: "success" });
          renderSettingsView();
        }
      });
    });

    viewHost.querySelectorAll(".js-dir-remove").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var id = btn.dataset.dir;
        var d = repo.getDirectories().find(function (x) { return x.id === id; });
        confirmDialog({
          title: "移除曲库目录",
          message: "将从曲库中移除「" + (d ? d.path : "") + "」，不会删除磁盘上的文件。",
          confirmLabel: "移除",
          danger: true,
          onConfirm: function () {
            repo.removeDirectory(id);
            toast("已移除该目录", { type: "success" });
            renderSettingsView();
          }
        });
      });
    });

    var addBtn = $("#btn-add-dir");
    if (addBtn) {
      addBtn.addEventListener("click", function () {
        var library = window.XPlayerLibrary;
        if (library && library.supported) {
          library.choose()
            .then(function (res) {
              if (!res || res.cancelled) {
                toast("未选择文件夹", { type: "warn" });
                return;
              }
              toast("已载入 " + res.count + " 首本地歌曲", { type: "success" });
            })
            .catch(function (err) {
              toast("载入失败：" + (err && err.message ? err.message : err), { type: "error" });
            });
          return;
        }
        openDialog({
          title: "添加曲库文件夹",
          renderBody: function (body) {
            var field = el("label", "field-label");
            field.appendChild(document.createTextNode("文件夹路径"));
            var input = el("input", "text-input");
            input.type = "text";
            input.placeholder = "例如：G:\\Music";
            field.appendChild(input);
            body.appendChild(field);
            setTimeout(function () { input.focus(); }, 30);
          },
          actions: [
            { label: "取消" },
            {
              label: "添加并扫描",
              variant: "primary",
              onClick: function () {
                var input = dialogBox.querySelector(".text-input");
                var d = repo.addDirectory(input.value);
                if (!d) {
                  toast("请输入有效的路径", { type: "error" });
                  return true;
                }
                toast("已添加「" + d.path + "」，开始扫描", { type: "success" });
                renderSettingsView();
                if (!app.scanActive) toggleScan();
              }
            }
          ]
        });
      });
    }

    var openMiniBtn = $("#btn-open-mini-settings");
    if (openMiniBtn) openMiniBtn.addEventListener("click", function () { openMiniWindow(); });

    var startupSelect = $("#select-startup");
    if (startupSelect) {
      startupSelect.value = getStartupMode();
      startupSelect.addEventListener("change", function () {
        setStartupMode(startupSelect.value);
        var labels = { last: "记住上次", main: "完整界面", mini: "迷你播放器" };
        toast("下次启动将打开：" + (labels[startupSelect.value] || startupSelect.value), { type: "success" });
      });
    }

    var sizeRange = $("#range-overlay-size");
    if (sizeRange) {
      sizeRange.addEventListener("input", function () {
        app.preferences.overlayFontSize = Number(sizeRange.value);
        try { localStorage.setItem("xplayer.overlayFontSize", sizeRange.value); } catch (e) {}
        var desc = sizeRange.closest(".settings-row").querySelector(".settings-row-desc");
        desc.textContent = "当前 " + sizeRange.value + "px（范围 24–72）";
        $("#mini-overlay-host").style.setProperty("--overlay-font-base", sizeRange.value + "px");
      });
    }

    var styleSelect = $("#select-overlay-style");
    if (styleSelect) {
      styleSelect.addEventListener("change", function () {
        app.preferences.overlayStyle = styleSelect.value;
        try { localStorage.setItem("xplayer.overlayStyle", styleSelect.value); } catch (e) {}
      });
    }

    var densitySelect = $("#select-density");
    if (densitySelect) {
      densitySelect.addEventListener("change", function () {
        app.preferences.density = densitySelect.value;
        app.density = densitySelect.value;
        if (app.route.name === "songs") renderSongsView();
      });
    }
  }

  /* ---------- P9 Welcome ---------- */
  var wizardStep = 1;

  function renderWelcomeView() {
    setTopbarTitle("欢迎");
    var html = '<div class="welcome-wrap"><div class="welcome-card" id="welcome-card"></div></div>';
    mount(html);
    paintWizard();
  }

  function paintWizard() {
    var card = $("#welcome-card");
    if (!card) return;
    var steps = ["欢迎", "选择曲库", "扫描中"];
    var stepsHtml = '<div class="wizard-steps">' + steps.map(function (s, i) {
      var cls = i + 1 === wizardStep ? " is-active" : i + 1 < wizardStep ? " is-done" : "";
      return '<div class="wizard-step' + cls + '"><span class="wizard-dot">' + (i + 1 < wizardStep ? svgIcon("check", 14) : (i + 1)) + "</span><span>" + s + "</span></div>";
    }).join('<span style="color:var(--text-3)">›</span>') + "</div>";

    var bodyHtml = "";
    if (wizardStep === 1) {
      bodyHtml =
        '<h1 class="wizard-title">欢迎使用音匣</h1>' +
        '<p class="wizard-desc">一个干净、快速的本地音乐库。支持无损格式、逐字歌词与桌面歌词窗。整个过程不超过一分钟。</p>';
    } else if (wizardStep === 2) {
      bodyHtml =
        '<h1 class="wizard-title">选择曲库文件夹</h1>' +
        '<p class="wizard-desc">我们只读取音频文件与元数据，不会修改或删除你的任何文件。</p>' +
        '<div class="wizard-dropzone"><span class="state-icon">' + svgIcon("folder", 24) + "</span>" +
        '<span class="state-desc">D:\\Music（示例目录）</span>' +
        '<button type="button" class="btn btn-primary" id="btn-wizard-pick">选择文件夹</button></div>';
    } else {
      bodyHtml =
        '<h1 class="wizard-title">正在建立索引</h1>' +
        '<p class="wizard-desc">已发现 ' + formatCount(repo.getTracks().length) + ' 首歌曲，稍后即可开始播放。</p>' +
        '<div class="wizard-bar"><div class="wizard-bar-fill" id="wizard-fill" style="width:0%"></div></div>' +
        '<p class="wizard-desc" id="wizard-count">已发现 0 首</p>';
    }

    var footer =
      '<div class="wizard-footer">' +
      (wizardStep > 1 ? '<button type="button" class="btn" id="btn-wizard-back">上一步</button>' : "<span></span>") +
      (wizardStep < 3
        ? '<button type="button" class="btn btn-primary" id="btn-wizard-next">' + (wizardStep === 1 ? "开始设置" : "开始扫描") + "</button>"
        : '<div style="display:flex;gap:8px"><button type="button" class="btn" id="btn-wizard-skip">跳过</button><button type="button" class="btn btn-primary" id="btn-wizard-done">进入曲库</button></div>') +
      "</div>";

    card.innerHTML = stepsHtml + bodyHtml + footer;

    card.querySelectorAll("#btn-wizard-back").forEach(function (b) {
      b.addEventListener("click", function () { wizardStep -= 1; paintWizard(); });
    });
    card.querySelectorAll("#btn-wizard-next").forEach(function (b) {
      b.addEventListener("click", function () {
        wizardStep += 1;
        paintWizard();
        if (wizardStep === 3) animateWizardScan();
      });
    });
    card.querySelectorAll("#btn-wizard-pick").forEach(function (b) {
      b.addEventListener("click", function () { toast("引擎接入后将打开系统文件夹选择器", { type: "warn" }); });
    });
    card.querySelectorAll("#btn-wizard-skip").forEach(function (b) {
      b.addEventListener("click", function () { finishWizard(); });
    });
    card.querySelectorAll("#btn-wizard-done").forEach(function (b) {
      b.addEventListener("click", function () { finishWizard(); });
    });
  }

  function animateWizardScan() {
    var total = repo.getTracks().length;
    var current = 0;
    var fill = $("#wizard-fill");
    var count = $("#wizard-count");
    if (!fill) return;
    if (app.wizardTimer) clearInterval(app.wizardTimer);
    app.wizardTimer = setInterval(function () {
      current = Math.min(total, current + Math.round(total / 40));
      var pct = (current / total) * 100;
      fill.style.width = pct + "%";
      if (count) count.textContent = "已发现 " + formatCount(current) + " 首";
      if (current >= total) {
        clearInterval(app.wizardTimer);
        app.wizardTimer = null;
        app.scanActive = true;
        renderTopbarRight();
        setTimeout(finishWizard, 500);
      }
    }, 90);
  }

  function finishWizard() {
    app.scanActive = true;
    app.scanProgress = 0;
    renderTopbarRight();
    navigate("songs");
    toast("曲库已就绪，开始享受音乐吧", { type: "success" });
    if (!app.scanTimer) toggleScan();
  }

  /* =======================================================
   * PlayBar
   * ======================================================= */
  var playbarSig = null;
  var queueSig = null;

  function updatePlaybarProgress(st) {
    var p = st.durationMs ? (st.positionMs / st.durationMs) * 100 : 0;
    var fill = $("#pb-fill");
    if (fill) fill.style.width = p + "%";
    var thumb = $("#pb-thumb");
    if (thumb) thumb.style.left = p + "%";
    var times = document.querySelectorAll("#playbar .pb-time");
    if (times[0]) times[0].textContent = formatDuration(st.positionMs);
    if (times[1]) times[1].textContent = formatDuration(st.durationMs);
    var scrub = $("#pb-scrub");
    if (scrub) {
      scrub.setAttribute("aria-valuemax", String(st.durationMs || 0));
      scrub.setAttribute("aria-valuenow", String(Math.round(st.positionMs)));
    }
    var bubble = $("#pb-bubble");
    if (bubble) bubble.textContent = formatDuration(st.positionMs) + " / " + formatDuration(st.durationMs);
  }

  function renderPlaybar() {
    var st = player.getState();
    var track = st.trackId ? repo.getTrack(st.trackId) : null;
    var bar = $("#playbar");
    var sig = [st.trackId, st.status, st.volume, st.repeat, st.shuffle, track ? track.title : "", track ? track.cached : ""].join("|");
    if (playbarSig === sig && bar.firstElementChild) {
      updatePlaybarProgress(st);
      renderQueueDrawer();
      return;
    }
    playbarSig = sig;
    bar.classList.toggle("is-idle", !track);

    if (!track) {
      bar.innerHTML =
        '<div class="pb-left"><span class="pb-idle-text">未在播放</span></div>' +
        '<div class="pb-center"><div class="pb-controls">' +
        '<button type="button" class="pb-play-btn" disabled>' + svgIcon("play", 18) + "</button>" +
        "</div></div>" +
        '<div class="pb-right"></div>';
      return;
    }

    var repeatIcon = st.repeat === "one" ? "repeatOne" : "repeatAll";
    bar.innerHTML =
      '<div class="pb-left">' +
      '<div class="pb-cover-wrap">' +
      '<button type="button" class="pb-cover-btn js-goto-now" title="打开正在播放" aria-label="打开正在播放">' +
      coverBox({ key: track.coverId || track.album, label: track.album, hasArt: Boolean(track.coverId), url: track.coverUrl || '', small: true }) +
      "</button>" +
      '<div class="pb-eq-under">' +
      (st.status === "playing"
        ? '<span class="eq-bars"><i></i><i></i><i></i></span>'
        : '<span class="eq-bars is-paused"><i></i><i></i><i></i></span>') +
      "</div></div>" +
      '<div class="pb-track-meta">' +
      '<span class="pb-title js-goto-now">' + escapeHtml(track.title) + "</span>" +
      '<span class="pb-artist">' + escapeHtml(track.artist) + "</span>" +
      sourceBadgeHtml(track) +
      "</div></div>" +

      '<div class="pb-center">' +
      '<div class="pb-controls">' +
      '<button type="button" class="icon-btn js-prev" title="上一首" aria-label="上一首">' + svgIcon("prev", 18) + "</button>" +
      '<button type="button" class="pb-play-btn js-toggle" title="播放或暂停" aria-label="播放或暂停">' + svgIcon(st.status === "playing" ? "pause" : "play", 18) + "</button>" +
      '<button type="button" class="icon-btn js-next" title="下一首" aria-label="下一首">' + svgIcon("next", 18) + "</button>" +
      '<button type="button" class="icon-btn' + (st.repeat !== "off" ? " is-active" : "") + ' js-repeat" title="循环模式" aria-label="循环模式">' + svgIcon(repeatIcon, 18) + "</button>" +
      '<button type="button" class="icon-btn' + (st.shuffle ? " is-active" : "") + ' js-shuffle" title="随机播放" aria-label="随机播放">' + svgIcon("shuffle", 18) + "</button>" +
      "</div>" +
      '<div class="pb-progress-row">' +
      '<span class="pb-time">' + formatDuration(st.positionMs) + "</span>" +
      '<div class="scrub-bar" id="pb-scrub" role="slider" tabindex="0" aria-label="播放进度" aria-valuemin="0" aria-valuemax="' + st.durationMs + '" aria-valuenow="' + Math.round(st.positionMs) + '">' +
      '<div class="scrub-track"><div class="scrub-fill" id="pb-fill" style="width:' + (st.durationMs ? (st.positionMs / st.durationMs) * 100 : 0) + '%"></div>' +
      '<div class="scrub-thumb" id="pb-thumb" style="left:' + (st.durationMs ? (st.positionMs / st.durationMs) * 100 : 0) + '%"></div></div>' +
      '<div class="scrub-bubble" id="pb-bubble">' + formatDuration(st.positionMs) + " / " + formatDuration(st.durationMs) + "</div>" +
      "</div>" +
      '<span class="pb-time is-end">' + formatDuration(st.durationMs) + "</span>" +
      "</div></div>" +

      '<div class="pb-right">' +
      '<div class="vol-control">' +
      '<button type="button" class="icon-btn" id="btn-volume" title="静音 (M)" aria-label="静音">' + svgIcon(st.volume === 0 ? "mute" : "volume", 18) + "</button>" +
      '<div class="vol-slider-wrap"><div class="scrub-bar" id="pb-volume" role="slider" tabindex="0" aria-label="音量" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + Math.round(st.volume * 100) + '">' +
      '<div class="scrub-track"><div class="scrub-fill" id="vol-fill" style="width:' + st.volume * 100 + '%"></div>' +
      '<div class="scrub-thumb" id="vol-thumb" style="left:' + st.volume * 100 + '%"></div></div></div></div>' +
      "</div>" +
      '<button type="button" class="icon-btn" id="btn-queue" title="播放队列" aria-label="播放队列">' + svgIcon("queue", 18) + "</button>" +
      '<button type="button" class="icon-btn' + (app.miniOverlayOpen ? " is-active" : "") + '" id="btn-lyrics" title="桌面歌词 (L)" aria-label="桌面歌词">' + svgIcon("lyrics", 18) + "</button>" +
      "</div>";

    bindPlaybarEvents();
    renderQueueDrawer();
  }

  function bindPlaybarEvents() {
    var bar = $("#playbar");
    $("#pb-scrub").addEventListener("pointerdown", startScrub);
    $("#pb-volume").addEventListener("pointerdown", startVolume);
    $("#btn-volume").addEventListener("click", function () { player.toggleMute(); });
    $("#btn-queue").addEventListener("click", toggleQueueDrawer);
    $("#btn-lyrics").addEventListener("click", toggleMiniOverlay);
    bar.querySelectorAll(".js-goto-now").forEach(function (b) {
      b.addEventListener("click", function () { navigate("now"); });
    });
  }

  // Delegate bar controls (rebuilt on each renderPlaybar)
  document.addEventListener("click", function (e) {
    if (e.target.closest(".js-toggle")) player.togglePlay();
    else if (e.target.closest(".js-prev")) player.prev();
    else if (e.target.closest(".js-next")) player.next(false);
    else if (e.target.closest(".js-repeat")) player.cycleRepeat();
    else if (e.target.closest(".js-shuffle")) player.toggleShuffle();
  });

  function pctFromEvent(elm, e) {
    var rect = elm.getBoundingClientRect();
    return Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
  }

  function startScrub(e) {
    var scrub = $("#pb-scrub");
    var bubble = $("#pb-bubble");
    var fill = $("#pb-fill");
    var thumb = $("#pb-thumb");
    var st = player.getState();
    var dragging = false;

    function apply(ev) {
      var p = pctFromEvent(scrub, ev);
      var ms = p * st.durationMs;
      if (fill) fill.style.width = p * 100 + "%";
      if (thumb) thumb.style.left = p * 100 + "%";
      if (bubble) {
        bubble.style.left = p * 100 + "%";
        bubble.textContent = formatDuration(ms) + " / " + formatDuration(st.durationMs);
      }
    }

    scrub.classList.add("is-dragging");
    apply(e);
    dragging = true;

    function move(ev) { if (dragging) apply(ev); }
    function up(ev) {
      dragging = false;
      scrub.classList.remove("is-dragging");
      player.seek(pctFromEvent(scrub, ev) * st.durationMs);
      document.removeEventListener("pointermove", move);
      document.removeEventListener("pointerup", up);
    }
    document.addEventListener("pointermove", move);
    document.addEventListener("pointerup", up);
  }

  function startVolume(e) {
    var vol = $("#pb-volume");
    var fill = $("#vol-fill");
    var thumb = $("#vol-thumb");
    function apply(ev) {
      var p = pctFromEvent(vol, ev);
      if (fill) fill.style.width = p * 100 + "%";
      if (thumb) thumb.style.left = p * 100 + "%";
      player.setVolume(p);
    }
    apply(e);
    function move(ev) { apply(ev); }
    function up() {
      document.removeEventListener("pointermove", move);
      document.removeEventListener("pointerup", up);
    }
    document.addEventListener("pointermove", move);
    document.addEventListener("pointerup", up);
  }

  /* =======================================================
   * Queue Drawer
   * ======================================================= */
  function toggleQueueDrawer() {
    app.queueOpen = !app.queueOpen;
    $("#queue-drawer").classList.toggle("is-open", app.queueOpen);
    $("#queue-drawer").setAttribute("aria-hidden", app.queueOpen ? "false" : "true");
    $("#drawer-backdrop").classList.toggle("is-open", app.queueOpen);
    if (app.queueOpen) renderQueueDrawer();
  }

  $("#drawer-backdrop").addEventListener("click", function () {
    if (app.queueOpen) toggleQueueDrawer();
  });

  function renderQueueDrawer(force) {
    var drawer = $("#queue-drawer");
    if (!drawer) return;
    if (!app.queueOpen) return;
    var st = player.getState();
    var sig = st.queue.join(",") + "|" + st.queueIndex;
    if (!force && sig === queueSig) return;
    queueSig = sig;
    var tracks = st.queue.map(function (id) { return repo.getTrack(id); }).filter(Boolean);
    // Cap rendered rows: the drawer is not virtualized, and queues can hold
    // thousands of tracks when playing from the full library list.
    var QUEUE_RENDER_CAP = 300;
    var visible = tracks.slice(0, QUEUE_RENDER_CAP);
    drawer.innerHTML =
      '<div class="drawer-head"><h2 class="section-title">播放队列</h2>' +
      '<div class="drawer-head-actions">' +
      (tracks.length ? '<button type="button" class="btn btn-sm btn-ghost" data-queue-clear>清空</button>' : "") +
      '<button type="button" class="icon-btn icon-btn-sm" id="btn-queue-close" aria-label="关闭队列">' + svgIcon("close", 15) + "</button>" +
      "</div></div>" +
      (tracks.length
        ? '<div class="drawer-list">' + visible.map(function (t, i) {
            return (
              '<div class="queue-item' + (i === st.queueIndex ? " is-active" : "") + '" data-idx="' + i + '" data-testid="queue-item">' +
              coverBox({ key: t.coverId || t.album, small: true, xs: true, hasArt: Boolean(t.coverId) }) +
              '<div class="qi-meta"><span class="qi-title">' + escapeHtml(t.title) + "</span>" +
              '<span class="qi-artist">' + escapeHtml(t.artist) + "</span></div>" +
              '<span class="qi-dur tabular-nums">' + formatDuration(trackDisplayDuration(t)) + "</span>" +
              '<span class="qi-actions">' +
              '<button type="button" class="icon-btn icon-btn-sm" data-queue-act="up" data-idx="' + i + '" title="上移" aria-label="上移">▲</button>' +
              '<button type="button" class="icon-btn icon-btn-sm" data-queue-act="down" data-idx="' + i + '" title="下移" aria-label="下移">▼</button>' +
              '<button type="button" class="icon-btn icon-btn-sm" data-queue-act="remove" data-idx="' + i + '" title="从队列移除" aria-label="从队列移除">✕</button>' +
              "</span>" +
              "</div>"
            );
          }).join("") +
          (tracks.length > QUEUE_RENDER_CAP
            ? '<div class="playlist-hint" style="padding:12px 8px">仅显示前 ' + QUEUE_RENDER_CAP + " 首，共 " + formatCount(tracks.length) + " 首</div>"
            : "") +
          "</div>"
        : emptyState({ icon: "queue", title: "队列是空的", desc: "从曲库双击歌曲，或右键加入队列。" }));

    var closeBtn = $("#btn-queue-close");
    if (closeBtn) closeBtn.addEventListener("click", toggleQueueDrawer);
    drawer.querySelectorAll(".queue-item").forEach(function (item) {
      item.addEventListener("dblclick", function () {
        var idx = Number(item.dataset.idx);
        var id = st.queue[idx];
        if (id) player.playTrack(id);
      });
    });
    drawer.querySelectorAll("[data-queue-act]").forEach(function (btn) {
      btn.addEventListener("click", function (e) {
        e.stopPropagation();
        var idx = Number(btn.getAttribute("data-idx"));
        var act = btn.getAttribute("data-queue-act");
        if (act === "up") player.moveQueueItem(idx, idx - 1);
        else if (act === "down") player.moveQueueItem(idx, idx + 1);
        else if (act === "remove") player.removeQueueItem(idx);
        renderQueueDrawer();
      });
    });
    var clearBtn = drawer.querySelector("[data-queue-clear]");
    if (clearBtn) {
      clearBtn.addEventListener("click", function () {
        confirmDialog({
          title: "清空播放队列",
          message: "只清空队列，不会删除曲库里的歌曲。",
          confirmLabel: "清空",
          danger: true,
          onConfirm: function () {
            player.clearQueue();
            renderQueueDrawer();
            toast("队列已清空", { type: "success" });
          }
        });
      });
    }
  }

  /* =======================================================
   * Mini Desktop-Lyrics Overlay (in-page preview, toggled with L)
   * ======================================================= */
  function toggleMiniOverlay() {
    app.miniOverlayOpen = !app.miniOverlayOpen;
    $("#mini-overlay-host").classList.toggle("is-open", app.miniOverlayOpen);
    $("#mini-overlay-host").style.setProperty("--overlay-font-base", app.preferences.overlayFontSize + "px");
    renderMiniOverlay();
  }

  function renderMiniOverlay() {
    var host = $("#mini-overlay-host");
    if (!host) return;
    var st = player.getState();
    var track = st.trackId ? repo.getTrack(st.trackId) : null;
    var lyric = lyricOf(track);
    var currentLine = "纯音乐，请欣赏";
    var nextLine = "";
    var textHtml = "";

    if (lyric && lyric.lines.length) {
      var idx = -1;
      for (var i = lyric.lines.length - 1; i >= 0; i--) {
        if (st.positionMs >= lyric.lines[i].t) { idx = i; break; }
      }
      if (idx === -1) idx = 0;
      var line = lyric.lines[idx];
      var next = lyric.lines[idx + 1];
      currentLine = line.text;
      nextLine = next ? next.text : "";

      if (lyric.hasWordLevel && line.words && line.words.length) {
        textHtml = line.words.map(function (w) {
          var pct = Math.max(0, Math.min(1, (st.positionMs - w.t) / (w.d || 1))) * 100;
          return '<span class="lrc-word" style="--wp:' + pct + '%">' + escapeHtml(w.w) + "</span>";
        }).join("");
      } else {
        var fill = window.XPlayerLyric && window.XPlayerLyric.lineFill
          ? window.XPlayerLyric.lineFill(line, next || null, st.positionMs)
          : 0;
        textHtml = '<span class="lrc-line-sweep" style="--lp:' + fill * 100 + '%">' + escapeHtml(line.text) + "</span>";
      }
    }

    var showNext = app.preferences.overlayStyle === "two-line" && nextLine;
    host.innerHTML =
      '<div class="mini-overlay-bar"><span>桌面歌词预览 · 双击歌词区切换编辑态</span>' +
      '<button type="button" class="icon-btn icon-btn-sm" id="mini-overlay-close" aria-label="关闭预览">' + svgIcon("close", 13) + "</button></div>" +
      (showNext ? '<div class="mini-overlay-sub">' + escapeHtml(nextLine) + "</div>" : "") +
      '<div class="mini-overlay-line">' + (textHtml || escapeHtml(currentLine)) + "</div>";

    var cb = $("#mini-overlay-close");
    if (cb) cb.addEventListener("click", toggleMiniOverlay);
  }

  /* =======================================================
   * Router Dispatch
   * ======================================================= */
  function renderCurrentView() {
    app.route = parseHash();
    closeMenu();
    switch (app.route.name) {
      case "albums": renderAlbumsView(); break;
      case "album": renderAlbumDetail(app.route.params.id); break;
      case "artists": renderArtistsView(); break;
      case "artist": renderArtistDetail(app.route.params.id); break;
      case "playlists": renderPlaylistsView(); break;
      case "playlist": renderPlaylistDetail(app.route.params.id); break;
      case "search": renderSearchView(app.route.params.q || "", { type: app.route.params.type || "" }); break;
      case "now": renderNowView(); break;
      case "online": renderOnlineView(); break;
      case "settings": renderSettingsView(); break;
      case "welcome": renderWelcomeView(); break;
      case "songs":
      default:
        renderSongsView();
    }
    renderSidebar();
    updateTopbarActiveNav();
  }

  function updateTopbarActiveNav() {
    /* reserved for future active-nav highlights in topbar */
  }

  /* =======================================================
   * Player State Subscriptions
   * ======================================================= */
  player.on("state", function () {
    renderPlaybar();
    if (app.miniOverlayOpen) renderMiniOverlay();
    if (app.route.name === "now") {
      var st = player.getState();
      var track = st.trackId ? repo.getTrack(st.trackId) : null;
      var lyric = lyricOf(track);
      // Incremental progress update to avoid DOM thrash at 20fps of clock
      updateLyricPaneProgress(lyric, st);
      var titleNode = $(".now-title");
      if (titleNode) titleNode.textContent = track ? track.title : "未在播放";
    }
  });

  player.on("track", function () {
    if (app.route.name === "now") renderNowView();
    renderPlaybar();
  });

  player.on("error", function (payload) {
    toast(payload.message || "播放失败", { type: "warn" });
  });

  /* =======================================================
   * Keyboard Map (§10)
   * ======================================================= */
  function isTypingContext(target) {
    if (!target) return false;
    var tag = target.tagName;
    return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target.isContentEditable;
  }

  document.addEventListener("keydown", function (e) {
    // Dialog takes priority for Escape
    if (e.key === "Escape" && dialogBackdrop.classList.contains("is-open")) {
      closeDialog();
      return;
    }
    if (menuEl.classList.contains("is-open")) return;
    if (isTypingContext(e.target)) {
      if (e.key === "Escape") e.target.blur();
      return;
    }
    if (e.ctrlKey && (e.key === "f" || e.key === "F")) {
      e.preventDefault();
      searchInput.focus();
      searchInput.select();
      return;
    }

    switch (e.key) {
      case "Enter":
        if (app.selectedTrackIds.length && currentVirtualList) {
          var list = currentVirtualList.getItems();
          var selId = app.selectedTrackIds[app.selectedTrackIds.length - 1];
          var selIdx = list.findIndex(function (t) { return t.id === selId; });
          if (selIdx !== -1) {
            e.preventDefault();
            playFromList(list, selIdx);
          }
        }
        break;
      case " ":
        e.preventDefault();
        player.togglePlay();
        break;
      case "ArrowRight":
        e.preventDefault();
        if (e.ctrlKey) player.next(false);
        else player.seekRelative(5000);
        break;
      case "ArrowLeft":
        e.preventDefault();
        if (e.ctrlKey) player.prev();
        else player.seekRelative(-5000);
        break;
      case "ArrowUp":
        e.preventDefault();
        if (e.altKey) moveSelection(-1);
        else player.setVolume(player.getState().volume + 0.05);
        break;
      case "ArrowDown":
        e.preventDefault();
        if (e.altKey) moveSelection(1);
        else player.setVolume(player.getState().volume - 0.05);
        break;
      case "/":
        e.preventDefault();
        searchInput.focus();
        break;
      case "m":
      case "M":
        player.toggleMute();
        break;
      case "l":
      case "L":
        toggleMiniOverlay();
        break;
      case "f":
      case "F":
        navigate("now");
        break;
      case "Escape":
        if (menuEl.classList.contains("is-open")) closeMenu();
        else if (app.miniOverlayOpen) toggleMiniOverlay();
        else if (app.queueOpen) toggleQueueDrawer();
        break;
    }
  });

  function moveSelection(delta) {
    var list = currentVirtualList ? currentVirtualList.getItems() : null;
    if (!list || !list.length) return;
    var curId = app.selectedTrackIds[app.selectedTrackIds.length - 1];
    var curIdx = curId ? list.findIndex(function (t) { return t.id === curId; }) : -1;
    var next = Math.max(0, Math.min(list.length - 1, (curIdx === -1 ? 0 : curIdx + delta)));
    app.selectedTrackIds = [list[next].id];
    app.anchorIndex = next;
    currentVirtualList.scrollToIndex(next);
    refreshRows();
  }

  /* =======================================================
   * Resize-aware rendering (sidebar collapse hint)
   * ======================================================= */
  var mainSizeTimer = 0;
  window.addEventListener("resize", function () {
    if (window.innerWidth < 960) {
      $("#sidebar").classList.add("is-collapsed");
    }
    // 完整界面被拖大/拖小时记住尺寸，下次从迷你切回来还是这个大小
    if (!isShellMainWindow()) return;
    clearTimeout(mainSizeTimer);
    mainSizeTimer = setTimeout(function () {
      saveMainWindowSize(window.innerWidth, window.innerHeight);
    }, 500);
  });

  /* =======================================================
   * Boot
   * ======================================================= */
  function boot() {
    app.route = parseHash();
    navHistory = [window.location.hash || "#/songs"];
    navPointer = 0;
    renderTopbarRight();
    renderCurrentView();
    renderPlaybar();
    renderMiniOverlay();

    // PWA 安装 / 更新状态变化时刷新设置页里的「运行环境」卡片
    window.addEventListener("xplayer:pwa", function () {
      if (app.route.name === "settings") paintHostCard();
    });

    var miniBtn = $("#btn-mini-window");
    if (miniBtn) miniBtn.addEventListener("click", function () { openMiniWindow(); });

    // 壳里主窗可能还停在迷你档位（刚从迷你切过来 / 上次就停在迷你）：完整界面至少要撑开
    var hostBoot = window.XPlayerHost;
    if (hostBoot && hostBoot.has("win.chrome") && typeof hostBoot.setMainSize === "function") {
      hostBoot.ready.then(function () {
        if (hostBoot.state.kind !== "xshell") return;
        if (window.innerWidth >= 700 && window.innerHeight >= 500) return;
        var s = mainWindowSize();
        hostBoot.setMainSize(s.w, s.h).catch(function () { /* 老壳不改尺寸，保持原样 */ });
      });
    }

    // 从 localStorage 恢复歌词窗偏好（overlay.html 也读同一份）
    try {
      var savedFont = parseInt(localStorage.getItem("xplayer.overlayFontSize"), 10);
      if (savedFont >= 24 && savedFont <= 72) app.preferences.overlayFontSize = savedFont;
      var savedStyle = localStorage.getItem("xplayer.overlayStyle");
      if (savedStyle === "single-line" || savedStyle === "two-line") app.preferences.overlayStyle = savedStyle;
    } catch (e) { /* 忽略 */ }

    window.addEventListener("xplayer:close-overlay", function () {
      app.preferences.desktopLyric = false;
      closeLyricWindow();
      if (app.route.name === "settings") renderSettingsView();
    });

    // 壳能力探测完成后（异步）再决定是否启用自绘标题栏 / 刷新环境卡片
    setupTitlebar();
    setupResizeFrame();
    window.addEventListener("xplayer:host", function () {
      setupTitlebar();
      setupResizeFrame();
      if (app.route.name === "settings") paintHostCard();
    });
  }

  boot();
})();
