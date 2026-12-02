/* useCacheStore —— 缓存/入库下载的统计投影（Phase 2）
 *
 * 索引本体（trackId → {rel,size}）留在 cache.js；store 只存"能不能用 + 统计"。
 * 写操作一律转发给 cache.js，成功后再 refresh。
 */
(function (global) {
  "use strict";

  var api = global.__XPLAYER_STORES__;
  if (!api || !api.enabled) return;
  var Vue = global.Vue;
  var Pinia = global.Pinia;
  var C = global.XPlayerCache;
  if (!Vue || !Pinia || !C) return;

  var useCacheStore = Pinia.defineStore("cache", function () {
    var version = Vue.ref(0);
    var available = Vue.ref(false);
    var stats = Vue.ref({ count: 0, bytes: 0, maxBytes: 0 });
    var pinnedStats = Vue.ref({ count: 0, bytes: 0 });

    function refresh() {
      try { available.value = !!(C.available && C.available()); } catch (e) { available.value = false; }
      try { stats.value = C.stats(); } catch (e) { /* 忽略 */ }
      try { pinnedStats.value = C.pinnedStats(); } catch (e) { /* 忽略 */ }
      version.value += 1;
      return stats.value;
    }

    return {
      version: version,
      available: available,
      stats: stats,
      pinnedStats: pinnedStats,
      refresh: refresh,
      clear: function () { return C.clear().then(function (r) { refresh(); return r; }); },
      enforceLimit: function () { return C.enforceLimit().then(function (r) { refresh(); return r; }); },
      store: function (track, res) { return C.store(track, res).then(function (r) { refresh(); return r; }); },
      forget: function (track) { var r = C.forget(track); refresh(); return r; }
    };
  });

  var store = useCacheStore(api.pinia);
  api.stores.cache = store;

  global.addEventListener("xplayer:cache", function () { store.refresh(); });
  store.refresh();
})(window);
