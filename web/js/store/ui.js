/* useUiStore —— 视图档位与轻量界面状态（Phase 1b）
 *
 * 本轮只搬三样（docs/状态管理与-Pinia-Store-方案.md §5.8）：
 *   viewMode          原先只活在 html[data-view] 上的跨模块真值（app 写、mini 读）
 *   sidebarCollapsed  原先只活在 #sidebar.is-collapsed 的 class 上
 *   queueOpen / miniOverlayOpen  抽屉与歌词预览开关
 *
 * 明确**不搬**：route / navHistory / navPointer（Phase 1 不动路由，迁了会出两份真值）；
 *             sorting / searchQuery（等对应视图迁移时再搬，避免半搬）。
 */
(function (global) {
  "use strict";

  var api = global.__XPLAYER_STORES__;
  if (!api || !api.enabled) return;

  var Vue = global.Vue;
  var Pinia = global.Pinia;
  var doc = global.document;

  function domViewMode() {
    var v = doc && doc.documentElement && doc.documentElement.getAttribute("data-view");
    return v === "mini" ? "mini" : "main";
  }

  var useUiStore = Pinia.defineStore("ui", function () {
    var viewMode = Vue.ref(domViewMode());
    var sidebarCollapsed = Vue.ref(false);
    var queueOpen = Vue.ref(false);
    var miniOverlayOpen = Vue.ref(false);

    function setViewMode(next) {
      if (next !== "main" && next !== "mini") return false;
      if (viewMode.value !== next) viewMode.value = next;
      return true;
    }

    /** 从 DOM 反向对齐（启动/外部改 class 时兜底，不做真值来源）。 */
    function syncFromDom() {
      viewMode.value = domViewMode();
      var side = doc && doc.getElementById("sidebar");
      sidebarCollapsed.value = !!(side && side.classList.contains("is-collapsed"));
      var drawer = doc && doc.getElementById("queue-drawer");
      queueOpen.value = !!(drawer && drawer.classList.contains("is-open"));
      var overlay = doc && doc.getElementById("mini-overlay-host");
      miniOverlayOpen.value = !!(overlay && overlay.classList.contains("is-open"));
      return viewMode.value;
    }

    function setQueueOpen(open) { queueOpen.value = !!open; return queueOpen.value; }
    function setMiniOverlayOpen(open) { miniOverlayOpen.value = !!open; return miniOverlayOpen.value; }
    function setSidebarCollapsed(collapsed) { sidebarCollapsed.value = !!collapsed; return sidebarCollapsed.value; }

    return {
      viewMode: viewMode,
      sidebarCollapsed: sidebarCollapsed,
      queueOpen: queueOpen,
      miniOverlayOpen: miniOverlayOpen,
      setViewMode: setViewMode,
      setQueueOpen: setQueueOpen,
      setMiniOverlayOpen: setMiniOverlayOpen,
      setSidebarCollapsed: setSidebarCollapsed,
      syncFromDom: syncFromDom
    };
  });

  var store = useUiStore(api.pinia);
  api.stores.ui = store;
})(window);
