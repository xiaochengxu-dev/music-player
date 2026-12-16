/* 插件数据镜像（XShell 内）：把插件 ctx.storage 的 localStorage 值同步到
 *   <AppData>/plugin-data/<plugin_id>/storage.json
 * 并按 plugin.json 的 backup.data 写 backup.json 声明。
 *
 * - 页面插件仍用 localStorage 作为同步读写的热路径；本模块只做落盘镜像。
 * - 启动/扫描时把文件里的 value 合并回 localStorage（恢复后让插件读到旧数据），
 *   再把当前值回写；浏览器模式不启用。
 * - 值按原样保存为 localStorage 的字符串（JSON 文本），避免重复编解码改变内容。
 */
(function (global) {
  "use strict";

  var SCFG = global.XPlayerConfig;
  var PREFIX = "xplayer.src.";
  var STORAGE_FILE = "storage.json";
  var DECL_FILE = "backup.json";
  var SCHEMA = 1;

  function isObject(v) {
    return !!v && typeof v === "object" && !Array.isArray(v);
  }

  function log() {
    if (global.console && global.console.warn) {
      global.console.warn.apply(global.console, ["[plugin-data]"].concat([].slice.call(arguments)));
    }
  }

  function enabled() {
    return !!(SCFG && typeof SCFG.isShell === "function" && SCFG.isShell());
  }

  function validId(id) {
    return typeof id === "string" && /^[a-z0-9_-]{1,32}$/.test(id);
  }

  function dirFor(id) {
    return validId(id) ? "plugin-data/" + id : null;
  }

  function storageFile(id) {
    var dir = dirFor(id);
    return dir ? dir + "/" + STORAGE_FILE : null;
  }

  function declFile(id) {
    var dir = dirFor(id);
    return dir ? dir + "/" + DECL_FILE : null;
  }

  function namespace(id) {
    return PREFIX + id + ".";
  }

  function collectRaw(id) {
    var out = {};
    var ns = namespace(id);
    try {
      for (var i = 0; i < global.localStorage.length; i++) {
        var k = global.localStorage.key(i);
        if (!k || k.indexOf(ns) !== 0) continue;
        var raw = global.localStorage.getItem(k);
        if (raw != null) out[k.slice(ns.length)] = raw;
      }
    } catch (e) { /* 读失败时宁可镜像为空，不阻塞插件 */ }
    return out;
  }

  function mergeIntoLocal(id, values) {
    if (!isObject(values)) return;
    var ns = namespace(id);
    Object.keys(values).forEach(function (k) {
      var raw = values[k];
      if (typeof raw !== "string") return;
      try { global.localStorage.setItem(ns + k, raw); } catch (e) {}
    });
  }

  function modeFromMeta(meta) {
    var b = meta && meta.backup;
    var d = b && b.data;
    return d === "manual" || d === "auto" ? d : "none";
  }

  function mirror(id) {
    if (!enabled() || !validId(id)) return Promise.resolve();
    var path = storageFile(id);
    var values = collectRaw(id);
    return SCFG.updateJson(path, function (all) {
      var next = isObject(all) ? all : {};
      next.schemaVersion = SCHEMA;
      next.values = values;
      return next;
    }, { backup: true });
  }

  function prepare(id, meta) {
    if (!enabled() || !validId(id)) return Promise.resolve();
    var mode = modeFromMeta(meta);
    var path = storageFile(id);
    var decl = declFile(id);
    var read = SCFG.readJson(path).then(function (data) {
      if (isObject(data) && isObject(data.values)) mergeIntoLocal(id, data.values);
      var values = collectRaw(id);
      if (data !== null || Object.keys(values).length > 0) {
        return mirror(id).catch(function (e) { log("写插件数据失败", id, e); });
      }
    }, function (e) {
      // 损坏的 storage.json 不覆盖：保留现场，等用户/工具修复。
      log("读插件数据失败（保留原文件，不镜像）", id, e);
    });
    return read.then(function () {
      return SCFG.updateJson(decl, function (all) {
        var next = isObject(all) ? all : {};
        next.schemaVersion = SCHEMA;
        next.data = mode;
        return next;
      }, { backup: true });
    }).catch(function (e) { log("写备份声明失败", id, e); });
  }

  global.XPlayerPluginData = {
    enabled: enabled,
    prepare: prepare,
    mirror: mirror,
    storageFile: storageFile,
    declFile: declFile
  };
})(window);
