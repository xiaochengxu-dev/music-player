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

  var OWNS = { songs: true };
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

  var app = Vue.createApp({
    components: { SongsView: SongsView },
    setup: function () { return { route: route }; },
    template: '<songs-view v-if="route.name === \'songs\'"></songs-view>'
  });
  app.use(S.pinia);
  app.mount(hostVue);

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
    owns: function (name) { return !!OWNS[name]; },
    show: show,
    hide: hide,
    app: app
  };

  /* boot 时 app.js 先跑（那时本文件还没加载）→ 启动视图是 songs 的话，这里补一次切位。 */
  try {
    var raw = String(global.location.hash || "#/songs").replace(/^#\/?/, "");
    var name = raw.split("?")[0].split("/").filter(Boolean)[0] || "songs";
    if (OWNS[name] && !App.isMiniView()) App.go(name, {});
  } catch (e) { /* 忽略 */ }
})(window);
