/* usePreferencesStore —— 界面偏好镜像（Phase 2）
 *
 * 所有权：`prefs.js` 是唯一持久化 + DOM 应用者（它在 <head> 里加载，必须最先生效）。
 * 本 store 只做**镜像 + 命令入口**：读 `XPlayerPrefs.getAll()`，写一律调 `configure(patch)`。
 * 这样跨窗口（BroadcastChannel）与旧键双写都由 prefs.js 统一处理，store 不会造第二份真值。
 */
(function (global) {
  "use strict";

  var api = global.__XPLAYER_STORES__;
  if (!api || !api.enabled) return;
  var Vue = global.Vue;
  var Pinia = global.Pinia;
  var P = global.XPlayerPrefs;
  if (!Vue || !Pinia || !P) return;

  var usePreferencesStore = Pinia.defineStore("preferences", function () {
    var version = Vue.ref(0);
    var all = Vue.ref(P.getAll());

    function sync() {
      all.value = P.getAll();
      version.value += 1;
    }

    function configure(patch) {
      return P.configure(patch); // prefs.js 负责 persist/apply/notify/broadcast
    }

    var theme = Vue.computed(function () { return all.value.theme; });
    var skin = Vue.computed(function () { return all.value.skin; });
    var density = Vue.computed(function () { return all.value.density; });
    var desktopLyric = Vue.computed(function () { return all.value.desktopLyric !== false; });

    return {
      version: version,
      all: all,
      theme: theme,
      skin: skin,
      density: density,
      desktopLyric: desktopLyric,
      configure: configure,
      setTheme: function (t) { return P.setTheme(t); },
      setSkin: function (s) { return P.setSkin(s); },
      setDensity: function (d) { return P.configure({ density: d }); },
      setDesktopLyric: function (on) { return P.configure({ desktopLyric: !!on }); },
      setOverlayFontSize: function (px) { return P.configure({ overlayFontSize: px }); },
      setOverlayStyle: function (v) { return P.configure({ overlayStyle: v }); },
      setDownloadPlaylist: function (on) { return P.configure({ downloadPlaylist: !!on }); },
      setSearchSort: function (v) { return P.configure({ searchSort: v }); },
      setMini: function (patch) { return P.configure({ mini: patch }); },
      sync: sync
    };
  });

  var store = usePreferencesStore(api.pinia);
  api.stores.preferences = store;

  P.onChange(function () { store.sync(); });
})(window);
