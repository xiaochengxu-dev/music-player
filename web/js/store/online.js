/* useOnlineStore —— 在线搜索结果缓存（Phase 2） + 在线浏览页现场（Phase 4）
 *
 * 对应 app.js 里的 `app.online`。搜索/浏览的写入方仍是 app.js，由 onlinePublish() 推送快照；
 * Phase 4 起 `tab` 与 `browseCache`（各 tab 的关键词+结果）以本 store 为主，
 * app.online 只作为 `?store=off` 的兜底镜像。
 * 这张表可能装着 200 × 源数 条曲目，所以 `lastResult` / `browseCache` 用 shallowRef。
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
    /* tab -> { q, list }：浏览页「关键词搜索」的现场（专辑/艺术家/歌单） */
    var browseCache = Vue.shallowRef({});

    function sync(snapshot) {
      if (!snapshot) return false;
      if (snapshot.lastQuery !== undefined) lastQuery.value = snapshot.lastQuery || "";
      if (snapshot.lastResult !== undefined) lastResult.value = snapshot.lastResult || null;
      if (snapshot.expand !== undefined) expand.value = Object.assign({}, snapshot.expand || {});
      if (snapshot.tab !== undefined) tab.value = snapshot.tab || "";
      version.value += 1;
      return true;
    }

    function getKeyword(tabKey) {
      return browseCache.value[tabKey] || null;
    }
    function setKeyword(tabKey, data) {
      if (!tabKey) return;
      var next = Object.assign({}, browseCache.value);
      if (data) next[tabKey] = data;
      else delete next[tabKey];
      browseCache.value = next;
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
      browseCache: browseCache,
      trackCount: trackCount,
      sync: sync,
      getKeyword: getKeyword,
      setKeyword: setKeyword,
      reset: function () { sync({ lastQuery: "", lastResult: null, expand: {}, tab: "" }); }
    };
  });

  var store = useOnlineStore(api.pinia);
  api.stores.online = store;
})(window);
