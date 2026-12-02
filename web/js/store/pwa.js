/* usePwaStore —— SW / 安装 / 更新状态投影（Phase 2）
 *
 * 注意加载顺序：`pwa.js` 是**最后一个**脚本（它要等 SW 注册时机），所以 store 创建时
 * `XPlayerPWA` 可能还不存在。这里不做早退，而是把 W 当成"可能稍后到"的依赖：
 * 事件（xplayer:pwa）到达时再 refresh；命令入口在 W 缺失时安全失败。
 */
(function (global) {
  "use strict";

  var api = global.__XPLAYER_STORES__;
  if (!api || !api.enabled) return;
  var Vue = global.Vue;
  var Pinia = global.Pinia;
  if (!Vue || !Pinia) return;

  function pwa() { return global.XPlayerPWA || null; }

  var usePwaStore = Pinia.defineStore("pwa", function () {
    var version = Vue.ref(0);
    var swSupported = Vue.ref(false);
    var registered = Vue.ref(false);
    var standalone = Vue.ref(false);
    var canInstall = Vue.ref(false);
    var updateReady = Vue.ref(false);
    var buildId = Vue.ref("");

    function refresh() {
      var W = pwa();
      var st = (W && W.state) || {};
      swSupported.value = !!st.swSupported;
      registered.value = !!st.registered;
      standalone.value = !!st.standalone;
      canInstall.value = !!st.canInstall;
      updateReady.value = !!st.updateReady;
      try { buildId.value = (W && typeof W.buildId === "function" && W.buildId()) || ""; } catch (e) { buildId.value = ""; }
      version.value += 1;
      return updateReady.value;
    }

    return {
      version: version,
      swSupported: swSupported,
      registered: registered,
      standalone: standalone,
      canInstall: canInstall,
      updateReady: updateReady,
      buildId: buildId,
      refresh: refresh,
      install: function () { var W = pwa(); return W ? W.install() : Promise.resolve(false); },
      applyUpdate: function () { var W = pwa(); return W ? W.applyUpdate() : Promise.resolve(false); },
      checkBuild: function () { var W = pwa(); return W ? W.checkBuild() : Promise.resolve(false); },
      hideBanner: function () { var W = pwa(); return W ? W.hideBanner() : null; }
    };
  });

  var store = usePwaStore(api.pinia);
  api.stores.pwa = store;

  global.addEventListener("xplayer:pwa", function () { store.refresh(); });
  store.refresh();
})(window);
