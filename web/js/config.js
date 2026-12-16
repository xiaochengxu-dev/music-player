/* XPlayer 固定配置存取（js/config.js）
 *
 * 固定文件（口径见 xshell/docs/应用配置规范.md）：
 *   <AppData>/config.json  标准信封：schemaVersion / theme / plugins / app
 *   <AppData>/secrets.json 页面级凭据（壳不读、不注入、不备份；只有本 App 自己用）
 *
 * 为什么要单独一层：
 *   1. prefs.js（主题/偏好）和 plugins.js（插件配置）都会写 config.json，
 *      各自「整份重写」会互相把对方刚写的字段抹掉——这里统一排队「读最新 → 改 → 写」，
 *      并且只改调用方动的字段，其它未知字段原样保留；
 *   2. XShell 只在文档开始时注入一次 `window.__XSHELL__.config` 供首屏同步读，
 *      写回必须走 fs.write（fs.own），所以读取走异步、初值走注入快照；
 *   3. 浏览器模式没有固定文件，isShell() 为 false，调用方继续用 localStorage。
 *
 * 用法：
 *   XPlayerConfig.isShell()                    → 当前是否在能写固定文件的 XShell 里
 *   XPlayerConfig.initial()                    → 注入的 config 快照（缺失/非法为 null）
 *   XPlayerConfig.read()                       → Promise<object|null> 读 config.json
 *   XPlayerConfig.update(mutator)              → 排队读最新 config.json → mutator(raw) → 写回
 *   XPlayerConfig.readJson(name)               → Promise<object|null> 读同目录 JSON 文件
 *   XPlayerConfig.updateJson(name, mutator)    → 同上，用于 secrets.json
 *
 * mutator 返回 false 表示「不改，不写」；返回对象/true 则把（改过的）对象写回。
 * 本文件不缓存写结果作为读真值：每次 update 都重新读盘，跨窗口（主窗/浮层）互相不覆盖。
 */
