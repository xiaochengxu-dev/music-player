/* XPlayer Store 引导（Phase 1a）
 *
 * 这里只做三件事，不定义任何业务状态：
 *   1) 判定是否启用 store（`?store=off` 用于回滚/排障）；
 *   2) 用 vendored Vue/Pinia 建一个**不渲染**的 app，让组件外也能 useStore()；
 *   3) 暴露只读句柄给自检页与诊断（window.__XPLAYER_STORES__ / window.XPlayerStore）。
 *
 * 依赖：web/vendor/vue-3.5.13.runtime.global.prod.js、pinia-3.0.3.iife.prod.js
 * 契约：见 docs/状态管理与-Pinia-Store-方案.md §5.1 / §6.1
 */
(function (global) {
  "use strict";

  var api = {
    enabled: false,
    off: false,
    reason: "",
    pinia: null,
    stores: Object.create(null)
  };

  var search = String((global.location && global.location.search) || "");
  api.off = /[?&]store=off\b/.test(search);

  if (!global.Vue || !global.Pinia) {
    api.reason = "vendor 未加载（Vue/Pinia 缺失）";
  } else if (api.off) {
    api.reason = "?store=off";
  } else {
    try {
      var pinia = global.Pinia.createPinia();
      // 不 mount：只要 app 上下文，Pinia 就能在组件外工作
      global.Vue.createApp({}).use(pinia);
      api.pinia = pinia;
      api.enabled = true;
    } catch (e) {
      api.reason = "初始化失败：" + String((e && e.message) || e);
    }
  }

  if (global.console && api.reason) global.console.info("[store] 未启用：" + api.reason);

  global.__XPLAYER_STORES__ = api;

  /* 只读句柄：自检页与诊断用；生产代码请直接 import store 实例（本仓用全局注册表）。 */
  global.XPlayerStore = {
    isEnabled: function () { return api.enabled; },
    isOff: function () { return api.off; },
    reason: function () { return api.reason; },
    pinia: function () { return api.pinia; },
    get: function (name) { return api.stores[name] || null; },
    register: function (name, store) {
      api.stores[name] = store;
      return store;
    }
  };
})(window);
