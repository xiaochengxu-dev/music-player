/* useToastStore —— 提示栈（Phase 2）
 *
 * 边界：**状态进 store，DOM 仍由 app.js 渲染**（`toast()` 里把条目 push 进来，渲染逻辑不变）。
 * `onAction` 是函数，不能进可序列化 state：调用方把它放进模块级 `actionHandlers`（markRaw），
 * store 只存 `actionLabel` 与 id。
 */
(function (global) {
  "use strict";

  var api = global.__XPLAYER_STORES__;
  if (!api || !api.enabled) return;
  var Vue = global.Vue;
  var Pinia = global.Pinia;
  if (!Vue || !Pinia) return;

  var MAX_KEEP = 20;
  var seq = 0;
  var handlers = Object.create(null); // id -> fn（不进 store）

  var useToastStore = Pinia.defineStore("toast", function () {
    var version = Vue.ref(0);
    var stack = Vue.shallowRef([]);
    var last = Vue.shallowRef(null);

    function push(item) {
      seq += 1;
      var node = {
        id: seq,
        message: String((item && item.message) || ""),
        type: (item && item.type) || "",
        actionLabel: (item && item.actionLabel) || "",
        duration: (item && item.duration) || 3200,
        at: Date.now()
      };
      if (item && typeof item.onAction === "function") handlers[node.id] = item.onAction;
      stack.value = stack.value.concat([node]).slice(-MAX_KEEP);
      last.value = { id: node.id, message: node.message, type: node.type, actionLabel: node.actionLabel, duration: node.duration };
      version.value += 1;
      return node.id;
    }

    function dismiss(id) {
      stack.value = stack.value.filter(function (t) { return t.id !== id; });
      if (handlers[id]) delete handlers[id];
      version.value += 1;
    }

    function runAction(id) {
      var fn = handlers[id];
      if (typeof fn !== "function") return false;
      try { fn(); } finally { dismiss(id); }
      return true;
    }

    return {
      version: version,
      stack: stack,
      last: last,
      push: push,
      dismiss: dismiss,
      runAction: runAction,
      clear: function () { stack.value = []; version.value += 1; }
    };
  });

  var store = useToastStore(api.pinia);
  api.stores.toast = store;
})(window);
