/* Vue 视图层（Phase 3）
 *
 * 归属边界（关键）：
 *   - `#view-host`      仍归 app.js 命令式渲染（其余视图）；
 *   - `#view-host-vue`  归 Vue，两者**互斥显示**（见 app.css `.view-host[hidden]`）；
 *   - 侧栏 / 播放条 / 对话框 / 菜单 仍归 app.js，Vue 只负责主内容区；
 *   - 行交互（双击播放、右键菜单、选择）通过 `XPlayerApp` 暴露的三个动作复用，
 *     Vue 不复制业务逻辑，也不自己写 `#view-host`。
 *
 * 模板放在 index.html 的 `<script type="text/x-template">` 里（运行时编译；门禁仍可 grep）。
 */
(function (global) {
  "use strict";

  var S = global.__XPLAYER_STORES__;
  var Vue = global.Vue;
  var App = global.XPlayerApp;
  var UI = global.XPlayerUI;
  if (!S || !S.enabled || !Vue || !App || !UI) return;

  var hostVue = document.getElementById("view-host-vue");
  var hostImp = document.getElementById("view-host");
  if (!hostVue || !hostImp) return;

  var OWNS = {
    songs: true, downloads: true, now: true, search: true, settings: true,
    albums: true, artists: true, playlists: true, album: true, artist: true, playlist: true,
    sources: true, welcome: true
  };

  /** 归属判定：songs；以及全部在线路由（浏览 + 详情，详情仍保留命令式兜底给 ?store=off）。 */
  function ownsRoute(r) {
    if (!r) return false;
    if (r.name === "online") return true;
    return !!OWNS[r.name];
  }

  var route = Vue.reactive({ name: "", params: {} });

  function toggleId(list, id) {
    var out = (list || []).slice();
    var at = out.indexOf(id);
    if (at === -1) out.push(id);
    else out.splice(at, 1);
    return out;
  }

  var SongsView = {
    name: "SongsView",
    template: "#tpl-songs-view",
    setup: function () {
      var lib = S.stores.library;
      var pref = S.stores.preferences;
      var viewport = Vue.ref(null);
      var scrollTop = Vue.ref(0);
      var viewHeight = Vue.ref(480);
      var selected = Vue.ref([]);
      var sorting = Vue.reactive(App.sorting);
      var OVERSCAN = 10;

      var cols = [
        { key: "default", label: "#", cls: "" },
        { key: "title", label: "标题", cls: "" },
        { key: "album", label: "专辑", cls: "" },
        { key: "duration", label: "时长", cls: "th-right" },
        { key: "format", label: "格式", cls: "th-right" }
      ];

      var compact = Vue.computed(function () { return pref.density === "compact"; });
      var rowH = Vue.computed(function () { return compact.value ? 36 : 44; });

      var tracks = Vue.computed(function () {
        var list = (lib.tracks || []).slice();
        var s = sorting;
        if (s.key === "default") return list;
        var dir = s.dir === "asc" ? 1 : -1;
        list.sort(function (a, b) {
          var va, vb;
          switch (s.key) {
            case "title": va = String(a.title || "").toLowerCase(); vb = String(b.title || "").toLowerCase(); break;
            case "album": va = String(a.album || "").toLowerCase(); vb = String(b.album || "").toLowerCase(); break;
            case "duration": va = a.durationMs || 0; vb = b.durationMs || 0; break;
            case "format": va = a.format || ""; vb = b.format || ""; break;
            default: va = a.title; vb = b.title;
          }
          if (va < vb) return -1 * dir;
          if (va > vb) return 1 * dir;
          return 0;
        });
        return list;
      });

      var total = Vue.computed(function () { return tracks.value.length; });
      var albumCount = Vue.computed(function () { return (lib.albums || []).length; });
      /* 空曲库必须有空态：曲库解析中 / 一首都没有。以前这里靠「自动载入示例曲库」把空态盖住了，
       * 拿掉 demo 之后（2026-12-05）空曲库会露出一个只有表头的空表格，所以这里补上。
       * 空态一律走 UI.emptyState（唯一实现，见 check-ui-hooks）。 */
      var emptyHtml = Vue.computed(function () {
        if (lib.pending) {
          return UI.emptyState({
            icon: "music",
            title: "正在载入曲库…",
            desc: "正在恢复上次授权的音乐目录，稍等一下。"
          });
        }
        if (total.value) return "";
        return UI.emptyState({
          icon: "folder",
          title: "还没有音乐",
          desc: "去设置里把曲库文件夹指给我们，然后这里的歌单就能对上。",
          actionId: "btn-vue-empty-folder",
          actionLabel: "选择文件夹"
        });
      });
      var start = Vue.computed(function () {
        return Math.max(0, Math.floor(scrollTop.value / rowH.value) - OVERSCAN);
      });
      var end = Vue.computed(function () {
        var visible = Math.ceil(viewHeight.value / rowH.value) + OVERSCAN * 2;
        return Math.min(total.value, start.value + visible);
      });
      var rowsHtml = Vue.computed(function () {
        var list = tracks.value;
        var out = [];
        for (var i = start.value; i < end.value; i += 1) {
          var t = list[i];
          if (!t) continue;
          out.push(UI.trackRow(t, i, { selected: selected.value.indexOf(t.id) !== -1 }));
        }
        return out.join("");
      });

      function measure() {
        if (viewport.value) viewHeight.value = viewport.value.clientHeight || 480;
      }
      function onScroll() {
        if (viewport.value) scrollTop.value = viewport.value.scrollTop;
      }
      function sortBy(key) {
        if (sorting.key === key) sorting.dir = sorting.dir === "asc" ? "desc" : "asc";
        else { sorting.key = key; sorting.dir = "asc"; }
      }
      function rowOf(target) {
        return target && target.closest ? target.closest(".track-row") : null;
      }
      function indexOfId(id) {
        var list = tracks.value;
        for (var i = 0; i < list.length; i += 1) if (list[i].id === id) return i;
        return -1;
      }
      function onDblClick(e) {
        var row = rowOf(e.target);
        if (!row) return;
        var idx = indexOfId(row.dataset.id);
        if (idx >= 0) App.playFromList(tracks.value, idx);
      }
      function onClick(e) {
        var more = e.target.closest ? e.target.closest(".js-row-more") : null;
        if (more) {
          e.stopPropagation();
          var rect = more.getBoundingClientRect();
          App.openTrackMenu(more.dataset.id, rect.right, rect.bottom);
          return;
        }
        if (e.target.closest(".js-row-play, .js-play-row")) {
          var played = rowOf(e.target);
          if (played) {
            var pi = indexOfId(played.dataset.id);
            if (pi >= 0) App.playFromList(tracks.value, pi);
          }
          return;
        }
        var row = rowOf(e.target);
        if (!row) return;
        var id = row.dataset.id;
        selected.value = (e.ctrlKey || e.metaKey) ? toggleId(selected.value, id) : [id];
        App.setSelection(selected.value);
      }
      function onContextMenu(e) {
        var row = rowOf(e.target);
        if (!row) return;
        e.preventDefault();
        var id = row.dataset.id;
        if (selected.value.indexOf(id) === -1) {
          selected.value = [id];
          App.setSelection(selected.value);
        }
        App.openTrackMenu(id, e.clientX, e.clientY);
      }

      /** 空态是 v-html 渲染的，按钮点击用委托。 */
      function onEmptyClick(e) {
        if (e.target && e.target.closest && e.target.closest("#btn-vue-empty-folder")) {
          App.go("settings", {});
        }
      }

      Vue.onMounted(function () {
        measure();
        window.addEventListener("resize", measure);
      });
      Vue.onUnmounted(function () {
        window.removeEventListener("resize", measure);
      });

      return {
        cols: cols,
        sorting: sorting,
        compact: compact,
        rowH: rowH,
        total: total,
        albumCount: albumCount,
        emptyHtml: emptyHtml,
        start: start,
        rowsHtml: rowsHtml,
        viewport: viewport,
        onScroll: onScroll,
        sortBy: sortBy,
        onDblClick: onDblClick,
        onClick: onClick,
        onContextMenu: onContextMenu,
        onEmptyClick: onEmptyClick
      };
    }
  };

  /** 在线浏览页（Phase 4 第一块）：tab + 列表 / 关键词搜索；卡片与打开/播放复用 app.js 的动作。 */
  var OnlineView = {
    name: "OnlineView",
    template: "#tpl-online-view",
    setup: function () {
      var Sources = global.XPlayerSources;
      var caps = (Sources && Sources.browseCaps) ? Sources.browseCaps() : {};
      var tabs = [];
      if (caps.albums) tabs.push(["albums", "专辑"]);
      if (caps.artists) tabs.push(["artists", "艺术家"]);
      if (caps.playlists) tabs.push(["playlists", "歌单"]);

      var tab = Vue.ref(App.onlineTab() || "");
      if (!tabs.some(function (t) { return t[0] === tab.value; })) tab.value = tabs.length ? tabs[0][0] : "";
      // 首次进入也把 tab 落到 store（线上现场以 store 为主，app.online 只做兜底镜像）
      if (tab.value) App.setOnlineTab(tab.value);

      var items = Vue.ref([]);
      var status = Vue.ref("");
      var keyword = Vue.ref("");
      var label = Vue.computed(function () {
        return tab.value === "albums" ? "专辑" : tab.value === "artists" ? "艺术家" : "歌单";
      });
      var placeholder = Vue.computed(function () {
        if (tab.value === "albums") return "搜专辑，例如：ZARD / 1993";
        if (tab.value === "artists") return "搜艺术家，例如：刘德华 / ZARD";
        return "搜歌单，例如：ZARD / 摇滚 / 深夜";
      });
      var searchable = Vue.computed(function () {
        if (!Sources || !Sources.supports) return false;
        if (tab.value === "albums") return !Sources.supports("listAlbums");
        if (tab.value === "artists") return !Sources.supports("listArtists");
        if (tab.value === "playlists") return !Sources.supports("listPlaylists");
        return false;
      });
      var cardsHtml = Vue.computed(function () {
        return items.value.map(function (it) { return App.onlineCardHtml(it, tab.value); }).join("");
      });

      function load() {
        items.value = [];
        if (!tabs.length) { status.value = "还没有在线音源：去「音源」页启用一个。"; return; }
        if (searchable.value) {
          var cached = App.onlineKeyword(tab.value);
          keyword.value = cached && cached.q ? cached.q : "";
          if (cached && cached.list && cached.list.length) {
            items.value = cached.list;
            status.value = "";
          } else {
            status.value = "输入关键词后搜" + label.value + "；结果点卡片进详情。";
          }
          return;
        }
        status.value = "加载中…";
        App.loadOnlineTab(tab.value).then(function (list) {
          items.value = list || [];
          status.value = items.value.length ? "" : "这个音源没有返回条目（可能是空库或接口受限）";
        }, function (e) {
          status.value = "加载失败：" + ((e && e.message) || e);
        });
      }
      function selectTab(t) {
        if (tab.value === t) return;
        tab.value = t;
        App.setOnlineTab(t);
        load();
      }
      function runSearch() {
        var q = String(keyword.value || "").trim();
        if (!q) { items.value = []; status.value = "先输入关键词"; return; }
        status.value = "正在搜「" + q + "」…";
        App.searchOnlineTab(tab.value, q).then(function (list) {
          items.value = list || [];
          App.setOnlineKeyword(tab.value, { q: q, list: items.value });
          status.value = items.value.length ? "" : "没有搜到" + label.value + "，换个关键词试试。";
        }, function (e) {
          status.value = "搜索失败：" + ((e && e.message) || e);
        });
      }
      function onCardClick(e) {
        var card = e.target.closest ? e.target.closest("[data-ui-id]") : null;
        if (!card) return;
        var kind = card.getAttribute("data-online-kind");
        var id = card.getAttribute("data-online-id");
        var title = card.getAttribute("data-online-title") || "";
        if (!kind || !id) return;
        if (e.target.closest("[data-ui-action]")) {
          App.quickPlayOnline(kind, id, title);
          return;
        }
        App.openOnlineDetail(kind, id);
      }

      Vue.onMounted(load);
      return {
        tabs: tabs,
        tab: tab,
        label: label,
        placeholder: placeholder,
        searchable: searchable,
        items: items,
        status: status,
        keyword: keyword,
        cardsHtml: cardsHtml,
        selectTab: selectTab,
        runSearch: runSearch,
        onCardClick: onCardClick
      };
    }
  };

  /** 在线详情页（Phase 4 第二块）：分页 / 关注 / 范围收藏 / 引用保存 / 下载 / 返回，
   * 动作全部转调 XPlayerApp；命令式详情保留给 ?store=off。 */
  var OnlineDetailView = {
    name: "OnlineDetailView",
    template: "#tpl-online-detail",
    props: { kind: { type: String, default: "" }, id: { type: String, default: "" } },
    setup: function (props) {
      var lib = S.stores && S.stores.library;
      var kind = String(props.kind || "");
      var id = String(props.id || "");
      var isPlaylist = kind === "playlist" || kind === "playlists";
      var followKind = isPlaylist ? "playlist" : kind;
      var sourceId = id.split(":")[0];
      var rawId = id.slice(sourceId.length + 1);
      var sourceName = App.onlineSourceName(sourceId);
      var followLabel = kind === "artist" ? "艺术家" : kind === "album" ? "专辑" : "歌单";

      var root = Vue.ref(null);
      var info = Vue.ref({});
      var tracks = Vue.shallowRef([]);
      var seen = Object.create(null);
      var page = 1;
      var total = Vue.ref(0);
      var hasMore = Vue.ref(false);
      var loading = Vue.ref(false);
      var loaded = Vue.ref(false);
      var error = Vue.ref("");
      var followed = Vue.ref(false);
      var badgeVersion = Vue.ref(0);
      var fillBudget = 0;
      var fillingAll = false;
      var mounted = true;

      var title = Vue.computed(function () { return info.value.title || info.value.name || "详情"; });

      if (lib) {
        Vue.watch(function () { return lib.version; }, function () { badgeVersion.value += 1; });
      }

      function isFollowing() {
        var L = global.XPlayerLibrary;
        return !!(L && typeof L.isFollowed === "function" && L.isFollowed(followKind, sourceId, rawId));
      }
      function followEntry() {
        return {
          kind: followKind, source: sourceId, rawId: rawId,
          name: title.value, trackCount: total.value || tracks.value.length
        };
      }
      function metaHtmlStr() {
        var pieces = [];
        if (isPlaylist) {
          var t = total.value || tracks.value.length;
          pieces.push(tracks.value.length < t ? "已载入 " + tracks.value.length + " / 共 " + t + " 首" : t + " 首");
        } else {
          if (info.value.artist) pieces.push(info.value.artist);
          if (info.value.year) pieces.push(String(info.value.year));
          pieces.push(tracks.value.length + " 首");
        }
        if (sourceName) pieces.push(sourceName);
        return pieces.map(function (x) { return "<span>" + UI.escape(x) + "</span>"; }).join("<span>·</span>");
      }
      var headerHtml = Vue.computed(function () {
        followed.value;
        tracks.value;
        var back = '<button type="button" class="btn btn-sm" data-online-back data-testid="online-back">‹ 返回</button>';
        var actions = '<div class="detail-actions" data-testid="online-detail-actions">' +
          '<button type="button" class="btn btn-primary" data-online-detail-play' + (tracks.value.length ? "" : " disabled") + ">" +
          UI.icon("play", 16) + "播放全部</button>" +
          '<button type="button" class="btn" data-online-detail-queue' + (tracks.value.length ? "" : " disabled") + ">加入队列</button>" +
          '<button type="button" class="btn" data-online-follow' + (isFollowing() ? ' data-followed="1"' : "") + ">" +
          UI.icon("heart", 16) + (isFollowing() ? "已关注" : "关注" + followLabel) + "</button>";
        if (isPlaylist) {
          actions += '<button type="button" class="btn btn-primary" data-online-detail-saveplaylist' + (tracks.value.length ? "" : " disabled") +
            ' title="把歌单存进「我的歌单」；超过 100 首可选已载入 / 前 100 / 全部">' + UI.icon("plus", 16) + "保存为我的歌单</button>" +
            '<button type="button" class="btn" data-online-detail-download' + (tracks.value.length ? "" : " disabled") +
            ' title="逐首下载到本地（会先确认）">下载整个歌单</button>' +
            '<button type="button" class="btn" data-online-detail-save' + (tracks.value.length ? "" : " disabled") +
            ' title="只收藏到曲库，不下载；超过 100 首可选已载入 / 前 100 / 全部">收藏到曲库</button>';
        } else {
          actions += '<button type="button" class="btn" data-online-detail-download' + (tracks.value.length ? "" : " disabled") +
            ' title="逐首下载到本地（会先确认）">下载整张</button>' +
            '<button type="button" class="btn" data-online-detail-save' + (tracks.value.length ? "" : " disabled") +
            ' title="只收藏到曲库，不下载整张；超过 100 首可选已载入 / 前 100 / 全部">收藏整张</button>';
        }
        actions += "</div>";
        if (isPlaylist) {
          return '<div style="margin-bottom:var(--s-3)">' + back + "</div>" +
            '<div class="detail-hero">' +
            '<div class="detail-cover" data-testid="online-detail-cover">' +
            UI.cover({ key: id, label: title.value, hasArt: !!info.value.coverUrl, url: info.value.coverUrl || "" }) + "</div>" +
            '<div class="detail-info">' +
            '<span class="detail-kicker">在线歌单</span>' +
            '<h1 class="detail-title">' + UI.escape(title.value) + "</h1>" +
            '<div class="detail-meta" id="online-detail-meta">' + metaHtmlStr() + "</div>" +
            actions + "</div></div>";
        }
        return '<div class="page-header"><div>' + back +
          '<h1 class="page-title" style="margin-top:var(--s-3)">' + UI.escape(title.value) + "</h1>" +
          '<p class="page-subtitle" id="online-detail-meta">' + metaHtmlStr() + "</p></div>" + actions + "</div>";
      });
      var rowsHtml = Vue.computed(function () {
        badgeVersion.value;
        return tracks.value.map(function (t, i) { return App.onlineRowHtml(t, i); }).join("");
      });
      var footHtml = Vue.computed(function () {
        if (hasMore.value) {
          return '<div class="online-load-more">' +
            '<button type="button" class="btn btn-sm" data-online-load-more-btn' + (loading.value ? " disabled" : "") + ">" +
            (loading.value ? "加载中…" : "加载更多") + "</button>" +
            '<span class="settings-row-desc" data-testid="online-playlist-truncated">已载入 ' + tracks.value.length +
            " / 共 " + (total.value || "?") + " 首 · 滚动到底会自动加载</span></div>";
        }
        return page > 1 ? '<div class="settings-row-desc">已全部载入（' + tracks.value.length + " 首）</div>" : "";
      });
      var errorHtml = Vue.computed(function () {
        return '<div class="page-header"><div>' +
          '<button type="button" class="btn btn-sm" data-online-back>‹ 返回</button>' +
          '<h1 class="page-title" style="margin-top:var(--s-3)">在线条目加载失败</h1>' +
          '<p class="page-subtitle">' + UI.escape(error.value) + "</p></div></div>" +
          '<div class="detail-actions"><button type="button" class="btn btn-primary" data-online-retry>重试</button></div>';
      });

      function appendTracks(list) {
        var fresh = [];
        (list || []).forEach(function (t) {
          if (!t || !t.id || seen[t.id]) return;
          seen[t.id] = true;
          fresh.push(t);
        });
        if (fresh.length) tracks.value = tracks.value.concat(fresh);
        return fresh.length;
      }
      function footNearViewport() {
        var el = root.value;
        if (!el) return false;
        return el.scrollTop + el.clientHeight >= el.scrollHeight - 300;
      }
      function autoFill() {
        if (fillingAll || !hasMore.value || loading.value || !mounted) return;
        if (fillBudget >= 5) return;
        if (!footNearViewport()) return;
        fillBudget += 1;
        setTimeout(function () {
          if (mounted && hasMore.value && !loading.value && footNearViewport()) loadMore();
        }, 60);
      }
      function loadMore() {
        if (loading.value || !hasMore.value || !mounted) return Promise.resolve(0);
        loading.value = true;
        var next = page + 1;
        return App.onlineFetchPage(kind, id, next).then(function (res) {
          if (!mounted) return 0;
          page = Number(res && res.page) || next;
          total.value = Number(res && res.total) || total.value;
          var added = appendTracks((res && res.tracks) || []);
          hasMore.value = !!(res && res.hasMore) && added > 0;
          loading.value = false;
          Vue.nextTick(function () { autoFill(); });
          return added;
        }, function (e) {
          loading.value = false;
          if (mounted) App.notify("加载下一页失败：" + ((e && e.message) || e), { type: "error" });
          return 0;
        });
      }
      function loadUntil(target) {
        var want = Math.max(1, Math.min(Number(target) || 0, total.value || Number.MAX_SAFE_INTEGER));
        var pages = 0;
        fillingAll = true;
        function finish(list) { fillingAll = false; return list; }
        function step() {
          if (!mounted) return Promise.resolve(finish(null));
          if (!hasMore.value || tracks.value.length >= want) return Promise.resolve(finish(tracks.value.slice()));
          if (pages >= 40) return Promise.resolve(finish(tracks.value.slice()));
          pages += 1;
          return loadMore().then(function (added) {
            if (!added) return finish(tracks.value.slice());
            return step();
          });
        }
        return step();
      }
      function withScope(dialogTitle, action, extra) {
        var t = total.value || tracks.value.length;
        var loadedN = tracks.value.length;
        var needDialog = t > loadedN || !!(extra && t > 100);
        if (!needDialog) { action(tracks.value.slice(), t, "all"); return; }
        App.scopeDialog({
          title: dialogTitle,
          total: t,
          loaded: loadedN,
          extraLabel: extra && extra.label,
          onExtra: extra && function () { extra.pick(); },
          onPick: function (scope) {
            if (scope === "loaded") { action(tracks.value.slice(), t, "loaded"); return; }
            var target = scope === "100" ? Math.min(100, t) : t;
            App.notify("正在向音源加载 " + App.formatCount(Math.min(target, t)) + " 首…");
            loadUntil(target).then(function (list) {
              if (!list) return;
              action(list, t, scope);
            });
          }
        });
      }
      function saveTracks() {
        withScope("收藏到曲库", function (list, t, scope) {
          App.saveOnlineTracks(list, title.value, { trackCount: t, partial: scope === "loaded" });
        });
      }
      function savePlaylist() {
        withScope("保存为我的歌单", function (list, t, scope) {
          App.saveOnlinePlaylist(list, title.value, { trackCount: t, partial: scope === "loaded" });
        }, {
          label: "只保存在线引用（不复制曲目）",
          pick: function () {
            App.saveOnlinePlaylist([], title.value, {
              ref: {
                kind: "playlist", source: sourceId, sourceName: sourceName,
                rawId: rawId, name: title.value, trackCount: total.value || tracks.value.length
              }
            });
          }
        });
      }
      function downloadAll() {
        withScope("下载整张", function (list) {
          App.downloadOnlineTracks(list, title.value);
        });
      }
      function onRootClick(e) {
        if (e.target.closest("[data-online-back]")) { App.onlineBack(); return; }
        if (e.target.closest("[data-online-retry]")) { error.value = ""; loadFirst(0); return; }
        if (e.target.closest("[data-online-load-more-btn]")) { fillBudget = 0; loadMore(); return; }
        if (e.target.closest("[data-online-detail-play]")) { App.playOnlineList(tracks.value, title.value); return; }
        if (e.target.closest("[data-online-detail-queue]")) { App.queueOnlineList(tracks.value); return; }
        if (e.target.closest("[data-online-follow]")) {
          var res = App.toggleOnlineFollow(followEntry());
          followed.value = res === "on";
          return;
        }
        if (e.target.closest("[data-online-detail-saveplaylist]")) { savePlaylist(); return; }
        if (e.target.closest("[data-online-detail-download]")) { downloadAll(); return; }
        if (e.target.closest("[data-online-detail-save]")) { saveTracks(); }
      }
      function onRowsClick(e) {
        var row = e.target.closest ? e.target.closest(".online-row") : null;
        if (!row) return;
        var t = tracks.value[Number(row.getAttribute("data-i"))];
        if (!t) return;
        var act = e.target.closest("[data-online-act]");
        if (act) {
          if (act.getAttribute("data-online-act") === "queue") { App.enqueueOnlineTrack(t); return; }
          var rect = act.getBoundingClientRect();
          App.openOnlineMenu(t, rect.left, rect.bottom + 4);
          return;
        }
        App.playOnlineTrack(t);
      }
      function onScroll() {
        fillBudget = 0;
        if (!footNearViewport() || loading.value || !hasMore.value) return;
        loadMore();
      }

      function loadFirst(attempt) {
        var p;
        try { p = App.onlineFetchPage(kind, id, 1); } catch (e) { p = Promise.reject(e); }
        p.then(function (res) {
          if (!mounted) return;
          info.value = (res && res.info) || {};
          page = Number(res && res.page) || 1;
          total.value = Number(res && res.total) || Number(info.value.trackCount) || 0;
          hasMore.value = !!(res && res.hasMore);
          loaded.value = true;
          appendTracks((res && res.tracks) || []);
          followed.value = isFollowing();
          App.setTitle(isPlaylist ? "在线歌单" : "在线");
          Vue.nextTick(function () { autoFill(); });
        }, function (e) {
          if (!mounted) return;
          var msg = (e && e.message) || String(e);
          if (attempt < 12 && /没启用|ENOENT|EUNSUPPORTED/.test(msg)) {
            setTimeout(function () { if (mounted) loadFirst(attempt + 1); }, 300);
            return;
          }
          error.value = msg;
        });
      }

      Vue.onMounted(function () { loadFirst(0); });
      Vue.onUnmounted(function () { mounted = false; });

      return {
        root: root,
        isPlaylist: isPlaylist,
        loaded: loaded,
        error: error,
        errorHtml: errorHtml,
        headerHtml: headerHtml,
        rowsHtml: rowsHtml,
        footHtml: footHtml,
        onRootClick: onRootClick,
        onRowsClick: onRowsClick,
        onScroll: onScroll
      };
    }
  };

  /** 下载管理（Phase 4 第三块）：队列镜像来自 useDownloadsStore；进度按 §6.6 不进 store，
   * 由本组件 400ms 轮询 XPlayerApp.dlProgressMap()（命令式页仍保留给 ?store=off）。 */
  var DownloadsView = {
    name: "DownloadsView",
    template: "#tpl-downloads-view",
    setup: function () {
      var dl = S.stores && S.stores.downloads;
      if (!dl) return {};
      var progress = Vue.shallowRef({});
      var timer = null;
      function refreshProgress() { progress.value = App.dlProgressMap(); }
      Vue.onMounted(function () { refreshProgress(); timer = setInterval(refreshProgress, 400); });
      Vue.onUnmounted(function () { if (timer) clearInterval(timer); });

      var items = Vue.computed(function () {
        var list = (dl.items || []).slice();
        return list.reverse();
      });
      var counts = Vue.computed(function () { return dl.counts || {}; });
      var paused = Vue.computed(function () { return !!dl.paused; });
      var subtitle = Vue.computed(function () {
        var c = counts.value;
        return (c.active || 0) + " 个进行中 · " + (c.done || 0) + " 个已完成 · " + (c.failed || 0) + " 个失败" +
          (c.canceled ? " · " + c.canceled + " 个已取消" : "") + (paused.value ? " · 队列已暂停" : "");
      });

      function btn(attr, id, text) {
        return '<button type="button" class="btn btn-sm" ' + attr + '="' + UI.escape(String(id)) + '">' + text + "</button>";
      }
      function rowHtml(it, pg) {
        var label = it.cancel ? "取消中"
          : it.status === "done" ? "已下载"
            : it.status === "failed" ? "失败"
              : it.status === "canceled" ? "已取消"
                : it.status === "downloading" ? ("下载中" + (pg && pg.pct ? " " + pg.pct + "%" : "")) : "排队中";
        var progText = "";
        if (it.status === "downloading" && pg) {
          progText = " · " + App.formatBytes(pg.bytes || 0) + (pg.total ? " / " + App.formatBytes(pg.total) : "") +
            (pg.pct ? " · " + pg.pct + "%" : "") + (pg.speed ? " · " + App.formatBytes(pg.speed) + "/s" : "");
        }
        var cls = it.status === "failed" ? " is-bad" : "";
        var err = it.error ? '<div class="settings-row-desc" style="color:var(--danger)">' + UI.escape(it.error) + "</div>" : "";
        var acts = "";
        if (it.status === "failed" || it.status === "canceled") acts += btn("data-dl-retry", it.id, "重试");
        if (it.status === "queued" || (it.status === "downloading" && !it.cancel)) acts += btn("data-dl-cancel", it.id, "取消");
        if (it.status === "done") acts += btn("data-dl-delete", it.id, "删除文件");
        else if (it.status !== "downloading") acts += btn("data-dl-remove", it.id, "移除记录");
        return '<div class="settings-row' + cls + '"><div class="settings-row-info">' +
          '<span class="settings-row-title">' + UI.escape(it.track.title || it.id) + "</span>" +
          '<span class="settings-row-desc">' + UI.escape(it.track.artist || "") +
          (it.track.album ? " · " + UI.escape(it.track.album) : "") +
          (it.track.quality ? " · " + UI.escape(it.track.quality) : "") +
          (it.size ? " · " + App.formatBytes(it.size) : "") + " · " + label + progText + "</span>" + err +
          '</div><div class="settings-actions">' + acts + "</div></div>";
      }
      var rowsHtml = Vue.computed(function () {
        var p = progress.value;
        var list = items.value;
        if (!list.length) {
          return '<div class="settings-row-desc">还没有下载记录。在线曲目点「入库（下载到本地）」或专辑页「下载整张」后，会出现在这里。</div>';
        }
        return list.map(function (it) { return rowHtml(it, p[it.id]); }).join("");
      });

      function onAction(e) {
        var btnEl = e.target.closest ? e.target.closest("button") : null;
        if (!btnEl) return;
        if (btnEl.hasAttribute("data-dl-pause")) { dl.togglePause(); return; }
        if (btnEl.hasAttribute("data-dl-retry-all")) { dl.retryFailed(); return; }
        if (btnEl.hasAttribute("data-dl-export")) { dl.exportRecords(); return; }
        if (btnEl.hasAttribute("data-dl-clear")) { dl.clearDone(); return; }
        var id = btnEl.getAttribute("data-dl-retry");
        if (id) { dl.retry(id); return; }
        id = btnEl.getAttribute("data-dl-cancel");
        if (id) { dl.cancel(id); return; }
        id = btnEl.getAttribute("data-dl-delete");
        if (id) { dl.deleteFile(id); return; }
        id = btnEl.getAttribute("data-dl-remove");
        if (id) { dl.remove(id); }
      }

      return {
        counts: counts,
        paused: paused,
        items: items,
        subtitle: subtitle,
        rowsHtml: rowsHtml,
        onAction: onAction
      };
    }
  };

  /** 现在播放（Phase 4 第四块）：封面/信息/操作 + 歌词。20Hz 进度不进 store（§6.6），
   * 组件内 50ms ticker 调 XPlayerApp.lyricTickNow() 就地刷歌词（与命令式共用同一份 DOM 更新逻辑）。 */
  var NowView = {
    name: "NowView",
    template: "#tpl-now-view",
    setup: function () {
      var st = S.stores.player;
      var ticker = null;
      var track = Vue.computed(function () { return st.currentTrack; });
      var lyric = Vue.computed(function () { return App.lyricOf(track.value); });
      var isPlaying = Vue.computed(function () { return st.isPlaying; });
      var title = Vue.computed(function () { return track.value ? track.value.title : "未在播放"; });
      var coverHtml = Vue.computed(function () {
        var t = track.value;
        return t
          ? UI.cover({ key: t.coverId || t.album, label: t.album, hasArt: !!t.coverId, url: t.coverUrl || "" })
          : UI.cover({ key: "empty", label: "♪" });
      });
      var subHtml = Vue.computed(function () {
        var t = track.value;
        if (!t) return '<span class="now-sub">从曲库挑一首歌开始吧</span>';
        return '<span class="now-sub">' + UI.escape(t.artist) +
          "<span>·</span>" +
          '<a class="tr-link js-album-link" data-album="' + UI.escape(t.albumId) + '">' + UI.escape(t.album) + "</a>" +
          "<span>·</span><span>" + UI.escape(t.format || "") + "</span></span>" + App.sourceBadgeHtml(t);
      });
      var toggleHtml = Vue.computed(function () {
        return UI.icon(isPlaying.value ? "pause" : "play", 16) + (isPlaying.value ? "暂停" : "播放");
      });
      var lyricHtml = Vue.computed(function () {
        var ly = lyric.value;
        if (!ly) return '<div class="lyric-placeholder">' + UI.icon("lyrics", 36) + "<p>暂无歌曲</p></div>";
        if (!ly.lines || !ly.lines.length) {
          return '<div class="lyric-placeholder">' + UI.icon("music", 36) + "<p>纯音乐，请欣赏</p></div>";
        }
        return ly.lines.map(function (line, i) {
          var inner;
          if (ly.hasWordLevel && line.words && line.words.length) {
            inner = line.words.map(function (w) {
              return '<span class="lrc-word" data-wt="' + w.t + '" data-wd="' + w.d + '" style="--wp:0%">' +
                UI.escape(w.w) + "</span>";
            }).join("");
          } else {
            inner = '<span class="lrc-line-sweep" style="--lp:0%">' + UI.escape(line.text) + "</span>";
          }
          return '<div class="lyric-line" data-index="' + i + '" data-t="' + line.t + '">' + inner +
            (line.tr ? '<span class="lyric-tr">' + UI.escape(line.tr) + "</span>" : "") + "</div>";
        }).join("");
      });
      function onClick(e) {
        var line = e.target.closest ? e.target.closest(".lyric-line") : null;
        if (line && line.dataset.t != null) { st.seek(Number(line.dataset.t)); return; }
        if (e.target.closest(".js-now-toggle")) { st.toggle(); return; }
        if (e.target.closest(".js-now-enqueue")) {
          if (st.trackId) {
            st.appendQueue([st.trackId]);
            App.notify("已加入队列", { type: "success" });
          }
          return;
        }
        if (e.target.closest(".js-overlay-toggle")) { App.toggleMiniOverlay(); }
      }
      function tick() { App.lyricTickNow(); }
      Vue.onMounted(function () { ticker = setInterval(tick, 50); Vue.nextTick(tick); });
      Vue.onUnmounted(function () { if (ticker) clearInterval(ticker); });
      return {
        title: title,
        coverHtml: coverHtml,
        subHtml: subHtml,
        toggleHtml: toggleHtml,
        lyricHtml: lyricHtml,
        plusIcon: UI.icon("plus", 16),
        overlayIcon: UI.icon("lyrics", 16),
        onClick: onClick
      };
    }
  };

  /** 搜索页（Phase 4 第五块）：Vue 接管路由、DOM 与滚动；结果 HTML 与交互仍由 app.js 的
   * searchPageOf/bindSearchDom 统一生成/绑定（虚拟列表、在线分组、卡片、分组动作共用同一份）。 */
  var SearchView = {
    name: "SearchView",
    template: "#tpl-search-view",
    setup: function () {
      var lib = S.stores && S.stores.library;
      var root = Vue.ref(null);
      var sortVersion = Vue.ref(0);
      var query = Vue.computed(function () { return (route.params && route.params.q) || ""; });
      var type = Vue.computed(function () { return (route.params && route.params.type) || ""; });
      var page = Vue.computed(function () {
        if (lib) lib.version;
        sortVersion.value;
        return App.searchPage(query.value, type.value);
      });
      var html = Vue.computed(function () { return page.value.html; });
      var testid = Vue.computed(function () { return type.value ? "search-all" : "search-view"; });
      var savedTop = 0;
      var savedListTop = 0;
      function bind(keepListScroll) {
        if (!root.value || !page.value) return;
        App.bindSearchDom(root.value, page.value, query.value, { keepListScroll: !!keepListScroll });
        if (page.value.title) App.setTitle(page.value.title);
      }
      function onRerender() { sortVersion.value += 1; }
      Vue.onMounted(function () {
        App.syncSearchInput(query.value);
        bind(false);
        window.addEventListener("xplayer:search-rerender", onRerender);
      });
      Vue.onBeforeUpdate(function () {
        if (!root.value) return;
        savedTop = root.value.scrollTop;
        var l = root.value.querySelector("#search-tracks");
        savedListTop = l ? l.scrollTop : 0;
      });
      Vue.onUpdated(function () {
        bind(true);
        if (!root.value) return;
        root.value.scrollTop = savedTop;
        var l = root.value.querySelector("#search-tracks");
        if (l && savedListTop) l.scrollTop = savedListTop;
      });
      Vue.onUnmounted(function () { window.removeEventListener("xplayer:search-rerender", onRerender); });
      return { root: root, html: html, query: query, testid: testid };
    }
  };

  /** 设置页（Phase 4 第六块）：Vue 接管路由/DOM/滚动；HTML 与交互复用
   * settingsPageHtml/bindSettingsDom（命令式兜底同一份）。 */
  var SettingsView = {
    name: "SettingsView",
    template: "#tpl-settings-view",
    setup: function () {
      var prefs = S.stores && S.stores.preferences;
      var lib = S.stores && S.stores.library;
      var root = Vue.ref(null);
      var rerender = Vue.ref(0);
      var savedTop = 0;
      var html = Vue.computed(function () {
        if (lib) lib.version;
        if (prefs) prefs.version;
        rerender.value;
        return App.settingsPage();
      });
      function bind() { if (root.value) App.bindSettingsDom(root.value); }
      function onRerender() { rerender.value += 1; }
      Vue.onMounted(function () {
        bind();
        window.addEventListener("xplayer:settings-rerender", onRerender);
      });
      Vue.onBeforeUpdate(function () { if (root.value) savedTop = root.value.scrollTop; });
      Vue.onUpdated(function () {
        bind();
        if (root.value) root.value.scrollTop = savedTop;
      });
      Vue.onUnmounted(function () { window.removeEventListener("xplayer:settings-rerender", onRerender); });
      return { root: root, html: html };
    }
  };

  /** 曲库列表页（Phase 4 第七块）：专辑/艺术家/歌单三个列表；HTML 与卡片绑定复用
   * gridPageOf/bindGridPage（命令式兜底同一份）。 */
  var GridView = {
    name: "GridView",
    template: "#tpl-grid-view",
    props: { kind: { type: String, default: "albums" } },
    setup: function (props) {
      var lib = S.stores && S.stores.library;
      var root = Vue.ref(null);
      var html = Vue.computed(function () {
        if (lib) lib.version;
        return App.gridPage(props.kind);
      });
      function bind() { if (root.value) App.bindGridPage(root.value, props.kind); }
      Vue.onMounted(bind);
      Vue.onUpdated(bind);
      return { root: root, html: html };
    }
  };

  /** 专辑/艺术家详情（Phase 4 第八块）：HTML 用 detailPage(kind,id)，列表与动作复用
   * bindDetailList + XPlayerApp 的动作；根节点只绑一次委托，页面数据挂在根上。 */
  var DetailView = {
    name: "DetailView",
    template: "#tpl-detail-view",
    props: { kind: { type: String, default: "album" } },
    setup: function (props) {
      var lib = S.stores && S.stores.library;
      var root = Vue.ref(null);
      var page = Vue.computed(function () {
        if (lib) lib.version;
        return App.detailPage(props.kind, (route.params && route.params.id) || "");
      });
      var html = Vue.computed(function () { return page.value.html; });
      function bind() {
        if (!root.value) return;
        root.value.__xDetailPage = page.value;
        if (page.value.title) App.setTitle(page.value.title);
        App.bindDetailList(root.value, props.kind, page.value);
        if (root.value.__xDetailBound) return;
        root.value.__xDetailBound = true;
        root.value.addEventListener("click", function (e) {
          var pg = root.value.__xDetailPage;
          if (!pg || !pg.found) return;
          var d = pg.data;
          if (props.kind === "album") {
            if (e.target.closest(".js-album-play")) { App.playAlbum(d.album.id); return; }
            if (e.target.closest(".js-album-enqueue")) {
              var n = global.XPlayerPlayer.appendQueue(d.tracks.map(function (t) { return t.id; }));
              App.notify("已加入 " + n + " 首到队列", { type: "success" });
              return;
            }
            if (e.target.closest(".js-album-download")) { App.downloadOnlineTracks(d.downloadTracks, d.album.title); return; }
            if (e.target.closest(".js-album-redownload")) { App.redownloadAlbumOnline(d.album); return; }
            if (e.target.closest(".js-album-remove")) App.removeAlbumFromLibrary(d.album);
            return;
          }
          if (e.target.closest(".js-artist-play")) App.playArtist(d.artist.id);
        });
      }
      Vue.onMounted(bind);
      Vue.onUpdated(bind);
      return { root: root, html: html };
    }
  };

  /** 歌单详情（Phase 4 第九块）：静态歌单与在线引用共用；列表/动作复用
   * playlistDetailPage/bindPlaylistDetail（根节点只绑一次委托）。 */
  var PlaylistView = {
    name: "PlaylistView",
    template: "#tpl-playlist-view",
    setup: function () {
      var lib = S.stores && S.stores.library;
      var root = Vue.ref(null);
      var page = Vue.computed(function () {
        if (lib) lib.version;
        return App.playlistDetailPage((route.params && route.params.id) || "");
      });
      var html = Vue.computed(function () { return page.value.html; });
      var testid = Vue.computed(function () { return page.value.ref ? "ref-playlist" : "playlist-view-vue"; });
      function bind() {
        if (!root.value) return;
        if (page.value.title) App.setTitle(page.value.title);
        App.bindPlaylistDetail(root.value, page.value);
      }
      Vue.onMounted(bind);
      Vue.onUpdated(bind);
      return { root: root, html: html, testid: testid };
    }
  };

  /** 音源页（Phase 4 第十块）：壳归 Vue，内容仍由 renderPluginsCard 画笔填充（与命令式共用）。 */
  var SourcesView = {
    name: "SourcesView",
    template: "#tpl-sources-view",
    setup: function () {
      Vue.onMounted(function () { App.paintSources(); });
      return {};
    }
  };

  /** 欢迎向导（Phase 4 第十一块）：壳归 Vue，步骤内容由 paintWizard 填充。 */
  var WelcomeView = {
    name: "WelcomeView",
    template: "#tpl-welcome-view",
    setup: function () {
      Vue.onMounted(function () { App.paintWizard(); });
      return {};
    }
  };

  /** 迷你视图 · 队列列表（Phase 5 第一块）：读 usePlayerStore，动作透传引擎；
   * mini.js 检测到本组件挂载后不再自己画列表（?store=off 仍用命令式）。 */
  var MiniQueue = {
    name: "MiniQueue",
    template: "#tpl-mini-queue",
    setup: function () {
      var st = S.stores && S.stores.player;
      var bodyEl = document.getElementById("mlist-body");
      var countEl = document.getElementById("mlist-count");
      var tracks = Vue.computed(function () {
        var q = (st && st.queue) || [];
        return q.slice(0, 200).map(function (id) { return global.XPlayerRepo.getTrack(id); }).filter(Boolean);
      });
      var queueIds = Vue.computed(function () { return ((st && st.queue) || []).slice(); });
      var index = Vue.computed(function () { return (st && st.queueIndex) || 0; });
      Vue.watchEffect(function () {
        if (countEl) countEl.textContent = queueIds.value.length ? queueIds.value.length + " 首" : "空";
      });
      Vue.watch(index, function () {
        Vue.nextTick(function () {
          if (!bodyEl) return;
          var cur = bodyEl.querySelector(".mlist-row.is-current");
          if (cur && cur.scrollIntoView) cur.scrollIntoView({ block: "nearest" });
        });
      });
      function fmtTime(ms) {
        var s = Math.round((Number(ms) || 0) / 1000);
        var m = Math.floor(s / 60);
        s = s % 60;
        return m + ":" + (s < 10 ? "0" : "") + s;
      }
      function play(i) {
        var t = tracks.value[i];
        if (!t) return;
        global.XPlayerPlayer.playTrack(t.id, queueIds.value);
      }
      function move(i, to) {
        if (to < 0 || to >= queueIds.value.length) return;
        global.XPlayerPlayer.moveQueueItem(i, to);
      }
      function remove(i) { global.XPlayerPlayer.removeQueueItem(i); }
      return {
        tracks: tracks, index: index, queueIds: queueIds,
        emptyHtml: UI.emptyState({ icon: "queue", title: "队列是空的", desc: "从曲库挑一首开始", compact: true }),
        fmtTime: fmtTime, play: play, move: move, remove: remove
      };
    }
  };

  /** 迷你视图 · 曲目/进度/控制（Phase 5 第二块）：接管 #mp-controls 整块，
   * 20Hz 进度用本地 50ms ticker（与 mini.js 的画笔同频），动作透传引擎；
   * mini.js 检测到 __XPLAYER_MINI_CONTROLS__ 后不再更新这块（?store=off 仍走命令式）。 */
  var MiniControls = {
    name: "MiniControls",
    template: "#tpl-mini-controls",
    setup: function () {
      var st = S.stores && S.stores.player;
      var player = global.XPlayerPlayer;
      var pos = Vue.ref(0);
      var dragging = Vue.ref(false);
      var dragRatio = Vue.ref(0);
      var volDrag = Vue.ref(null);
      var timer = null;
      var ICONS = {
        play: '<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><polygon points="7 4.5 19.5 12 7 19.5"></polygon></svg>',
        pause: '<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><rect x="6.5" y="5" width="3.6" height="14" rx="1"></rect><rect x="13.9" y="5" width="3.6" height="14" rx="1"></rect></svg>',
        repeat: '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M17 2l4 4-4 4"></path><path d="M3 11V9a4 4 0 0 1 4-4h14"></path><path d="M7 22l-4-4 4-4"></path><path d="M21 13v2a4 4 0 0 1-4 4H3"></path></svg>',
        repeatOne: '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M17 2l4 4-4 4"></path><path d="M3 11V9a4 4 0 0 1 4-4h14"></path><path d="M7 22l-4-4 4-4"></path><path d="M21 13v2a4 4 0 0 1-4 4H3"></path><text x="12" y="15.4" font-size="9" fill="currentColor" stroke="none" text-anchor="middle" font-weight="700">1</text></svg>',
        volume: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><polygon points="4 9 8 9 13 5 13 19 8 15 4 15 4 9" fill="currentColor" stroke="none"></polygon><path d="M16.5 9.2a4 4 0 0 1 0 5.6"></path></svg>',
        mute: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><polygon points="4 9 8 9 13 5 13 19 8 15 4 15 4 9" fill="currentColor" stroke="none"></polygon><line x1="16" y1="9.5" x2="21" y2="14.5"></line><line x1="21" y1="9.5" x2="16" y2="14.5"></line></svg>'
      };
      var track = Vue.computed(function () { return st.currentTrack; });
      var dur = Vue.computed(function () { return st.durationMs || (track.value && track.value.durationMs) || 0; });
      var pct = Vue.computed(function () {
        return dur.value > 0 ? Math.min(pos.value, dur.value) / dur.value * 100 : 0;
      });
      var displayPos = Vue.computed(function () {
        return dragging.value ? dragRatio.value * dur.value : Math.min(pos.value, dur.value || pos.value);
      });
      var seekPct = Vue.computed(function () { return dragging.value ? dragRatio.value * 100 : pct.value; });
      var volume = Vue.computed(function () { return st.volume; });
      var volPct = Vue.computed(function () {
        return volDrag.value != null ? volDrag.value * 100 : volume.value * 100;
      });
      var playing = Vue.computed(function () { return st.status === "playing"; });
      var shuffle = Vue.computed(function () { return !!st.shuffle; });
      var repeat = Vue.computed(function () { return st.repeat || "all"; });
      var coverStyle = Vue.computed(function () {
        if (!track.value) return "var(--cover-empty-bg)";
        var idx = global.XPlayerRepo.hashColorIndex(track.value.album || track.value.title);
        return "var(--cover-grad-" + idx + ")";
      });
      var coverChar = Vue.computed(function () {
        return track.value ? String(track.value.album || track.value.title).slice(0, 1) : "♪";
      });
      var playIcon = Vue.computed(function () { return playing.value ? ICONS.pause : ICONS.play; });
      var repeatIcon = Vue.computed(function () { return repeat.value === "one" ? ICONS.repeatOne : ICONS.repeat; });
      var muteIcon = Vue.computed(function () { return volume.value === 0 ? ICONS.mute : ICONS.volume; });
      var repeatLabel = Vue.computed(function () {
        return "循环模式：" + (repeat.value === "one" ? "单曲" : repeat.value === "all" ? "列表" : "关闭");
      });

      function tick() { pos.value = Number(player.getState().positionMs) || 0; }
      Vue.onMounted(function () { tick(); timer = setInterval(tick, 50); });
      Vue.onUnmounted(function () { if (timer) clearInterval(timer); });

      function ratioFrom(e, el) {
        var rect = el.getBoundingClientRect();
        var x = (e.touches ? e.touches[0].clientX : e.clientX) - rect.left;
        return Math.max(0, Math.min(1, x / Math.max(1, rect.width)));
      }
      function seekDown(e) {
        dragging.value = true;
        dragRatio.value = ratioFrom(e, e.currentTarget);
        try { if (e.currentTarget.setPointerCapture) e.currentTarget.setPointerCapture(e.pointerId); } catch (err) { /* 合成事件忽略 */ }
      }
      function seekMove(e) {
        if (!dragging.value) return;
        dragRatio.value = ratioFrom(e, e.currentTarget);
      }
      function seekUp(e) {
        if (!dragging.value) return;
        dragging.value = false;
        var r = ratioFrom(e, e.currentTarget);
        if (dur.value > 0) player.seek(r * dur.value);
      }
      function seekKey(e) {
        var step = e.shiftKey ? 0.1 : 0.02;
        var cur = dur.value > 0 ? Math.min(pos.value, dur.value) / dur.value : 0;
        if (e.key === "ArrowRight" || e.key === "ArrowUp") {
          e.preventDefault();
          if (dur.value > 0) player.seek(Math.min(1, cur + step) * dur.value);
        } else if (e.key === "ArrowLeft" || e.key === "ArrowDown") {
          e.preventDefault();
          if (dur.value > 0) player.seek(Math.max(0, cur - step) * dur.value);
        }
      }
      function volDown(e) {
        volDrag.value = ratioFrom(e, e.currentTarget);
        try { if (e.currentTarget.setPointerCapture) e.currentTarget.setPointerCapture(e.pointerId); } catch (err) { /* 合成事件忽略 */ }
        player.setVolume(volDrag.value);
      }
      function volMove(e) {
        if (volDrag.value == null) return;
        volDrag.value = ratioFrom(e, e.currentTarget);
        player.setVolume(volDrag.value);
      }
      function volUp(e) {
        if (volDrag.value == null) return;
        volDrag.value = null;
        player.setVolume(ratioFrom(e, e.currentTarget));
      }
      function volKey(e) {
        var step = e.shiftKey ? 0.1 : 0.02;
        if (e.key === "ArrowRight" || e.key === "ArrowUp") {
          e.preventDefault();
          player.setVolume(Math.min(1, volume.value + step));
        } else if (e.key === "ArrowLeft" || e.key === "ArrowDown") {
          e.preventDefault();
          player.setVolume(Math.max(0, volume.value - step));
        }
      }
      function fmt(ms) {
        var s = Math.round((Number(ms) || 0) / 1000);
        var m = Math.floor(s / 60);
        s = s % 60;
        return m + ":" + (s < 10 ? "0" : "") + s;
      }
      function toggleList() {
        if (global.XPlayerMiniView && global.XPlayerMiniView.toggleList) global.XPlayerMiniView.toggleList();
      }
      function openLyrics() {
        if (global.XPlayerMiniView && global.XPlayerMiniView.openLyricsWindow) global.XPlayerMiniView.openLyricsWindow();
      }
      return {
        track: track, dur: dur, pct: pct, displayPos: displayPos, seekPct: seekPct,
        volume: volume, volPct: volPct, playing: playing, shuffle: shuffle, repeat: repeat,
        coverStyle: coverStyle, coverChar: coverChar, playIcon: playIcon, repeatIcon: repeatIcon,
        muteIcon: muteIcon, repeatLabel: repeatLabel, fmt: fmt,
        toggle: function () { st.toggle(); },
        prev: function () { st.prev(); },
        next: function () { st.next(false); },
        toggleShuffle: function () { st.toggleShuffle(); },
        cycleRepeat: function () { st.cycleRepeat(); },
        mute: function () { st.toggleMute(); },
        toggleList: toggleList, openLyrics: openLyrics,
        seekDown: seekDown, seekMove: seekMove, seekUp: seekUp, seekKey: seekKey,
        volDown: volDown, volMove: volMove, volUp: volUp, volKey: volKey
      };
    }
  };

  /** 迷你视图 · 歌词面板（Phase 5 第三块）：接管 #stage-lyric；
   * 歌词数据与 mini.js 同源（repo.getLyric），当前行跟随播放进度，点行 seek；
   * 无歌词时降级成专辑 + 歌手 + 下一首。 */
  var MiniLyric = {
    name: "MiniLyric",
    template: "#tpl-mini-lyric",
    setup: function () {
      var st = S.stores && S.stores.player;
      var repo = global.XPlayerRepo;
      var host = document.getElementById("stage-lyric");
      var trackEl = Vue.ref(null);
      var pos = Vue.ref(0);
      var transform = Vue.ref("");
      var timer = null;
      var track = Vue.computed(function () { return st.currentTrack; });
      var lyric = Vue.computed(function () {
        var t = track.value;
        return t && repo && typeof repo.getLyric === "function" ? repo.getLyric(t.id) : null;
      });
      var lines = Vue.computed(function () {
        var raw = (lyric.value && lyric.value.lines) || [];
        return raw.filter(function (l) { return l && l.text; });
      });
      var synced = Vue.computed(function () { return !!(lyric.value && lyric.value.synced); });
      var activeIdx = Vue.computed(function () {
        if (!synced.value || !lines.value.length) return -1;
        var p = pos.value;
        for (var i = lines.value.length - 1; i >= 0; i--) {
          if (p >= (Number(lines.value[i].t) || 0)) return i;
        }
        return -1;
      });
      var emptyTitle = Vue.computed(function () {
        return track.value ? (track.value.album || track.value.title) : "还没有正在播放的歌曲";
      });
      var emptySub = Vue.computed(function () {
        return track.value ? (track.value.artist || "") : "点播放键开始 · 或选择音乐文件夹";
      });
      var emptyNext = Vue.computed(function () {
        var q = (st && st.queue) || [];
        if (!q.length) return "";
        var i = (st.queueIndex || 0) + 1;
        if (i >= q.length) {
          if ((st.repeat || "all") !== "all" || q.length < 2) return "";
          i = 0;
        }
        var nt = global.XPlayerRepo.getTrack(q[i]);
        return nt ? "下一首 · " + nt.title + " — " + nt.artist : "";
      });
      function tick() { pos.value = Number(global.XPlayerPlayer.getState().positionMs) || 0; }
      function applyTransform() {
        if (!host || !trackEl.value || !lines.value.length) { transform.value = ""; return; }
        var lh = parseFloat(getComputedStyle(host).getPropertyValue("--mini-lyric-lh")) || 24;
        var viewH = host.clientHeight || lh * 3;
        var anchor = activeIdx.value < 0 ? 0 : activeIdx.value;
        transform.value = "translateY(" + ((viewH - lh) / 2 - anchor * lh) + "px)";
      }
      Vue.watch([lines, activeIdx], function () { Vue.nextTick(applyTransform); }, { immediate: true });
      Vue.watchEffect(function () {
        if (host) host.classList.toggle("is-empty", !lines.value.length);
      });
      Vue.onMounted(function () {
        tick();
        timer = setInterval(function () { tick(); applyTransform(); }, 100);
        window.addEventListener("resize", applyTransform);
      });
      Vue.onUnmounted(function () {
        if (timer) clearInterval(timer);
        window.removeEventListener("resize", applyTransform);
      });
      function seekLine(i) {
        if (!synced.value) return;
        var l = lines.value[i];
        if (!l) return;
        global.XPlayerPlayer.seek(Number(l.t) || 0);
      }
      return {
        lines: lines, synced: synced, activeIdx: activeIdx, transform: transform,
        emptyTitle: emptyTitle, emptySub: emptySub, emptyNext: emptyNext,
        trackEl: trackEl, seekLine: seekLine
      };
    }
  };

  /** 迷你视图 · 标题栏（Phase 5 第四块）：接管 #mbar 的子元素（header 本身保留，拖拽仍由 mini.js 绑在 header 上）。 */
  var MiniBar = {
    name: "MiniBar",
    template: "#tpl-mini-bar",
    setup: function () {
      var st = S.stores && S.stores.player;
      var nowText = Vue.computed(function () {
        var t = st.currentTrack;
        return t ? t.title + " — " + t.artist : "";
      });
      var vizWave = Vue.computed(function () {
        var p = global.__XPLAYER_MINI_PREFS__ || {};
        return p.viz === "wave";
      });
      var pin = Vue.computed(function () {
        var p = global.__XPLAYER_MINI_PREFS__ || {};
        return !!p.pin;
      });
      function call(name) {
        var V = global.XPlayerMiniView;
        if (V && typeof V[name] === "function") V[name]();
      }
      return {
        nowText: nowText, vizWave: vizWave, pin: pin,
        toggleViz: function () { call("toggleViz"); },
        toggleTheme: function () {
          if (global.XPlayerPrefs) {
            global.XPlayerPrefs.setTheme(global.XPlayerPrefs.get().theme === "dark" ? "light" : "dark");
          }
        },
        cycleSkin: function () { call("cycleSkin"); },
        togglePin: function () { call("togglePin"); },
        openSettings: function () { call("openSettings"); },
        openFull: function () { call("openFullUi"); },
        minimize: function () { call("minimizeWindow"); },
        closeWin: function () { call("closeWindow"); }
      };
    }
  };

  /** 迷你视图 · 档位台（Phase 5 第五块，仅 XShell 调试台可见）：接管 #harness。 */
  var MiniHarness = {
    name: "MiniHarness",
    template: "#tpl-mini-harness",
    setup: function () {
      var MODES = [
        { id: "bar", label: "迷你播放条" },
        { id: "player", label: "小播放器" },
        { id: "player-list", label: "小播放器 + 列表" }
      ];
      var THEMES = [{ id: "dark", label: "暗色" }, { id: "light", label: "白天" }];
      var SKINS = [
        { id: "amber", label: "琥珀", color: "#FF7A45" },
        { id: "jade", label: "青翠", color: "#2FB98A" },
        { id: "azure", label: "湛蓝", color: "#3E8EF7" },
        { id: "violet", label: "紫罗兰", color: "#9B6BFF" },
        { id: "crimson", label: "绯红", color: "#F2555A" }
      ];
      function prefs() { return global.__XPLAYER_MINI_PREFS__ || {}; }
      var mode = Vue.computed(function () { return prefs().mode || "player"; });
      var theme = Vue.computed(function () { return prefs().theme || "dark"; });
      var skin = Vue.computed(function () { return prefs().skin || "amber"; });
      function call(name, arg) {
        var V = global.XPlayerMiniView;
        if (V && typeof V[name] === "function") V[name](arg);
      }
      return {
        modes: MODES, themes: THEMES, skins: SKINS,
        mode: mode, theme: theme, skin: skin,
        setMode: function (id) { call("setMode", id); },
        setTheme: function (id) { call("setTheme", id); },
        setSkin: function (id) { call("setSkin", id); },
        openFull: function () { call("openFullUi"); },
        openLyrics: function () { call("openLyricsWindow"); },
        chooseLibrary: function () { call("chooseLibrary"); }
      };
    }
  };

  var app = Vue.createApp({
    components: {
      SongsView: SongsView, OnlineView: OnlineView, OnlineDetailView: OnlineDetailView,
      DownloadsView: DownloadsView, NowView: NowView, SearchView: SearchView, SettingsView: SettingsView,
      GridView: GridView, DetailView: DetailView, PlaylistView: PlaylistView,
      SourcesView: SourcesView, WelcomeView: WelcomeView
    },
    setup: function () { return { route: route }; },
    template: '<songs-view v-if="route.name === \'songs\'"></songs-view>' +
      '<online-view v-if="route.name === \'online\' && !(route.params && route.params.kind && route.params.id)"></online-view>' +
      '<online-detail-view v-if="route.name === \'online\' && route.params && route.params.kind && route.params.id"' +
      ' :key="route.params.kind + \'|\' + route.params.id" :kind="route.params.kind" :id="route.params.id"></online-detail-view>' +
      '<downloads-view v-if="route.name === \'downloads\'"></downloads-view>' +
      '<now-view v-if="route.name === \'now\'"></now-view>' +
      '<search-view v-if="route.name === \'search\'" :key="(route.params.q || \'\') + \'|\' + (route.params.type || \'\')"></search-view>' +
      '<settings-view v-if="route.name === \'settings\'"></settings-view>' +
      '<grid-view v-if="route.name === \'albums\'" kind="albums"></grid-view>' +
      '<grid-view v-if="route.name === \'artists\'" kind="artists"></grid-view>' +
      '<grid-view v-if="route.name === \'playlists\'" kind="playlists"></grid-view>' +
      '<detail-view v-if="route.name === \'album\'" kind="album"></detail-view>' +
      '<detail-view v-if="route.name === \'artist\'" kind="artist"></detail-view>' +
      '<playlist-view v-if="route.name === \'playlist\'"></playlist-view>' +
      '<sources-view v-if="route.name === \'sources\'"></sources-view>' +
      '<welcome-view v-if="route.name === \'welcome\'"></welcome-view>'
  });
  app.use(S.pinia);
  app.mount(hostVue);

  /* Phase 5：迷你视图的队列列表（第二个 app，读同一个 Pinia；?store=off 时这里不会执行） */
  try {
    var miniQueueHost = document.getElementById("mlist-body");
    if (miniQueueHost) {
      var miniApp = Vue.createApp({ components: { MiniQueue: MiniQueue }, template: "<mini-queue></mini-queue>" });
      miniApp.use(S.pinia);
      miniApp.mount(miniQueueHost);
      global.__XPLAYER_MINI_QUEUE__ = miniApp;
    }
  } catch (e) { /* 迷你视图不可用时忽略 */ }

  /* Phase 5：迷你视图的曲目/进度/控制区，由 mini.js 在 init 末尾调用挂载
   * （必须先让 mini.js 抓到旧节点，再替换成 Vue 的 DOM，避免它的初始化找不到元素） */
  global.__XPLAYER_MINI_CONTROLS_MOUNT__ = function () {
    if (global.__XPLAYER_MINI_CONTROLS__) return;
    var host = document.getElementById("mp-controls");
    if (!host) return;
    try {
      var miniControlsApp = Vue.createApp({
        components: { MiniControls: MiniControls },
        template: "<mini-controls></mini-controls>"
      });
      miniControlsApp.use(S.pinia);
      miniControlsApp.mount(host);
      global.__XPLAYER_MINI_CONTROLS__ = miniControlsApp;
    } catch (e) { /* 忽略 */ }
  };

  /* Phase 5：迷你视图的歌词面板（同样在 mini.js init 末尾挂载） */
  global.__XPLAYER_MINI_LYRIC_MOUNT__ = function () {
    if (global.__XPLAYER_MINI_LYRIC__) return;
    var host = document.getElementById("stage-lyric");
    if (!host) return;
    try {
      var miniLyricApp = Vue.createApp({
        components: { MiniLyric: MiniLyric },
        template: "<mini-lyric></mini-lyric>"
      });
      miniLyricApp.use(S.pinia);
      miniLyricApp.mount(host);
      global.__XPLAYER_MINI_LYRIC__ = miniLyricApp;
    } catch (e) { /* 忽略 */ }
  };

  /* Phase 5：迷你视图的标题栏（header 保留，拖拽仍由 mini.js 绑定） */
  global.__XPLAYER_MINI_BAR_MOUNT__ = function () {
    if (global.__XPLAYER_MINI_BAR__) return;
    var host = document.getElementById("mbar");
    if (!host) return;
    try {
      var miniBarApp = Vue.createApp({
        components: { MiniBar: MiniBar },
        template: "<mini-bar></mini-bar>"
      });
      miniBarApp.use(S.pinia);
      miniBarApp.mount(host);
      global.__XPLAYER_MINI_BAR__ = miniBarApp;
    } catch (e) { /* 忽略 */ }
  };

  /* Phase 5：迷你视图的档位台（XShell 调试台） */
  global.__XPLAYER_MINI_HARNESS_MOUNT__ = function () {
    if (global.__XPLAYER_MINI_HARNESS__) return;
    var host = document.getElementById("harness");
    if (!host) return;
    try {
      var miniHarnessApp = Vue.createApp({
        components: { MiniHarness: MiniHarness },
        template: "<mini-harness></mini-harness>"
      });
      miniHarnessApp.use(S.pinia);
      miniHarnessApp.mount(host);
      global.__XPLAYER_MINI_HARNESS__ = miniHarnessApp;
    } catch (e) { /* 忽略 */ }
  };

  function show(r) {
    hostVue.hidden = false;
    hostImp.hidden = true;
    route.name = r.name;
    route.params = r.params || {};
  }
  function hide() {
    hostVue.hidden = true;
    hostImp.hidden = false;
  }

  global.__XPLAYER_VUE__ = {
    owns: ownsRoute,
    show: show,
    hide: hide,
    app: app
  };

  /* boot 时 app.js 先跑（那时本文件还没加载）→ 启动视图归 Vue 的话，这里补一次切位。
   * 必须把参数一起带回（否则直接打开 #/online?kind=…&id=… 会被当成浏览页）。 */
  try {
    var raw = String(global.location.hash || "#/songs").replace(/^#\/?/, "");
    var qIdx = raw.indexOf("?");
    var pathPart = qIdx === -1 ? raw : raw.slice(0, qIdx);
    var queryPart = qIdx === -1 ? "" : raw.slice(qIdx + 1);
    var segs = pathPart.split("/").filter(Boolean);
    var name = segs[0] || "songs";
    var params = {};
    if (segs[1]) params.id = decodeURIComponent(segs[1]);
    queryPart.split("&").forEach(function (kv) {
      if (!kv) return;
      var p = kv.split("=");
      params[decodeURIComponent(p[0])] = decodeURIComponent(p[1] || "");
    });
    /* 在线详情走 query 形态（#/online?kind=…&id=…）：原样带回 query，别改写成路径形态；
     * 只有路径形态（#/online/<id>）才把 id/kind 交给 navigate。 */
    var bootParams = {};
    if (name === "online" && queryPart) bootParams.query = queryPart;
    else if (params.id) {
      bootParams.id = params.id;
      if (params.kind) bootParams.kind = params.kind;
    }
    if (!App.isMiniView() && ownsRoute({ name: name, params: params })) App.go(name, bootParams);
  } catch (e) { /* 忽略 */ }
})(window);
