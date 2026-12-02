/* useDownloadsStore —— 下载队列镜像（Phase 2）
 *
 * 队列本体（dlState / dlBatches 回调）仍在 app.js：它是下载执行的所在地，搬走等于重写 300 行。
 * 这里做三件事：
 *   1) 镜像稳定字段（items 的 id/track/status/size/error…，paused/running），由 app.js 的 dlPublish() 推送；
 *   2) 命令入口通过 `bindActions()` 由 app.js 注入（store 不依赖 app.js 内部函数）；
 *   3) **进度（progress）不进 store**：它是 400ms 级高频，仍留在渲染层（见 §6.6）。
 */
(function (global) {
  "use strict";

  var api = global.__XPLAYER_STORES__;
  if (!api || !api.enabled) return;
  var Vue = global.Vue;
  var Pinia = global.Pinia;
  if (!Vue || !Pinia) return;

  var bound = Object.create(null);

  var useDownloadsStore = Pinia.defineStore("downloads", function () {
    var version = Vue.ref(0);
    var items = Vue.shallowRef([]);
    var paused = Vue.ref(false);
    var running = Vue.ref(false);

    function sync(snapshot) {
      if (!snapshot) return false;
      items.value = Array.isArray(snapshot.items) ? snapshot.items : [];
      paused.value = !!snapshot.paused;
      running.value = !!snapshot.running;
      version.value += 1;
      return true;
    }

    function call(name, args) {
      var fn = bound[name];
      if (typeof fn !== "function") return Promise.resolve(null);
      return Promise.resolve(fn.apply(null, args || []));
    }

    var counts = Vue.computed(function () {
      version.value;
      var c = { queued: 0, downloading: 0, done: 0, failed: 0, canceled: 0, active: 0 };
      (items.value || []).forEach(function (it) {
        if (c[it.status] != null) c[it.status] += 1;
      });
      c.active = c.queued + c.downloading;
      return c;
    });

    return {
      version: version,
      items: items,
      paused: paused,
      running: running,
      counts: counts,
      sync: sync,
      bindActions: function (actions) { Object.assign(bound, actions || {}); return Object.keys(bound); },
      enqueue: function (tracks, label) { return call("enqueue", [tracks, label]); },
      cancel: function (id) { return call("cancel", [id]); },
      retry: function (id) { return call("retry", [id]); },
      retryFailed: function () { return call("retryFailed", []); },
      remove: function (id) { return call("remove", [id]); },
      deleteFile: function (id) { return call("deleteFile", [id]); },
      clearDone: function () { return call("clearDone", []); },
      togglePause: function () { return call("togglePause", []); },
      exportRecords: function () { return call("exportRecords", []); }
    };
  });

  var store = useDownloadsStore(api.pinia);
  api.stores.downloads = store;
})(window);
