/* useSourcesStore —— 音源 + 插件摘要（Phase 2）
 *
 * 只存**摘要**：注册表本体（含插件函数）留在 sources.js / plugins.js。
 * 合规：`plugins.list()` 返回项里的配置值（含密码/私有实例地址）**必须剔除**；
 *      需要回填表单时走 `plugins.configOf(id)` 单插件接口，绝不进 store。
 */
(function (global) {
  "use strict";

  var api = global.__XPLAYER_STORES__;
  if (!api || !api.enabled) return;
  var Vue = global.Vue;
  var Pinia = global.Pinia;
  var S = global.XPlayerSources;
  var P = global.XPlayerPlugins;
  if (!Vue || !Pinia) return;

  function safeList() {
    try { return (S && typeof S.list === "function") ? S.list() : []; } catch (e) { return []; }
  }

  /** 投影成纯数据：去掉函数与全部凭据字段。 */
  function pluginSummary(p) {
    return {
      id: p.id,
      name: p.name,
      version: p.version || "",
      origin: p.origin,
      unofficial: !!p.unofficial,
      notice: p.notice || "",
      description: p.description || "",
      capabilities: p.capabilities || [],
      hosts: p.hosts || [],
      configKeys: (p.config || []).map(function (f) { return f.key; }),
      missingConfig: p.missingConfig || [],
      fingerprint: p.fingerprint || "",
      fingerprintChanged: !!p.fingerprintChanged,
      status: p.status,
      error: p.error || "",
      enabled: !!p.enabled,
      service: p.service || null
    };
  }

  var useSourcesStore = Pinia.defineStore("sources", function () {
    var version = Vue.ref(0);
    var sources = Vue.shallowRef([]);
    var plugins = Vue.shallowRef([]);
    var available = Vue.ref(false);
    var browseCaps = Vue.ref([]);
    var hasDownload = Vue.ref(false);

    function refresh() {
      sources.value = safeList();
      try {
        plugins.value = (P && typeof P.list === "function") ? P.list().map(pluginSummary) : [];
      } catch (e) {
        plugins.value = [];
      }
      try { available.value = !!(S && S.isAvailable && S.isAvailable()); } catch (e) { available.value = false; }
      try { browseCaps.value = (S && S.browseCaps) ? S.browseCaps() : []; } catch (e) { browseCaps.value = []; }
      try { hasDownload.value = !!(S && S.downloadAvailable && S.downloadAvailable()); } catch (e) { hasDownload.value = false; }
      version.value += 1;
      return sources.value.length;
    }

    return {
      version: version,
      sources: sources,
      plugins: plugins,
      available: available,
      browseCaps: browseCaps,
      hasDownload: hasDownload,
      refresh: refresh,
      /* 命令入口：全部转发给 plugins 模块（store 不自己改注册表） */
      rescan: function () { return P.rescan(); },
      init: function () { return P.init(); },
      test: function (id) { return P.test(id); },
      confirm: function (id) { return P.confirm(id); },
      enable: function (id) { return P.enable(id).then(function (r) { refresh(); return r; }); },
      disable: function (id) { return P.disable(id).then(function (r) { refresh(); return r; }); },
      remove: function (id) { return P.remove(id).then(function (r) { refresh(); return r; }); },
      configure: function (id, cfg) { return P.configure(id, cfg).then(function (r) { refresh(); return r; }); },
      /* 单插件配置（含凭据，只回给调用方，不进 state） */
      configOf: function (id) { return P.configOf(id); },
      diagnostics: function () { return P.diagnostics(); }
    };
  });

  var store = useSourcesStore(api.pinia);
  api.stores.sources = store;

  global.addEventListener("xplayer:plugins", function () { store.refresh(); });
  store.refresh();
})(window);
