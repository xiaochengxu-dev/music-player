/* useOnlineStore —— 在线搜索结果缓存（Phase 2）
 *
 * 对应 app.js 里的 `app.online`（{lastQuery,lastResult,expand,tab}）。
 * 这张表可能装着 200 × 源数 条曲目，所以 `lastResult` 用 shallowRef。
 * 写入方仍是 app.js（搜索流程在那边），由 onlinePublish() 推送快照；store 提供读接口。
 */
(function (global) {
  "use strict";

  var api = global.__XPLAYER_STORES__;
  if (!api || !api.enabled) return;
  var Vue = global.Vue;
  var Pinia = global.Pinia;
  if (!Vue || !Pinia) return;

  var useOnlineStore = Pinia.defineStore("online", function () {
    var version = Vue.ref(0);
    var lastQuery = Vue.ref("");
    var lastResult = Vue.shallowRef(null);
    var expand = Vue.ref({});
    var tab = Vue.ref("");

    function sync(snapshot) {
      if (!snapshot) return false;
      if (snapshot.lastQuery !== undefined) lastQuery.value = snapshot.lastQuery || "";
      if (snapshot.lastResult !== undefined) lastResult.value = snapshot.lastResult || null;
      if (snapshot.expand !== undefined) expand.value = Object.assign({}, snapshot.expand || {});
      if (snapshot.tab !== undefined) tab.value = snapshot.tab || "";
      version.value += 1;
      return true;
    }

    var trackCount = Vue.computed(function () {
      version.value;
      var r = lastResult.value;
      return (r && r.tracks && r.tracks.length) || 0;
    });

    return {
      version: version,
      lastQuery: lastQuery,
      lastResult: lastResult,
      expand: expand,
      tab: tab,
      trackCount: trackCount,
      sync: sync,
      reset: function () { sync({ lastQuery: "", lastResult: null, expand: {}, tab: "" }); }
    };
  });

  var store = useOnlineStore(api.pinia);
  api.stores.online = store;
})(window);
