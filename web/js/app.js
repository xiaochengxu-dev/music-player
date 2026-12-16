/* XPlayer Main App — views, virtual scroll, playbar, menus, dialogs, shortcuts.
 * Talks to data ONLY via window.XPlayerRepo / window.XPlayerPlayer (§14 boundary).
 */
(function () {
  "use strict";

  var repo = window.XPlayerRepo;
  var player = window.XPlayerPlayer;

  /* 共享组件层（web/js/ui.js）：图标 / 封面 / 卡片 / 卡片事件委托 */
  var UI = window.XPlayerUI;
  var escapeHtml = UI.escape;
  var svgIcon = UI.icon;
  var coverBox = UI.cover;
  var emptyState = UI.emptyState;
  var formatDuration = UI.formatDuration;
  var trackDisplayDuration = UI.trackDisplayDuration;
  var trackSourceBadge = UI.trackSourceBadge;
  var isLossless = UI.isLossless;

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

  /* Phase 2：界面偏好的唯一写入口。
   * 优先走 XPlayerPrefs.configure（v2 落盘 + 旧键双写，保证 overlay.html / mini.js 读到的仍是同一份）；
   * prefs 不可用时返回 false，调用点自己退回旧的 localStorage.setItem。 */
  function writePrefs(patch) {
    var P = window.XPlayerPrefs;
    // configure 的返回值是“是否有变化”，不是“是否已写”；只要 prefs 可用就不要再退回旧键，
    // 否则同值设置也会在壳内重新制造 legacy key。
    if (P && typeof P.configure === "function") {
      P.configure(patch);
      return true;
    }
    return false;
  }

  /** Phase 2：在线搜索结果缓存（app.online）镜像进 store。写入方仍是这里的搜索流程。 */
  function onlinePublish() {
    try {
      var SS = window.__XPLAYER_STORES__;
      if (!SS || !SS.enabled || !SS.stores || !SS.stores.online) return;
      var o = app.online || {};
      SS.stores.online.sync({
        lastQuery: o.lastQuery || "",
        lastResult: o.lastResult || null,
        expand: o.expand || {},
        tab: o.tab || ""
      });
    } catch (e) { /* store 未启用时忽略 */ }
  }

  /* Phase 4：在线浏览页的"现场"（tab / 关键词结果）以 store 为主，
   * app.online 保留一份镜像，供 ?store=off / Vue 不可用时兜底。 */
  function onlineStoreHandle() {
    var SS = window.__XPLAYER_STORES__;
    return (SS && SS.enabled && SS.stores) ? SS.stores.online : null;
  }
  function onlineTabState() {
    var st = onlineStoreHandle();
    if (st) return st.tab || "";
    return (app.online && app.online.tab) || "";
  }
  function setOnlineTabState(tab) {
    if (!app.online) app.online = {};
    app.online.tab = tab;
    var st = onlineStoreHandle();
    if (st) st.tab = tab;
    onlinePublish();
  }
  function onlineKeywordState(tab) {
    var st = onlineStoreHandle();
    if (st && typeof st.getKeyword === "function") return st.getKeyword(tab);
    return (app.online && app.online.browseCache && app.online.browseCache[tab]) || null;
  }
  function setOnlineKeywordState(tab, data) {
    if (!app.online) app.online = {};
    app.online.browseCache = app.online.browseCache || {};
    app.online.browseCache[tab] = data;
    var st = onlineStoreHandle();
    if (st && typeof st.setKeyword === "function") st.setKeyword(tab, data);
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

  function escapeReg(str) {
    return String(str).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }

  /* =======================================================
   * Toast
   * ======================================================= */
  var toastStack = $("#toast-stack");

  function toast(message, opts) {
    var o = opts || {};
    // Phase 2：状态进 toast store（DOM 仍由这里渲染；store 供诊断/后续视图复用）
    var storeId = null;
    var SS = window.__XPLAYER_STORES__;
    try {
      if (SS && SS.enabled && SS.stores && SS.stores.toast) {
        storeId = SS.stores.toast.push({
          message: message,
          type: o.type,
          actionLabel: o.actionLabel,
          duration: o.duration,
          onAction: o.onAction
        });
      }
    } catch (e) { /* store 未启用时忽略 */ }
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
      try {
        if (storeId && SS && SS.stores && SS.stores.toast) SS.stores.toast.dismiss(storeId);
      } catch (e) { /* 忽略 */ }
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

  /**
   * 大集合的「收藏多少」选择：>100 首时不再默认只存首屏。
   * opts: { title, total, loaded, onPick(scope) }，scope = "loaded" | "100" | "all"
   */
  function collectionScopeDialog(opts) {
    var total = Number(opts && opts.total) || 0;
    var loaded = Number(opts && opts.loaded) || 0;
    var actions = [];
    if (opts && opts.extraLabel) {
      // 「只保存在线引用」：一条记录，不复制曲目（打开时按需加载）
      actions.push({ label: opts.extraLabel, variant: "primary", onClick: function () { opts.onExtra(); } });
      actions.push({ label: "复制已载入 " + loaded + " 首", onClick: function () { opts.onPick("loaded"); } });
    } else {
      actions.push({ label: "已载入 " + loaded + " 首", variant: "primary", onClick: function () { opts.onPick("loaded"); } });
    }
    if (total > loaded && total > 100 && loaded < 100) {
      actions.push({ label: "前 100 首", onClick: function () { opts.onPick("100"); } });
    }
    if (total > loaded) {
      actions.push({ label: "全部 " + formatCount(total) + " 首", onClick: function () { opts.onPick("all"); } });
    }
    actions.push({ label: "取消" });
    var message = "这个歌单共 " + formatCount(total) + " 首，当前已载入 " + loaded + " 首。";
    if (opts && opts.extraLabel) {
      message += "「" + opts.extraLabel + "」只保存一条在线记录，打开时按需加载；复制会分页拉取曲目后再落进曲库。";
    } else if (total > loaded) {
      message += "选「前 100 / 全部」会继续向音源分页加载，需要一点时间。";
    }
    openDialog({
      title: opts.title || "收藏范围",
      message: message,
      actions: actions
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
      /* 「无缝播放 / 淡入淡出」两个开关已摘掉：引擎从来没实现它们，留着等于骗人。
       * 现在的「预载下一首」是如实的那半个：提前解下一首地址，缩短切歌间隙（不是样本级 gapless）。 */
      normalize: false,
      preloadNext: true,
      desktopLyric: true,
      overlayFontSize: 36,
      overlayStyle: "two-line",
      density: "comfortable",
      theme: "dark",
      downloadPlaylist: false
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

  /* =======================================================
   * Track Row Rendering
   * ======================================================= */
  function trackRowHtml(track, index, opts) {
    var o = opts || {};
    return UI.trackRow(track, index, {
      noAlbum: Boolean(o.noAlbum),
      selected: app.selectedTrackIds.indexOf(track.id) !== -1
    });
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
    if (segs[1]) {
      // 路径里的 id 可能被浏览器按 URL 编码（中文专辑/艺术家 id）：在这里解回来
      try { params.id = decodeURIComponent(segs[1]); } catch (e) { params.id = segs[1]; }
    }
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
    var dlc = typeof dlCounts === "function" ? dlCounts() : { active: 0, failed: 0 };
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
      item("downloads", "下载", "queue", null, (dlc.active + dlc.failed) || null) +
      "</div>" +
      (function () {
        var canBrowse = false;
        try { canBrowse = !!(window.XPlayerSources && window.XPlayerSources.browseAvailable()); } catch (e) { canBrowse = false; }
        var pending = 0;
        try {
          pending = pluginTroubleCount(window.XPlayerPlugins ? window.XPlayerPlugins.list() : []);
        } catch (e) { pending = 0; }
        return '<div class="nav-group">' +
          '<div class="nav-group-head"><span>在线</span></div>' +
          (canBrowse ? item("online", "在线曲库", "folder", null, null) : "") +
          item("sources", "音源", "plug", null, pending || null) +
          "</div>";
      })() +
      (function () {
        /* 关注 = 在线实体的引用（艺术家/专辑/歌单）：只存 source+rawId，点开仍走在线详情按需加载。
         * 大歌单（如 947 首）用"关注"表达"下次还能找到"，比把整份曲目复制进曲库便宜得多。 */
        var L = window.XPlayerLibrary;
        var follows = (L && typeof L.listFollows === "function") ? L.listFollows() : [];
        if (!follows.length) return "";
        var enabled = Object.create(null);
        try {
          (window.XPlayerSources && XPlayerSources.list ? XPlayerSources.list() : []).forEach(function (s) { enabled[s.id] = 1; });
        } catch (e) { /* 没有音源时整组按"未启用"处理 */ }
        return '<div class="nav-group" data-testid="follow-group">' +
          '<div class="nav-group-head"><span>关注</span></div>' +
          follows.map(function (f) {
            var fid = f.source + ":" + f.rawId;
            var off = !enabled[f.source];
            var srcName = sourceNameOf(f.source);
            var href = off
              ? "#/sources"
              : "#/online?kind=" + encodeURIComponent(f.kind) + "&id=" + encodeURIComponent(fid);
            var active = r.name === "online" && r.params.id === fid;
            return '<a href="' + href + '" class="nav-item' + (active ? " is-active" : "") + (off ? " is-muted" : "") +
              '" data-testid="follow-nav"' + (off ? ' data-follow-off="1" data-follow-source="' + escapeHtml(srcName) + '"' : "") +
              ' title="' + (off ? "音源未启用：" + escapeHtml(srcName) : "来源：" + escapeHtml(srcName)) + '">' +
              '<span class="nav-icon">' + svgIcon("heart", 18) + "</span>" +
              '<span class="nav-label">' + escapeHtml(f.name || f.source) + "</span>" +
              (f.trackCount ? '<span class="nav-count">' + formatCount(f.trackCount) + "</span>" : "") +
              "</a>";
          }).join("") +
          "</div>";
      })() +
      '<div class="nav-group">' +
      '<div class="nav-group-head"><span>歌单</span></div>' +
      playlists
        .map(function (pl) {
          var ref = pl.ref || null;
          var active = r.name === "playlist" && r.params.id === pl.id;
          var count = ref
            ? (ref.trackCount || 0)
            : pl.trackIds.filter(function (id) { return !!repo.getTrack(id); }).length;
          return (
            '<a href="#/playlist/' + pl.id + '" class="nav-item' + (active ? " is-active" : "") + '"' +
            (ref ? ' title="在线引用：打开时按需加载"' : "") + '>' +
            '<span class="nav-icon">' + svgIcon(ref ? "heart" : "queue", 18) + "</span>" +
            '<span class="nav-label">' + escapeHtml(pl.name) + "</span>" +
            '<span class="nav-count">' + formatCount(count) + "</span>" +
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
        if (node.getAttribute("data-follow-off") === "1") {
          toast("音源「" + (node.getAttribute("data-follow-source") || "未知") + "」未启用：先在「音源」页启用，再回来打开", { type: "warn" });
        }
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

  /**
   * 搜索框 → 搜索页。已经在搜索页时用 replaceState 改同一个历史项，
   * 不再每敲一个字压一条后退记录（否则顶栏「‹」会逐个回放半截关键词）。
   */
  function goSearch(q) {
    var hash = "#/search?q=" + encodeURIComponent(q);
    var onSearch = app.route && app.route.name === "search";
    if (onSearch && window.history && typeof window.history.replaceState === "function") {
      window.history.replaceState(null, "", hash);
      if (navPointer >= 0 && navHistory[navPointer]) navHistory[navPointer] = hash;
      app.route = parseHash();
      renderCurrentView();
      return;
    }
    window.location.hash = hash;
  }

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
      goSearch(q);
    }, 250);
  });

  searchInput.addEventListener("keydown", function (e) {
    if (e.key === "Enter") {
      e.preventDefault();
      clearTimeout(searchDebounce);
      var q = searchInput.value.trim();
      if (q) goSearch(q);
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
  /** 曲库还在解析（壳授权恢复中）：显示载入中，而不是拿原型/示例数据充数 */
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
        desc: "正在恢复上次授权的音乐目录，稍等一下。"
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
  function albumsPageHtml() {
    var albums = repo.getAlbums();
    return '<div class="page-header"><div>' +
      '<h1 class="page-title">专辑</h1>' +
      '<p class="page-subtitle">' + formatCount(albums.length) + " 张专辑</p>" +
      "</div></div>" +
      '<div class="album-grid">' + albums.map(albumCardHtml).join("") + "</div>";
  }

  function artistsPageHtml() {
    var artists = repo.getArtists();
    return '<div class="page-header"><div>' +
      '<h1 class="page-title">艺术家</h1>' +
      '<p class="page-subtitle">' + formatCount(artists.length) + " 位艺术家</p></div></div>" +
      '<div class="artist-grid">' + artists.map(artistCardHtml).join("") + "</div>";
  }

  function playlistsPageHtml() {
    var playlists = repo.getPlaylists();
    return '<div class="page-header"><div>' +
      '<h1 class="page-title">歌单</h1>' +
      '<p class="page-subtitle">' + formatCount(playlists.length) + " 个歌单</p>" +
      "</div>" +
      '<button type="button" class="btn btn-primary" id="btn-playlist-new">' + svgIcon("plus", 16) + "新建歌单</button>" +
      "</div>" +
      '<div class="album-grid">' + playlists.map(playlistCardHtml).join("") + "</div>";
  }

  /** 列表页内容（不含外层 .page-scroll）：Vue 与命令式共用。 */
  function gridPageOf(kind) {
    if (kind === "artists") return artistsPageHtml();
    if (kind === "playlists") return playlistsPageHtml();
    return albumsPageHtml();
  }

  function bindGridPage(root, kind) {
    if (!root) return;
    if (kind === "artists") { bindArtistGrid(root.querySelector(".artist-grid")); return; }
    if (kind === "playlists") {
      var btn = root.querySelector("#btn-playlist-new");
      if (btn) btn.addEventListener("click", function () { promptCreatePlaylist(null); });
      bindPlaylistGrid(root.querySelector(".album-grid"));
      return;
    }
    bindAlbumGrid(root.querySelector(".album-grid"));
  }

  function renderAlbumsView() {
    setTopbarTitle("专辑");
    mount('<div class="page-scroll">' + albumsPageHtml() + "</div>");
    bindGridPage(viewHost, "albums");
  }

  function albumCardHtml(album, opts) {
    var o = opts || {};
    return UI.card({
      kind: "album",
      id: album.id,
      small: Boolean(o.small),
      attrs: { "data-album": album.id },
      titleHtml: o.query ? highlightText(album.title, o.query) : escapeHtml(album.title),
      subHtml: escapeHtml(album.artist + (album.year ? " · " + album.year : "")),
      cover: {
        key: album.coverId || album.title,
        label: album.title,
        hasArt: Boolean(album.coverId || album.coverUrl),
        url: album.coverUrl || ""
      },
      fab: { title: "播放全部", aria: "播放 " + album.title, attrs: { "data-album": album.id } }
    });
  }

  function bindAlbumGrid(grid) {
    UI.bindCards(grid, {
      open: function (cardEl) { navigate("album", { id: cardEl.dataset.album }); },
      play: function (cardEl) { playAlbum(cardEl.dataset.album); }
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
  function albumDetailPage(id) {
    var album = repo.getAlbum(id);
    if (!album) {
      return {
        found: false, title: "专辑",
        html: emptyState({ icon: "warn", title: "找不到这张专辑", desc: "它可能已经不在曲库里了。", tone: "danger" })
      };
    }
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
      "</div></div>";
    return {
      found: true, title: album.title, html: html,
      data: { album: album, tracks: tracks, downloadTracks: downloadTracks }
    };
  }

  function bindAlbumDetailList(root, page) {
    if (!root || !page || !page.found) return;
    var d = page.data;
    var vp = root.querySelector("#album-vlist");
    if (vp) {
      var vlist = createVirtualList({
        viewport: vp,
        rowHeight: 44,
        renderRow: function (track, index) { return rowsFromHtml(trackRowHtml(track, index, { noAlbum: true })); }
      });
      currentVirtualList = vlist;
      vlist.setItems(d.tracks, { resetScroll: true });
      activeRefresh = function () { vlist.refresh(); };
      bindTrackListInteractions(vp, function () { return vlist.getItems(); });
    }
    bindAlbumGrid(root.querySelector(".h-scroll-row"));
  }

  function renderAlbumDetail(id) {
    var page = albumDetailPage(id);
    if (!page.found) {
      setTopbarTitle("专辑");
      mount(page.html);
      return;
    }
    setTopbarTitle(page.title);
    mount('<div class="page-scroll">' + page.html + "</div>");
    bindAlbumDetailList(viewHost, page);
    var d = page.data;
    onView(function (e) {
      if (e.target.closest(".js-album-play")) { playAlbum(d.album.id); return; }
      if (e.target.closest(".js-album-enqueue")) {
        var n = player.appendQueue(d.tracks.map(function (t) { return t.id; }));
        toast("已加入 " + n + " 首到队列", { type: "success" });
        return;
      }
      if (e.target.closest(".js-album-download")) { downloadOnlineTracks(d.downloadTracks, d.album.title); return; }
      if (e.target.closest(".js-album-redownload")) { redownloadAlbumOnline(d.album); return; }
      if (e.target.closest(".js-album-remove")) { removeAlbumFromLibrary(d.album); }
    });
  }

  /* ---------- P4 Artists ---------- */
  function renderArtistsView() {
    setTopbarTitle("艺术家");
    mount('<div class="page-scroll">' + artistsPageHtml() + "</div>");
    bindGridPage(viewHost, "artists");
  }

  function artistCardHtml(artist, opts) {
    var o = opts || {};
    return UI.card({
      kind: "artist",
      id: artist.id,
      attrs: { "data-artist": artist.id },
      titleHtml: o.query ? highlightText(artist.name, o.query) : escapeHtml(artist.name),
      subHtml: escapeHtml(artist.albumCount + " 张专辑 · " + formatCount(artist.trackCount) + " 首歌曲"),
      cover: {
        key: artist.coverId || artist.name,
        label: artist.name,
        round: true,
        hasArt: Boolean(artist.coverId || artist.coverUrl),
        url: artist.coverUrl || ""
      },
      fab: {
        title: "播放热门歌曲",
        aria: "播放 " + artist.name + " 的热门歌曲",
        attrs: { "data-artist": artist.id }
      }
    });
  }

  function artistDetailPage(id) {
    var artist = repo.getArtist(id);
    if (!artist) {
      return {
        found: false, title: "艺术家",
        html: emptyState({ icon: "warn", title: "找不到这位艺术家", desc: "它可能已经不在曲库里了。", tone: "danger" })
      };
    }
    var topTracks = repo.getArtistTracks(id).filter(function (t) { return !t.missing; }).slice(0, 10);
    var albums = repo.getArtistAlbums(id);
    var html =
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
      '<div class="album-grid">' + albums.map(function (a) { return albumCardHtml(a); }).join("") + "</div></div>";
    return { found: true, title: artist.name, html: html, data: { artist: artist, topTracks: topTracks } };
  }

  function bindArtistDetailList(root, page) {
    if (!root || !page || !page.found) return;
    var vp = root.querySelector("#artist-vlist");
    if (vp) {
      var vlist = createVirtualList({
        viewport: vp,
        rowHeight: 44,
        renderRow: function (track, index) { return rowsFromHtml(trackRowHtml(track, index, { noAlbum: true })); }
      });
      currentVirtualList = vlist;
      vlist.setItems(page.data.topTracks, { resetScroll: true });
      activeRefresh = function () { vlist.refresh(); };
      bindTrackListInteractions(vp, function () { return vlist.getItems(); });
    }
    bindAlbumGrid(root.querySelector(".album-grid"));
  }

  function renderArtistDetail(id) {
    var page = artistDetailPage(id);
    if (!page.found) {
      setTopbarTitle("艺术家");
      mount(page.html);
      return;
    }
    setTopbarTitle(page.title);
    mount('<div class="page-scroll">' + page.html + "</div>");
    bindArtistDetailList(viewHost, page);
    onView(function (e) {
      if (e.target.closest(".js-artist-play")) playArtist(id);
    });
  }

  /* ---------- P5 Playlists ---------- */
  function renderPlaylistsView() {
    setTopbarTitle("歌单");
    mount('<div class="page-scroll">' + playlistsPageHtml() + "</div>");
    bindGridPage(viewHost, "playlists");
  }

  function playlistCardHtml(pl, opts) {
    var o = opts || {};
    var coverKeys = pl.trackIds.slice(0, 4).map(function (id) {
      var t = repo.getTrack(id);
      return t ? t.coverId || t.album : null;
    });
    var available = pl.trackIds.filter(function (id) { return !!repo.getTrack(id); }).length;
    return UI.card({
      kind: "playlist",
      id: pl.id,
      attrs: { "data-playlist": pl.id },
      titleHtml: o.query ? highlightText(pl.name, o.query) : escapeHtml(pl.name),
      subHtml: escapeHtml(available + " 首歌曲"),
      cover: pl.trackIds.length
        ? { mosaic: coverKeys, key: pl.name }
        : { key: pl.name, emptyLabel: "空歌单" },
      fab: { title: "播放歌单", aria: "播放歌单 " + pl.name, attrs: { "data-playlist": pl.id } }
    });
  }

  /** 歌单重命名对话框（Vue/命令式共用）。 */
  function openRenamePlaylistDialog(pl, onDone) {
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
              if (onDone) onDone(repo.getPlaylist(pl.id));
            } else {
              toast("名称不能为空", { type: "error" });
              return true;
            }
          }
        }
      ]
    });
  }

  /** 删除歌单确认框（Vue/命令式共用）。 */
  function openDeletePlaylistDialog(pl, onDone) {
    confirmDialog({
      title: "删除歌单",
      message: "「" + pl.name + "」将被永久删除，其中的歌曲本身不会被删除。",
      confirmLabel: "删除歌单",
      danger: true,
      onConfirm: function () {
        repo.deletePlaylist(pl.id);
        toast("已删除歌单", { type: "success" });
        renderSidebar();
        if (onDone) onDone();
      }
    });
  }

  /** 歌单详情页内容（含引用页）：Vue 与命令式共用。 */
  function playlistDetailPage(id) {
    var pl = repo.getPlaylist(id);
    if (!pl) {
      return {
        found: false, title: "歌单",
        html: emptyState({ icon: "warn", title: "找不到这个歌单", desc: "它可能已经被删除了。", tone: "danger" })
      };
    }
    if (pl.ref) {
      return { found: true, ref: true, title: pl.name, html: refPlaylistPageHtml(pl), data: { pl: pl } };
    }
    var tracks = pl.trackIds.map(function (tid) { return repo.getTrack(tid); }).filter(Boolean);
    var html =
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
      "</div>";
    return { found: true, ref: false, title: pl.name, html: html, data: { pl: pl, tracks: tracks } };
  }

  function refPlaylistPageHtml(pl) {
    var ref = pl.ref;
    var sourceName = ref.sourceName || sourceNameOf(ref.source);
    return '<div class="detail-hero">' +
      '<div class="detail-cover">' + coverBox({ key: pl.name, label: pl.name }) + "</div>" +
      '<div class="detail-info">' +
      '<span class="detail-kicker">在线引用</span>' +
      '<h1 class="detail-title">' + escapeHtml(pl.name) + "</h1>" +
      '<div class="detail-meta"><span>' +
      (ref.trackCount ? formatCount(ref.trackCount) + " 首" : "在线条目") +
      (sourceName ? " · " + escapeHtml(sourceName) : "") +
      "</span><span>·</span><span>打开时按需加载</span></div>" +
      '<div class="detail-actions">' +
      '<button type="button" class="btn btn-primary js-ref-open">' + svgIcon("play", 16) + "打开在线内容</button>" +
      '<button type="button" class="btn js-ref-switch">' + svgIcon("repeatAll", 16) + "换源</button>" +
      '<button type="button" class="btn js-playlist-rename">' + svgIcon("edit", 16) + "重命名</button>" +
      '<button type="button" class="btn btn-danger js-playlist-delete">' + svgIcon("trash", 16) + "删除歌单</button>" +
      "</div></div></div>" +
      '<div class="settings-row-desc">这是在线引用：不占用本地曲目；打开时从音源分页加载，源更新后内容跟着更新。</div>';
  }

  function bindPlaylistDetailList(root, page) {
    if (!root || !page || page.ref || !page.found) return;
    var pl = page.data.pl;
    var tracks = page.data.tracks;
    var vp = root.querySelector("#playlist-vlist");
    if (!vp) return;
    if (!tracks.length) {
      vp.innerHTML = emptyState({
        icon: "queue",
        title: "空歌单",
        desc: "在搜索结果或曲库里右键「添加到歌单」，把喜欢的歌收进来。",
        actionId: "btn-goto-songs",
        actionLabel: "去曲库添加"
      });
      var goto = root.querySelector("#btn-goto-songs");
      if (goto) goto.addEventListener("click", function () { navigate("songs"); });
      return;
    }
    var vlist = createVirtualList({
      viewport: vp,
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
          toast("已调整播放顺序", { type: "success" });
          renderPlaylistDetail(pl.id);
        });
        return node;
      }
    });
    vlist.setItems(tracks, { resetScroll: true });
    currentVirtualList = vlist;
    activeRefresh = function () { vlist.refresh(); };
    bindTrackListInteractions(vp, function () { return vlist.getItems(); }, { playlistId: pl.id });
  }

  function handlePlaylistAction(page, e) {
    var pl = page.data.pl;
    if (e.target.closest(".js-playlist-play")) {
      var playable = page.data.tracks.filter(function (t) { return !t.missing; });
      if (playable.length) player.playTrack(playable[0].id, playable.map(function (t) { return t.id; }));
      else toast("这个歌单里没有可播放的歌曲", { type: "warn" });
      return;
    }
    if (e.target.closest(".js-playlist-rename")) {
      openRenamePlaylistDialog(pl, function () { renderPlaylistDetail(pl.id); });
      return;
    }
    if (e.target.closest(".js-playlist-delete")) {
      openDeletePlaylistDialog(pl, function () { navigate("playlists"); });
    }
  }

  function handleRefPlaylistAction(page, e) {
    var pl = page.data.pl;
    if (e.target.closest(".js-ref-open")) { openPlaylistRef(pl); return; }
    if (e.target.closest(".js-ref-switch")) { switchRefSource(pl); return; }
    if (e.target.closest(".js-playlist-rename")) {
      openRenamePlaylistDialog(pl, function (next) { if (next) renderRefPlaylistDetail(next); });
      return;
    }
    if (e.target.closest(".js-playlist-delete")) {
      openDeletePlaylistDialog(pl, function () { navigate("playlists"); });
    }
  }

  /** 把歌单详情的列表/动作挂到根节点（Vue：只绑一次委托；命令式：用 onView）。 */
  function bindPlaylistDetail(root, page) {
    if (!root || !page || !page.found) return;
    root.__xPage = page;
    bindPlaylistDetailList(root, page);
    if (root.__xPlaylistBound) return;
    root.__xPlaylistBound = true;
    root.addEventListener("click", function (e) {
      var pg = root.__xPage;
      if (!pg || !pg.found) return;
      if (pg.ref) handleRefPlaylistAction(pg, e);
      else handlePlaylistAction(pg, e);
    });
  }

  function renderPlaylistDetail(id) {
    if (window.__XPLAYER_VUE__ && window.__XPLAYER_VUE__.owns && window.__XPLAYER_VUE__.owns(app.route) && app.route.name === "playlist") return;
    var page = playlistDetailPage(id);
    if (!page.found) {
      setTopbarTitle("歌单");
      mount(page.html);
      return;
    }
    setTopbarTitle(page.title);
    mount('<div class="page-scroll">' + page.html + "</div>");
    bindPlaylistDetailList(viewHost, page);
    onView(function (e) { if (page.ref) handleRefPlaylistAction(page, e); else handlePlaylistAction(page, e); });
  }

  function renderRefPlaylistDetail(pl) {
    if (window.__XPLAYER_VUE__ && window.__XPLAYER_VUE__.owns && window.__XPLAYER_VUE__.owns(app.route) && app.route.name === "playlist") return;
    var page = { found: true, ref: true, title: pl.name, html: refPlaylistPageHtml(pl), data: { pl: pl } };
    setTopbarTitle(pl.name);
    mount('<div class="page-scroll" data-testid="ref-playlist">' + page.html + "</div>");
    onView(function (e) { handleRefPlaylistAction(page, e); });
  }

  /** 引用歌单换源：按名字在其它已启用音源里找同名条目，选一个就把 ref 换过去。 */
  function switchRefSource(pl) {
    var ref = pl && pl.ref;
    if (!ref) return;
    var S = window.XPlayerSources;
    var others = (S && S.list) ? S.list().filter(function (s) { return s.id !== ref.source; }) : [];
    if (!others.length) {
      toast("还没有启用其它音源：去「音源」页启用一个再换源", { type: "warn" });
      return;
    }
    var label = ref.kind === "artist" ? "艺术家" : ref.kind === "album" ? "专辑" : "歌单";
    var name = ref.name || pl.name;
    toast("正在其它音源里找「" + name + "」…");
    S.search(name, { limit: 200, timeoutMs: 12000 }).then(function (r) {
      var pool = (ref.kind === "artist" ? (r && r.artists) : ref.kind === "album" ? (r && r.albums) : (r && r.playlists)) || [];
      var list = pool.filter(function (it) {
        return it && it.source !== ref.source && (it.rawId || it.id);
      });
      var want = String(name || "").trim().toLowerCase();
      function score(it) {
        var n = String(it.title || it.name || "").trim().toLowerCase();
        return (n === want ? 1000 : n.indexOf(want) === 0 ? 500 : 0) + (Number(it.trackCount) || 0);
      }
      list.sort(function (a, b) { return score(b) - score(a); });
      list = list.slice(0, 5);
      if (!list.length) { toast("没有在其它音源找到同名" + label, { type: "warn" }); return; }
      openDialog({
        title: "换源：" + name,
        message: "选一个其它音源上的同名" + label + "：",
        renderBody: function (body) {
          body.style.display = "flex";
          body.style.flexDirection = "column";
          body.style.gap = "var(--s-2)";
          list.forEach(function (it) {
            var itemName = it.title || it.name || "(未命名)";
            var btn = el("button", "btn");
            btn.type = "button";
            btn.style.width = "100%";
            btn.style.justifyContent = "space-between";
            btn.innerHTML = "<span>" + escapeHtml(itemName) + "</span>" +
              '<span class="settings-row-desc">' + escapeHtml(it.sourceName || it.source) +
              (it.trackCount ? " · " + formatCount(it.trackCount) + " 首" : "") + "</span>";
            btn.addEventListener("click", function () {
              var next = {
                kind: ref.kind,
                source: it.source,
                sourceName: it.sourceName || it.source,
                rawId: String(it.rawId || String(it.id || "").slice(String(it.source || "").length + 1)),
                name: itemName,
                trackCount: Number(it.trackCount) || 0
              };
              if (repo.updatePlaylistRef(pl.id, next)) {
                closeDialog();
                toast("已换到「" + (it.sourceName || it.source) + "」", { type: "success" });
                renderSidebar();
                var updated = repo.getPlaylist(pl.id);
                if (updated) renderRefPlaylistDetail(updated);
              } else {
                toast("换源失败", { type: "error" });
              }
            });
            body.appendChild(btn);
          });
        },
        actions: [{ label: "取消" }]
      });
    }).catch(function (e) {
      toast("搜索失败：" + ((e && e.message) || e), { type: "error" });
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
        // 代码不够用：把插件/宿主给的原因也带上（截断，避免撑破横幅）
        var msg = String(e.message || "").trim();
        if (msg.length > 90) msg = msg.slice(0, 90) + "…";
        return escapeHtml(e.name || e.source) + " " + escapeHtml(e.code || "") +
          (msg ? "：" + escapeHtml(msg) : "");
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
    UI.bindCards(box, {
      open: function (cardEl) {
        var kind = cardEl.dataset.onlineKind;
        if (cardEl.hasAttribute("data-online-synthetic")) {
          showOnlineGroup(kind, cardEl.dataset.onlineKey);
          return;
        }
        openOnlineDetail(kind, cardEl.dataset.onlineId);
      },
      play: function (cardEl) {
        var kind = cardEl.dataset.onlineKind;
        var title = cardEl.dataset.onlineTitle;
        if (cardEl.hasAttribute("data-online-synthetic")) {
          playOnlineGroup(kind, cardEl.dataset.onlineKey, title);
          return;
        }
        quickPlayOnline(kind, cardEl.dataset.onlineId, title);
      }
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
      var total = Number(res && res.total) || tracks.length;
      // 大歌单源只回第一页：别让「播放全部」假装把 947 首都排进去了
      var truncated = (res && res.hasMore) || total > tracks.length
        ? { loaded: tracks.length, total: total }
        : null;
      playOnlineTrack(tracks[0], { queue: tracks.map(function (t) { return t.id; }), label: label, truncated: truncated });
    }).catch(function (e) {
      toast("加载失败：" + ((e && e.message) || e), { type: "error" });
    });
  }

  /* ---------- Vue 在线详情复用的动作（不复制命令式渲染逻辑） ---------- */

  function playOnlineList(list, label) {
    var items = (list || []).filter(function (t) { return t && t.id; });
    if (!items.length) {
      toast("这个在线条目里没有可播放的曲目", { type: "warn" });
      return;
    }
    window.XPlayerLibrary.addTracks(items);
    playOnlineTrack(items[0], { queue: items.map(function (t) { return t.id; }), label: label });
  }

  function queueOnlineList(list) {
    var items = (list || []).filter(function (t) { return t && t.id; });
    if (!items.length) {
      toast("这个在线条目里没有可播放的曲目", { type: "warn" });
      return;
    }
    window.XPlayerLibrary.addTracks(items);
    var n = player.appendQueue(items.map(function (t) { return t.id; }));
    toast(n ? "已加入 " + n + " 首到队列" : "已经在队列里了", { type: n ? "success" : "warn" });
  }

  function toggleOnlineFollowEntry(entry) {
    var L = window.XPlayerLibrary;
    if (!L || typeof L.toggleFollow !== "function" || !entry) return "";
    var res = L.toggleFollow(entry);
    var name = entry.name || "在线条目";
    if (res === "on") toast("已关注「" + name + "」：侧栏「关注」可随时回来（不复制曲目）", { type: "success" });
    else if (res === "off") toast("已取消关注「" + name + "」", { type: "warn" });
    renderSidebar();
    return res;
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
  function downloadOnlineTrack(t, onProgress) {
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
        r.mime,
        typeof onProgress === "function" ? onProgress : null,
        Number(r.size) || Number(t.size) || 0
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

  function albumMatchScore(a, album) {
    var want = normAlbumLabel(album.title);
    var t = normAlbumLabel(a.title);
    if (!t) return -1;
    var score;
    if (t === want) score = 100;
    else if (t.indexOf(want) >= 0 || want.indexOf(t) >= 0) score = 60;
    else return -1;
    var artist = normAlbumLabel(album.artist);
    var ar = normAlbumLabel(a.artist);
    if (artist && ar && ar !== artist) {
      if (ar.indexOf(artist) >= 0 || artist.indexOf(ar) >= 0) score += 5;
      else score -= 40;
    }
    score += Math.min(Number(a.trackCount) || 0, 60) / 100;
    return score;
  }

  function pickOnlineAlbums(list, album) {
    return (list || []).map(function (a) {
      return { album: a, score: albumMatchScore(a, album) };
    }).filter(function (x) { return x.score >= 20; })
      .sort(function (a, b) { return b.score - a.score; })
      .slice(0, 3)
      .map(function (x) { return x.album; });
  }

  function pickOnlineAlbum(list, album) {
    var all = pickOnlineAlbums(list, album);
    return all.length ? all[0] : null;
  }

  /** 本地专辑「直接下载整张」：自动在线搜同名专辑 → 详情 → 下载 → 替换旧收藏。 */
  function redownloadAlbumOnline(album) {
    var S = window.XPlayerSources;
    var L = window.XPlayerLibrary;
    if (!S || typeof S.search !== "function") {
      toast("当前没有可用的在线音源", { type: "warn" });
      return;
    }
    var enabledIds = [];
    try { enabledIds = Object.keys(S._entries || {}); } catch (e) { enabledIds = []; }
    if (enabledIds.length === 1 && enabledIds[0] === "itunes") {
      toast("当前只启用了试听源，无法下载整曲；请到「音源」页确认并启用可下载的源", {
        type: "warn",
        actionLabel: "去音源",
        onAction: function () { navigate("sources"); }
      });
      return;
    }
    toast("正在查找可下载的整曲…");
    S.search(album.title + " " + album.artist, { limit: 200, timeoutMs: 12000 }).then(function (r) {
      var picks = pickOnlineAlbums(r.albums, album);
      var found = null;
      var chain = Promise.resolve();
      picks.forEach(function (p) {
        chain = chain.then(function () {
          if (found) return null;
          return Promise.resolve(S.getAlbum(p.id)).then(function (d) {
            var tracks = (d && d.tracks) || [];
            if (tracks.some(function (t) { return !t.previewOnly; })) {
              found = { title: p.title, tracks: tracks };
            }
          }).catch(function () { /* 试下一个候选 */ });
        });
      });
      return chain.then(function () {
        var want = normAlbumLabel(album.title);
        var tracks = found && found.tracks.length
          ? found.tracks
          : (r.tracks || []).filter(function (t) {
            var ta = normAlbumLabel(t.album);
            return ta && want && (ta === want || ta.indexOf(want) >= 0 || want.indexOf(ta) >= 0);
          });
        var list = tracks.filter(function (t) { return !t.previewOnly; });
        if (!list.length) {
          var names = [];
          try {
            names = Object.keys(S._entries || {}).map(function (id) {
              return S._entries[id] && S._entries[id].name;
            }).filter(Boolean);
          } catch (e) { /* 忽略 */ }
          var hint = names.length <= 1
            ? "当前在线只有「" + (names[0] || "试听源") + "」可用，它可能只提供试听；请先在「音源」页启用可下载的源"
            : "找到同名专辑，但曲目都只有试听或取不到音频";
          toast("没找到可下载的整曲：" + hint, {
            type: "warn",
            actionLabel: "去在线搜索",
            onAction: function () {
              navigate("search", { q: album.title + " " + album.artist });
              setTimeout(function () {
                var b = document.getElementById("btn-online-search");
                if (b) b.click();
              }, 500);
            }
          });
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
        var removed = [];
        saved.forEach(function (t) {
          var one = L.removeSavedTrack(t.id);
          if (one) removed.push(one);
        });
        toast("已移除 " + removed.length + " 首（本地文件已删除）", {
          type: "success",
          actionLabel: "撤销",
          onAction: function () {
            removed.forEach(function (t) {
              L.saveTrack(Object.assign({}, t, { offline: false, fileSize: 0 }));
            });
            toast("已恢复收藏状态（音频文件需重新下载）", { type: "warn" });
            refreshAfterLibraryChange();
          }
        });
        navigate("albums");
      }
    });
  }

  /* ---------- 下载管理：持久化队列 ---------- */
  var DL_KEY = "xplayer.downloads.v1";
  var DL_PAUSE_KEY = "xplayer.downloads.paused.v1";
  var dlState = { items: [], running: false, seq: 0, paused: false };
  var dlBatches = Object.create(null);

  function dlLoad() {
    try {
      var raw = JSON.parse(localStorage.getItem(DL_KEY) || "[]");
      if (Array.isArray(raw)) {
        dlState.items = raw.filter(function (it) { return it && it.id && it.track; }).slice(-300);
      }
      dlState.paused = localStorage.getItem(DL_PAUSE_KEY) === "1";
    } catch (e) { dlState.items = []; }
    dlState.items.forEach(function (it) {
      if (it.cancel) {
        it.status = "canceled";
        it.error = "已取消";
      } else if (it.status === "downloading") {
        it.status = "queued";
      }
    });
    dlPublish();
  }

  function dlSave() {
    try { localStorage.setItem(DL_KEY, JSON.stringify(dlState.items.slice(-300))); }
    catch (e) { /* 存储不足不影响当前下载 */ }
    dlPublish();
  }

  /* Phase 2：把下载队列的稳定字段镜像进 store（进度不进；见方案 §6.6）。 */
  function dlSnapshot() {
    return {
      items: dlState.items.map(function (it) {
        return {
          id: it.id,
          track: it.track,
          batch: it.batch,
          label: it.label || "",
          status: it.status,
          error: it.error || "",
          size: it.size || 0,
          at: it.at || 0,
          retries: it.retries || 0,
          cancel: !!it.cancel,
          updatedAt: it.updatedAt || 0
        };
      }),
      paused: !!dlState.paused,
      running: !!dlState.running
    };
  }

  function dlPublish() {
    try {
      var SS = window.__XPLAYER_STORES__;
      if (SS && SS.enabled && SS.stores && SS.stores.downloads) SS.stores.downloads.sync(dlSnapshot());
    } catch (e) { /* store 未启用时忽略 */ }
  }

  function dlCounts() {
    var c = { queued: 0, downloading: 0, done: 0, failed: 0, canceled: 0 };
    dlState.items.forEach(function (it) { if (c[it.status] != null) c[it.status] += 1; });
    c.active = c.queued + c.downloading;
    return c;
  }

  function dlNotify() {
    if (app.route && app.route.name === "downloads" &&
        !(window.__XPLAYER_VUE__ && window.__XPLAYER_VUE__.owns &&
          window.__XPLAYER_VUE__.owns(app.route))) {
      renderDownloadsView();
    }
    renderSidebar();
  }

  var dlNotifyTimer = null;
  function dlNotifySoon() {
    if (dlNotifyTimer) return;
    dlNotifyTimer = setTimeout(function () {
      dlNotifyTimer = null;
      dlNotify();
    }, 400);
  }

  function dlTrackForSave(t) {
    return {
      id: t.id, source: t.source, sourceId: t.sourceId, title: t.title, artist: t.artist,
      album: t.album, albumId: t.albumId, artistId: t.artistId, albumArtist: t.albumArtist,
      year: t.year, durationMs: t.durationMs, coverUrl: t.coverUrl, quality: t.quality,
      previewOnly: !!t.previewOnly
    };
  }

  function dlEnqueue(list, label, onDone) {
    var batch = "b" + (++dlState.seq) + "_" + Date.now();
    var meta = { remaining: 0, done: 0, fail: 0, onDone: onDone, label: label };
    var added = 0;
    (list || []).forEach(function (t) {
      if (!t || !t.id) return;
      var ex = null;
      for (var i = dlState.items.length - 1; i >= 0; i--) {
        if (dlState.items[i].id === t.id) { ex = dlState.items[i]; break; }
      }
      if (ex) {
        if (ex.status === "done" && ex.offline) return;
        if (ex.status === "queued" || ex.status === "downloading") return;
        ex.batch = batch;
        ex.label = label || "";
        ex.status = "queued";
        ex.error = "";
      } else {
        ex = {
          id: t.id, track: dlTrackForSave(t), batch: batch, label: label || "",
          status: "queued", error: "", size: 0, at: Date.now()
        };
        dlState.items.push(ex);
      }
      meta.remaining += 1;
      added += 1;
    });
    if (!meta.remaining) {
      toast("这些曲目已在下载队列里，或已经下载过了", { type: "warn" });
      return null;
    }
    dlBatches[batch] = meta;
    dlSave();
    dlStart();
    return { batch: batch, added: added };
  }

  function dlBatchSettle(item) {
    var meta = dlBatches[item.batch];
    if (!meta) return;
    if (item.status === "done") meta.done += 1;
    else meta.fail += 1;
    meta.remaining -= 1;
    if (meta.remaining <= 0) {
      delete dlBatches[item.batch];
      if (typeof meta.onDone === "function") meta.onDone(meta.done, meta.fail);
    }
  }

  function dlStart() {
    if (dlState.running || dlState.paused) return;
    var next = null;
    for (var i = 0; i < dlState.items.length; i++) {
      if (dlState.items[i].status === "queued") { next = dlState.items[i]; break; }
    }
    if (!next) {
      dlState.running = false;
      return;
    }
    dlState.running = true;
    next.status = "downloading";
    next.updatedAt = Date.now();
    dlSave();
    dlNotify();
    downloadOnlineTrack(next.track, function (p) {
      next.progress = p;
      dlNotifySoon();
    }).then(function (res) {
      if (next.cancel) {
        try {
          if (window.XPlayerCache && typeof window.XPlayerCache.removePinned === "function") {
            window.XPlayerCache.removePinned(next.track);
          }
        } catch (e) { /* 丢弃失败不影响 */ }
        next.status = "canceled";
        next.error = "已取消";
        next.size = 0;
      } else if (res && res.ok) {
        var L = window.XPlayerLibrary;
        var saved = L && L.saveTrack(savedMeta(next.track, {
          offline: true,
          fileSize: res.size || 0,
          format: formatFromMime(res.mime),
          bitrate: res.bitrate || 0,
          quality: res.bitrate ? res.bitrate + "kbps" : (next.track.quality || ""),
          previewOnly: !!(next.track.previewOnly || res.previewOnly)
        }));
        if (!saved && L && L.isSaved(next.track.id)) {
          L.markSavedOffline(next.track.id, { size: res.size });
          saved = true;
        }
        next.size = res.size || 0;
        next.status = saved ? "done" : "failed";
        if (!saved) next.error = "保存曲库失败";
      } else {
        next.status = "failed";
        next.error = (res && res.reason) || "下载失败";
      }
      // 网络/临时失败自动重试一次；源未启用、只给试听这类永久失败不重试
      if (!next.cancel && next.status === "failed" && (next.retries || 0) < 1 &&
        !/未启用|没有可下载|不支持|试听|preview|保存曲库/i.test(next.error)) {
        next.retries = (next.retries || 0) + 1;
        next.status = "queued";
        next.error = "下载失败，正在自动重试一次…";
        next.updatedAt = Date.now();
        dlSave();
        dlNotify();
        dlState.running = false;
        setTimeout(function () { dlStart(); }, 1500);
        return;
      }
      next.updatedAt = Date.now();
      dlSave();
      dlBatchSettle(next);
      dlNotify();
      if (next.status === "done") {
        dlAddToDownloadPlaylist(next.track);
        refreshAfterLibraryChange();
      }
      dlState.running = false;
      dlStart();
    });
  }

  function dlRetry(id) {
    dlState.items.forEach(function (it) {
      if (it.id === id && (it.status === "failed" || it.status === "canceled")) {
        it.status = "queued";
        it.error = "";
        it.cancel = false;
        it.batch = "";
      }
    });
    dlSave();
    dlStart();
    dlNotify();
  }

  function dlRetryFailed() {
    var n = 0;
    dlState.items.forEach(function (it) {
      if (it.status === "failed" || it.status === "canceled") {
        it.status = "queued";
        it.error = "";
        it.cancel = false;
        it.batch = "";
        n += 1;
      }
    });
    dlSave();
    if (n) {
      toast("已重新排队 " + n + " 首", { type: "success" });
      dlStart();
    }
    dlNotify();
  }

  function dlTogglePause() {
    dlState.paused = !dlState.paused;
    try { localStorage.setItem(DL_PAUSE_KEY, dlState.paused ? "1" : "0"); } catch (e) {}
    if (!dlState.paused) dlStart();
    dlNotify();
    toast(dlState.paused ? "下载队列已暂停" : "下载队列已继续", { type: "success" });
  }

  function dlCancel(id) {
    var it = null;
    dlState.items.forEach(function (x) { if (x.id === id) it = x; });
    if (!it) return;
    if (it.status === "queued") {
      it.status = "canceled";
      it.error = "已取消";
      dlBatchSettle(it);
    } else if (it.status === "downloading") {
      it.cancel = true;
      dlSave();
      dlNotify();
      toast("当前下载无法立即中断，完成后会丢弃该文件", { type: "warn" });
      return;
    }
    dlSave();
    dlNotify();
  }

  function dlClearDone() {
    var before = dlState.items.length;
    dlState.items = dlState.items.filter(function (it) { return it.status !== "done"; });
    dlSave();
    dlNotify();
    toast("已清理 " + (before - dlState.items.length) + " 条下载记录", { type: "success" });
  }

  function dlRemove(id) {
    dlState.items = dlState.items.filter(function (it) {
      return !(it.id === id && it.status !== "downloading");
    });
    dlSave();
    dlNotify();
  }

  function dlAddToDownloadPlaylist(track) {
    if (!app.preferences.downloadPlaylist || !track || !track.id) return;
    try {
      var lists = repo.getPlaylists();
      var pl = null;
      for (var i = 0; i < lists.length; i++) {
        if (lists[i].name === "下载") { pl = lists[i]; break; }
      }
      if (!pl) pl = repo.createPlaylist("下载");
      if (pl) repo.addTrackToPlaylist(pl.id, track.id);
    } catch (e) { /* 自动收纳失败不影响下载 */ }
  }

  function dlExport() {
    var rows = dlState.items.map(function (it) {
      return {
        title: it.track.title || "", artist: it.track.artist || "", album: it.track.album || "",
        status: it.status, error: it.error || "", size: it.size || 0,
        source: it.track.source || "", time: it.at ? new Date(it.at).toISOString() : ""
      };
    });
    try {
      var blob = new Blob([JSON.stringify({ exportedAt: new Date().toISOString(), items: rows }, null, 2)],
        { type: "application/json" });
      var a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = "xplayer-downloads-" + new Date().toISOString().slice(0, 10) + ".json";
      document.body.appendChild(a);
      a.click();
      setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
      toast("已导出 " + rows.length + " 条下载记录", { type: "success" });
    } catch (e) {
      toast("导出失败：" + ((e && e.message) || e), { type: "error" });
    }
  }

  function dlDeleteFile(id) {
    var L = window.XPlayerLibrary;
    var it = null;
    dlState.items.forEach(function (x) { if (x.id === id) it = x; });
    if (!it) return;
    confirmDialog({
      title: "删除本地文件",
      message: "将删除《" + (it.track.title || id) + "》的本地文件，并从曲库移除（歌单引用一起摘除）。",
      confirmLabel: "删除",
      danger: true,
      onConfirm: function () {
        if (L && L.isSaved(id)) L.removeSavedTrack(id);
        dlState.items = dlState.items.filter(function (x) { return x.id !== id; });
        dlSave();
        dlNotify();
        toast("已删除本地文件", { type: "success" });
      }
    });
  }

  function renderDownloadsView() {
    setTopbarTitle("下载管理");
    var items = dlState.items.slice().reverse();
    var c = dlCounts();
    var rows = items.length
      ? items.map(function (it) {
        var pg = it.progress;
        var label = it.cancel ? "取消中"
          : it.status === "done" ? "已下载"
            : it.status === "failed" ? "失败"
              : it.status === "canceled" ? "已取消"
                : it.status === "downloading" ? ("下载中" + (pg && pg.pct ? " " + pg.pct + "%" : "")) : "排队中";
        var progText = "";
        if (it.status === "downloading" && pg) {
          progText = " · " + formatBytes(pg.bytes || 0) + (pg.total ? " / " + formatBytes(pg.total) : "") +
            (pg.pct ? " · " + pg.pct + "%" : "") + (pg.speed ? " · " + formatBytes(pg.speed) + "/s" : "");
        }
        var cls = it.status === "failed" ? " is-bad" : "";
        var err = it.error ? '<div class="settings-row-desc" style="color:var(--danger)">' + escapeHtml(it.error) + "</div>" : "";
        var acts = "";
        if (it.status === "failed" || it.status === "canceled") {
          acts += '<button type="button" class="btn btn-sm" data-dl-retry="' + escapeHtml(it.id) + '">重试</button>';
        }
        if (it.status === "queued" || (it.status === "downloading" && !it.cancel)) {
          acts += '<button type="button" class="btn btn-sm" data-dl-cancel="' + escapeHtml(it.id) + '">取消</button>';
        }
        if (it.status === "done") {
          acts += '<button type="button" class="btn btn-sm" data-dl-delete="' + escapeHtml(it.id) + '">删除文件</button>';
        } else if (it.status !== "downloading") {
          acts += '<button type="button" class="btn btn-sm" data-dl-remove="' + escapeHtml(it.id) + '">移除记录</button>';
        }
        return '<div class="settings-row' + cls + '"><div class="settings-row-info">' +
          '<span class="settings-row-title">' + escapeHtml(it.track.title || it.id) + "</span>" +
          '<span class="settings-row-desc">' + escapeHtml(it.track.artist || "") +
          (it.track.album ? " · " + escapeHtml(it.track.album) : "") +
          (it.track.quality ? " · " + escapeHtml(it.track.quality) : "") +
          (it.size ? " · " + formatBytes(it.size) : "") + " · " + label + progText + "</span>" + err +
          '</div><div class="settings-actions">' + acts + "</div></div>";
      }).join("")
      : '<div class="settings-row-desc">还没有下载记录。在线曲目点「入库（下载到本地）」或专辑页「下载整张」后，会出现在这里。</div>';
    mount(
      '<div class="page-scroll"><div class="page-header"><div>' +
      '<h1 class="page-title">下载管理</h1>' +
      '<p class="page-subtitle">' + c.active + " 个进行中 · " + c.done + " 个已完成 · " + c.failed + " 个失败" +
      (c.canceled ? " · " + c.canceled + " 个已取消" : "") + (dlState.paused ? " · 队列已暂停" : "") +
      "</p></div>" +
      '<div class="page-actions">' +
      (c.active ? '<button type="button" class="btn" data-dl-pause="1">' + (dlState.paused ? "继续队列" : "暂停队列") + "</button>" : "") +
      (c.failed || c.canceled ? '<button type="button" class="btn" data-dl-retry-all="1">重试全部失败</button>' : "") +
      (items.length ? '<button type="button" class="btn" data-dl-export="1">导出记录</button>' : "") +
      (c.done ? '<button type="button" class="btn" data-dl-clear="1">清空已完成</button>' : "") +
      "</div></div>" +
      '<div class="settings-list">' + rows + "</div></div>"
    );
    var box = $(".page-scroll");
    if (!box) return;
    box.addEventListener("click", function (e) {
      var retry = e.target.closest("[data-dl-retry]");
      if (retry) { dlRetry(retry.getAttribute("data-dl-retry")); return; }
      var cancel = e.target.closest("[data-dl-cancel]");
      if (cancel) { dlCancel(cancel.getAttribute("data-dl-cancel")); return; }
      var rm = e.target.closest("[data-dl-remove]");
      if (rm) { dlRemove(rm.getAttribute("data-dl-remove")); return; }
      var del = e.target.closest("[data-dl-delete]");
      if (del) { dlDeleteFile(del.getAttribute("data-dl-delete")); return; }
      if (e.target.closest("[data-dl-pause]")) { dlTogglePause(); return; }
      if (e.target.closest("[data-dl-export]")) { dlExport(); return; }
      if (e.target.closest("[data-dl-retry-all]")) { dlRetryFailed(); return; }
      if (e.target.closest("[data-dl-clear]")) { dlClearDone(); }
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
      var batch = dlEnqueue(pending, label, function (done, fail) {
        toast("下载完成：成功 " + done + " 首" + (fail ? "，失败 " + fail + " 首" : ""), {
          type: fail ? "warn" : "success",
          actionLabel: "查看下载",
          onAction: function () { navigate("downloads"); }
        });
        if (typeof o.onDone === "function") o.onDone(done, fail);
        else refreshAfterLibraryChange();
      });
      if (batch) toast("已加入下载队列 " + batch.added + " 首", { type: "success" });
    }
    if (o.noConfirm) {
      start();
      return;
    }
    confirmDialog({
      title: "下载到本地",
      message: "将逐首下载 " + pending.length + " 首" + (label ? "（" + label + "）" : "") +
        "到本地，文件可能较大；已下载的会自动跳过。下载进度可在「下载管理」查看。",
      confirmLabel: "开始下载",
      onConfirm: start
    });
  }

  /** 整张/整位/歌单：只收藏（不自动下载整张），单曲仍走「入库=下载」。 */
  function saveOnlineTracks(list, label, opts) {
    var L = window.XPlayerLibrary;
    if (!L || typeof L.saveTrack !== "function") return;
    var previews = 0;
    var fresh = [];
    (list || []).forEach(function (t) {
      if (!t || !t.id) return;
      if (t.previewOnly) previews += 1;
      if (!L.isSaved(t.id)) fresh.push(t);
    });
    var n = 0;
    if (fresh.length) {
      // 批量入库：一次落盘 + 一次广播（以前每首一次，947 首会卡）
      n = typeof L.saveTracks === "function"
        ? L.saveTracks(fresh)
        : fresh.filter(function (t) { return saveOnlineTrackSilent(t); }).length;
    }
    var previewNote = previews
      ? "；其中 " + previews + " 首只有 30 秒试听片段"
      : "";
    // 歌单只回了第一页时，收藏范围就是"已载入"——把差距说清楚，别让用户以为整份都进去了
    var loaded = (list || []).length;
    var total = Number(opts && opts.trackCount) || 0;
    // 只有"用户选了只存已载入"才提示范围；主动选前 100 / 全部时不劝退
    var truncNote = opts && opts.partial && total > loaded
      ? "；只收藏已载入的 " + loaded + " / 共 " + total + " 首，可重新选「前 100 / 全部」"
      : "";
    toast(
      n
        ? "已收藏 " + n + " 首到曲库" + (label ? "（" + label + "）" : "") + previewNote + truncNote +
          "；单曲可用「入库」下载到本地"
        : "这些曲目已经在曲库里了" + previewNote + truncNote,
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

  /** 打开"在线引用"歌单：回到它对应的在线详情（按需分页，不读本地曲目）。 */
  function openPlaylistRef(pl) {
    if (!pl || !pl.ref) return;
    navigate("online", {
      query: "kind=" + encodeURIComponent(pl.ref.kind) + "&id=" + encodeURIComponent(pl.ref.source + ":" + pl.ref.rawId)
    });
  }

  /**
   * 在线歌单 → 我的歌单：曲目先按「收藏（联网播放）」落进曲库，再建同名歌单。
   * 这样就算不下载整张，歌单也能在侧栏里长期存在、点开就能播（播放时再解析）。
   * opts.ref 存在时改为"只存引用"（不复制曲目），见 openPlaylistRef。
   */
  function saveOnlinePlaylist(tracks, fallbackName, opts) {
    var L = window.XPlayerLibrary;
    if (!L || typeof L.saveTrack !== "function") {
      toast("当前环境不支持保存歌单", { type: "warn" });
      return;
    }

    /* 只保存"在线引用"：一条 playlist 记录（source + rawId），不复制曲目；
     * 打开时仍走在线详情按需分页，源更新了看到的也是最新的。 */
    if (opts && opts.ref) {
      var ref = opts.ref;
      var refName = String(ref.name || fallbackName || "").trim() || "在线歌单";
      var existingRef = repo.getPlaylists().filter(function (p) {
        return p.ref && p.ref.kind === ref.kind && p.ref.source === ref.source && p.ref.rawId === ref.rawId;
      })[0];
      if (existingRef) {
        toast("「" + existingRef.name + "」已经保存在我的歌单里了", {
          actionLabel: "查看",
          onAction: function () { navigate("playlist", { id: existingRef.id }); }
        });
        return;
      }
      var refPl = repo.createPlaylist(uniquePlaylistName(refName), { ref: ref });
      if (!refPl) {
        toast("保存失败：引用信息不完整", { type: "error" });
        return;
      }
      renderSidebar();
      toast("已保存「" + refPl.name + "」到我的歌单（在线引用，打开时按需加载）", {
        type: "success",
        actionLabel: "查看",
        onAction: function () { navigate("playlist", { id: refPl.id }); }
      });
      refreshAfterLibraryChange();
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

    // 同名且曲目集合完全一致：不要再建「…（2）」，直接把人带回已有的那张
    var baseName = String(fallbackName || "").trim() || "在线歌单";
    var already = repo.getPlaylists().filter(function (pl) {
      if (pl.name !== baseName || pl.trackIds.length !== items.length) return false;
      var have = Object.create(null);
      pl.trackIds.forEach(function (id) { have[id] = 1; });
      return items.every(function (t) { return !!have[t.id]; });
    })[0];
    if (already) {
      toast("「" + already.name + "」里已经有这 " + items.length + " 首了", {
        actionLabel: "查看",
        onAction: function () { navigate("playlist", { id: already.id }); }
      });
      return;
    }

    if (typeof L.saveTracks === "function") L.saveTracks(items);
    else items.forEach(function (t) { if (!L.isSaved(t.id)) saveOnlineTrackSilent(t); });
    var pl = repo.createPlaylist(uniquePlaylistName(baseName));
    if (!pl) {
      toast("歌单名称不能为空", { type: "error" });
      return;
    }
    var ids = items.map(function (t) { return t.id; });
    var n = typeof repo.addTracksToPlaylist === "function"
      ? repo.addTracksToPlaylist(pl.id, ids)
      : items.filter(function (t) { return repo.addTrackToPlaylist(pl.id, t.id); }).length;
    renderSidebar();
    var total = Number(opts && opts.trackCount) || 0;
    var tail = opts && opts.partial && total > n
      ? "（只保存已载入的 " + n + " / 共 " + total + " 首，可重新选「前 100 / 全部」）"
      : "";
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
      if (!(window.__XPLAYER_VUE__ && window.__XPLAYER_VUE__.owns && window.__XPLAYER_VUE__.owns(app.route))) {
        renderSearchView(app.route.params.q || app.searchQuery, { type: app.route.params.type || "" });
      }
    } else if (app.route.name === "online") {
      var vueOwnsOnline = !!(window.__XPLAYER_VUE__ && window.__XPLAYER_VUE__.owns &&
        window.__XPLAYER_VUE__.owns(app.route));
      if (app.route.params.kind && app.route.params.id) {
        // 在线详情已迁 Vue：库变更由组件自己订阅（徽标就地更新），不再走命令式重挂
        if (!vueOwnsOnline) renderOnlineDetail(app.route.params.kind, app.route.params.id);
      } else if (!vueOwnsOnline) {
        // 在线浏览页已迁 Vue：命令式只作为 ?store=off / Vue 不可用时的兜底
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
    // 结果回来时页面可能已经换成别的关键词：只有"还在同一个搜索页"才写回 DOM，
    // 否则 A 的结果会画到 B 的页面上（慢源 + 边等边改关键词就能触发）。
    function stillHere() {
      return !!(app.route && app.route.name === "search" && app.route.params.q === query);
    }
    function handler() {
      var box = $("#online-results");
      if (!box) return;
      btn.disabled = true;
      btn.textContent = "搜索中…";
      box.innerHTML = '<div class="settings-row-desc">正在搜索「' + escapeHtml(query) + "」…</div>";
      window.XPlayerSources.search(query, { limit: 200, timeoutMs: 12000 }).then(function (r) {
        if (!stillHere()) return;
        btn.disabled = false;
        btn.textContent = "重新搜索";
        app.online = app.online || {};
        app.online.lastQuery = query;
        app.online.lastResult = r;
        app.online.expand = {};
        app.online.group = null;
        onlinePublish();
        renderOnlineResults(query, r);
      }).catch(function (err) {
        if (!stillHere()) return;
        btn.disabled = false;
        btn.textContent = "重试在线搜索";
        box.innerHTML = '<div class="online-errors" data-testid="online-error">搜索失败：' +
          escapeHtml((err && err.code ? err.code + " " : "") + ((err && err.message) || err)) +
          '。<button type="button" class="btn btn-sm" data-online-retry>重试</button></div>';
        var retry = box.querySelector("[data-online-retry]");
        if (retry) retry.addEventListener("click", function () { btn.click(); });
      });
    }
    // 重渲染会重复调用本函数：替换上一次的监听，避免点一次发起 N 次搜索
    if (btn.__xOnlineSearchHandler) btn.removeEventListener("click", btn.__xOnlineSearchHandler);
    btn.__xOnlineSearchHandler = handler;
    btn.addEventListener("click", handler);
  }

  function restoreOnlineResults(query) {
    if (!app.online || app.online.lastQuery !== query || !app.online.lastResult) return;
    var group = app.online.group;
    if (group && group.kind && group.key) showOnlineGroup(group.kind, group.key, group.title);
    else renderOnlineResults(query, app.online.lastResult);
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
    // 记住"正在看哪一组"：库变更/重渲染后要回到这一组，而不是把用户扔回全部结果
    if (app.online) app.online.group = { kind: kind, key: key, title: label };
    markSearchEmptyOnline((app.online && app.online.lastQuery) || "");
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
        if (app.online) app.online.group = null;
        if (app.online && app.online.lastQuery) renderOnlineResults(app.online.lastQuery, app.online.lastResult);
      });
    }
  }

  /** 在线结果已经出现：改写「本地没有找到」的空态，避免页面上同时挂着"没找到"和一堆结果。 */
  function markSearchEmptyOnline(query) {
    var empty = viewHost.querySelector('[data-testid="search-empty"]');
    if (!empty) return;
    var emptyTitle = empty.querySelector(".state-title");
    var emptyDesc = empty.querySelector(".state-desc");
    var emptyActs = empty.querySelector(".search-empty-actions");
    if (emptyTitle) emptyTitle.textContent = "本地曲库没有“" + query + "”";
    if (emptyDesc) emptyDesc.textContent = "下面是在线搜索的结果；也可以换个关键词再搜。";
    if (emptyActs) emptyActs.style.display = "none";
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
    var hasOnline = !!(tracks.length ||
      (r && ((r.albums || []).length || (r.artists || []).length || (r.playlists || []).length)));
    if (hasOnline) markSearchEmptyOnline(query);
    Array.prototype.forEach.call(box.querySelectorAll("[data-online-more]"), function (btn) {
      btn.addEventListener("click", function () {
        var kind = btn.getAttribute("data-online-more");
        if (!app.online) app.online = {};
        app.online.expand = app.online.expand || {};
        app.online.expand[kind] = !app.online.expand[kind];
        onlinePublish();
        renderOnlineResults(query, r);
      });
    });
  }

  /** 在线搜索入口按钮的文案（源名动态）。 */
  function onlineSearchLabel(canOnline) {
    if (!canOnline) return "去音源";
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
      var trunc = opts.truncated
        ? "（先播前 " + opts.truncated.loaded + " 首 / 共 " + opts.truncated.total + " 首；进详情可加载更多）"
        : "";
      toast("正在播放" + (opts.label ? "「" + opts.label + "」" : "「" + t.title + "」") + note + q + trunc, { type: "success" });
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
    var fromPrefs = false;
    // 壳内偏好来自 config.json（XPlayerPrefs），旧 localStorage 键只在浏览器模式兜底
    try {
      var all = window.XPlayerPrefs && window.XPlayerPrefs.getAll ? window.XPlayerPrefs.getAll() : null;
      if (all && all.searchSort) { v = all.searchSort; fromPrefs = true; }
    } catch (e) { /* 忽略 */ }
    if (!fromPrefs) {
      try { v = localStorage.getItem(SEARCH_SORT_KEY) || ""; } catch (e) { /* 忽略 */ }
    }
    searchSortValue = (v === "duration" || v === "format" || v === "title") ? v : "relevance";
    return searchSortValue;
  }

  function setSearchSort(v) {
    searchSortValue = v;
    if (!writePrefs({ searchSort: v })) {
      try { localStorage.setItem(SEARCH_SORT_KEY, v); } catch (e) { /* 忽略 */ }
    }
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
        : '<button type="button" class="btn btn-sm btn-primary" data-go-sources data-testid="go-sources-empty">去音源</button>') +
      '<button type="button" class="btn btn-sm" data-focus-search>换个关键词</button>' +
      "</div></div>";
  }

  function onlineSectionHtml(query, canNet, canOnline) {
    var label = escapeHtml(onlineSearchLabel(canOnline));
    var head = '<div class="section-header"><h2 class="section-title">在线</h2><div class="group-actions">' +
      (canOnline
        ? '<button type="button" class="btn btn-sm" id="btn-online-search" data-testid="online-search">' + label + "</button>"
        : '<button type="button" class="btn btn-sm" data-go-sources data-testid="go-sources">去音源</button>') +
      "</div></div>";
    var body = canOnline
      ? '<div class="settings-row-desc" id="online-hint">点按钮在线搜「' + escapeHtml(query) + "」（试听/个人库；不会自动播放）</div>"
      : '<div class="settings-row-desc">' +
        (canNet ? "还没有启用任何在线音源（侧栏 → 音源）" : "浏览器模式没有出网能力；在线搜索需要 XShell v0.3（net.fetch）。") +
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

  /** 搜索结果页内容（不含外层 .page-scroll）：Vue 接管与命令式兜底共用同一份 HTML 生成。 */
  function searchPageOf(query, type) {
    var res = repo.search(query);
    if (!query) {
      return {
        title: "搜索",
        html: emptyState({ icon: "info", title: "输入关键词开始搜索", desc: "可以搜歌曲名、艺术家、专辑或歌单。" }),
        data: { tracks: [], albums: [], artists: [], playlists: [] },
        tracks: [], items: [], type: ""
      };
    }
    if (type) return searchAllPageOf(query, type, res);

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

    var html = "";
    if (!hasLocal) html += searchEmptyBlock(query, canNet, canOnline);
    if (tracks.length) html += songsGroupHtml(query, tracks);
    if (albums.length) html += albumsGroupHtml(query, albums);
    if (artists.length) html += artistsGroupHtml(query, artists);
    if (playlists.length) html += playlistsGroupHtml(query, playlists);
    html += onlineSectionHtml(query, canNet, canOnline);

    return {
      title: "搜索",
      html: html,
      data: { tracks: tracks, albums: albums, artists: artists, playlists: playlists },
      tracks: tracks, items: [], type: ""
    };
  }

  function searchAllPageOf(query, type, res) {
    var labels = { songs: "歌曲", albums: "专辑", artists: "艺术家", playlists: "歌单" };
    var label = labels[type];
    if (!label) return searchPageOf(query, "");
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

    var html = '<div class="page-header"><div>' +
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
    return { title: label, html: html, data: data, tracks: [], items: items, type: type };
  }

  /** 把搜索结果页的交互挂到给定根节点（Vue 与命令式共用）。 */
  function bindSearchDom(root, page, query, opts) {
    if (!root || !page) return;
    var keepList = !!(opts && opts.keepListScroll);

    function mountSongList(items) {
      if (!items || !items.length) return;
      var vp = root.querySelector("#search-tracks");
      if (!vp) return;
      var vlist = createVirtualList({
        viewport: vp,
        rowHeight: 44,
        renderRow: function (track, index) {
          var node = rowsFromHtml(trackRowHtml(track, index, { noAlbum: true }));
          var t = node.querySelector(".tr-title");
          if (t) t.innerHTML = highlightText(track.title, query);
          return node;
        }
      });
      currentVirtualList = vlist;
      vlist.setItems(items, { resetScroll: !keepList });
      activeRefresh = function () { vlist.refresh(); };
      bindTrackListInteractions(vp, function () { return vlist.getItems(); });
    }

    if (page.type) {
      if (page.type === "songs") mountSongList(page.items);
      else if (page.type === "albums") bindAlbumGrid(root.querySelector(".album-grid"));
      else if (page.type === "playlists") bindPlaylistGrid(root.querySelector(".album-grid"));
      else if (page.type === "artists") bindArtistGrid(root.querySelector(".artist-grid"));
      bindSearchViewActions(query, page.data, root);
      return;
    }

    if (page.tracks.length) mountSongList(page.tracks);
    bindAlbumGrid(root.querySelector("#search-albums .album-grid"));
    bindArtistGrid(root.querySelector("#search-artists .artist-grid"));
    bindPlaylistGrid(root.querySelector("#search-playlists .album-grid"));
    bindOnlineSearch(query);
    restoreOnlineResults(query);
    bindSearchViewActions(query, page.data, root);
  }

  function syncSearchInput(query) {
    var q = String(query || "");
    if (searchInput.value.trim() !== q) searchInput.value = q;
    searchBox.classList.toggle("has-value", q.length > 0);
    app.searchQuery = q;
  }

  function renderSearchView(q, opts) {
    setTopbarTitle("搜索");
    var query = String(q || "");
    // 只在不同关键词时才回写输入框：否则边打字边 trim 会把刚敲的空格吃掉
    syncSearchInput(query);

    if (!query) {
      mount(emptyState({ icon: "info", title: "输入关键词开始搜索", desc: "可以搜歌曲名、艺术家、专辑或歌单。" }));
      return;
    }

    var type = (opts && opts.type) || "";
    if (type) {
      var page = searchPageOf(query, type);
      setTopbarTitle(page.title);
      mount('<div class="page-scroll search-view" data-testid="search-all" data-query="' + escapeHtml(query) + '">' +
        page.html + "</div>");
      bindSearchDom(viewHost, page, query, { keepListScroll: false });
      updateTopbarActiveNav();
      return;
    }

    /* 同一个关键词的重渲染（收藏/下载/播放在线曲目都会走这里）保留滚动位置：
     * 以前 mount() 重建 + resetScroll:true 会把用户滚到的位置和虚拟列表位置一起清掉。 */
    var prevView = viewHost.querySelector('[data-testid="search-view"]');
    var sameQueryView = !!(prevView && prevView.getAttribute("data-query") === query);
    var keepPageTop = sameQueryView ? prevView.scrollTop : 0;
    var prevList = sameQueryView ? $("#search-tracks") : null;
    var keepListTop = prevList ? prevList.scrollTop : 0;

    var mainPage = searchPageOf(query, "");
    mount('<div class="page-scroll search-view" data-testid="search-view" data-query="' + escapeHtml(query) + '">' +
      mainPage.html + "</div>");
    bindSearchDom(viewHost, mainPage, query, { keepListScroll: sameQueryView });
    if (keepListTop) {
      var listBox = $("#search-tracks");
      if (listBox) listBox.scrollTop = keepListTop;
    }
    if (keepPageTop) {
      var nextView = viewHost.querySelector('[data-testid="search-view"]');
      if (nextView) nextView.scrollTop = keepPageTop;
    }
    updateTopbarActiveNav();
  }

  function bindSearchViewActions(query, data, root) {
    if (!root) return;
    Array.prototype.forEach.call(root.querySelectorAll("[data-go-sources]"), function (btn) {
      btn.addEventListener("click", goToSources);
    });
    Array.prototype.forEach.call(root.querySelectorAll("[data-focus-search]"), function (btn) {
      btn.addEventListener("click", function () { searchInput.focus(); searchInput.select(); });
    });
    var cta = root.querySelector("[data-search-online-cta]");
    if (cta) {
      cta.addEventListener("click", function () {
        var b = $("#btn-online-search");
        if (b) b.click();
      });
    }
    var back = root.querySelector("[data-back-search]");
    if (back) {
      back.addEventListener("click", function () { navigate("search", { q: query }); });
    }
    var sortSel = root.querySelector("#search-sort");
    if (sortSel) {
      sortSel.addEventListener("change", function () {
        setSearchSort(sortSel.value);
        if (window.__XPLAYER_VUE__ && window.__XPLAYER_VUE__.owns && window.__XPLAYER_VUE__.owns(app.route)) {
          window.dispatchEvent(new CustomEvent("xplayer:search-rerender"));
        } else {
          renderSearchView(query, { type: app.route.params.type || "" });
        }
      });
    }
    Array.prototype.forEach.call(root.querySelectorAll("[data-search-play]"), function (btn) {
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
  function bindArtistGrid(grid) {
    UI.bindCards(grid, {
      open: function (cardEl) { navigate("artist", { id: cardEl.dataset.artist }); },
      play: function (cardEl) { playArtist(cardEl.dataset.artist); }
    });
  }

  function bindPlaylistGrid(grid) {
    UI.bindCards(grid, {
      open: function (cardEl) { navigate("playlist", { id: cardEl.dataset.playlist }); },
      play: function (cardEl) { playPlaylist(cardEl.dataset.playlist); }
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
    var attrs = {
      "data-online-kind": kind,
      "data-online-id": item.id,
      "data-online-title": title
    };
    if (item.synthetic) {
      attrs["data-online-synthetic"] = "1";
      attrs["data-online-key"] = item.key || "";
    }
    return UI.card({
      kind: "online",
      id: item.id,
      online: true,
      attrs: attrs,
      titleHtml: escapeHtml(title),
      subHtml: escapeHtml(sub),
      cover: { key: item.id, label: title, hasArt: true, url: item.coverUrl || "" },
      fab: { title: "播放全部", aria: "播放 " + title, attrs: attrs }
    });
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
      mount(emptyState({ icon: "info", title: "还没有在线音源", desc: "去「音源」页启用一个。" }));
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
    var initialTab = onlineTabState();
    if (!initialTab || !tabs.some(function (t) { return t[0] === initialTab; })) {
      setOnlineTabState(tabs[0][0]);
    }
    var tab = onlineTabState();

    /* 源声明了 albums / artists 但没有列表接口（只支持关键词搜索）：给它「搜专辑 / 搜艺术家」，
     * 而不是一个永远空的列表。卡片点进去仍是 getAlbum / getArtist 详情（可关注、可收藏范围）。 */
    if ((tab === "albums" || tab === "artists") &&
        !S.supports(tab === "albums" ? "listAlbums" : "listArtists")) {
      renderOnlineKeywordTab(tab);
      return;
    }

    function renderOnlineKeywordTab(kindTab) {
      var label = kindTab === "albums" ? "专辑" : "艺术家";
      var placeholder = kindTab === "albums" ? "搜专辑，例如：ZARD / 1993" : "搜艺术家，例如：刘德华 / ZARD";
      var sources = S.capSources(kindTab);
      var cache = onlineKeywordState(kindTab);
      mount(
        '<div class="page-scroll">' +
        '<div class="page-header"><div><h1 class="page-title">在线</h1>' +
        '<p class="page-subtitle">在支持' + label + '的源里按关键词搜' + label + ' · 也可以直接在搜索页搜</p></div>' +
        onlineTabsHtml(tabs, kindTab) + "</div>" +
        '<div class="online-playlist-search">' +
        '<input type="text" class="text-input" id="online-keyword-q" data-testid="online-keyword-search" ' +
        'placeholder="' + placeholder + '" autocomplete="off" aria-label="搜在线' + label + '" />' +
        '<button type="button" class="btn btn-primary" id="online-keyword-search-btn">搜' + label + "</button>" +
        "</div>" +
        '<div id="online-keyword-grid" class="album-grid"><div class="settings-row-desc">输入关键词后搜' + label + '；结果点卡片进详情。</div></div>' +
        "</div>"
      );
      var grid = $("#online-keyword-grid");
      var input = $("#online-keyword-q");
      function paint(list, errors) {
        if (!list.length) {
          grid.innerHTML = '<div class="settings-row-desc">没有搜到' + label +
            (errors && errors.length ? "（部分源失败）" : "") + "，换个关键词试试。</div>";
          return;
        }
        grid.innerHTML = list.map(function (it) { return onlineCardHtml(it, kindTab); }).join("");
        bindOnlineCards(grid);
      }
      // 切 tab / 从详情返回 / 库变更重渲染时恢复上次关键词与结果
      if (cache && cache.q) {
        input.value = cache.q;
        if (cache.list) paint(cache.list);
      }
      function run() {
        var q = String(input.value || "").trim();
        if (!q) {
          grid.innerHTML = '<div class="settings-row-desc">先输入关键词</div>';
          return;
        }
        grid.innerHTML = '<div class="settings-row-desc">正在搜「' + escapeHtml(q) + "」…</div>";
        window.XPlayerSources.search(q, { sources: sources, limit: 200, timeoutMs: 12000 }).then(function (r) {
          var list = (kindTab === "albums" ? r && r.albums : r && r.artists) || [];
          setOnlineKeywordState(kindTab, { q: q, list: list });
          if (!grid.isConnected) return;   // 用户已经切走：只留缓存
          paint(list, r && r.errors);
        }).catch(function (e) {
          if (!grid.isConnected) return;
          grid.innerHTML = '<div class="settings-row-desc">搜索失败：' + escapeHtml((e && e.message) || e) + "</div>";
        });
      }
      $("#online-keyword-search-btn").addEventListener("click", run);
      input.addEventListener("keydown", function (e) { if (e.key === "Enter") run(); });
      onView(function (e) {
        var t = e.target.closest("[data-online-tab]");
        if (t) {
          setOnlineTabState(t.getAttribute("data-online-tab"));
          renderOnlineView();
        }
      });
    }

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
      /** 渲染/恢复这一批歌单结果（缓存来自在线浏览页现场）。 */
      function paintPlaylists(list, errors) {
        if (!list.length) {
          plGrid.innerHTML = '<div class="settings-row-desc">没有搜到歌单' +
            (errors && errors.length ? "（部分源失败）" : "") + "，换个关键词试试。</div>";
          return;
        }
        plGrid.innerHTML = list.map(function (it) { return onlineCardHtml(it, "playlists"); }).join("");
        bindOnlineCards(plGrid);
      }
      // 回到这个页（从详情返回 / 切 tab 再切回 / 库变更重渲染）时恢复上次的关键词与结果，
      // 不用让用户重新输入一遍——以前这里每次都从空输入框开始。
      var plCache = onlineKeywordState("playlists");
      if (plCache && plCache.q) plInput.value = plCache.q;
      if (plCache && plCache.list) paintPlaylists(plCache.list);

      function runPlaylistSearch() {
        var q = String(plInput.value || "").trim();
        if (!q) {
          plGrid.innerHTML = '<div class="settings-row-desc">先输入关键词</div>';
          return;
        }
        plGrid.innerHTML = '<div class="settings-row-desc">正在搜「' + escapeHtml(q) + "」…</div>";
        window.XPlayerSources.search(q, { sources: plSources, limit: 200, timeoutMs: 12000 }).then(function (r) {
          var list = (r && r.playlists) || [];
          setOnlineKeywordState("playlists", { q: q, list: list });
          if (!plGrid.isConnected) return;   // 用户已经切走：只留缓存，不往旧节点里画
          paintPlaylists(list, r && r.errors);
        }).catch(function (e) {
          if (!plGrid.isConnected) return;
          plGrid.innerHTML = '<div class="settings-row-desc">搜索失败：' + escapeHtml((e && e.message) || e) + "</div>";
        });
      }
      $("#online-playlist-search-btn").addEventListener("click", runPlaylistSearch);
      plInput.addEventListener("keydown", function (e) { if (e.key === "Enter") runPlaylistSearch(); });
      onView(function (e) {
        var t = e.target.closest("[data-online-tab]");
        if (t) {
          setOnlineTabState(t.getAttribute("data-online-tab"));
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
        setOnlineTabState(t.getAttribute("data-online-tab"));
        renderOnlineView();
      }
    });
  }

  function onlineBack() {
    /* 返回"打开详情前的那一页"：用 app.js 自己的返回栈（与顶栏「‹」同一套），
     * 而不是猜上一次在线搜索的关键词——从「在线」专辑/歌单列表点进来的详情，
     * 以前会被带回一个完全不相干的搜索结果页。 */
    for (var p = navPointer - 1; p >= 0; p -= 1) {
      var target = navHistory[p];
      if (target && target !== window.location.hash) {
        navPointer = p;
        window.location.hash = target;
        return;
      }
    }
    var q = app.online && app.online.lastQuery;
    if (q) navigate("search", { q: q });
    else navigate("online");
  }

  /** 在线详情某一页：首屏请求共享（库变更重渲染不打两次源）。Vue 详情页与命令式兜底共用。 */
  function fetchOnlineDetailPage(kind, id, page) {
    var S = window.XPlayerSources;
    var isPlaylist = kind === "playlist" || kind === "playlists";
    var fn = kind === "artists" || kind === "artist" ? S.getArtist : isPlaylist ? S.getPlaylist : S.getAlbum;
    if (page > 1) return Promise.resolve(fn.call(S, id, { page: page }));
    app.online = app.online || {};
    var inflight = app.online.inflight || (app.online.inflight = {});
    var key = kind + "|" + id;
    if (inflight[key]) return inflight[key];
    var p = Promise.resolve(fn.call(S, id));
    inflight[key] = p;
    var clear = function () { if (inflight[key] === p) delete inflight[key]; };
    p.then(clear, clear);
    return p;
  }

  function renderOnlineDetail(kind, id) {
    var S = window.XPlayerSources;
    var isPlaylist = kind === "playlist" || kind === "playlists";
    var sourceId = String(id || "").split(":")[0];
    var sourceName = sourceNameOf(sourceId);
    setTopbarTitle(isPlaylist ? "在线歌单" : "在线");

    /* 收藏/保存会触发库变更 → store 桥按"同路由重渲染"回调到这里。
     * 同一个详情已经挂在页面上时**只同步行内徽标**，不重建：已加载的页、滚动位置、
     * 事件闭包都留着（否则每次收藏都退回第 1 页 50 首，且要重新拉一遍源）。
     * 判据放在 DOM 节点上（data-online-key + __syncSaved），不另立一份 app 级内存态。 */
    var live = viewHost.querySelector('[data-testid="online-detail"]');
    if (live && live.getAttribute("data-online-key") === kind + "|" + id &&
        typeof live.__syncSaved === "function") {
      live.__syncSaved();
      return;
    }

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
      mounted: false,
      fillingAll: false
    };

    function currentTitle() {
      return state.info.title || state.info.name || "详情";
    }

    /* 关注：只存 source + rawId 的在线引用，不复制曲目（侧栏「关注」入口会用它拼回详情路由）。 */
    var followKind = isPlaylist ? "playlist" : kind;
    var rawId = String(id || "").slice(sourceId.length + 1);
    var followLabel = kind === "artist" ? "艺术家" : kind === "album" ? "专辑" : "歌单";

    function isFollowing() {
      var L = window.XPlayerLibrary;
      return !!(L && typeof L.isFollowed === "function" && L.isFollowed(followKind, sourceId, rawId));
    }

    function followEntry() {
      return {
        kind: followKind,
        source: sourceId,
        rawId: rawId,
        name: currentTitle(),
        trackCount: state.total || state.tracks.length
      };
    }

    function paintFollow() {
      var btn = viewHost.querySelector("[data-online-follow]");
      if (!btn) return;
      var on = isFollowing();
      btn.setAttribute("data-followed", on ? "1" : "");
      btn.innerHTML = svgIcon("heart", 16) + (on ? "已关注" : "关注" + followLabel);
    }

    function toggleFollowDetail() {
      var L = window.XPlayerLibrary;
      if (!L || typeof L.toggleFollow !== "function") return;
      var res = L.toggleFollow(followEntry());
      if (res === "on") toast("已关注「" + currentTitle() + "」：侧栏「关注」可随时回来（不复制曲目）", { type: "success" });
      else if (res === "off") toast("已取消关注「" + currentTitle() + "」", { type: "warn" });
      renderSidebar();
      paintFollow();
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
      return fetchOnlineDetailPage(kind, id, page);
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

    /** 行内「仅收藏 / 已下载」徽标：文案与首屏 rows 的渲染规则保持同一份。 */
    function savedBadgeHtml(t) {
      var L = window.XPlayerLibrary;
      var saved = L && L.state && L.state.byId ? L.state.byId[t.id] : null;
      if (!saved) return "";
      return '<span class="online-badge is-saved">' + (saved.offline ? "已下载" : "仅收藏") + "</span>";
    }

    /** 库变更后的就地同步：只动徽标和关注按钮，不重建行/页面。 */
    function syncSavedBadges() {
      Array.prototype.forEach.call(
        viewHost.querySelectorAll("#online-detail-rows .online-row"),
        function (row) {
          var t = state.tracks[Number(row.getAttribute("data-i"))];
          if (!t) return;
          var titleEl = row.querySelector(".online-title");
          if (!titleEl) return;
          var cur = titleEl.querySelector(".online-badge.is-saved");
          var html = savedBadgeHtml(t);
          if (!html) { if (cur) cur.remove(); return; }
          if (cur) cur.outerHTML = html;
          else titleEl.insertAdjacentHTML("afterbegin", html);
        }
      );
      paintFollow();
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
      if (state.fillingAll) return;      // 「全部/前 100」正在按序加载，别再插一脚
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
      if (state.loading || !state.hasMore || !state.mounted) return Promise.resolve(0);
      if (!isActiveView()) return Promise.resolve(0);
      state.loading = true;
      updateFoot();
      var next = state.page + 1;
      return fetchPage(next).then(function (res) {
        if (!isActiveView() || !$("#online-detail-rows")) { state.loading = false; return 0; }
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
        return added;
      }, function (e) {
        state.loading = false;
        if (isActiveView()) {
          updateFoot();
          toast("加载下一页失败：" + ((e && e.message) || e), { type: "error" });
        }
        return 0;
      });
    }

    /** 继续向源要数据，直到载入 target 首（或源没有更多 / 用户离开）。返回列表快照；离开返回 null。 */
    function loadUntil(target) {
      var want = Math.max(1, Math.min(Number(target) || 0, state.total || Number.MAX_SAFE_INTEGER));
      var pages = 0;
      state.fillingAll = true;
      function finish(list) { state.fillingAll = false; return list; }
      function step() {
        if (!isActiveView()) return Promise.resolve(finish(null));
        if (!state.hasMore || state.tracks.length >= want) return Promise.resolve(finish(state.tracks.slice()));
        if (pages >= 40) return Promise.resolve(finish(state.tracks.slice()));   // 兜底：最多再拉 40 页
        pages += 1;
        return loadMore().then(function (added) {
          if (!added) return finish(state.tracks.slice());
          return step();
        });
      }
      return step();
    }

    /** 大集合保存：先问范围（引用 / 已载入 / 前 100 / 全部），必要时继续加载，再交给具体动作。 */
    function withScope(title, action, extra) {
      if (!state.tracks.length) return;
      var total = state.total || state.tracks.length;
      var loaded = state.tracks.length;
      // 大歌单（>100）即使已全部载入，也给"只存引用"这个更轻的选择
      var needDialog = total > loaded || !!(extra && total > 100);
      if (!needDialog) { action(state.tracks.slice(), total, "all"); return; }
      collectionScopeDialog({
        title: title,
        total: total,
        loaded: loaded,
        extraLabel: extra && extra.label,
        onExtra: extra && function () { extra.pick(); },
        onPick: function (scope) {
          if (scope === "loaded") { action(state.tracks.slice(), total, "loaded"); return; }
          var target = scope === "100" ? Math.min(100, total) : total;
          toast("正在向音源加载 " + formatCount(Math.min(target, total)) + " 首…");
          loadUntil(target).then(function (list) {
            if (!list) return;              // 加载中离开页面：不保存半截
            action(list, total, scope);
          });
        }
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
      if (e.target.closest("[data-online-follow]")) { toggleFollowDetail(); return; }
      if (e.target.closest("[data-online-detail-saveplaylist]")) {
        withScope("保存为我的歌单", function (list, total, scope) {
          saveOnlinePlaylist(list, currentTitle(), { trackCount: total, partial: scope === "loaded" });
        }, {
          label: "只保存在线引用（不复制曲目）",
          pick: function () {
            saveOnlinePlaylist([], currentTitle(), {
              ref: {
                kind: "playlist",
                source: sourceId,
                sourceName: sourceNameOf(sourceId),
                rawId: rawId,
                name: currentTitle(),
                trackCount: state.total || state.tracks.length
              }
            });
          }
        });
        return;
      }
      if (e.target.closest("[data-online-detail-download]")) {
        withScope("下载整张", function (list) {
          downloadOnlineTracks(list, currentTitle());
        });
        return;
      }
      if (e.target.closest("[data-online-detail-save]")) {
        withScope("收藏到曲库", function (list, total, scope) {
          saveOnlineTracks(list, currentTitle(), { trackCount: total, partial: scope === "loaded" });
        });
      }
    }

    function mountShell() {
      var info = state.info;
      var title = currentTitle();
      var back = '<button type="button" class="btn btn-sm" data-online-back data-testid="online-back">‹ 返回</button>';
      var actions = '<div class="detail-actions" data-testid="online-detail-actions">' +
        '<button type="button" class="btn btn-primary" data-online-detail-play disabled>' + svgIcon("play", 16) + "播放全部</button>" +
        '<button type="button" class="btn" data-online-detail-queue disabled>加入队列</button>' +
        '<button type="button" class="btn" data-online-follow' + (isFollowing() ? ' data-followed="1"' : "") + ">" +
        svgIcon("heart", 16) + (isFollowing() ? "已关注" : "关注" + followLabel) + "</button>";
      if (isPlaylist) {
        actions += '<button type="button" class="btn btn-primary" data-online-detail-saveplaylist disabled' +
          ' title="把歌单存进「我的歌单」；超过 100 首可选已载入 / 前 100 / 全部">' + svgIcon("plus", 16) + "保存为我的歌单</button>" +
          '<button type="button" class="btn" data-online-detail-download disabled title="逐首下载到本地（会先确认）">下载整个歌单</button>' +
          '<button type="button" class="btn" data-online-detail-save disabled title="只收藏到曲库，不下载；超过 100 首可选已载入 / 前 100 / 全部">收藏到曲库</button>';
      } else {
        actions += '<button type="button" class="btn" data-online-detail-download disabled title="逐首下载到本地（会先确认）">下载整张</button>' +
          '<button type="button" class="btn" data-online-detail-save disabled title="只收藏到曲库，不下载整张；超过 100 首可选已载入 / 前 100 / 全部">收藏整张</button>';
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

      mount('<div class="page-scroll" data-testid="online-detail"' +
        ' data-online-key="' + escapeHtml(kind + "|" + id) + '"' +
        (isPlaylist ? ' data-online-kind="playlist"' : "") + ">" +
        header +
        '<div id="online-detail-rows"></div>' +
        '<div id="online-detail-foot"></div>' +
        '<div class="settings-row-desc" style="margin-top:var(--s-4)">在线条目只提供试听或你自己的服务器流；播放失败时可在播放条点来源换源。' +
        (isPlaylist ? "「保存为我的歌单」不下载文件，只保存已载入的曲目，播放时按需解析。" : "") + "</div>" +
        "</div>");
      state.mounted = true;
      var liveNode = viewHost.querySelector('[data-testid="online-detail"]');
      if (liveNode) liveNode.__syncSaved = syncSavedBadges;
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
    navigate("sources");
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
      // 歌词到了：立刻给桌面歌词浮层推一帧（payload 的 lyric 就来自这里）
      if (typeof window.__xplayerPushState === "function") window.__xplayerPushState();
    });
    return local;
  }

  /* 把「本地优先 + 在线歌词」这套解析注册成播放器的歌词数据源：
   * mock.js 的 broadcastState 用它填 payload，浮层/迷你窗才知道唱到哪一行。 */
  if (player && typeof player.setLyricProvider === "function") {
    player.setLyricProvider(function (trackId) {
      return lyricOf(trackId ? repo.getTrack(trackId) : null);
    });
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

  /* 外观偏好（主题 / 换皮）统一走 XPlayerPrefs；不可用时退回深色 + 琥珀 */
  var SKIN_LABELS = [
    ["amber", "琥珀"],
    ["jade", "青翠"],
    ["azure", "湛蓝"],
    ["violet", "紫罗兰"],
    ["crimson", "绯红"]
  ];

  function currentTheme() {
    return window.XPlayerPrefs ? window.XPlayerPrefs.get().theme : "dark";
  }

  function skinOptions() {
    var cur = window.XPlayerPrefs ? window.XPlayerPrefs.get().skin : "amber";
    return SKIN_LABELS.map(function (s) {
      return '<option value="' + s[0] + '"' + (s[0] === cur ? " selected" : "") + ">" + s[1] + "</option>";
    }).join("");
  }

  function settingsPageHtml() {
    var libSupported = !!(window.XPlayerLibrary && window.XPlayerLibrary.supported);
    var dirs = repo.getDirectories();
    var prefs = app.preferences;
    // 「音量归一化」的真实状态在播放器里（会读已测响度缓存），设置页只做镜像
    if (player && typeof player.getNormalize === "function") prefs.normalize = player.getNormalize();
    // 把测得的结果明写出来：开关生效了多少、为什么没生效，用户不用猜
    var normInfo = (player && typeof player.getNormalizeInfo === "function") ? player.getNormalizeInfo() : null;
    var normDesc = "统一不同曲目的响度（目标 -14 LUFS，带峰值保护）";
    if (normInfo && normInfo.enabled) {
      if (normInfo.measured) {
        normDesc += " · 本曲 " + normInfo.lufs.toFixed(1) + " LUFS → " +
          (20 * Math.log10(normInfo.gain) >= 0 ? "+" : "") +
          (20 * Math.log10(normInfo.gain)).toFixed(1) + " dB";
      } else {
        normDesc += " · 本曲响度还没测出（跨域不可读 / 还没播放过）";
      }
    }

    function toggleRow(title, desc, key) {
      return (
        '<div class="settings-row"><div class="settings-row-info"><span class="settings-row-title">' + escapeHtml(title) + "</span>" +
        '<span class="settings-row-desc">' + escapeHtml(desc) + "</span></div>" +
        '<button type="button" class="toggle" role="switch" aria-checked="' + (prefs[key] ? "true" : "false") + '" data-pref="' + key + '"></button></div>'
      );
    }

    return '<div class="settings-wrap">' +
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

      dataCardHtml() +

      '<section class="settings-card"><div class="settings-card-head"><h2 class="section-title">音源</h2>' +
      '<button type="button" class="btn btn-sm" id="btn-goto-sources">管理音源</button></div>' +
      '<div class="settings-row" id="sources-settings-summary"><div class="settings-row-info">' +
      '<span class="settings-row-desc">正在读取音源状态…</span></div></div></section>' +

      '<section class="settings-card"><div class="settings-card-head"><h2 class="section-title">运行环境</h2>' +
      '<div style="display:flex;gap:var(--s-2)">' +
      '<a class="btn btn-sm" id="btn-host-check" href="host-check.html">接入自检</a></div></div>' +
      '<div id="host-card-body"><div class="settings-row"><div class="settings-row-info">' +
      '<span class="settings-row-desc">正在检测宿主能力…</span></div></div></div>' +
      "</section>" +

      '<section class="settings-card"><div class="settings-card-head"><h2 class="section-title">播放</h2></div>' +
      '<div class="settings-row"><div class="settings-row-info"><span class="settings-row-title">启动时打开</span>' +
      '<span class="settings-row-desc">「记住上次」= 上次停在哪个界面，下次就开哪个</span></div>' +
      '<select class="select-input" id="select-startup">' +
      '<option value="last">记住上次</option>' +
      '<option value="main">完整界面</option>' +
      '<option value="mini">迷你播放器</option>' +
      "</select></div>" +
      toggleRow("音量归一化", normDesc, "normalize") +
      toggleRow("预载下一首", "提前解出下一首的播放地址，切歌更连贯（随机 / 单曲循环不预载）", "preloadNext") +
      toggleRow("下载后加入「下载」歌单", "下载成功的曲目自动收进同名歌单；不想要就关掉", "downloadPlaylist") +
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
      '<span class="settings-row-desc">深色 / 浅色，和迷你播放器共用一份偏好</span></div>' +
      '<select class="select-input" id="select-theme"><option value="dark"' + (currentTheme() === "dark" ? " selected" : "") + '>深色</option><option value="light"' + (currentTheme() === "light" ? " selected" : "") + '>浅色</option></select></div>' +
      '<div class="settings-row"><div class="settings-row-info"><span class="settings-row-title">换皮</span>' +
      '<span class="settings-row-desc">只换主色，不影响信息层级</span></div>' +
      '<select class="select-input" id="select-skin">' + skinOptions() + "</select></div>" +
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
      "</section>" +
      "</div>";
  }

  function bindSettingsDom(root) {
    if (!root) return;
    bindSettings(root);
    paintHostCard();
    renderSourcesSettingsSummary();
    var goto = root.querySelector("#btn-goto-sources");
    if (goto) goto.addEventListener("click", function () { navigate("sources"); });
  }

  function renderSettingsView() {
    if (window.__XPLAYER_VUE__ && window.__XPLAYER_VUE__.owns && window.__XPLAYER_VUE__.owns(app.route)) {
      window.dispatchEvent(new CustomEvent("xplayer:settings-rerender"));
      return;
    }
    setTopbarTitle("设置");
    mount('<div class="page-scroll">' + settingsPageHtml() + "</div>");
    bindSettingsDom(viewHost);
  }

  /* ---------- 音源（独立页面） ---------- */

  function renderSourcesView() {
    setTopbarTitle("音源");
    mount(
      '<div class="page-scroll"><div class="sources-wrap">' +
      '<div class="page-header"><div>' +
      '<h1 class="page-title">音源</h1>' +
      '<p class="page-subtitle">在线音源、插件与本地引擎；只装你信任的源</p></div>' +
      '<div class="settings-actions">' +
      '<button type="button" class="btn btn-sm" id="btn-plugins-rescan">重新扫描</button>' +
      "</div></div>" +
      '<div id="sources-summary"></div>' +
      '<div id="sources-body"></div>' +
      "</div></div>"
    );
    renderPluginsCard();
  }

  function pluginTroubleCount(list) {
    return list.filter(function (p) {
      return p && (p.status === "need-confirm" || p.status === "need-config" ||
        p.status === "host-denied" || p.status === "error" ||
        (p.missingConfig && p.missingConfig.length));
    }).length;
  }

  function srcStat(label, num, tone) {
    return '<div class="src-stat' + (tone ? " is-" + tone : "") + '">' +
      '<span class="src-stat-num">' + num + "</span>" +
      '<span class="src-stat-label">' + escapeHtml(label) + "</span></div>";
  }

  function renderSourcesSummary() {
    var box = $("#sources-summary");
    if (!box) return;
    var P = window.XPlayerPlugins;
    var list = [];
    try { list = P ? P.list() : []; } catch (e) { list = []; }
    if (!list.length) {
      box.innerHTML = "";
      return;
    }
    var enabled = list.filter(function (p) { return p.enabled; }).length;
    var unofficial = list.filter(function (p) { return p.unofficial; }).length;
    var trouble = pluginTroubleCount(list);
    var mood = trouble ? "有 " + trouble + " 个音源需要处理"
      : (enabled ? "全部正常" : "还没有启用音源");
    box.innerHTML = '<section class="settings-card"><div class="settings-card-head">' +
      '<h2 class="section-title">概览</h2>' +
      '<span class="settings-row-desc"' + (trouble ? ' style="color:var(--warn)"' : "") + ">" +
      mood + "</span></div>" +
      '<div class="src-stats">' +
      srcStat("已安装", list.length) +
      srcStat("已启用", enabled) +
      srcStat("自用·未授权", unofficial, unofficial ? "warn" : "") +
      srcStat("待处理", trouble, trouble ? "warn" : "") +
      "</div></section>";
  }

  function renderSourcesSettingsSummary() {
    var box = $("#sources-settings-summary");
    if (!box) return;
    var P = window.XPlayerPlugins;
    var list = [];
    try { list = P ? P.list() : []; } catch (e) { list = []; }
    if (!list.length) {
      box.innerHTML = '<div class="settings-row-info"><span class="settings-row-title">还没有音源</span>' +
        '<span class="settings-row-desc">装一个在线音源后，才能在搜索页找到网络曲目。</span></div>';
      return;
    }
    var enabled = list.filter(function (p) { return p.enabled; }).length;
    var trouble = pluginTroubleCount(list);
    var text = "已安装 " + list.length + " 个 · 已启用 " + enabled + " 个" +
      (trouble ? " · " + trouble + " 个待处理" : "");
    box.innerHTML = '<div class="settings-row-info"><span class="settings-row-desc"' +
      (trouble ? ' style="color:var(--warn)"' : "") + ">" +
      escapeHtml(text) + "</span></div>" +
      '<span class="pill' + (trouble ? " warn" : "") + '">' + (trouble ? "需处理" : "正常") + "</span>";
  }

  /* ---------- 音源（插件）管理 ---------- */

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

  /**
   * 宿主托管模式：插件声明了 service，且当前宿主支持 svc.*。
   * 这时「引擎地址」不该出现在用户面前 —— 端口由壳分配，地址由壳给。
   */
  function svcManaged(p) {
    // 只有「这个壳真的能托管它」时，才把地址字段藏起来；
    // 0.5 壳 + 插件没写进 manifest → 退回手填地址，而不是给一个假的托管状态。
    return !!(p && p.service && svcDeclared(p));
  }

  /** 配置表单里真正要用户填的字段（托管字段隐藏） */
  function userConfigFields(p) {
    var list = (p && p.config) || [];
    if (!svcManaged(p)) return list;
    return list.filter(function (f) { return !f || !f.serviceManaged; });
  }

  function isManagedSecret(v) {
    var P = window.XPlayerPlugins;
    return !!(P && typeof P.isSecretToken === "function" && P.isSecretToken(v));
  }

  /** 读面板表单；壳托管字段留空表示「保持原值」，不要把 token 清掉。 */
  function readPluginForm(panel, cur) {
    var merged = Object.assign({}, (cur && cur.configValues) || {});
    if (!panel) return merged;
    Array.prototype.forEach.call(panel.querySelectorAll("[data-plg-field]"), function (inp) {
      var key = inp.getAttribute("data-plg-field");
      var val = inp.type === "checkbox" ? inp.checked : inp.value;
      if (isManagedSecret(merged[key]) && val === "") return;
      merged[key] = val;
    });
    return merged;
  }

  function pluginConfigHtml(p) {
    var tpl = userConfigFields(p);
    if (!tpl.length) return "";
    var missing = (p.missingConfig || []).length;
    return '<div class="plg-config" data-plg-config="' + escapeHtml(p.id) + '" hidden>' +
      '<div class="plg-config-head">配置 <span class="settings-row-desc">' +
      (missing ? "还缺 " + missing + " 项必填" : "已填写") + "</span></div>" +
      '<div class="plg-fields">' +
      tpl.map(function (f) {
        var raw = p.configValues && p.configValues[f.key] != null ? p.configValues[f.key] : "";
        var managed = isManagedSecret(raw);
        var val = managed ? "" : raw;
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
            '" placeholder="' + escapeHtml(managed ? "已由壳托管；留空不修改" : (f.placeholder || "")) +
            '"' + (f.required ? " required" : "") + ">";
        }
        return '<label class="plg-field">' +
          '<span class="plg-field-label">' + escapeHtml(f.label || f.key) + (f.required ? " *" : "") + "</span>" +
          '<span class="plg-field-input">' + input +
          (f.help ? '<span class="settings-row-desc">' + escapeHtml(f.help) + "</span>" : "") +
          "</span></label>";
      }).join("") + "</div>" +
      '<div class="plg-config-foot">' +
      '<span class="plg-dirty" data-plg-dirty hidden>有未保存的修改</span>' +
      '<button type="button" class="btn btn-sm" data-plg-act="cancel" data-plg-id="' + escapeHtml(p.id) + '">取消</button>' +
      '<button type="button" class="btn btn-sm btn-primary" data-plg-act="save" data-plg-id="' + escapeHtml(p.id) + '" disabled>保存</button>' +
      "</div></div>";
  }

  /* ---------- 应用声明的插件（v0.4：壳只做开关 + 转发） ---------- */

  var svcCache = {}; // service.id -> { installed, running }
  var svcList = { loaded: false, items: [] }; // bridge 0.5：本 App 在 manifest 里声明的服务

  /**
   * 服务托管有两种壳形态，必须分开走：
   *   "manifest" — bridge ≥ 0.5：服务写进 manifest 的 x_shell.svc，页面只传 { id }。
   *                多传 exe/args/health 会被壳判 EINVAL。
   *   "inline"   — bridge 0.4：页面自报 exe/args/health（安装时选文件）。
   */
  function svcBridge() {
    var H = window.XPlayerHost;
    if (!H || !H.has) return "none";
    if (H.has("svc.list")) return "manifest";
    if (H.has("svc.install") && H.has("svc.start")) return "inline";
    return "none";
  }

  function serviceSupported() {
    return svcBridge() !== "none";
  }

  /** bridge 0.5：拉一次「本 App 声明的服务」清单（只读，不触发安装）。 */
  function refreshSvcList() {
    if (svcBridge() !== "manifest") return Promise.resolve([]);
    return window.XPlayerHost.call("svc.list", {}).then(function (r) {
      svcList.loaded = true;
      svcList.items = (r && r.services) || [];
      return svcList.items;
    }, function () {
      svcList.loaded = true;
      svcList.items = [];
      return [];
    });
  }

  /** 这个插件的 service 在当前壳里能不能被托管（0.5 要求 manifest 声明）。 */
  function svcDeclared(p) {
    var s = p && p.service;
    if (!s || !s.id) return false;
    var mode = svcBridge();
    if (mode === "inline") return true;
    if (mode !== "manifest") return false;
    return svcList.items.some(function (x) { return x && x.id === s.id; });
  }

  function svcEntry(p) {
    var s = p && p.service;
    if (!s) return null;
    return svcList.items.filter(function (x) { return x && x.id === s.id; })[0] || null;
  }

  function serviceSpec(p) {
    if (!p || !p.service || !p.service.id) return null;
    if (!serviceSupported()) return null;
    return p.service;
  }

  /**
   * 托管服务的逻辑地址：`https://svc.localhost/<service.id><path>`。
   * 和壳 `svc.start` 返回的 `baseUrl` 是同一个东西——端口是壳的内部细节，
   * 所以「服务已经在跑」的时候，页面不调 `svc.start` 也能算出这个地址。
   */
  function svcLogicalBase(p) {
    var s = serviceSpec(p);
    if (!s) return "";
    return "https://svc.localhost/" + s.id + (s.path || "");
  }

  /**
   * 服务在跑就把它认领下来：把逻辑地址注入插件运行时（只进内存，不落配置）。
   *
   * 必须在「页面没有亲自 `svc.start`」的路径上也调一次——壳会按服务声明的
   * `start_on_open` 自行拉起引擎（插件包自声明的服务默认就是开），这时
   * `svc.list` / `svc.status` 只给 `running: true`，**永远不返回 baseUrl**。
   * 不认领的话插件的 `ctx.serviceBase` 是空的，界面上写着「运行中」，
   * 搜索/解析却报 ENOTCONFIGURED（引擎未启动）。
   */
  function adoptRunningService(p) {
    var base = svcLogicalBase(p);
    if (!base) return "";
    var P = window.XPlayerPlugins;
    if (P && typeof P.setServiceBase === "function") P.setServiceBase(p.id, base);
    return base;
  }

  /** 同一 App 内 service.id 必须唯一（壳按 (app, service.id) 记录，重复会互相覆盖）。 */
  function serviceCounts() {
    var out = {};
    var P = window.XPlayerPlugins;
    if (!P) return out;
    P.list().forEach(function (p) {
      if (!p || !p.enabled) return; // 只有启用中的插件才会真的跑服务
      var s = p.service;
      if (s && s.id) out[s.id] = (out[s.id] || 0) + 1;
    });
    return out;
  }

  function serviceConflict(p) {
    var s = p && p.service;
    if (!s || !s.id) return false;
    return (serviceCounts()[s.id] || 0) > 1;
  }

  function serviceStateText(st) {
    if (st && st.running) return "运行中";
    if (st && st.installed) return "已安装，未启动";
    return "未安装";
  }

  function serviceHtml(p) {
    var s = serviceSpec(p);
    if (!s) return "";
    if (serviceConflict(p)) {
      return '<div class="plg-svc" data-plg-svc="' + escapeHtml(p.id) + '">' +
        '<div class="plg-config-head">本地引擎 <span class="settings-row-desc" style="color:var(--danger)">✕ service.id 冲突</span></div>' +
        '<span class="settings-row-desc">多个插件都声明了 service.id「' + escapeHtml(s.id) +
        "」，壳按 (app, id) 记录会互相覆盖。请把其中一个改成 <code>&lt;插件id&gt;</code> 或 <code>&lt;插件id&gt;-&lt;名字&gt;</code>。</span>" +
        "</div>";
    }
    var mode = svcBridge();
    var cfg = p.configValues || {};
    // bridge 0.5：先等 manifest 的服务清单回来，避免先闪一下「当前壳不托管」
    if (mode === "manifest" && !svcList.loaded) return "";

    // bridge 0.5：服务必须由 manifest 声明；没声明时不要伪装成「可托管」，直接说明并退回手填地址
    if (mode === "manifest" && !svcDeclared(p)) {
      return '<div class="plg-svc" data-plg-svc="' + escapeHtml(p.id) + '">' +
        '<div class="plg-config-head">本地引擎 <span class="settings-row-desc" style="color:var(--warn)">○ 当前壳不托管</span></div>' +
        '<span class="settings-row-desc">这个 XShell 只托管写进应用 manifest 的服务；本插件没有声明，已退回「手填地址」。</span>' +
        '<details class="plg-detail"><summary>技术详情</summary><div class="plg-detail-body">' +
        '<span>第三方插件没法把程序放到应用同源；需要 0.4 壳，或等插件包支持随包程序。</span>' +
        "</div></details></div>";
    }

    var entry = mode === "manifest" ? svcEntry(p) : null;
    var installed = mode === "manifest" ? !!(entry && entry.installed) : !!cfg.serviceExe;
    var running = mode === "manifest" ? !!(entry && entry.running) : !!(svcCache[s.id] && svcCache[s.id].running);
    var st = { installed: installed, running: running };
    var sha = entry && entry.sha256 ? String(entry.sha256) : "";
    var exe = mode === "inline" ? String(cfg.serviceExe || "") : "";

    var actions = [];
    var canStart = !!p.enabled && p.status === "ready";
    if (!installed) {
      actions.push('<button type="button" class="btn btn-sm btn-primary" data-svc-act="install" data-svc-pid="' +
        escapeHtml(p.id) + '">' + (mode === "manifest" ? "安装（由 XShell 下载）" : "安装（选择程序）") + "</button>");
    } else {
      actions.push('<button type="button" class="btn btn-sm' + (running ? "" : " btn-primary") +
        '" data-svc-act="start" data-svc-pid="' + escapeHtml(p.id) + '"' +
        (running || !canStart ? " disabled" : "") +
        (canStart ? "" : ' title="先启用并确认插件，再启动引擎"') + ">启动</button>");
      actions.push('<button type="button" class="btn btn-sm" data-svc-act="stop" data-svc-pid="' +
        escapeHtml(p.id) + '"' + (running ? "" : " disabled") + ">停止</button>");
      actions.push('<button type="button" class="btn btn-sm" data-svc-act="install" data-svc-pid="' +
        escapeHtml(p.id) + '">重新安装</button>');
      actions.push('<button type="button" class="btn btn-sm btn-danger" data-svc-act="uninstall" data-svc-pid="' +
        escapeHtml(p.id) + '">卸载</button>');
    }

    return '<div class="plg-svc" data-plg-svc="' + escapeHtml(p.id) + '">' +
      '<div class="plg-config-head">本地引擎 ' +
      '<span class="settings-row-desc"><span class="status-dot' + (running ? " is-ok" : "") + '" data-svc-dot="' +
      escapeHtml(s.id) + '"></span> <span data-svc-state="' + escapeHtml(s.id) + '">' +
      serviceStateText(st) + "</span></span></div>" +
      (installed
        ? '<span class="settings-row-desc">' +
          (mode === "manifest" ? "由 XShell 托管：下载、校验、启停都由壳负责，端口不暴露。" : "壳只负责启停，地址由壳转发，端口不暴露。") +
          "</span>"
        : "") +
      (p.status === "need-confirm"
        ? '<span class="settings-row-desc" style="color:var(--warn)">插件文件有变化：引擎若在运行，建议先停止，确认后再启动。</span>'
        : "") +
      '<div class="settings-actions plg-svc-actions">' + actions.join("") + "</div>" +
      (installed || svcManaged(p)
        ? '<details class="plg-detail"><summary>技术详情</summary><div class="plg-detail-body">' +
          (sha ? "<span>校验码：<code>" + escapeHtml(sha) + "</code></span>" : "") +
          (exe ? "<span>程序：<code>" + escapeHtml(exe) + "</code></span>" : "") +
          (svcManaged(p)
            ? "<span>托管地址：<code>" + escapeHtml(svcLogicalBase(p)) + "</code></span>"
            : "") +
          "<span>" + (mode === "manifest"
            ? "服务由应用 manifest 声明：壳负责下载、校验、启动/停止；端口由 XShell 分配，页面不出现。"
            : "扩展由应用自己管理；壳只负责启动/停止，并把地址转发成逻辑名（端口不出现）。") + "</span>" +
          "</div></details>"
        : "") +
      "</div>";
  }

  function pluginById(id) {
    var P = window.XPlayerPlugins;
    if (!P) return null;
    return P.list().filter(function (x) { return x.id === id; })[0] || null;
  }

  function startService(p) {
    var s = serviceSpec(p);
    if (!s) return Promise.resolve(false);
    if (!p.enabled) {
      return Promise.reject(new Error("插件还没启用，先在音源页启用"));
    }
    if (p.status === "need-confirm" || p.status === "invalid") {
      return Promise.reject(new Error("插件文件有变化，先确认再启动引擎"));
    }
    if (serviceConflict(p)) {
      return Promise.reject(new Error("service.id 与其它插件冲突，先改名再启动"));
    }
    var H = window.XPlayerHost;
    var P = window.XPlayerPlugins;
    var mode = svcBridge();

    // bridge 0.5：服务由 manifest 声明，页面只传 id（多传一个字段就是 EINVAL）
    if (mode === "manifest") {
      if (!svcDeclared(p)) {
        return Promise.reject(new Error("当前 XShell 只托管 manifest 里声明的服务；本插件没有声明"));
      }
      var entry = svcEntry(p);
      var step = entry && entry.installed
        ? Promise.resolve(true)
        : H.call("svc.install", { id: s.id }).then(function (r) {
            if (!r || r.cancelled) throw new Error("已取消安装引擎");
            return refreshSvcList().then(function () { return true; });
          });
      return step.then(function (ok) {
        if (ok === false) return false;
        return H.call("svc.start", { id: s.id });
      }).then(function (r) {
        var base = (r && r.baseUrl ? r.baseUrl : "") + (s.path || "");
        // 只注入运行时，不写配置：换端口/重启都不用用户改任何东西
        P.setServiceBase(p.id, base);
        if (base) svcMarkRunning(s.id);
        return !!base;
      });
    }

    // bridge 0.4：页面自报 exe/args/health（安装时选过一次文件）
    var cfg = p.configValues || {};
    if (!cfg.serviceExe) return Promise.resolve(false);
    return H.call("svc.start", { id: s.id, exe: cfg.serviceExe, args: s.args, health: s.health })
      .then(function (r) {
        var base = (r && r.baseUrl ? r.baseUrl : "") + (s.path || "");
        P.setServiceBase(p.id, base);
        if (base) svcMarkRunning(s.id);
        return !!base;
      });
  }

  function autoStartService(id) {
    var p = pluginById(id);
    if (!p) return;
    if (!p.enabled) return;
    if (p.status !== "ready") {
      if (p.missingConfig && p.missingConfig.length) {
        toast("先补全这个音源的配置，再启用", { type: "warn" });
      }
      return;
    }
    var s = serviceSpec(p);
    if (!s) return;
    var mode = svcBridge();
    var cfg = (p && p.configValues) || {};
    if (mode === "manifest") {
      if (!svcDeclared(p)) return; // 音源页已经说明，不重复弹
      var entry = svcEntry(p);
      if (!entry || !entry.installed) {
        toast("点这一行的【安装】，由 XShell 下载引擎（不用选文件），装完自动启动", { type: "warn" });
        return;
      }
    } else if (!cfg.serviceExe) {
      // 声明了 service 但还没选过 exe：别静默失败，直接告诉用户下一步点哪
      toast("还没安装本地引擎：点这一行的【安装】选一次 exe，之后会自动启动", { type: "warn" });
      return;
    }
    startService(p).then(function (started) {
      if (started) renderPluginsCard();
    }, function (e) {
      toast("引擎未启动：" + (e.message || e), { type: "warn" });
    });
  }

  var svcAutoTried = {}; // service.id -> 1（一次启动尝试；避免详情页反复触发）

  /* ---------- 引擎守护：崩了自动重启（用户手动「停止」的不拉起） ---------- */

  var svcGuard = {};      // service.id -> { tries, nextAt, stopped, running }
  var svcGuardTimer = 0;
  var SVC_RETRY_MAX = 3;
  var SVC_RETRY_DELAYS = [5000, 20000, 60000]; // 退避：5s / 20s / 60s

  function svcGuardOf(id) {
    var g = svcGuard[id];
    if (!g) g = svcGuard[id] = { tries: 0, nextAt: 0, stopped: false, running: false };
    return g;
  }

  /** 只有「已启用且已通过确认、加载成功」的插件才允许自动拉起/守护引擎。 */
  function svcPluginReady(p) {
    return !!(p && p.enabled && p.status === "ready");
  }

  function svcMarkRunning(id) {
    var g = svcGuardOf(id);
    g.running = true;
    g.tries = 0;
    g.nextAt = 0;
    g.stopped = false;
  }

  function svcMarkStopped(id) {
    var g = svcGuardOf(id);
    g.stopped = true;
    g.running = false;
    g.tries = 0;
    g.nextAt = 0;
  }

  /** 当前这个插件声明的服务在不在跑（两种壳形态分开问）。 */
  function svcIsRunning(p) {
    var s = serviceSpec(p);
    if (!s) return Promise.resolve(false);
    var H = window.XPlayerHost;
    if (svcBridge() === "manifest") {
      return refreshSvcList().then(function () {
        var e = svcEntry(p);
        return !!(e && e.running);
      }, function () { return false; });
    }
    return H.call("svc.status", { id: s.id }).then(function (r) {
      return !!(r && r.running);
    }, function () { return false; });
  }

  /** 每 15s 巡一次：已启用、装好、但进程没了的服务 → 按退避重试，最多 3 次。 */
  function svcGuardTick() {
    if (!serviceSupported()) return;
    var P = window.XPlayerPlugins;
    if (!P) return;
    var now = Date.now();
    P.list().forEach(function (p) {
      if (!svcPluginReady(p)) return;
      var s = serviceSpec(p);
      if (!s || serviceConflict(p)) return;
      var g = svcGuardOf(s.id);
      if (g.stopped || g.tries >= SVC_RETRY_MAX || now < g.nextAt) return;
      svcIsRunning(p).then(function (running) {
        if (running) { adoptRunningService(p); svcMarkRunning(s.id); return; }
        if (svcGuardOf(s.id).stopped) return;
        var cur = svcGuardOf(s.id);
        cur.tries++;
        cur.nextAt = Date.now() + SVC_RETRY_DELAYS[Math.min(cur.tries - 1, SVC_RETRY_DELAYS.length - 1)];
        startService(p).then(function () {
          svcMarkRunning(s.id);
          renderPluginsCard();
        }, function () {
          // 失败就等下一次 tick；连续 3 次后不再自动拉起
        });
      });
    });
  }

  function ensureSvcGuard() {
    if (!serviceSupported() || svcGuardTimer) return;
    svcGuardTimer = window.setInterval(svcGuardTick, 15000);
  }

  /** 应用启动/插件重新扫描后：已启用且装好的扩展自动拉起（壳里就是「开关」的 ON 语义）。 */
  function maybeAutoStartServices() {
    if (!serviceSupported()) return;
    ensureSvcGuard();
    var P = window.XPlayerPlugins;
    var H = window.XPlayerHost;
    var mode = svcBridge();

    function boot() {
      P.list().forEach(function (p) {
        if (!svcPluginReady(p)) return;
        var s = serviceSpec(p);
        if (!s || serviceConflict(p)) return;
        if (svcAutoTried[s.id]) return;

        if (mode === "manifest") {
          // 0.5：没声明 / 没安装都要用户点按钮，这里只拉起「已安装且没在跑」的
          var entry = svcEntry(p);
          // 已经在跑（多半是壳按 start_on_open 自己起的）：拿 running 不等于拿到地址，先认领
          if (entry && entry.running) { adoptRunningService(p); svcMarkRunning(s.id); return; }
          if (!entry || !entry.installed || entry.running) return;
          svcAutoTried[s.id] = 1;
          return startService(p).then(function () { renderPluginsCard(); }, function () {});
        }

        // 0.4：只看「是否已装 exe」（地址由 svc.start 返回后运行时注入）
        var cfg = p.configValues || {};
        if (!cfg.serviceExe) return;
        H.call("svc.status", { id: s.id }).then(function (r) {
          if (r && r.running) { adoptRunningService(p); svcMarkRunning(s.id); return; }
          if (svcAutoTried[s.id]) return;
          svcAutoTried[s.id] = 1;
          return startService(p).then(function () { renderPluginsCard(); }, function () {});
        }).catch(function () {});
      });
    }

    if (mode === "manifest") refreshSvcList().then(boot, boot);
    else boot();
  }

  function refreshServiceStates(box) {
    if (!serviceSupported()) return;
    var P = window.XPlayerPlugins;
    var H = window.XPlayerHost;
    var mode = svcBridge();

    function paint() {
      P.list().forEach(function (p) {
        var s = serviceSpec(p);
        if (!s) return;
        var row = box.querySelector('[data-plg-svc="' + p.id + '"]');
        if (!row) return;
        var st;
        if (mode === "manifest") {
          var entry = svcEntry(p);
          st = { installed: !!(entry && entry.installed), running: !!(entry && entry.running) };
        } else {
          st = svcCache[s.id] || {};
        }
        // 界面显示「运行中」就必须同时认领地址：打开设置页本身也是一次自愈机会
        if (st.running) adoptRunningService(p);
        var state = row.querySelector("[data-svc-state]");
        if (state) state.textContent = serviceStateText(st);
        var dot = row.querySelector("[data-svc-dot]");
        if (dot) dot.classList.toggle("is-ok", !!st.running);
        var stop = row.querySelector('[data-svc-act="stop"]');
        if (stop) stop.disabled = !st.running;
        var start = row.querySelector('[data-svc-act="start"]');
        if (start) start.disabled = !st.installed || !!st.running || p.status !== "ready";
        var un = row.querySelector('[data-svc-act="uninstall"]');
        if (un) un.disabled = !st.installed;
      });
    }

    if (mode === "manifest") {
      refreshSvcList().then(paint, paint);
      return;
    }

    var pending = 0;
    P.list().forEach(function (p) {
      var s = serviceSpec(p);
      if (!s) return;
      pending++;
      H.call("svc.status", { id: s.id }).then(function (r) {
        svcCache[s.id] = r || {};
      }).catch(function () {}).then(function () {
        if (--pending <= 0) paint();
      });
    });
    if (!pending) paint();
  }

  function bindServiceRows(box) {
    if (!serviceSupported()) return;
    var P = window.XPlayerPlugins;
    var H = window.XPlayerHost;
    Array.prototype.forEach.call(box.querySelectorAll("[data-svc-act]"), function (btn) {
      btn.addEventListener("click", function () {
        var pid = btn.getAttribute("data-svc-pid");
        var act = btn.getAttribute("data-svc-act");
        var p = pluginById(pid);
        var s = serviceSpec(p);
        if (!s) return;
        var cfg = p.configValues || {};
        if (act === "install") {
          btn.disabled = true;
          if (svcBridge() === "manifest") {
            // bridge 0.5：壳按 manifest 声明下载 artifact 并校验；页面只传 id
            H.call("svc.install", { id: s.id }).then(function (r) {
              btn.disabled = false;
              if (!r || r.cancelled) return true;
              toast("引擎已安装（由 XShell 下载并校验）", { type: "success" });
              return refreshSvcList().then(function () { return false; });
            }).then(function (cancelled) {
              if (cancelled) return;
              renderPluginsCard();
              // 装完立刻拉起，用户不需要再点「启动」
              autoStartService(pid);
            }).catch(function (e) {
              btn.disabled = false;
              toast("安装失败：" + (e.message || e), { type: "error" });
            });
            return;
          }
          H.call("svc.install", { id: s.id, args: s.args, health: s.health }).then(function (r) {
            btn.disabled = false;
            if (!r || r.cancelled) return;
            return P.configure(pid, Object.assign({}, cfg, { serviceExe: r.exe })).then(function () {
              toast("已安装本地引擎：" + r.exe, { type: "success" });
              renderPluginsCard();
              // 装完就直接拉起：用户的动作到「选一次 exe」为止
              autoStartService(pid);
            });
          }).catch(function (e) {
            btn.disabled = false;
            toast("安装失败：" + (e.message || e), { type: "error" });
          });
          return;
        }
        if (act === "start") {
          if (svcBridge() !== "manifest" && !cfg.serviceExe) {
            toast("先点「安装」选择引擎程序", { type: "warn" });
            return;
          }
          btn.disabled = true;
          startService(p).then(function () {
            svcMarkRunning(s.id);
            toast("引擎已启动", { type: "success" });
            renderPluginsCard();
          }, function (e) {
            btn.disabled = false;
            toast("启动失败：" + (e.message || e), { type: "error" });
          });
          return;
        }
        if (act === "stop") {
          H.call("svc.stop", { id: s.id }).then(function () {
            svcMarkStopped(s.id); // 用户手动停的，守护不再自动拉起
            toast("引擎已停止", { type: "success" });
            renderPluginsCard();
          }, function (e) {
            toast("停止失败：" + (e.message || e), { type: "error" });
          });
          return;
        }
        if (act === "uninstall") {
          confirmDialog({
            title: "卸载本地引擎？",
            message: "只注销 XShell 的引擎登记，不会删除程序文件；插件配置会保留。",
            danger: true,
            confirmLabel: "卸载",
            onConfirm: function () {
              H.call("svc.forget", { id: s.id }).then(function () {
                svcMarkStopped(s.id);
                P.setServiceBase(pid, "");
                if (svcBridge() === "manifest") return refreshSvcList();
                return P.configure(pid, Object.assign({}, cfg, { serviceExe: "", baseUrl: "" }));
              }).then(function () {
                toast("已卸载引擎登记（不会删除你的程序）", { type: "success" });
                renderPluginsCard();
              }, function (e) {
                toast("卸载失败：" + (e.message || e), { type: "error" });
              });
            }
          });
          return;
        }
      });
    });
  }

  function pluginRowHtml(p) {
    var actions = [];
    var primaryAct = "";
    var cfgCount = userConfigFields(p).length;
    var missing = (p.missingConfig || []).length;

    function ab(act, label, cls) {
      return '<button type="button" class="btn btn-sm' + (cls ? " " + cls : "") +
        '" data-plg-act="' + act + '" data-plg-id="' + p.id + '" data-label="' + escapeHtml(label) + '"' +
        (cls && cls.indexOf("btn-primary") !== -1 ? ' data-primary="1"' : "") + ">" +
        label + "</button>";
    }

    if (p.status === "need-confirm") {
      actions.push(ab("confirm", "确认并启用", "btn-primary"));
      primaryAct = "confirm";
    } else if (p.status === "invalid") {
      /* 无效插件只提供删除/重扫，没有可执行主操作 */
    } else if (p.status === "pending-load" || p.status === "loading") {
      actions.push('<button type="button" class="btn btn-sm" disabled>加载中…</button>');
    } else if (missing) {
      actions.push(ab("config", "去配置", "btn-primary"));
      primaryAct = "config";
    } else if (!p.enabled) {
      actions.push(ab("enable", "启用", "btn-primary"));
      primaryAct = "enable";
    } else if (p.status === "ready") {
      actions.push(ab("disable", "停用"));
      primaryAct = "disable";
    } else if (p.status === "host-denied") {
      actions.push(ab("enable", "重新授权", "btn-primary"));
      primaryAct = "enable";
    } else {
      actions.push(ab("enable", "重试", "btn-primary"));
      primaryAct = "enable";
    }

    if (cfgCount && primaryAct !== "config") {
      actions.push(ab("config", "配置"));
    }
    if (p.status === "ready") {
      actions.push(ab("test", "测试"));
    }
    if (p.autoDiscover && !svcManaged(p)) {
      actions.push(ab("discover", "自动查找"));
    }
    if (p.origin === "private") {
      actions.push(ab("remove", "删除", "btn-danger"));
    }

    var originLabel = p.origin === "builtin" ? "内置" : p.origin === "shared" ? "共享包" : "私有目录";
    var meta = (p.version ? "v" + escapeHtml(p.version) + " · " : "") + originLabel;
    return '<div class="settings-row plg-row" data-plg-row="' + p.id + '">' +
      '<div class="settings-row-info">' +
      '<span class="settings-row-title">' + escapeHtml(p.name) +
      (p.unofficial ? ' <span class="pill warn">未授权·自用</span>' : "") + "</span>" +
      '<span class="plg-meta">' + meta + " · " + pluginStatusHtml(p.status, p.error) + "</span>" +
      (p.notice && !p.unofficial
        ? '<span class="settings-row-desc" style="color:var(--warn)">⚠ ' + escapeHtml(p.notice) + "</span>"
        : "") +
      "</div>" +
      '<div class="settings-actions">' + actions.join("") + "</div>" +
      "</div>" +
      pluginConfigHtml(p) +
      serviceHtml(p);
  }

  function formatBytes(n) {
    var v = Number(n) || 0;
    if (v < 1024) return v + " B";
    if (v < 1024 * 1024) return (v / 1024).toFixed(1) + " KB";
    if (v < 1024 * 1024 * 1024) return (v / 1024 / 1024).toFixed(1) + " MB";
    return (v / 1024 / 1024 / 1024).toFixed(2) + " GB";
  }

  function storageHtml() {
    var C = window.XPlayerCache;
    var body;
    if (!C || typeof C.available !== "function" || !C.available()) {
      body = '<div class="settings-row"><div class="settings-row-info">' +
        '<span class="settings-row-title">试听缓存</span>' +
        '<span class="settings-row-desc">需要 XShell v0.3 并批准 net.download；批准后播过的在线曲目会落盘，二次播放不联网</span>' +
        "</div></div>";
    } else {
      var s = C.stats();
      var pinned = typeof C.pinnedStats === "function" ? C.pinnedStats() : { count: 0, bytes: 0 };
      var pct = s.maxBytes ? Math.max(0, Math.min(100, (s.bytes / s.maxBytes) * 100)) : 0;
      body = '<div class="settings-row"><div class="settings-row-info">' +
        '<span class="settings-row-title">试听缓存</span>' +
        '<span class="settings-row-desc">已缓存 ' + s.count + " 首 · " + formatBytes(s.bytes) +
        " / 上限 " + formatBytes(s.maxBytes) + "（超了自动删最旧的）</span>" +
        '<div class="cache-meter" role="progressbar" aria-label="试听缓存占用" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' +
        Math.round(pct) + '"><div class="cache-meter-fill" style="width:' + pct.toFixed(1) + '%"></div></div>' +
        '<span class="settings-row-desc">播过的在线曲目存在本机，二次播放不联网</span>' +
        '</div><div class="settings-actions">' +
        '<button type="button" class="btn btn-sm" data-cache-act="clear"' + (s.count ? "" : " disabled") + ">清理</button>" +
        "</div></div>" +
        '<div class="settings-row"><div class="settings-row-info">' +
        '<span class="settings-row-title">入库下载</span>' +
        '<span class="settings-row-desc">已下载 ' + pinned.count + " 首 · " + formatBytes(pinned.bytes) +
        "（「入库」保存的本地副本，不参与试听缓存清理；在曲库移除时删除）</span></div></div>" +
        '<div class="settings-row"><div class="settings-row-info">' +
        '<span class="settings-row-title">下载管理</span>' +
        '<span class="settings-row-desc">队列、失败原因与重试都在下载页</span></div>' +
        '<div class="settings-actions"><button type="button" class="btn btn-sm" data-open-downloads="1">打开</button></div></div>';
    }
    return '<section class="settings-card" data-storage-card><div class="settings-card-head">' +
      '<h2 class="section-title">存储</h2>' +
      '<span class="settings-row-desc">试听缓存与入库副本</span></div>' + body + "</section>";
  }

  function bindCacheRow(box) {
    var dlBtn = box.querySelector("[data-open-downloads]");
    if (dlBtn) dlBtn.addEventListener("click", function () { navigate("downloads"); });
    var btn = box.querySelector('[data-cache-act="clear"]');
    if (!btn) return;
    btn.addEventListener("click", function () {
      confirmDialog({
        title: "清空试听缓存？",
        message: "已缓存的在线曲目下次播放需要重新联网。",
        danger: true,
        confirmLabel: "清空",
        onConfirm: function () {
          btn.disabled = true;
          window.XPlayerCache.clear().then(function () {
            toast("已清空试听缓存", { type: "success" });
            renderPluginsCard();
          }).catch(function (e) {
            btn.disabled = false;
            toast("清理失败：" + (e.message || e), { type: "error" });
          });
        }
      });
    });
  }

  /* ---------- 数据与备份（歌单 / 入库曲目 / 艺术家索引） ----------
   *
   * 落盘实现在 library.js（localStorage + 应用数据目录 library.json 双写）。
   * 这里只负责：把状态说清楚（存哪儿、上次什么时候）、给一个导出/导入的逃生口。
   * 「卸载应用会删掉应用数据目录」是壳的既定行为，所以重装/换机只能靠导出的 .json 回来。
   */

  function humanTime(ms) {
    if (!ms) return "还没保存过";
    try {
      return new Date(ms).toLocaleString("zh-CN", { hour12: false });
    } catch (e) {
      return new Date(ms).toISOString();
    }
  }

  function dataCardHtml() {
    var L = window.XPlayerLibrary;
    if (!L || typeof L.storageInfo !== "function") return "";
    var info = L.storageInfo();
    var hasData = info.playlists > 0 || info.savedTracks > 0;
    var where = info.backend === "file"
      ? "应用数据目录 · library.json（每次改动自动落盘，旧版本留 library.json.bak）"
      : "浏览器本地存储（装进 XShell 运行时会自动改写成 library.json）";
    var warn = info.lastError
      ? '<span class="settings-row-warn" data-data-warn>' + escapeHtml(info.lastError) + "</span>"
      : '<span class="settings-row-warn" data-data-warn hidden></span>';

    return '<section class="settings-card" data-data-card><div class="settings-card-head">' +
      '<h2 class="section-title">数据与备份</h2>' +
      '<span class="settings-row-desc">歌单 · 入库曲目 · 艺术家/专辑索引</span></div>' +
      '<div class="settings-row"><div class="settings-row-info">' +
      '<span class="settings-row-title">我的曲库数据</span>' +
      '<span class="settings-row-desc" data-data-summary>' +
      (hasData
        ? "歌单 " + info.playlists + " 个 · 入库 " + info.savedTracks + " 首"
        : "还没有歌单或入库曲目") +
      " · 上次保存 " + escapeHtml(humanTime(info.lastSavedAt)) + "</span>" +
      '<span class="settings-row-desc" data-data-where>' + escapeHtml(where) + "</span>" +
      warn +
      "</div></div>" +
      '<div class="settings-row"><div class="settings-row-info">' +
      '<span class="settings-row-title">导出 / 导入</span>' +
      '<span class="settings-row-desc">导出成 .json；卸载重装或换机器后导入即可恢复歌单与入库曲目' +
      "（不含音频文件本身，本地曲库重新选目录就会回来）</span></div>" +
      '<div class="settings-actions">' +
      '<button type="button" class="btn btn-sm" id="btn-data-export">导出</button>' +
      '<button type="button" class="btn btn-sm" id="btn-data-import">导入</button>' +
      '<input type="file" id="data-import-file" accept=".json,application/json" hidden>' +
      "</div></div></section>";
  }

  function dataExport() {
    var L = window.XPlayerLibrary;
    if (!L || typeof L.exportData !== "function") return;
    try {
      var blob = new Blob([L.exportData()], { type: "application/json" });
      var a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = "xplayer-library-" + new Date().toISOString().slice(0, 10) + ".json";
      document.body.appendChild(a);
      a.click();
      setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
      var info = L.storageInfo();
      toast("已导出 " + info.playlists + " 个歌单、" + info.savedTracks + " 首入库曲目", { type: "success" });
    } catch (e) {
      toast("导出失败：" + ((e && e.message) || e), { type: "error" });
    }
  }

  function dataImportText(text) {
    var L = window.XPlayerLibrary;
    var prev;
    try {
      prev = L.previewImport(text);
    } catch (e) {
      toast("这个文件不是音匣的曲库备份：" + ((e && e.message) || e), { type: "error" });
      return;
    }
    confirmDialog({
      title: "导入曲库备份？",
      message: "备份含 " + prev.playlists + " 个歌单、" + prev.savedTracks + " 首入库曲目。" +
        "会新增 " + prev.newPlaylists + " 个歌单、" + prev.newSavedTracks + " 首曲目、" +
        prev.newItems + " 条歌单曲目；同 id 或同名的歌单会合并进现有歌单，不会覆盖你已有的内容。",
      confirmLabel: "导入",
      onConfirm: function () {
        try {
          var r = L.importData(text);
          toast("已导入：" + r.newPlaylists + " 个歌单、" + r.newSavedTracks + " 首曲目", { type: "success" });
          if (app.route.name === "settings") renderSettingsView();
        } catch (e) {
          toast("导入失败：" + ((e && e.message) || e), { type: "error" });
        }
      }
    });
  }

  function bindDataCard() {
    var box = $("[data-data-card]");
    if (!box) return;
    var L = window.XPlayerLibrary;
    var exp = $("#btn-data-export");
    var imp = $("#btn-data-import");
    var file = $("#data-import-file");
    if (exp) exp.addEventListener("click", dataExport);
    if (imp && file) {
      imp.addEventListener("click", function () { file.click(); });
      file.addEventListener("change", function () {
        var picked = file.files && file.files[0];
        file.value = "";
        if (!picked) return;
        var reader = new FileReader();
        reader.onload = function () { dataImportText(String(reader.result || "")); };
        reader.onerror = function () { toast("读取文件失败", { type: "error" }); };
        reader.readAsText(picked);
      });
    }
    // 落盘失败/恢复时只改这一行，不整页重渲染（避免打断正在输入的导入对话框）。
    // 只订阅一次：设置页会反复重渲染，每次订阅会让回调越积越多。
    if (L && typeof L.onStorage === "function" && !bindDataCard.subscribed) {
      bindDataCard.subscribed = true;
      L.onStorage(function (info) {
        var warn = document.querySelector("[data-data-warn]");
        if (!warn) return;   // 不在设置页：不用改 DOM，状态仍在 library 里
        warn.textContent = info.lastError || "";
        warn.hidden = !info.lastError;
        var summary = document.querySelector("[data-data-summary]");
        if (summary) {
          summary.textContent = (info.playlists || info.savedTracks
            ? "歌单 " + info.playlists + " 个 · 入库 " + info.savedTracks + " 首"
            : "还没有歌单或入库曲目") + " · 上次保存 " + humanTime(info.lastSavedAt);
        }
        var where = document.querySelector("[data-data-where]");
        if (where) {
          where.textContent = info.backend === "file"
            ? "应用数据目录 · library.json（每次改动自动落盘，旧版本留 library.json.bak）"
            : "浏览器本地存储（装进 XShell 运行时会自动改写成 library.json）";
        }
      });
    }
  }

  /* ---------- 插件中心：发现 + 一键装（bridge 0.5 的 pkg.install） ---------- */

  var PKG_CATALOG_URL = "https://plugins.xiaochengxu.dev/catalog.json";

  function pkgInstallSupported() {
    var H = window.XPlayerHost;
    return !!(H && H.has && H.has("pkg.install"));
  }

  function storefrontHtml() {
    if (!pkgInstallSupported()) return "";
    return '<section class="settings-card" data-pkg-root>' +
      '<div class="settings-card-head"><h2 class="section-title">插件中心</h2>' +
      '<div class="settings-actions">' +
      '<button type="button" class="btn btn-sm" data-pkg-act="discover">发现插件</button>' +
      '<button type="button" class="btn btn-sm" data-pkg-act="from-url">从链接安装</button>' +
      "</div></div>" +
      '<div class="settings-row"><div class="settings-row-info">' +
      '<span class="settings-row-desc">从官方目录安装<b>已签名</b>的插件；装完默认关闭，由你手动启用</span>' +
      '<div data-pkg-list></div>' +
      '<div data-pkg-url-row hidden class="pkg-url-row">' +
      '<input class="select-input" data-pkg-url placeholder="https://…/foo.xplugin" style="flex:1">' +
      '<button type="button" class="btn btn-sm" data-pkg-act="install-url">安装</button>' +
      "</div>" +
      "</div></div></section>";
  }

  /** catalog（schemaVersion 2）：只挑「有包 + 适配本应用」的条目。 */
  function catalogEntries(body) {
    var data;
    try { data = JSON.parse(body || "{}"); } catch (e) { return null; }
    var list = (data && data.plugins) || [];
    var origin = (window.location && window.location.origin) || "";
    return list.filter(function (p) {
      if (!p || !p.package || !p.package.url) return false;
      var apps = p.apps;
      if (!apps || apps.any === true) return true;
      if (Array.isArray(apps.origins) && apps.origins.indexOf(origin) !== -1) return true;
      return false;
    });
  }

  /** 粗粒度版本比较（只看数字段）：新 > 旧 返回 1。 */
  function verCmp(a, b) {
    var pa = String(a || "").split(/[^0-9]+/).filter(Boolean).map(Number);
    var pb = String(b || "").split(/[^0-9]+/).filter(Boolean).map(Number);
    for (var i = 0; i < Math.max(pa.length, pb.length); i++) {
      var x = pa[i] || 0, y = pb[i] || 0;
      if (x !== y) return x > y ? 1 : -1;
    }
    return 0;
  }

  function renderCatalog(entries, signedBy) {
    var box = document.querySelector("[data-pkg-list]");
    if (!box) return;
    var P = window.XPlayerPlugins;
    var installed = {};
    try {
      (P ? P.list() : []).forEach(function (p) { installed[p.id] = p; });
    } catch (e) { installed = {}; }
    var head = signedBy
      ? '<span class="settings-row-desc">目录已验签（发布者 ' + escapeHtml(signedBy) + "）</span>"
      : '<span class="settings-row-desc">目录未验签：安装时仍会强制校验包签名</span>';
    if (!entries.length) {
      box.innerHTML = head + '<span class="settings-row-desc">目录里暂时没有适配本应用的插件。</span>';
      return;
    }
    box.innerHTML = head + entries.map(function (p) {
      var cur = installed[p.id];
      var newer = cur && verCmp(p.version, cur.version) > 0;
      var same = cur && verCmp(p.version, cur.version) === 0;
      var label = same ? "已装" : newer ? "更新到 v" + escapeHtml(p.version || "") : "安装";
      var dis = same ? " disabled" : "";
      var desc = (p.description || "") + (p.scope === "shared" ? "（所有应用共用）" : "");
      return '<div class="settings-row" style="padding:var(--s-1) 0">' +
        '<div class="settings-row-info">' +
        '<span class="settings-row-title">' + escapeHtml(p.name || p.id) +
        (p.version ? ' <span class="settings-row-desc">v' + escapeHtml(p.version) + "</span>" : "") +
        (cur ? ' <span class="settings-row-desc">已装 v' + escapeHtml(cur.version || "?") + "</span>" : "") +
        "</span>" +
        (desc ? '<span class="settings-row-desc">' + escapeHtml(desc) + "</span>" : "") +
        "</div>" +
        '<div class="settings-actions">' +
        '<button type="button" class="btn btn-sm" data-pkg-install="' +
        escapeHtml(p.package.url) + '"' + dis + ">" + label + "</button>" +
        "</div></div>";
    }).join("");
  }

  function pkgInstall(url) {
    var H = window.XPlayerHost;
    var P = window.XPlayerPlugins;
    toast("正在下载并校验插件…");
    return H.call("pkg.install", { url: url }).then(function () {
      return P.rescan();
    }).then(function () {
      renderPluginsCard();
      toast("已安装（默认关闭，请在列表里启用）", { type: "success" });
    }, function (e) {
      toast("安装失败：" + (e.message || e), { type: "error" });
    });
  }

  function bindStorefront(box) {
    if (!pkgInstallSupported()) return;
    var H = window.XPlayerHost;
    var urlRow = box.querySelector("[data-pkg-url-row]");
    Array.prototype.forEach.call(box.querySelectorAll("[data-pkg-act]"), function (btn) {
      btn.addEventListener("click", function () {
        var act = btn.getAttribute("data-pkg-act");
        if (act === "from-url") {
          if (urlRow) urlRow.hidden = !urlRow.hidden;
          return;
        }
        if (act === "install-url") {
          var input = box.querySelector("[data-pkg-url]");
          var url = input ? String(input.value || "").trim() : "";
          if (!/^https:\/\//i.test(url)) { toast("只接受 https 的包地址", { type: "warn" }); return; }
          btn.disabled = true;
          pkgInstall(url).then(function () { btn.disabled = false; }, function () { btn.disabled = false; });
          return;
        }
        if (act === "discover") {
          btn.disabled = true;
          toast("正在拉取插件目录…");
          // 优先走壳的 pkg.catalog（壳会验目录签名）；旧壳退回 net.fetch（安装时仍强制校验包签名）
          var call;
          if (H.has && H.has("pkg.catalog")) {
            call = H.call("pkg.catalog", { url: PKG_CATALOG_URL }).then(function (r) {
              return { body: JSON.stringify((r && r.catalog) || {}), signedBy: (r && r.keyId) || "" };
            });
          } else {
            call = H.call("net.fetch", { url: PKG_CATALOG_URL, timeoutMs: 15000 }).then(function (r) {
              return { body: (r && r.body) || "", signedBy: "" };
            });
          }
          call.then(function (res) {
            btn.disabled = false;
            var entries = catalogEntries(res.body);
            if (entries === null) { toast("目录格式不对", { type: "error" }); return; }
            renderCatalog(entries, res.signedBy);
            if (!entries.length) toast("目录里暂时没有适配本应用的插件", { type: "warn" });
          }, function (e) {
            btn.disabled = false;
            toast("拉取目录失败：" + (e.message || e), { type: "error" });
          });
        }
      });
    });
    // 目录列表是异步渲染的：用委托，别在 renderCatalog 之后漏绑
    box.addEventListener("click", function (e) {
      var b = e.target && e.target.closest ? e.target.closest("[data-pkg-install]") : null;
      if (!b || b.disabled) return;
      b.disabled = true;
      pkgInstall(b.getAttribute("data-pkg-install"));
    });
  }

  /**
   * 启动后静默检查一次目录更新（有 pkg.catalog 才做）。
   * 每个页面会话只查一次；有新版只提示，不自动装（装/启用都还是用户动作）。
   */
  function maybeCheckPluginUpdates() {
    if (!pkgInstallSupported()) return;
    var H = window.XPlayerHost;
    if (!H.has || !H.has("pkg.catalog")) return;
    try {
      if (window.sessionStorage.getItem("xplayer.pkg.checked") === "1") return;
      window.sessionStorage.setItem("xplayer.pkg.checked", "1");
    } catch (e) { /* 隐私模式忽略 */ }
    H.call("pkg.catalog", { url: PKG_CATALOG_URL }).then(function (r) {
      var entries = catalogEntries(JSON.stringify((r && r.catalog) || {}));
      if (!entries) return;
      var P = window.XPlayerPlugins;
      var installed = {};
      (P ? P.list() : []).forEach(function (p) { installed[p.id] = p; });
      var n = entries.filter(function (p) {
        var cur = installed[p.id];
        return cur && verCmp(p.version, cur.version) > 0;
      }).length;
      if (n > 0) {
        toast("有 " + n + " 个插件可更新：音源 → 发现插件", { type: "warn" });
      }
    }).catch(function () { /* 目录拉不到就算了，不打扰 */ });
  }

  function pluginGroupHtml(key, title, items, banner) {
    if (!items.length) return "";
    return '<section class="settings-card" data-src-group="' + key + '">' +
      '<div class="settings-card-head"><h2 class="section-title">' + escapeHtml(title) + "</h2>" +
      '<span class="settings-row-desc">' + items.length + " 个</span></div>" +
      (banner ? '<div class="src-warn">' + svgIcon("warn", 14) + "<span>" + banner + "</span></div>" : "") +
      items.map(pluginRowHtml).join("") +
      "</section>";
  }

  function sourcesEmptyHtml() {
    var canScan = window.XPlayerHost && XPlayerHost.has("fs.list");
    return '<section class="settings-card"><div class="settings-card-head">' +
      '<h2 class="section-title">还没有音源</h2></div>' +
      '<div class="settings-row"><div class="settings-row-info">' +
      '<span class="settings-row-desc">' + (canScan
        ? "把插件目录放进应用数据目录的 plugins/ 下（壳托盘 → 应用 → 打开数据目录），然后点右上角「重新扫描」。"
        : "在线音源需要装进 XShell v0.3 并批准 net.fetch。") +
      "</span></div></div></section>";
  }

  function advancedHtml() {
    return '<section class="settings-card" data-advanced-card><div class="settings-card-head">' +
      '<h2 class="section-title">高级与诊断</h2></div>' +
      '<div class="settings-row"><div class="settings-row-info">' +
      '<span class="settings-row-title">音源自检</span>' +
      '<span class="settings-row-desc">真机验证「搜索 → 解析 → 出声」链路，看宿主能力与直链</span></div>' +
      '<div class="settings-actions"><a class="btn btn-sm" href="source-check.html">打开</a></div></div>' +
      '<div class="settings-row"><div class="settings-row-info">' +
      '<span class="settings-row-title">插件诊断</span>' +
      '<span class="settings-row-desc">查看加载状态、授权主机与配置项（不含凭据值）</span></div>' +
      '<div class="settings-actions"><a class="btn btn-sm" href="plugin-check.html">打开</a></div></div>' +
      "</section>";
  }

  function renderPluginsCard() {
    var box = $("#sources-body");
    renderSourcesSummary();
    renderSourcesSettingsSummary();
    if (!box) return;
    var P = window.XPlayerPlugins;
    if (!P) {
      box.innerHTML = '<section class="settings-card"><div class="settings-row"><div class="settings-row-info">' +
        '<span class="settings-row-desc">插件加载器未就绪。</span></div></div></section>';
      return;
    }
    var list;
    try { list = P.list(); } catch (e) { list = []; }
    // bridge 0.5：先拿到 manifest 声明的服务清单，再决定「壳托管」还是「手填地址」
    if (svcBridge() === "manifest" && !svcList.loaded) {
      refreshSvcList().then(renderPluginsCard, renderPluginsCard);
    }

    var legal = [];
    var unofficial = [];
    list.forEach(function (p) {
      if (p.unofficial) unofficial.push(p);
      else legal.push(p);
    });

    var html = storefrontHtml();
    if (!list.length) {
      html += sourcesEmptyHtml();
    } else {
      html += pluginGroupHtml("legal", "已装音源", legal, "");
      html += pluginGroupHtml("unofficial", "自用 · 未授权", unofficial,
        "以下音源未经官方授权，仅供本人自用：不得分发、不得商用。启用前请确认你有权访问这些内容。");
    }
    html += storageHtml();
    html += advancedHtml();
    box.innerHTML = html;

    bindStorefront(box);
    bindPluginRows(box);
    bindServiceRows(box);
    refreshServiceStates(box);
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
              var panel = box.querySelector('[data-plg-config="' + id + '"]');
              var input = panel ? panel.querySelector('[data-plg-field="baseUrl"]') : null;
              if (input) input.value = base;
              // 只改地址，别把已经填好的其它字段（如搜索源）一起覆盖掉
              var merged = readPluginForm(panel, p);
              merged.baseUrl = base;
              return P.configure(id, merged).then(function () {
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

    function markDirty(e) {
      var f = e.target && e.target.closest ? e.target.closest("[data-plg-field]") : null;
      if (!f) return;
      var panel = f.closest(".plg-config");
      if (!panel) return;
      var save = panel.querySelector('[data-plg-act="save"]');
      var dirty = panel.querySelector("[data-plg-dirty]");
      if (save) save.disabled = false;
      if (dirty) dirty.hidden = false;
    }
    box.addEventListener("input", markDirty);
    box.addEventListener("change", markDirty);

    Array.prototype.forEach.call(box.querySelectorAll("[data-plg-act]"), function (btn) {
      btn.addEventListener("click", function () {
        var id = btn.getAttribute("data-plg-id");
        var act = btn.getAttribute("data-plg-act");

        if (act === "config") {
          var panel = box.querySelector('[data-plg-config="' + id + '"]');
          if (!panel) return;
          var willOpen = panel.hidden;
          panel.hidden = !willOpen;
          btn.textContent = willOpen ? "收起" : (btn.getAttribute("data-label") || "配置");
          btn.setAttribute("aria-expanded", willOpen ? "true" : "false");
          if (willOpen) {
            btn.classList.remove("btn-primary");
            var first = panel.querySelector("input:not([type=checkbox]), select");
            if (first) first.focus();
          } else if (btn.getAttribute("data-primary") === "1") {
            btn.classList.add("btn-primary");
          }
          return;
        }

        if (act === "cancel") {
          renderPluginsCard();
          return;
        }

        if (act === "save") {
          var panel = box.querySelector('[data-plg-config="' + id + '"]');
          if (!panel) return;
          var cur = pluginById(id);
          // 保留面板上看不到的键（如壳托管的 serviceExe / 密钥 token）。
          var merged = readPluginForm(panel, cur);
          btn.disabled = true;
          P.configure(id, merged).then(function (ok) {
            toast((ok === false ? "已保存，但主机未授权：" : "已保存：") + (cur ? cur.name : id),
              { type: ok === false ? "warn" : "success" });
            renderPluginsCard();
          }).catch(function (e) {
            btn.disabled = false;
            toast("保存失败：" + (e.message || e), { type: "error" });
          });
          return;
        }

        if (act === "discover") {
          discoverEngine(id, btn, box);
          return;
        }

        if (act === "test") {
          var tp = pluginById(id);
          if (!tp || tp.status !== "ready") {
            toast("先启用并确认这个音源，再测试", { type: "warn" });
            return;
          }
          btn.disabled = true;
          P.test(id).then(function (r) {
            btn.disabled = false;
            toast((r && r.ok ? "✓ " : "✕ ") + (tp.name || id) + "：" + ((r && r.message) || ""),
              { type: r && r.ok ? "success" : "error" });
          }, function (e) {
            btn.disabled = false;
            toast("测试失败：" + (e.message || e), { type: "error" });
          });
          return;
        }

        if (act === "confirm") {
          var p = pluginById(id);
          if (!p) return;
          var origin = p.origin === "builtin" ? "内置" : p.origin === "shared" ? "共享插件包" : "私有目录";
          var body = '<div class="plg-confirm">' +
            "<p>插件是代码，启用后可以读取本应用的数据、发起网络请求。</p>" +
            "<dl><dt>插件</dt><dd>" + escapeHtml(p.name) + "</dd>" +
            "<dt>来源</dt><dd>" + escapeHtml(origin) + "</dd>" +
            (p.hosts && p.hosts.length
              ? "<dt>联网域名</dt><dd>" + escapeHtml(p.hosts.join("、")) + "</dd>"
              : "") +
            "</dl>" +
            (p.unofficial
              ? '<p class="plg-confirm-warn">⚠ ' + escapeHtml(p.notice || "未授权音源，仅供本人自用，不得分发") + "</p>"
              : "") +
            "</div>";
          openDialog({
            title: "启用音源插件？",
            bodyHtml: body,
            actions: [
              { label: "取消" },
              {
                label: "确认并启用",
                variant: "primary",
                onClick: function () {
                  P.confirm(id).then(function () {
                    renderPluginsCard();
                    autoStartService(id);
                  }, function (e) {
                    toast("启用失败：" + (e.message || e), { type: "error" });
                  });
                }
              }
            ]
          });
          return;
        }

        if (act === "remove") {
          var rp = pluginById(id);
          confirmDialog({
            title: "删除这个插件？",
            message: "会删除私有目录里的插件文件与配置；内置和共享插件不能删除。",
            danger: true,
            confirmLabel: "删除",
            onConfirm: function () {
              var svc = rp ? serviceSpec(rp) : null;
              P.remove(id).then(function () {
                if (svc && window.XPlayerHost) {
                  window.XPlayerHost.call("svc.forget", { id: svc.id }).catch(function () {});
                }
                toast("已删除插件", { type: "success" });
                renderPluginsCard();
              }, function (e) {
                toast("删除失败：" + (e.message || e), { type: "error" });
              });
            }
          });
          return;
        }

        var fn = P[act];
        if (typeof fn !== "function") return;
        var svcP = pluginById(id);
        var svc = svcP ? serviceSpec(svcP) : null;
        if (act === "disable" && svc) {
          window.XPlayerHost.call("svc.stop", { id: svc.id }).catch(function () {});
          P.setServiceBase(id, "");
        }
        btn.disabled = true;
        fn.call(P, id).then(function () {
          btn.disabled = false;
          renderPluginsCard();
          if (act === "enable") autoStartService(id);
        }).catch(function (e) {
          btn.disabled = false;
          toast("操作失败：" + (e.message || e), { type: "error" });
          renderPluginsCard();
        });
      });
    });
  }

  window.addEventListener("xplayer:plugins", function () {
    if (app.route && app.route.name === "sources") renderPluginsCard();
    if (app.route && app.route.name === "settings") renderSourcesSettingsSummary();
    renderSidebar();
    maybeAutoStartServices();
    maybeCheckPluginUpdates();
  });

  window.addEventListener("xplayer:cache", function () {
    if (app.route && app.route.name === "sources") renderPluginsCard();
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

    // 最大化后按钮要变「还原」：壳 0.5.7 起 win.chrome 返回 maximized，
    // 并在状态变化（Win+↑ / 拖到边缘 / 双击标题栏）时推 win.state。
    var ICON_MAX = '<svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><rect x="2.2" y="2.2" width="7.6" height="7.6" rx="1" fill="none" stroke="currentColor" stroke-width="1.4"/></svg>';
    var ICON_RESTORE = '<svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><rect x="2.2" y="4.2" width="5.6" height="5.6" rx="1" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M4.2 4.2V2h5.8v5.6H7.8" fill="none" stroke="currentColor" stroke-width="1.4"/></svg>';
    var maxBtn = $("#tb-max");
    function setMaximized(on) {
      if (maxBtn) maxBtn.innerHTML = on ? ICON_RESTORE : ICON_MAX;
    }
    function toggleMax() {
      if (host && typeof host.toggleMaximize === "function") {
        host.toggleMaximize().then(function (r) {
          if (r && "maximized" in r) setMaximized(!!r.maximized);
        }).catch(function (err) {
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
      toggleMax();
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
    if (maxBtn) maxBtn.addEventListener("click", function () { toggleMax(); });
    var close = $("#tb-close");
    if (close) close.addEventListener("click", function () { callHost("closeWindow"); });

    // 初始状态 + 跟随壳推来的状态变化（旧壳没有这两个能力，静默保持静态图标）。
    if (host && typeof host.windowState === "function") {
      host.windowState().then(function (r) {
        if (r && "maximized" in r) setMaximized(!!r.maximized);
      }).catch(function () {});
    }
    if (host && typeof host.onEvent === "function") {
      host.onEvent(function (topic, data) {
        if (topic === "win.state" && data) setMaximized(!!data.maximized);
      });
    }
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
      var all = window.XPlayerPrefs && window.XPlayerPrefs.getAll ? window.XPlayerPrefs.getAll() : null;
      if (all && all.mini && MINI_MODE_SIZE[all.mini.mode]) mode = all.mini.mode;
      else {
        var savedMini = JSON.parse(localStorage.getItem("xplayer.mini.prefs") || "null");
        if (savedMini && MINI_MODE_SIZE[savedMini.mode]) mode = savedMini.mode;
      }
    } catch (e) {
      try {
        var saved = JSON.parse(localStorage.getItem("xplayer.mini.prefs") || "null");
        if (saved && MINI_MODE_SIZE[saved.mode]) mode = saved.mode;
      } catch (e2) { /* 隐私模式下忽略 */ }
    }
    return MINI_MODE_SIZE[mode];
  }

  /** 完整界面该占多大：记住用户上次把大窗口拖成的大小。 */
  function mainWindowSize() {
    try {
      var all = window.XPlayerPrefs && window.XPlayerPrefs.getAll ? window.XPlayerPrefs.getAll() : null;
      if (all && all.mainSize && all.mainSize.w >= 700 && all.mainSize.h >= 500) {
        return { w: all.mainSize.w, h: all.mainSize.h };
      }
    } catch (e) { /* 忽略 */ }
    try {
      var saved = JSON.parse(localStorage.getItem(MAIN_SIZE_KEY) || "null");
      if (saved && saved.w >= 700 && saved.h >= 500) return { w: saved.w, h: saved.h };
    } catch (e) { /* 忽略 */ }
    return { w: MAIN_SIZE_DEFAULT.w, h: MAIN_SIZE_DEFAULT.h };
  }

  function saveMainWindowSize(w, h) {
    if (w < 700 || h < 500) return; // 迷你档位不覆盖完整界面的尺寸
    if (!writePrefs({ mainSize: { w: Math.round(w), h: Math.round(h) } })) {
      try { localStorage.setItem(MAIN_SIZE_KEY, JSON.stringify({ w: Math.round(w), h: Math.round(h) })); } catch (e) { /* 忽略 */ }
    }
  }

  function isShellMainWindow() {
    // index.html 只会跑在主窗口里，所以「在壳里」就等于「壳的主窗口」
    return !!(window.__XSHELL__ && typeof window.__XSHELL__.call === "function");
  }

  /* ---------- 视图切换（单文档多视图） ----------
   * 迷你播放器不再是第二个页面：同一个文档里换布局。
   * 这样 <audio> 不会随换页销毁 → 切档不断播；运行时/快捷键/状态也只有一份。
   */
  function currentView() {
    return document.documentElement.getAttribute("data-view") === "mini" ? "mini" : "main";
  }

  function isMiniView() {
    return currentView() === "mini";
  }

  /** 壳里改窗口尺寸；浏览器里不动窗口。 */
  function syncWindowForView(view) {
    var host = window.XPlayerHost;
    if (!(isShellMainWindow() && host && typeof host.setMainSize === "function" && host.has("win.chrome"))) {
      return Promise.resolve(false);
    }
    var size = view === "mini" ? miniWindowSize() : mainWindowSize();
    return host
      .setMainSize(size.w, size.h, view === "mini" ? "east" : null)
      .catch(function () { return false; });
  }

  /**
   * 唯一视图入口：切 html[data-view]、按需初始化迷你视图、落 lastMode。
   * 不导航、不重建 <audio>——这就是"切档不断播"的实现。
   */
  function setView(view, opts) {
    view = view === "mini" ? "mini" : "main";
    var changed = currentView() !== view;
    var html = document.documentElement;
    var miniRoot = document.getElementById("mini-view");

    html.setAttribute("data-view", view);
    // Phase 1b：视图档位的唯一真值进 store（mini.js / 桥从 store 读，DOM 只做投影）
    try {
      var SS = window.__XPLAYER_STORES__;
      if (SS && SS.enabled && SS.stores && SS.stores.ui) SS.stores.ui.setViewMode(view);
    } catch (e) { /* store 未启用/加载失败：DOM 属性仍是真值，不影响切换 */ }
    if (miniRoot) miniRoot.hidden = view !== "mini";
    // 深链带 view= 时同步改 URL（replaceState，不导航）：否则从迷你切回完整界面后刷新又回迷你
    try {
      var u = new URL(location.href);
      if (u.searchParams.get("view")) {
        u.searchParams.set("view", view);
        history.replaceState(null, "", u.href);
      }
    } catch (e) { /* file:// 等场景忽略 */ }
    // 壳里迷你视图铺满窗口（= 应用窗口本身）；浏览器预览保持固定尺寸 + 原型档位台
    document.body.classList.toggle("is-bare", view === "mini" && isShellMainWindow());

    try { localStorage.setItem("xplayer.lastMode", view); } catch (e) { /* 隐私模式忽略 */ }

    if (view === "mini") {
      if (window.XPlayerMiniView) {
        window.XPlayerMiniView.init();
        window.XPlayerMiniView.show();
      }
    } else {
      if (window.XPlayerMiniView) window.XPlayerMiniView.hide();
      // 隐藏期间尺寸/虚拟列表都测不准，回完整界面后重渲染当前路由
      if (changed) renderCurrentView();
    }

    if (!opts || opts.syncSize !== false) syncWindowForView(view);
    return view;
  }

  /**
   * 切到迷你播放器：先把窗口缩到迷你档位（壳里），再切视图。
   * 以前这里是 location.href 换页，换页会销毁 <audio>，播放必断。
   */
  function openMiniWindow() {
    saveMainWindowSize(window.innerWidth, window.innerHeight); // w<700 时内部会跳过，小窗不回写
    return syncWindowForView("mini")
      .then(function () { setView("mini", { syncSize: false }); return true; })
      .catch(function () { setView("mini", { syncSize: false }); return true; });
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
        if (existing) {
          // 浮层已经开着（例如主窗刚重载过）：也要把「有浮层」的标记补上，
          // 否则 mock.js 的 broadcastState 会一直以为没有浮层，歌词窗收不到任何状态
          window.__xplayerRemoteWindows = 1;
          return host.setOverlay(existing.window_id, { visible: true }).then(function () { return true; });
        }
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

  /* 开关语义：开着就关，关着就开（迷你视图的歌词按钮也走这里） */
  function toggleLyricWindow() {
    return findLyricWindow().then(function (w) {
      if (!w) return openLyricWindow();
      return closeLyricWindow().then(function () {
        toast("已关闭桌面歌词");
        return false;
      });
    }).catch(function () { return false; });
  }

  /* ---------- 对 mini.js 暴露的视图 API（它只转调，不重复实现） ---------- */
  window.XPlayerApp = {
    setView: setView,
    currentView: currentView,
    isMiniView: isMiniView,
    openMini: openMiniWindow,
    go: navigate,
    /* Phase 3：给 Vue 视图复用的内部动作（避免 Vue 复制一份业务逻辑） */
    playFromList: playFromList,
    openTrackMenu: openTrackMenu,
    setSelection: function (ids) {
      app.selectedTrackIds = Array.isArray(ids) ? ids.slice() : [];
      refreshRows();
    },
    sorting: app.sorting,
    route: function () { return app.route; },
    /* Phase 4：在线浏览页迁 Vue 后复用的动作与数据访问（Vue 不复制业务逻辑） */
    onlineCardHtml: onlineCardHtml,
    openOnlineDetail: openOnlineDetail,
    quickPlayOnline: quickPlayOnline,
    onlineTab: onlineTabState,
    setOnlineTab: setOnlineTabState,
    onlineKeyword: onlineKeywordState,
    setOnlineKeyword: setOnlineKeywordState,
    /* Phase 4：在线详情迁 Vue 后复用的动作（组件只编排，不复制业务） */
    onlineFetchPage: fetchOnlineDetailPage,
    onlineRowHtml: onlineRowHtml,
    onlineBack: onlineBack,
    onlineSourceName: sourceNameOf,
    playOnlineTrack: playOnlineTrack,
    enqueueOnlineTrack: enqueueOnlineTrack,
    openOnlineMenu: openOnlineMenu,
    playOnlineList: playOnlineList,
    queueOnlineList: queueOnlineList,
    saveOnlineTracks: saveOnlineTracks,
    saveOnlinePlaylist: saveOnlinePlaylist,
    downloadOnlineTracks: downloadOnlineTracks,
    toggleOnlineFollow: toggleOnlineFollowEntry,
    scopeDialog: collectionScopeDialog,
    notify: toast,
    setTitle: setTopbarTitle,
    formatCount: formatCount,
    /* Phase 4：下载页迁 Vue 后复用（进度按 §6.6 不进 store，由组件 400ms 轮询） */
    formatBytes: formatBytes,
    dlProgressMap: function () {
      var map = Object.create(null);
      (dlState.items || []).forEach(function (it) {
        if (it.progress) map[it.id] = it.progress;
      });
      return map;
    },
    /* Phase 4：列表页迁 Vue 后复用（HTML 生成 + 卡片绑定共用） */
    gridPage: gridPageOf,
    bindGridPage: bindGridPage,
    /* Phase 4：专辑/艺术家详情迁 Vue 后复用 */
    detailPage: function (kind, id) {
      return kind === "artist" ? artistDetailPage(id) : albumDetailPage(id);
    },
    bindDetailList: function (root, kind, page) {
      if (kind === "artist") bindArtistDetailList(root, page);
      else bindAlbumDetailList(root, page);
    },
    playAlbum: playAlbum,
    playArtist: playArtist,
    redownloadAlbumOnline: redownloadAlbumOnline,
    removeAlbumFromLibrary: removeAlbumFromLibrary,
    /* Phase 4：歌单详情（静态 + 引用）迁 Vue 后复用 */
    playlistDetailPage: playlistDetailPage,
    bindPlaylistDetail: bindPlaylistDetail,
    /* Phase 4：音源页 / 欢迎页迁 Vue 后复用（壳归 Vue，内容仍由命令式画笔填充） */
    paintSources: renderPluginsCard,
    paintWizard: paintWizard,
    /* Phase 4：设置页迁 Vue 后复用（HTML 生成 + 交互绑定共用） */
    settingsPage: settingsPageHtml,
    bindSettingsDom: bindSettingsDom,
    /* Phase 4：搜索页迁 Vue 后复用（HTML 生成 + 交互绑定共用） */
    searchPage: searchPageOf,
    bindSearchDom: bindSearchDom,
    syncSearchInput: syncSearchInput,
    /* Phase 4：现在播放页迁 Vue 后复用（20Hz 进度仍走原子快照 + 组件内 ticker） */
    lyricOf: lyricOf,
    sourceBadgeHtml: sourceBadgeHtml,
    toggleMiniOverlay: toggleMiniOverlay,
    lyricTickNow: function () {
      var st = player.getState();
      var track = st.trackId ? repo.getTrack(st.trackId) : null;
      updateLyricPaneProgress(lyricOf(track), st);
    },
    loadOnlineTab: function (tab) {
      var S = window.XPlayerSources;
      if (!S) return Promise.resolve([]);
      if (tab === "albums") return S.listAlbums({ limit: 60 });
      if (tab === "artists") return S.listArtists();
      return S.listPlaylists();
    },
    searchOnlineTab: function (tab, q) {
      var S = window.XPlayerSources;
      if (!S) return Promise.resolve([]);
      return S.search(q, { sources: S.capSources(tab), limit: 200, timeoutMs: 12000 }).then(function (r) {
        return (tab === "albums" ? (r && r.albums) : tab === "artists" ? (r && r.artists) : (r && r.playlists)) || [];
      });
    },
    lyricWindow: {
      open: openLyricWindow,
      close: closeLyricWindow,
      toggle: toggleLyricWindow
    }
  };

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

  function bindSettings(root) {
    if (!root) return;
    var themeSel = root.querySelector("#select-theme");
    if (themeSel && window.XPlayerPrefs) {
      themeSel.addEventListener("change", function () {
        window.XPlayerPrefs.setTheme(themeSel.value);
        toast(themeSel.value === "light" ? "已切到浅色主题" : "已切到深色主题", { type: "success" });
      });
    }
    var skinSel = root.querySelector("#select-skin");
    if (skinSel && window.XPlayerPrefs) {
      skinSel.addEventListener("change", function () {
        window.XPlayerPrefs.setSkin(skinSel.value);
      });
    }

    root.querySelectorAll(".toggle").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var key = btn.dataset.pref;
        app.preferences[key] = !app.preferences[key];
        btn.setAttribute("aria-checked", app.preferences[key] ? "true" : "false");
        if (key === "normalize" && player && typeof player.setNormalize === "function") {
          player.setNormalize(app.preferences.normalize);
        }
        if (key === "preloadNext" && player && typeof player.setPreload === "function") {
          player.setPreload(app.preferences.preloadNext);
        }
        if (key === "downloadPlaylist") {
          writePrefs({ downloadPlaylist: app.preferences.downloadPlaylist });
        }
        if (key === "desktopLyric") {
          writePrefs({ desktopLyric: app.preferences.desktopLyric });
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

    root.querySelectorAll(".js-dir-recheck").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var d = repo.recheckDirectory(btn.dataset.dir);
        if (d) {
          toast("「" + d.path + "」已重新建立索引", { type: "success" });
          renderSettingsView();
        }
      });
    });

    root.querySelectorAll(".js-dir-remove").forEach(function (btn) {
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
        // 浏览器没有目录选择能力时，以前弹一个"手填路径"的对话框——那是 mock 时代的演示路径，
        // 填了也只加一条假目录（0 首）。现在直接说清楚去哪儿打开，不演假动作。
        toast("这个浏览器不能直接读取文件夹：请用 Chrome / Edge 打开，或装进 XShell 后在这里选目录", { type: "warn" });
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
        if (!writePrefs({ overlayFontSize: Number(sizeRange.value) })) {
          try { localStorage.setItem("xplayer.overlayFontSize", sizeRange.value); } catch (e) {}
        }
        var desc = sizeRange.closest(".settings-row").querySelector(".settings-row-desc");
        desc.textContent = "当前 " + sizeRange.value + "px（范围 24–72）";
        $("#mini-overlay-host").style.setProperty("--overlay-font-base", sizeRange.value + "px");
      });
    }

    var styleSelect = $("#select-overlay-style");
    if (styleSelect) {
      styleSelect.addEventListener("change", function () {
        app.preferences.overlayStyle = styleSelect.value;
        if (!writePrefs({ overlayStyle: styleSelect.value })) {
          try { localStorage.setItem("xplayer.overlayStyle", styleSelect.value); } catch (e) {}
        }
      });
    }

    var densitySelect = $("#select-density");
    if (densitySelect) {
      densitySelect.addEventListener("change", function () {
        app.preferences.density = densitySelect.value;
        app.density = densitySelect.value;
        writePrefs({ density: densitySelect.value });
        if (app.route.name === "songs") renderSongsView();
      });
    }

    bindDataCard();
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
  /* 判断"这次是同一视图重渲染还是换了页面"：收藏/下载等库变更会走同视图重渲染，
   * 只有同视图才该保留滚动位置（换页面仍从顶部开始）。 */
  function currentViewKey() {
    var r = app.route || {};
    var p = r.params || {};
    return [r.name || "", p.id || "", p.q || "", p.kind || "", p.type || ""].join("|");
  }

  /* 各视图离开时的滚动位置：回到同一个视图（同一 hash 语义）就回到原处，
   * 详情 →「返回」、搜索 ⇄「查看全部」不再从顶部重新找。 */
  var viewScroll = Object.create(null);

  function renderCurrentView(force) {
    // 迷你视图下完整界面的 DOM 是隐藏的（尺寸也都测不准），路由不推进。
    // boot 时用 force=true 先把完整界面渲染一次（隐藏着也渲染），保证绑定与尺寸在。
    if (!force && isMiniView()) return;
    app.route = parseHash();
    closeMenu();
    var viewKey = currentViewKey();
    var prevKey = viewHost.getAttribute("data-last-view") || "";
    var hostVueEl = document.getElementById("view-host-vue");
    if (prevKey) {
      // 离开的可能是 Vue 视图（滚动在 #view-host-vue 的 .page-scroll 上）也可能是命令式视图
      var leavingVue = hostVueEl && !hostVueEl.hidden ? hostVueEl.querySelector(".page-scroll") : null;
      var leaving = leavingVue || viewHost.querySelector(".page-scroll");
      if (leaving) viewScroll[prevKey] = leaving.scrollTop;
    }
    /* Phase 3/4：Vue 接管的视图（songs、在线浏览页）与命令式渲染互斥。
     * 注意：侧栏/导航仍由命令式维护，所以这里照样渲染，只是不 mount 视图内容。 */
    var vue = window.__XPLAYER_VUE__;
    if (vue && vue.owns(app.route)) {
      vue.show(app.route);
      // Vue 视图的滚动恢复：show 之后 DOM 在 nextTick 更新，用 rAF 兜一帧
      var restoreVueTop = viewScroll[viewKey] || 0;
      if (restoreVueTop) {
        requestAnimationFrame(function () {
          var sc = hostVueEl && hostVueEl.querySelector(".page-scroll");
          if (sc) sc.scrollTop = restoreVueTop;
        });
      }
      if (app.route.name === "search") syncSearchInput(app.route.params.q || "");
      // Vue 接管后也要维护顶栏标题（以前 songs 在 Vue 下标题会停在上一个视图）
      var vueTitle = app.route.name === "online"
        ? (app.route.params && app.route.params.kind === "playlist" ? "在线歌单" : "在线")
        : app.route.name === "downloads" ? "下载管理"
          : app.route.name === "now" ? "现在播放"
            : app.route.name === "search" ? "搜索"
              : app.route.name === "settings" ? "设置"
                : app.route.name === "albums" ? "专辑"
                  : app.route.name === "artists" ? "艺术家"
                    : app.route.name === "playlists" ? "歌单"
                      : app.route.name === "album" ? "专辑"
                        : app.route.name === "artist" ? "艺术家"
                          : app.route.name === "sources" ? "音源"
                            : app.route.name === "welcome" ? "欢迎" : "全部歌曲";
      // album/artist/playlist 的标题由详情组件按实际数据设置（这里先设会被组件的 onMounted 覆盖/反覆盖）
      if (app.route.name !== "album" && app.route.name !== "artist" && app.route.name !== "playlist") {
        setTopbarTitle(vueTitle);
      }
      renderSidebar();
      updateTopbarActiveNav();
      viewHost.setAttribute("data-last-view", viewKey);
      return;
    }
    if (vue) vue.hide();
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
      case "sources": renderSourcesView(); break;
      case "downloads": renderDownloadsView(); break;
      case "settings": renderSettingsView(); break;
      case "welcome": renderWelcomeView(); break;
      case "songs":
      default:
        renderSongsView();
    }
    renderSidebar();
    updateTopbarActiveNav();
    var restoreTop = viewScroll[viewKey] || 0;
    if (restoreTop) {
      var scroller = viewHost.querySelector(".page-scroll");
      if (scroller) scroller.scrollTop = restoreTop;
    }
    viewHost.setAttribute("data-last-view", viewKey);
  }

  function updateTopbarActiveNav() {
    /* reserved for future active-nav highlights in topbar */
  }

  /* =======================================================
   * Player State Subscriptions
   * ======================================================= */
  player.on("state", function () {
    // 迷你视图下完整界面的 DOM 是隐藏的，没必要按 20fps 重绘（迷你视图自己有订阅）
    if (isMiniView()) return;
    renderPlaybar();
    if (app.miniOverlayOpen) renderMiniOverlay();
    if (app.route.name === "now" &&
        !(window.__XPLAYER_VUE__ && window.__XPLAYER_VUE__.owns && window.__XPLAYER_VUE__.owns(app.route))) {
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
    if (isMiniView()) return;
    if (app.route.name === "now" &&
        !(window.__XPLAYER_VUE__ && window.__XPLAYER_VUE__.owns && window.__XPLAYER_VUE__.owns(app.route))) renderNowView();
    renderPlaybar();
  });

  player.on("error", function (payload) {
    toast(payload.message || "播放失败", { type: "warn" });
  });

  /* =======================================================
   * 系统媒体控制（MediaSession / Windows SMTC）
   * 能力探测优先：WebView2 老版本可能没有，没有就静默跳过，绝不报错。
   * ======================================================= */
  function setupMediaSession() {
    var ms = navigator.mediaSession;
    if (!ms || typeof window.MediaMetadata !== "function") return;
    try {
      ms.setActionHandler("play", function () { player.play(); });
      ms.setActionHandler("pause", function () { player.pause(); });
      ms.setActionHandler("previoustrack", function () { player.prev(); });
      ms.setActionHandler("nexttrack", function () { player.next(false); });
      ms.setActionHandler("seekbackward", function () { player.seekRelative(-5000); });
      ms.setActionHandler("seekforward", function () { player.seekRelative(5000); });
      ms.setActionHandler("seekto", function (d) {
        if (d && typeof d.seekTime === "number") player.seek(d.seekTime * 1000);
      });
    } catch (e) {
      /* 某些 action 在老 WebView 不支持：忽略即可，别影响播放 */
    }

    var lastPosUpdatedAt = 0;

    function syncMeta() {
      var st = player.getState();
      var t = st.trackId ? repo.getTrack(st.trackId) : null;
      if (!t) {
        try { ms.metadata = null; ms.playbackState = "none"; } catch (e) {}
        return;
      }
      try {
        ms.metadata = new window.MediaMetadata({
          title: t.title || "",
          artist: t.artist || "",
          album: t.album || "",
          artwork: t.coverUrl ? [{ src: t.coverUrl, sizes: "300x300", type: "image/jpeg" }] : []
        });
      } catch (e) { /* 忽略 */ }
      try { ms.playbackState = st.status === "playing" ? "playing" : "paused"; } catch (e) {}
      lastPosUpdatedAt = 0;
      syncPos(st);
    }

    function syncPos(st) {
      st = st || player.getState();
      if (!st.durationMs) return;
      // setPositionState 每秒最多推一次，别把壳的通道打满
      var now = Date.now();
      if (now - lastPosUpdatedAt < 1000) return;
      lastPosUpdatedAt = now;
      try {
        ms.setPositionState({
          duration: st.durationMs / 1000,
          position: Math.min(Math.max(st.positionMs, 0), st.durationMs) / 1000,
          playbackRate: 1
        });
      } catch (e) { /* 忽略 */ }
    }

    player.on("track", syncMeta);
    player.on("state", function (st) {
      try { ms.playbackState = st.status === "playing" ? "playing" : "paused"; } catch (e) {}
      syncPos(st);
    });
    syncMeta();
  }

  /* =======================================================
   * Keyboard Map (§10)
   * ======================================================= */
  function isTypingContext(target) {
    if (!target) return false;
    var tag = target.tagName;
    return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target.isContentEditable;
  }

  document.addEventListener("keydown", function (e) {
    // 迷你视图有自己的快捷键；同文档共存时靠 data-view 分流，避免双触发
    if (isMiniView()) return;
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
    /* 启动视图由 index.html 的 head 脚本决定（data-view）。
     * 完整界面的 DOM 无论如何都先渲染一次（哪怕当前隐藏）：绑定、虚拟列表尺寸、
     * 设置页卡片都依赖它存在；切到迷你视图只是把它藏起来。
     * 注意：这里不改 data-view（改了会闪一下完整界面），只 force 渲染一次。 */
    var startView = currentView();
    dlLoad();

    /* Phase 2：把下载队列的命令入口交给 store（store 不 import app.js，避免双向依赖）。
     * 队列本体仍在 app.js；store 只是镜像 + 转发。 */
    try {
      var SS = window.__XPLAYER_STORES__;
      if (SS && SS.enabled && SS.stores && SS.stores.downloads) {
        SS.stores.downloads.bindActions({
          enqueue: function (tracks, label) { return downloadOnlineTracks(tracks, label, { noConfirm: true }); },
          cancel: dlCancel,
          retry: dlRetry,
          retryFailed: dlRetryFailed,
          remove: dlRemove,
          deleteFile: dlDeleteFile,
          clearDone: dlClearDone,
          togglePause: dlTogglePause,
          exportRecords: dlExport
        });
        dlPublish();
      }
      if (SS && SS.enabled && SS.stores && SS.stores.online) onlinePublish();
    } catch (e) { /* store 未启用时忽略 */ }
    // 「预载下一首」的真值在引擎（localStorage），设置页只是它的一面镜子
    if (player && typeof player.getPreload === "function") {
      app.preferences.preloadNext = player.getPreload();
    }
    try {
      var bootPrefs = window.XPlayerPrefs && window.XPlayerPrefs.getAll ? window.XPlayerPrefs.getAll() : null;
      if (bootPrefs && typeof bootPrefs.downloadPlaylist === "boolean") {
        app.preferences.downloadPlaylist = bootPrefs.downloadPlaylist;
      } else {
        app.preferences.downloadPlaylist = localStorage.getItem("xplayer.download.autoPlaylist.v1") === "1";
      }
    } catch (e) { /* 忽略 */ }
    app.route = parseHash();
    navHistory = [window.location.hash || "#/songs"];
    navPointer = 0;
    renderTopbarRight();
    renderCurrentView(true);
    renderPlaybar();
    renderMiniOverlay();
    setTimeout(function () { dlStart(); }, 800);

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

    // 主窗重载（PWA 换版 / 手动刷新）后歌词窗可能还开着：用 win.list 重新对账。
    // 不补这一步，mock.js 的 broadcastState 会一直以为「没有浮层」而不推状态，
    // 歌词窗就永远停在初始文案（2026-12-06 的现场）。
    if (hostBoot && hostBoot.has("win.list")) {
      hostBoot.ready.then(function () {
        refreshRemoteWindowCount().catch(function () { /* 老壳没有 win.list 就跳过 */ });
      });
    }

    // 歌词窗偏好与密度 / 桌面歌词开关统一从 XPlayerPrefs 恢复（壳内来自 config.json；浏览器来自 localStorage）
    try {
      var allPrefs = window.XPlayerPrefs && window.XPlayerPrefs.getAll ? window.XPlayerPrefs.getAll() : null;
      if (allPrefs) {
        if (allPrefs.overlayFontSize >= 24 && allPrefs.overlayFontSize <= 72) {
          app.preferences.overlayFontSize = allPrefs.overlayFontSize;
        }
        if (allPrefs.overlayStyle === "single-line" || allPrefs.overlayStyle === "two-line") {
          app.preferences.overlayStyle = allPrefs.overlayStyle;
        }
        if (allPrefs.density) {
          app.density = allPrefs.density;
          app.preferences.density = allPrefs.density;
        }
        app.preferences.desktopLyric = allPrefs.desktopLyric !== false;
      } else {
        var savedFont = parseInt(localStorage.getItem("xplayer.overlayFontSize"), 10);
        if (savedFont >= 24 && savedFont <= 72) app.preferences.overlayFontSize = savedFont;
        var savedStyle = localStorage.getItem("xplayer.overlayStyle");
        if (savedStyle === "single-line" || savedStyle === "two-line") app.preferences.overlayStyle = savedStyle;
      }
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

    // 完整界面已渲染完毕：按启动偏好落到最终视图（启动即迷你时顺便对齐窗口尺寸）
    setView(startView, { syncSize: startView === "mini" });

    // 系统媒体控制（媒体键 / 系统媒体卡片）；不支持就静默跳过
    setupMediaSession();
  }

  boot();
})();
