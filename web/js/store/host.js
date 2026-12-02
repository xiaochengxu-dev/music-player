/* useHostStore —— 宿主能力只读投影（Phase 2）
 *
 * `host.state` 由 host.js 持有（含 picker 句柄等非序列化字段）；store 只镜像可展示的部分。
 * `host.ready` Promise 留 L1，不进 state。
 */
(function (global) {
  "use strict";

  var api = global.__XPLAYER_STORES__;
  if (!api || !api.enabled) return;
  var Vue = global.Vue;
  var Pinia = global.Pinia;
  var H = global.XPlayerHost;
  if (!Vue || !Pinia || !H) return;

  var useHostStore = Pinia.defineStore("host", function () {
    var version = Vue.ref(0);
    var kind = Vue.ref("browser");
    var shellVersion = Vue.ref(null);
    var bridgeVersion = Vue.ref(null);
    var caps = Vue.shallowRef([]);
    var granted = Vue.shallowRef([]);
    var info = Vue.shallowRef(null);
    var error = Vue.ref(null);
    var frameless = Vue.ref(false);
    var windowId = Vue.ref("");
    var fsAccess = Vue.ref(false);

    function refresh() {
      var st = H.state || {};
      kind.value = st.kind || "browser";
      shellVersion.value = st.shellVersion || null;
      bridgeVersion.value = st.bridgeVersion || null;
      caps.value = (st.caps || []).map(function (c) { return c.name || c; });
      granted.value = (st.granted || []).slice();
      info.value = st.info || null;
      error.value = st.error || null;
      frameless.value = !!(st.chrome && st.chrome.frameless);
      windowId.value = (st.chrome && st.chrome.windowId) || "";
      fsAccess.value = !!st.fsAccess;
      version.value += 1;
      return kind.value;
    }

    return {
      version: version,
      kind: kind,
      shellVersion: shellVersion,
      bridgeVersion: bridgeVersion,
      caps: caps,
      granted: granted,
      info: info,
      error: error,
      frameless: frameless,
      windowId: windowId,
      fsAccess: fsAccess,
      refresh: refresh,
      has: function (name) { return !!(H.has && H.has(name)); },
      hasPerm: function (name) { return !!(H.hasPerm && H.hasPerm(name)); },
      call: function (method, args) { return H.call(method, args); },
      notify: function (title, body) { return H.notify(title, body); }
    };
  });

  var store = useHostStore(api.pinia);
  api.stores.host = store;

  global.addEventListener("xplayer:host", function () { store.refresh(); });
  store.refresh();
})(window);