(function (global) {
  "use strict";

  var CONFIG_FILE = "config.json";
  var SECRETS_FILE = "secrets.json";
  var SCHEMA_VERSION = 1;
  var MAX_BYTES = 1024 * 1024;

  var queues = Object.create(null);   // 文件名 → 串行队列
  var grantPromise = null;

  function shell() {
    var s = global.__XSHELL__;
    return (s && typeof s.call === "function") ? s : null;
  }

  function isShell() {
    // 必须同时具备「能力桥」和「config 注入属性」才算新壳的固定配置模式；
    // 老壳没有 config 属性 → 调用方继续走 localStorage 兼容，不贸然迁移并清旧键。
    var s = shell();
    return !!(s && has(s, "config"));
  }

  function isObject(v) {
    return !!v && typeof v === "object" && !Array.isArray(v);
  }

  function byteLength(text) {
    try {
      return new TextEncoder().encode(text).length;
    } catch (e) {
      return text.length;
    }
  }

  /** 同一 origin 的主窗/浮层共享 config.json：能用 Web Locks 就跨窗口串行读改写。 */
  function withFileLock(name, task) {
    var nav = global.navigator;
    if (nav && nav.locks && typeof nav.locks.request === "function") {
      try {
        return nav.locks.request("xplayer-config-" + name, task);
      } catch (e) { /* 不支持时退回进程内队列 */ }
    }
    return task();
  }

  function clone(v) {
    if (v === undefined) return undefined;
    try { return JSON.parse(JSON.stringify(v)); } catch (e) { return v; }
  }

  function has(obj, key) {
    return !!obj && Object.prototype.hasOwnProperty.call(obj, key);
  }

  /** 注入给页面的 config 快照：属性存在才说明是新壳；文件缺失/非法时值为 null。 */
  function initial() {
    var s = shell();
    if (!s || !has(s, "config")) return null;
    return isObject(s.config) ? clone(s.config) : null;
  }

  function defaultTheme() {
    return { mode: "dark", skin: "amber", customAccent: null, density: "default", motion: "full" };
  }

  function readLegacyJson(key) {
    try {
      var raw = global.localStorage.getItem(key);
      return raw ? JSON.parse(raw) : null;
    } catch (e) { return null; }
  }

  /**
   * 首次创建 config.json 时的主题初值：从旧 localStorage 偏好里取（迁移口径与 prefs.js 一致）。
   * 这样主窗、浮层、插件谁先写第一份 config，都不会先用默认暗色把用户旧主题盖掉；
   * 旧键清理后这里自然回落到标准默认值。
   */
  function legacyTheme() {
    var out = defaultTheme();
    var main = readLegacyJson("xplayer.prefs");
    if (isObject(main)) {
      if (main.theme === "light" || main.theme === "dark") out.mode = main.theme;
      if (typeof main.skin === "string" && main.skin) out.skin = main.skin;
      if (main.density === "compact" || main.density === "comfortable" || main.density === "default") {
        out.density = main.density;
      }
    } else {
      var mini = readLegacyJson("xplayer.mini.prefs");
      if (isObject(mini)) {
        if (mini.theme === "light" || mini.theme === "dark") out.mode = mini.theme;
        if (typeof mini.skin === "string" && mini.skin) out.skin = mini.skin;
      }
    }
    return out;
  }

  /** 写盘前补齐标准信封；不认识的字段一律保留（规范 §2：不要整份重写丢新字段）。 */
  function normalize(raw) {
    var out = isObject(raw) ? clone(raw) : {};
    out.schemaVersion = SCHEMA_VERSION;

    var themeIn = isObject(out.theme) ? out.theme : {};
    var theme = clone(themeIn);
    var defaults = legacyTheme();
    Object.keys(defaults).forEach(function (k) {
      if (k === "customAccent") {
        if (!has(theme, k)) theme[k] = null;
        else if (theme[k] !== null && typeof theme[k] !== "string") theme[k] = null;
      } else if (theme[k] === undefined || theme[k] === null || theme[k] === "") {
        theme[k] = defaults[k];
      }
    });
    out.theme = theme;
    out.plugins = isObject(out.plugins) ? out.plugins : {};
    out.app = isObject(out.app) ? out.app : {};
    return out;
  }

  function ownGrantFrom(info) {
    var dirs = (info && Array.isArray(info.dirs)) ? info.dirs : [];
    for (var i = 0; i < dirs.length; i += 1) {
      if (dirs[i] && dirs[i].source === "own" && dirs[i].grant_id) return dirs[i].grant_id;
    }
    return null;
  }

  function sysInfo() {
    var s = shell();
    if (!s) return Promise.reject(makeErr("EUNSUPPORTED", "当前不在 XShell 中"));
    return s.call("sys.info", {}).then(function (info) {
      return info || {};
    }, function (e) {
      // 老壳/异常时退回 host 已缓存的信息（如果 host.js 已经握手）
      var host = global.XPlayerHost;
      if (host && host.state && host.state.info) return host.state.info;
      throw e;
    });
  }

  function ownGrant() {
    if (grantPromise) return grantPromise;
    grantPromise = sysInfo().then(function (info) {
      var g = ownGrantFrom(info);
      if (!g) throw makeErr("EUNSUPPORTED", "没有 App 私有目录授权（fs.own）");
      return g;
    }, function (e) {
      grantPromise = null;
      throw e;
    });
    return grantPromise;
  }

  function makeErr(code, message) {
    var e = new Error(message || code);
    e.code = code;
    return e;
  }

  function enqueue(name, task) {
    var prev = queues[name] || Promise.resolve();
    var run = prev.then(task, task);
    queues[name] = run.then(function () {}, function () {});
    return run;
  }

  /** 读 UTF-8 JSON 文件；文件不存在 → null；不是合法 JSON 对象 → {invalid:true}。 */
  function readRaw(name) {
    return ownGrant().then(function (grant) {
      return shell().call("fs.read", { dir: grant, rel: name }).then(function (res) {
        var text = (res && typeof res.data === "string") ? res.data : "";
        return { grant: grant, text: text };
      }, function (e) {
        if (e && e.code === "ENOENT") return { grant: grant, text: null };
        throw e;
      });
    });
  }

  function parseText(text) {
    if (text == null || text === "") return { data: null, invalid: false };
    try {
      var parsed = JSON.parse(text);
      if (!isObject(parsed)) return { data: null, invalid: true };
      return { data: parsed, invalid: false };
    } catch (e) {
      return { data: null, invalid: true };
    }
  }

  function readJson(name) {
    return enqueue(name, function () {
      return withFileLock(name, function () {
        return readRaw(name).then(function (r) {
          var parsed = parseText(r.text);
          if (parsed.invalid) throw makeErr("EINVAL", name + " 不是合法 JSON");
          return parsed.data;
        });
      });
    });
  }

  function updateJson(name, mutator, opts) {
    var backup = !!(opts && opts.backup);
    return enqueue(name, function () {
      return withFileLock(name, function () {
        return readRaw(name).then(function (r) {
          var parsed = parseText(r.text);
          if (parsed.invalid && backup && r.text) {
            // 文件存在但不是合法 JSON：先留一份 .bak，避免迁移/首次写入直接覆盖用户数据
            return shell().call("fs.write", {
              dir: r.grant, rel: name + ".bak", data: r.text, encoding: "utf8"
            }).then(function () {
              return { grant: r.grant, data: parsed.data };
            }, function (e) {
              // 备份不成功就不覆盖：宁可这次不写，也不能把用户文件弄丢
              throw e || makeErr("EIO", "原配置不是合法 JSON，且备份失败");
            });
          }
          return { grant: r.grant, data: parsed.data };
        }).then(function (cur) {
          var base = isObject(cur.data) ? clone(cur.data) : {};
          var result = mutator(base);
          if (result === false) return base;
          var next = isObject(result) ? result : base;
          var text = JSON.stringify(next, null, 2);
          if (byteLength(text) > MAX_BYTES) throw makeErr("ETOOLARGE", "配置文件超过 1 MiB 上限");
          return shell().call("fs.write", {
            dir: cur.grant, rel: name, data: text, encoding: "utf8"
          }).then(function () { return next; });
        });
      });
    });
  }

  function read() {
    return enqueue(CONFIG_FILE, function () {
      return withFileLock(CONFIG_FILE, function () {
        return readRaw(CONFIG_FILE).then(function (r) {
          var parsed = parseText(r.text);
          if (parsed.invalid) throw makeErr("EINVAL", CONFIG_FILE + " 不是合法 JSON");
          return parsed.data;
        });
      });
    });
  }

  function update(mutator) {
    return updateJson(CONFIG_FILE, function (raw) {
      var result = mutator(raw);
      if (result === false) return false;
      return normalize(isObject(result) ? result : raw);
    }, { backup: true });
  }

  global.XPlayerConfig = Object.freeze({
    isShell: isShell,
    initial: initial,
    read: read,
    update: update,
    readJson: readJson,
    updateJson: updateJson,
    normalize: normalize,
    CONFIG_FILE: CONFIG_FILE,
    SECRETS_FILE: SECRETS_FILE,
    SCHEMA_VERSION: SCHEMA_VERSION
  });
})(window);
