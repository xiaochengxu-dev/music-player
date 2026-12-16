/* 插件加载器（js/plugins.js）
 *
 * 三级来源（详见 docs/插件系统设计方案.md）：
 *   L1 内置   web/plugins/<id>/            随应用发布，清单 web/plugins/index.json
 *   L2 私有   <DataRoot>/apps/<app_id>/data/plugins/<id>/   用户自己放，fs.own 读取
 *   L3 远程   （v1 不做）
 *
 * 三条不变式：
 *   1. 描述文件先于代码：先读 plugin.json、校验、让用户确认，才执行 main.js；
 *   2. 执行即信任：new Function 在主世界跑，没有沙箱（文档 §7.3 已明说，别骗自己）；
 *   3. 坏插件不拖累别人：每个插件独立超时、独立错误。
 */
(function (global) {
  "use strict";

  var API_VERSION = 1;
  var LOAD_TIMEOUT_MS = 3000;
  var STATE_KEY = "xplayer.plugins.state";   // { id: { enabled, fingerprint, lastError } }
  var CONFIG_KEY = "xplayer.plugins.config."; // per id（M3 会迁到 IndexedDB）
  var SCFG = global.XPlayerConfig || null;    // 固定配置层（config.js）：壳内写 config.json/secrets.json
  var SECRETS_FILE = "secrets.json";
  var SECRET_TOKEN_PREFIX = "__XSHELL_CRED_";
  var ID_RE = /^[a-z][a-z0-9_-]{1,31}$/;
  var HOST_RE = /^(\*\.)?[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/;
  var KNOWN_CAPS = ["search", "resolve", "lyric", "cover", "albums", "artists", "playlists"];

  var host = global.XPlayerHost || null;
  var entries = Object.create(null);   // id -> entry
  var defining = null;                 // 执行期捕获
  var listeners = [];
  var scanning = false;

  /* ---------------- 基础工具 ---------------- */

  function err(code, message) {
    var e = new Error(message || code);
    e.code = code;
    return e;
  }

  /** FNV-1a 32 位：只用来"发现变化"，不是抗碰撞的完整性校验。 */
  function hash(str) {
    var h = 0x811c9dc5;
    for (var i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = (h * 0x01000193) >>> 0;
    }
    return h.toString(16);
  }

  /* ---------------- 存储 ----------------
   * 壳内（有 XPlayerConfig）：
   *   config.plugins.<id>.enabled  启用意图
   *   config.plugins.<id>.config   plugin.json config[] 里声明的非敏感字段
   *   secrets.json.<id>            secret:true / type:"password" 字段（壳不读、不备份）
   *   localStorage                 只留派生状态（fingerprint / lastError），不进 config
   * 浏览器模式（无壳）：继续用旧 localStorage 键，行为不变。
   */
  var pluginConfigs = Object.create(null);   // id → 非敏感保存值（壳内）
  var pluginSecrets = Object.create(null);   // id → 凭据字段值（壳内）
  var pluginEntries = Object.create(null);   // id → 仅记 config.json 是否有条目（enabled）
  var storePromise = null;
  var configLoaded = false;
  var secretsLoaded = false;
  var shellSecretMode = false;               // 凭据是否由壳保管（插件只拿 token）
  var mediaCache = Object.create(null);      // pluginId + url → 壳媒体句柄

  function isShellMode() {
    return !!(SCFG && typeof SCFG.isShell === "function" && SCFG.isShell());
  }
  function isObj(v) {
    return !!v && typeof v === "object" && !Array.isArray(v);
  }
  function hasOwn(obj, key) {
    return !!obj && Object.prototype.hasOwnProperty.call(obj, key);
  }
  function clone(v) {
    if (v === undefined) return undefined;
    try { return JSON.parse(JSON.stringify(v)); } catch (e) { return v; }
  }

  function hexOf(s) {
    var out = "";
    for (var i = 0; i < s.length; i += 1) {
      var h = s.charCodeAt(i).toString(16);
      out += (h.length < 2 ? "0" : "") + h;
    }
    return out;
  }
  /** 供插件 ctx.config 使用的非敏感占位符；同一插件/字段稳定。 */
  function secretToken(id, key) {
    return SECRET_TOKEN_PREFIX + hexOf(String(id)) + "_" + hexOf(String(key)) + "__";
  }
  function isSecretToken(v) {
    return typeof v === "string" && v.indexOf(SECRET_TOKEN_PREFIX) === 0 &&
      v.slice(-2) === "__";
  }
  function credentialIdFor(id) {
    return "xp-" + id;
  }
  function hasShellSecretCaps() {
    if (!isShellMode() || !host || typeof host.has !== "function") return false;
    return ["credential.list", "credential.save", "credential.patch", "credential.delete",
      "credential.request", "media.openUrl"].every(function (cap) { return host.has(cap); });
  }
  /** 把只含 token 的配置字段映射成 credential.request 的 replace 参数。 */
  function secretReplacements(id, text) {
    var out = Object.create(null);
    var sec = pluginSecrets[id] || {};
    Object.keys(sec).forEach(function (key) {
      var v = sec[key];
      if (isSecretToken(v) && (!text || String(text).indexOf(v) >= 0)) {
        out[v] = { id: credentialIdFor(id), field: key };
      }
    });
    return out;
  }

  /** 把含 token 的 URL 交给壳媒体代理；不含 token 的 URL 原样返回。 */
  function mediaUrl(id, url, mime) {
    var text = String(url || "");
    if (!text) return Promise.resolve("");
    var reps = secretReplacements(id, text);
    if (!Object.keys(reps).length) return Promise.resolve(text);
    if (!host || !host.has("media.openUrl")) {
      return Promise.reject(err("EUNSUPPORTED", "当前壳不支持媒体凭据代理（需要 XShell 新版本）"));
    }
    var key = id + "\n" + text + "\n" + String(mime || "");
    var hit = mediaCache[key];
    if (hit && hit.expiresAt > Date.now() + 60 * 1000) return Promise.resolve(hit.url);
    return host.call("media.openUrl", {
      url: text,
      mime: mime || "",
      replace: reps
    }).then(function (r) {
      if (!r || !r.url) throw err("EIO", "媒体代理没有返回地址");
      mediaCache[key] = { url: r.url, expiresAt: Number(r.expires_at) || 0 };
      return r.url;
    });
  }

  /** plugin.json config[] 的字段是否凭据。 */
  function isSecretField(field) {
    return !!(field && (field.secret === true || field.type === "password"));
  }
  var SECRET_TOKENS = ["pass", "pwd", "passphrase", "secret", "token", "apikey", "accesskey",
    "privatekey", "clientsecret", "credential", "credentials", "authorization", "cookie",
    "session", "auth", "key"];
  function isSensitiveKeyName(key) {
    var tokens = String(key == null ? "" : key)
      .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
      .replace(/[^A-Za-z0-9]+/g, " ")
      .toLowerCase().split(/\s+/);
    for (var i = 0; i < tokens.length; i += 1) {
      if (SECRET_TOKENS.indexOf(tokens[i]) >= 0) return true;
    }
    return false;
  }
  /** manifest 声明优先；旧配置/字段改名时用字段名做第二层过滤。 */
  function isSecretKey(meta, key) {
    return isSecretField(fieldOf(meta, key)) || isSensitiveKeyName(key);
  }
  function fieldOf(meta, key) {
    var list = (meta && Array.isArray(meta.config)) ? meta.config : [];
    for (var i = 0; i < list.length; i += 1) {
      if (list[i] && list[i].key === key) return list[i];
    }
    return null;
  }
  /** 按声明把一组配置值拆成「非敏感」与「凭据」两份。 */
  function splitValues(meta, values) {
    var pub = {};
    var sec = {};
    if (isObj(values)) {
      Object.keys(values).forEach(function (k) {
        var v = values[k];
        if (isSecretKey(meta, k)) {
          if (v !== undefined && v !== null && v !== "") sec[k] = clone(v);
        } else {
          pub[k] = clone(v);
        }
      });
    }
    return { pub: pub, sec: sec };
  }

  function readState() {
    try { return JSON.parse(global.localStorage.getItem(STATE_KEY) || "{}"); } catch (e) { return {}; }
  }
  function writeState(s) {
    try { global.localStorage.setItem(STATE_KEY, JSON.stringify(s)); } catch (e) {}
  }
  function patchState(id, patch) {
    var s = readState();
    var cur = Object.assign({}, s[id] || {});
    patch = patch || {};
    Object.keys(patch).forEach(function (k) {
      // 壳内 enabled 归 config.json，localStorage 只留派生状态
      if (isShellMode() && k === "enabled") return;
      cur[k] = patch[k];
    });
    s[id] = cur;
    writeState(s);
  }

  function readLegacyConfig(id) {
    try {
      var raw = global.localStorage.getItem(CONFIG_KEY + id);
      if (raw == null) return { exists: false, invalid: false, values: {} };
      var v = JSON.parse(raw);
      return { exists: true, invalid: !isObj(v), values: isObj(v) ? v : {} };
    } catch (e) {
      return { exists: true, invalid: true, values: {} };
    }
  }

  function configOf(id) {
    if (!isShellMode()) {
      try { return JSON.parse(global.localStorage.getItem(CONFIG_KEY + id) || "{}"); } catch (e) { return {}; }
    }
    return Object.assign({}, clone(pluginConfigs[id] || {}), clone(pluginSecrets[id] || {}));
  }

  function fillStoreFromRaw(raw) {
    pluginConfigs = Object.create(null);
    pluginSecrets = Object.create(null);
    pluginEntries = Object.create(null);
    var plugins = (raw && isObj(raw.plugins)) ? raw.plugins : {};
    Object.keys(plugins).forEach(function (id) {
      var entry = plugins[id];
      if (!isObj(entry)) return;
      pluginEntries[id] = { enabled: entry.enabled === true };
      if (isObj(entry.config)) pluginConfigs[id] = clone(entry.config);
    });
  }

  function seedFromInjected() {
    if (!isShellMode()) return;
    try { fillStoreFromRaw(SCFG.initial()); } catch (e) { /* 注入缺失按空处理 */ }
  }

  function legacySecretsFrom(raw) {
    var out = Object.create(null);
    if (isObj(raw)) {
      Object.keys(raw).forEach(function (id) {
        if (isObj(raw[id])) out[id] = clone(raw[id]);
      });
    }
    return out;
  }

  function shellTokenMapFrom(credentials) {
    var out = Object.create(null);
    (credentials || []).forEach(function (c) {
      if (!c || typeof c.id !== "string" || c.id.indexOf("xp-") !== 0) return;
      var id = c.id.slice(3);
      if (!ID_RE.test(id) || !Array.isArray(c.fields)) return;
      var obj = Object.create(null);
      c.fields.forEach(function (f) {
        if (typeof f === "string" && f) obj[f] = secretToken(id, f);
      });
      if (Object.keys(obj).length) out[id] = obj;
    });
    return out;
  }

  /** 把旧 secrets.json 里的字段补进壳凭据；只补壳里还没有的字段，绝不覆盖更新值。 */
  function migrateLegacySecrets(legacy) {
    var ids = Object.keys(legacy || {});
    if (!ids.length) return Promise.resolve();
    return host.call("credential.list", {}).then(function (r) {
      var metaById = Object.create(null);
      ((r && r.credentials) || []).forEach(function (c) {
        if (c && c.id) metaById[c.id] = c;
      });
      return ids.reduce(function (p, id) {
        return p.then(function () {
          if (!ID_RE.test(id)) throw err("EINVAL", "secrets.json 有非法插件 id：" + id);
          var vals = legacy[id] || {};
          var fields = {};
          Object.keys(vals).forEach(function (key) {
            var v = vals[key];
            if (v === undefined || v === null || v === "") return;
            fields[key] = String(v);
          });
          if (!Object.keys(fields).length) return;
          var credId = credentialIdFor(id);
          var meta = metaById[credId];
          if (!meta) {
            return host.call("credential.save", {
              id: credId,
              kind: "plugin",
              label: ("音匣插件 " + id).slice(0, 100),
              fields: fields
            });
          }
          var have = Object.create(null);
          (meta.fields || []).forEach(function (f) { have[f] = true; });
          var missing = {};
          Object.keys(fields).forEach(function (key) {
            if (!have[key]) missing[key] = fields[key];
          });
          if (!Object.keys(missing).length) return;
          return host.call("credential.patch", { id: credId, fields: missing });
        });
      }, Promise.resolve());
    });
  }

  /**
   * 壳托管模式：secrets.json 只用来首次迁移；之后插件配置里只放 token。
   * 任何一步失败都退回旧模式，文件原样保留，不拿空/部分状态覆盖用户凭据。
   */
  function loadShellSecrets() {
    var legacy = null;
    var readFailed = false;
    return SCFG.readJson(SECRETS_FILE).then(function (sec) {
      if (sec !== null && !isObj(sec)) throw err("EINVAL", "secrets.json 不是对象");
      legacy = sec;
      return migrateLegacySecrets(legacySecretsFrom(sec)).then(function () {
        return host.call("credential.list", {});
      }).then(function (r) {
        pluginSecrets = shellTokenMapFrom(r && r.credentials);
        shellSecretMode = true;
        secretsLoaded = true;
        if (legacy !== null && Object.keys(legacySecretsFrom(legacy)).length) {
          return SCFG.updateJson(SECRETS_FILE, function () { return {}; }, { backup: true });
        }
      });
    }, function (e) {
      readFailed = true;
      throw e;
    }).catch(function (e) {
      shellSecretMode = false;
      if (!readFailed) {
        pluginSecrets = legacySecretsFrom(legacy);
        secretsLoaded = true;
      } else {
        pluginSecrets = Object.create(null);
        secretsLoaded = false;
      }
      if (global.console) {
        global.console.warn("[plugins] 壳凭据迁移失败，暂用 secrets.json", e);
      }
    });
  }

  /** 读固定文件（config.json + secrets.json）；force=true 时重读，迁移失败可安全重试。 */
  function loadPersistent(force) {
    if (!isShellMode()) return Promise.resolve();
    if (storePromise && !force) return storePromise;
    storePromise = Promise.resolve().then(function () {
      return SCFG.read().then(function (raw) {
        configLoaded = true;
        fillStoreFromRaw(raw);
        if (hasShellSecretCaps()) return loadShellSecrets();
        return SCFG.readJson(SECRETS_FILE).then(function (sec) {
          if (sec !== null && !isObj(sec)) {
            secretsLoaded = false;
            if (global.console) global.console.warn("[plugins] secrets.json 不是对象，暂不覆盖凭据");
            return;
          }
          pluginSecrets = legacySecretsFrom(sec);
          shellSecretMode = false;
          secretsLoaded = true;
        }, function (e) {
          // 读失败/文件损坏时不能按空处理：保留旧缓存并拒绝写入，避免把已有凭据抹掉。
          secretsLoaded = false;
          if (global.console) global.console.warn("[plugins] secrets.json 读取失败，暂不覆盖凭据", e);
        });
      }, function (e) {
        configLoaded = false;
        secretsLoaded = false;
        shellSecretMode = false;
        if (global.console) global.console.warn("[plugins] 读取 config.json/secrets.json 失败，先用注入快照", e);
        seedFromInjected();
      });
    });
    return storePromise;
  }
  function ensureStore() {
    return isShellMode() ? loadPersistent(false) : Promise.resolve();
  }

  function requireWritable(needSecrets) {
    if (!isShellMode()) return;
    if (!configLoaded || (needSecrets && !secretsLoaded)) {
      throw err("EPERM", "无法读取 config.json / secrets.json，暂不保存，避免覆盖旧配置或凭据");
    }
  }

  function refreshSecretTokens(id) {
    return host.call("credential.list", {}).then(function (r) {
      var tokenMap = shellTokenMapFrom(r && r.credentials);
      if (tokenMap[id]) pluginSecrets[id] = tokenMap[id];
      else delete pluginSecrets[id];
    });
  }

  /** 只把本次新输入的密钥写进壳；token 代表「保持原值」，不发送也不覆盖。 */
  function saveSecretValues(id, meta, fields) {
    if (!Object.keys(fields).length) return refreshSecretTokens(id);
    var credId = credentialIdFor(id);
    return host.call("credential.list", {}).then(function (r) {
      var exists = ((r && r.credentials) || []).some(function (c) {
        return c && c.id === credId;
      });
      if (exists) return host.call("credential.patch", { id: credId, fields: fields });
      return host.call("credential.save", {
        id: credId,
        kind: "plugin",
        label: ("音匣插件 " + ((meta && meta.name) || id)).slice(0, 100),
        fields: fields
      });
    }).then(function () { return refreshSecretTokens(id); });
  }

  /** 保存单个插件的配置：非敏感写 config.json，凭据写 secrets.json（浏览器模式写旧 localStorage 键）。 */
  function saveConfig(id, cfg, meta) {
    if (!isShellMode()) {
      try { global.localStorage.setItem(CONFIG_KEY + id, JSON.stringify(cfg || {})); } catch (e) {}
      return Promise.resolve();
    }
    try {
      requireWritable(true);
    } catch (e) {
      return Promise.reject(e);
    }
    var split = splitValues(meta, cfg || {});
    var nextPub = clone(split.pub);
    var nextSec = clone(split.sec);
    var newSecrets = {};
    if (shellSecretMode) {
      Object.keys(nextSec || {}).forEach(function (key) {
        var v = nextSec[key];
        if (isSecretToken(v)) return;
        newSecrets[key] = String(v);
      });
    }
    return SCFG.update(function (raw) {
      if (!isObj(raw.plugins)) raw.plugins = {};
      var entry = isObj(raw.plugins[id]) ? raw.plugins[id] : {};
      entry.config = clone(nextPub);
      if (typeof entry.enabled !== "boolean") entry.enabled = false;
      raw.plugins[id] = entry;
      return true;
    }).then(function () {
      if (shellSecretMode) {
        if (Object.keys(newSecrets).length) return saveSecretValues(id, meta, newSecrets);
        return refreshSecretTokens(id);
      }
      return SCFG.updateJson(SECRETS_FILE, function (all) {
        if (!isObj(all)) all = {};
        if (Object.keys(nextSec).length) all[id] = clone(nextSec);
        else delete all[id];
        return true;
      }, { backup: true });
    }).then(function () {
      pluginConfigs[id] = nextPub;
      if (!shellSecretMode) pluginSecrets[id] = nextSec;
      if (!pluginEntries[id]) pluginEntries[id] = { enabled: false };
    });
  }

  /** 启用状态写 config.plugins.<id>.enabled；浏览器模式仍写 localStorage 旧状态。 */
  function writeEnabled(id, enabled) {
    if (!isShellMode()) {
      patchState(id, { enabled: !!enabled });
      return Promise.resolve();
    }
    try {
      requireWritable(false);
    } catch (e) {
      return Promise.reject(e);
    }
    return SCFG.update(function (raw) {
      if (!isObj(raw.plugins)) raw.plugins = {};
      var entry = isObj(raw.plugins[id]) ? raw.plugins[id] : {};
      entry.enabled = !!enabled;
      raw.plugins[id] = entry;
      return true;
    }).then(function () {
      pluginEntries[id] = { enabled: !!enabled };
    });
  }

  /** 删除插件的配置文件条目（config.json 的 plugins.<id> 与 secrets.json 的同名项）。 */
  function removePersistent(id) {
    if (isShellMode()) {
      try {
        requireWritable(true);
      } catch (e) {
        return Promise.reject(e);
      }
    }
    var s = readState();
    if (s[id]) { delete s[id]; writeState(s); }
    try { global.localStorage.removeItem(CONFIG_KEY + id); } catch (e2) {}
    delete pluginEntries[id];
    delete pluginConfigs[id];
    if (!isShellMode()) { delete pluginSecrets[id]; return Promise.resolve(); }
    var deleteCred = shellSecretMode
      ? host.call("credential.delete", { id: credentialIdFor(id) })
      : Promise.resolve();
    return deleteCred.then(function () {
      return SCFG.update(function (raw) {
        if (isObj(raw.plugins)) delete raw.plugins[id];
        return true;
      });
    }).then(function () {
      delete pluginSecrets[id];
      return SCFG.updateJson(SECRETS_FILE, function (all) {
        if (isObj(all)) delete all[id];
        return true;
      }, { backup: true });
    }).then(function () {
      return true;
    });
  }

  /** config[] 里声明的默认值（schema 见 docs/插件系统设计方案.md §3.4）。 */
  function defaultsOf(meta) {
    var out = {};
    var list = (meta && Array.isArray(meta.config)) ? meta.config : [];
    list.forEach(function (f) {
      if (!f || !f.key) return;
      if (f.default === undefined || f.default === null) return;
      out[f.key] = f.default;
    });
    return out;
  }

  /**
   * 实际生效的配置 = 声明的默认值 ⊕ 用户保存值。
   * 保存值是空串视为「没填」，让默认值补上；其余值（含 false）以保存值为准。
   */
  function mergedConfig(meta) {
    var cfg = defaultsOf(meta);
    var saved = configOf(meta && meta.id);
    Object.keys(saved).forEach(function (k) {
      var v = saved[k];
      if (v === undefined || v === null || v === "") return;
      cfg[k] = v;
    });
    return cfg;
  }

  function emit() {
    var list = api.list();
    listeners.forEach(function (fn) {
      try { fn(list); } catch (e) { if (global.console) global.console.warn("[plugins] 监听器异常", e); }
    });
    try {
      global.dispatchEvent(new CustomEvent("xplayer:plugins", { detail: { plugins: list } }));
    } catch (e) {}
  }

  /* ---------------- 发现 ---------------- */

  function ownGrantId() {
    if (!host || !host.state || !host.state.info) return null;
    var dirs = (host.state.info && host.state.info.dirs) || [];
    for (var i = 0; i < dirs.length; i++) {
      if (dirs[i] && dirs[i].source === "own") return dirs[i].grant_id;
    }
    return null;
  }

  function canScanPrivate() {
    return !!(host && typeof host.has === "function" && host.has("fs.list") && host.has("fs.read") && ownGrantId());
  }

  /** 列 <own>/plugins 下的子目录名；目录不存在 → 空数组（正常情况）。 */
  function listPrivateIds(grant) {
    return host.call("fs.list", { dir: grant, rel: "plugins" }).then(function (res) {
      var items = (res && res.items) || [];
      return items.filter(function (it) { return it.is_dir; }).map(function (it) { return it.name; });
    }, function (e) {
      if (e && e.code === "ENOENT") return [];
      throw e;
    });
  }

  function readPrivateText(grant, id, file) {
    return host.call("fs.read", { dir: grant, rel: "plugins/" + id + "/" + file }).then(function (res) {
      if (!res || res.encoding !== "utf8") throw err("EIO", "不是 UTF-8 文本");
      return res.data;
    });
  }

  /** L1：静态清单（静态站不能列目录，所以由 CI 校验清单与实际目录一致）。 */
  function listBuiltinIds() {
    if (typeof global.fetch !== "function") return Promise.resolve([]);
    return global.fetch("plugins/index.json", { cache: "no-cache" }).then(function (res) {
      if (!res.ok) return [];
      return res.json();
    }).then(function (list) {
      return Array.isArray(list) ? list.filter(function (x) { return typeof x === "string"; }) : [];
    }).catch(function () { return []; });
  }

  function fetchBuiltinText(id, file) {
    return global.fetch("plugins/" + id + "/" + file, { cache: "no-cache" }).then(function (res) {
      if (!res.ok) throw err("ENOENT", "读取失败：" + file);
      return res.text();
    });
  }

  /* ---------------- 校验 ---------------- */

  function validateMeta(meta, dirId) {
    var errs = [];
    if (!meta || typeof meta !== "object" || Array.isArray(meta)) return ["plugin.json 不是对象"];
    if (!ID_RE.test(String(meta.id || ""))) errs.push("id 必须匹配 " + ID_RE);
    if (dirId && meta.id !== dirId) errs.push("id 与目录名不一致（目录=" + dirId + "）");
    if (!meta.name) errs.push("缺少 name");
    if (!meta.version) errs.push("缺少 version");
    if (Number(meta.api) !== API_VERSION) errs.push("api 版本不兼容（需要 " + API_VERSION + "）");
    var main = meta.main || "main.js";
    if (/[\\/]/.test(main) || main.indexOf("..") !== -1) errs.push("main 只能是同目录内的文件名");
    (meta.capabilities || []).forEach(function (c) {
      if (KNOWN_CAPS.indexOf(c) === -1) errs.push("未知能力：" + c);
    });
    (meta.hosts || []).forEach(function (h) {
      if (!HOST_RE.test(String(h))) errs.push("host 非法：" + h);
    });
    if (meta.config && !Array.isArray(meta.config)) errs.push("config 必须是数组");
    return errs;
  }

  function missingConfig(meta) {
    var cfg = mergedConfig(meta);
    // 声明了 service 的插件：标了 serviceManaged 的字段（典型是 baseUrl）由宿主托管，不需要用户填
    var managed = !!(meta && meta.service);
    return (meta.config || []).filter(function (f) {
      if (!f || !f.required) return false;
      if (managed && f.serviceManaged) return false;
      var v = cfg[f.key];
      return v === undefined || v === null || v === "";
    });
  }

  /* ---------------- 执行 ---------------- */

  /** 执行期把 XPlayerPlugins.define 变成一个"捕获器"；非加载期调用直接报错。 */
  function execute(id, code) {
    var box = { spec: null };
    var prevDefining = defining;
    defining = box;
    try {
      // 主世界执行：没有沙箱，文档 §7.3 已明说
      (new Function(code))();
    } finally {
      defining = prevDefining;
    }
    var spec = box.spec;
    if (!spec) throw err("EINVAL", "插件没有调用 XPlayerPlugins.define()");
    if (spec.id !== id) throw err("EINVAL", "define().id 与 plugin.json 不一致");
    if (typeof spec.create !== "function") throw err("EINVAL", "define() 缺少 create(ctx)");
    return spec;
  }

  function withTimeout(promise, ms, code) {
    return new Promise(function (resolve, reject) {
      var done = false;
      var t = global.setTimeout(function () {
        if (done) return;
        done = true;
        reject(err(code || "ETIMEOUT", "超时（" + ms + "ms）"));
      }, ms);
      Promise.resolve(promise).then(function (v) {
        if (done) return;
        done = true;
        global.clearTimeout(t);
        resolve(v);
      }, function (e) {
        if (done) return;
        done = true;
        global.clearTimeout(t);
        reject(e);
      });
    });
  }

  /**
   * 声明的主机逐个走 net.hosts.request（已批准的直接返回 approved）。
   *
   * 注意：壳的运行时授权**不接受通配符**（normalize_net_host 拒绝 `*`），
   * 而 manifest 的静态白名单支持 `*.example.com`。所以通配符只在这里跳过——
   * 它本来就该由 manifest 声明，不该走运行时批准。
   */
  function approveHosts(meta) {
    var all = meta.hosts || [];
    var hosts = all.filter(function (h) { return String(h).indexOf("*") === -1; });
    var skipped = all.length - hosts.length;
    if (skipped && global.console) {
      global.console.log("[plugins] " + meta.id + "：" + skipped + " 个通配符主机跳过运行时授权（需由 manifest 声明）");
    }
    if (!hosts.length) return Promise.resolve({ ok: true });
    if (!host || !host.has("net.hosts.request")) {
      return Promise.resolve({ ok: false, reason: "宿主不支持 net.hosts.request" });
    }
    var i = 0;
    function next() {
      if (i >= hosts.length) return Promise.resolve({ ok: true });
      var h = hosts[i++];
      return host.call("net.hosts.request", { host: h }).then(function (r) {
        if (r && r.approved === false) return { ok: false, reason: "用户拒绝：" + h };
        return next();
      }, function (e) {
        return { ok: false, reason: e.message || String(e) };
      });
    }
    return next();
  }

  /**
   * 配置里 type:"url" 的地址（如自己填的 Subsonic 服务器）也要走运行时批准：
   * 这类主机不可能写进 manifest，只能由用户在保存配置时授权一次。
   */
  function configUrls(meta, cfg) {
    var out = [];
    (meta.config || []).forEach(function (f) {
      if (!f || f.type !== "url") return;
      var v = cfg && cfg[f.key];
      if (!v) return;
      try {
        var u = new URL(String(v));
        // 壳托管的扩展逻辑地址（`<id>.svc.localhost` / `svc.localhost/<id>`）不直连，
        // 由壳内部转发，不需要用户再批准一次主机。
        if (u.hostname === "svc.localhost" || /\.svc\.localhost$/.test(u.hostname)) return;
        out.push(u);
      } catch (e) { /* 非法 URL 交给插件自己报错 */ }
    });
    return out;
  }

  function approveConfigHosts(meta, cfg) {
    var urls = configUrls(meta, cfg);
    if (!urls.length) return Promise.resolve({ ok: true });
    if (!host || !host.has("net.hosts.request")) {
      return Promise.resolve({ ok: false, reason: "宿主不支持 net.hosts.request" });
    }
    var i = 0;
    function next() {
      if (i >= urls.length) return Promise.resolve({ ok: true });
      var u = urls[i++];
      var scheme = u.protocol.replace(":", "");
      var port = u.port ? Number(u.port) : (scheme === "https" ? 443 : 80);
      return host.call("net.hosts.request", {
        host: u.hostname,
        port: port,
        scheme: scheme
      }).then(function (r) {
        if (r && r.approved === false) return { ok: false, reason: "用户拒绝：" + u.hostname };
        return next();
      }, function (e) {
        return { ok: false, reason: e.message || String(e) };
      });
    }
    return next();
  }

  /* ---------------- 加载 ---------------- */

  function setStatus(id, status, message) {
    var e = entries[id];
    if (!e) return;
    e.status = status;
    e.error = message || "";
    if (status === "error") patchState(id, { lastError: message || "unknown" });
  }

  function load(id) {
    var e = entries[id];
    if (!e) return Promise.reject(err("ENOENT", "没有这个插件"));
    setStatus(id, "loading");

    if (missingConfig(e.meta).length) {
      setStatus(id, "need-config", "缺少必填配置：" + missingConfig(e.meta).map(function (f) { return f.label || f.key; }).join("、"));
      emit();
      return Promise.resolve(e);
    }

    return approveHosts(e.meta).then(function (r) {
      if (!r.ok) return r;
      return approveConfigHosts(e.meta, mergedConfig(e.meta));
    }).then(function (r) {
      if (!r.ok) {
        setStatus(id, "host-denied", r.reason);
        emit();
        return e;
      }
      return withTimeout(Promise.resolve().then(function () {
        var spec = execute(id, e.code);
        var ctx = makeCtx(id, e.meta);
        var behavior = spec.create(ctx);
        e.spec = spec;
        e.ctx = ctx;
        e.behavior = behavior;
        // 桥进现有的音源注册表：UI 与播放路径都复用 sources.js
        global.XPlayerSources.define({
          id: id,
          name: e.meta.name,
          icon: e.meta.icon || "",
          capabilities: e.meta.capabilities || ["search", "resolve"],
          hosts: e.meta.hosts || [],
          create: function () { return behavior; }
        });
        e.fingerprint = fingerprintOf(e);
        patchState(id, { fingerprint: e.fingerprint, enabled: true, lastError: "" });
        setStatus(id, "ready");
        emit();
        return e;
      }), LOAD_TIMEOUT_MS).catch(function (ex) {
        setStatus(id, "error", (ex && ex.message) || String(ex));
        if (global.console) global.console.warn("[plugins] 加载失败 " + id, ex);
        emit();
        return e;
      });
    });
  }

  function fingerprintOf(e) {
    return hash(e.meta.id + "|" + JSON.stringify(e.meta) + "|" + e.code);
  }

  function makeCtx(id, meta) {
    // 复用 sources.js 的 ctx（fetch/storage/log/now 都在那儿），避免两套实现漂移
    var base = (global.XPlayerSources && global.XPlayerSources.__ctx)
      ? global.XPlayerSources.__ctx(id)
      : null;
    if (!base) throw err("EUNSUPPORTED", "音源运行时未加载（sources.js）");
    base.config = mergedConfig(meta);
    base.unofficial = !!meta.unofficial;
    // 宿主托管的插件：逻辑地址（svc.localhost）由壳给，只活在内存里
    base.serviceBase = (entries[id] && entries[id].serviceBase) || "";
    return base;
  }

  /**
   * 运行时注入宿主托管的扩展地址（`svc.start` 返回的逻辑地址）。
   * 只改内存，**不写 localStorage**：地址/端口不是用户配置，写进配置反而会随换端口失效。
   * 插件侧读 `ctx.serviceBase`（没有则回退 `ctx.config.baseUrl`，兼容无壳/旧壳）。
   */
  function setServiceBase(id, url) {
    var e = entries[id];
    var v = String(url || "").replace(/\/+$/, "");
    if (e) {
      e.serviceBase = v;
      if (e.ctx) e.ctx.serviceBase = v;
    }
    return v;
  }

  function serviceBaseOf(id) {
    var e = entries[id];
    return (e && e.serviceBase) || "";
  }

  /* ---------------- 扫描 ---------------- */

  function legacyCleanupRemoveConfigKey(id) {
    try { global.localStorage.removeItem(CONFIG_KEY + id); } catch (e) { /* 忽略 */ }
  }
  function legacyCleanupRemoveStateEnabled(id) {
    try {
      var s = readState();
      if (!s[id] || !hasOwn(s[id], "enabled")) return;
      delete s[id].enabled;
      if (!Object.keys(s[id]).length) delete s[id];
      writeState(s);
    } catch (e) { /* 忽略 */ }
  }

  function scanNow() {
    var found = [];

    function addBuiltin() {
      return listBuiltinIds().then(function (ids) {
        return ids.reduce(function (p, id) {
          return p.then(function () {
            return Promise.all([
              fetchBuiltinText(id, "plugin.json"),
              fetchBuiltinText(id, "main.js").catch(function () { return null; })
            ]).then(function (pair) {
              found.push({ id: id, origin: "builtin", metaText: pair[0], code: pair[1] });
            }).catch(function () { /* 单个内置插件坏掉不影响其它 */ });
          });
        }, Promise.resolve());
      });
    }

    function addPrivate() {
      if (!canScanPrivate()) return Promise.resolve();
      var grant = ownGrantId();
      return listPrivateIds(grant).then(function (ids) {
        return ids.reduce(function (p, id) {
          return p.then(function () {
            return readPrivateText(grant, id, "plugin.json").then(function (metaText) {
              return readPrivateText(grant, id, "main.js").then(function (code) {
                found.push({ id: id, origin: "private", metaText: metaText, code: code });
              });
            }).catch(function (ex) {
              found.push({ id: id, origin: "private", invalid: (ex && ex.message) || String(ex) });
            });
          });
        }, Promise.resolve());
      });
    }

    function addShared() {
      if (!host || !host.has || !host.has("pkg.list")) return Promise.resolve();
      return host.call("pkg.list", {}).then(function (r) {
        var ids = ((r && r.plugins) || [])
          .map(function (p) { return p && p.id; })
          .filter(function (id) { return typeof id === "string" && ID_RE.test(id); });
        return ids.reduce(function (p, id) {
          return p.then(function () {
            // 同名时 L1 / 私有优先：共享版不顶替已有来源
            if (found.some(function (f) { return f.id === id; })) return;
            return Promise.all([
              host.call("pkg.read", { id: id, file: "plugin.json" }),
              host.call("pkg.read", { id: id, file: "main.js" }).catch(function () { return null; })
            ]).then(function (pair) {
              var m = pair[0], c = pair[1];
              if (!m || m.encoding !== "utf8") return;
              found.push({
                id: id,
                origin: "shared",
                metaText: m.data,
                code: c && c.encoding === "utf8" ? c.data : null
              });
            }).catch(function () { /* 单个共享插件坏掉不影响其它 */ });
          });
        }, Promise.resolve());
      }).catch(function () { return []; });
    }

    return addBuiltin().then(addPrivate).then(addShared).then(function () {
      // 固定配置文件 + secrets.json 的读取先于扫描完成：插件初始化必须等密钥加载完成
      return loadPersistent(true);
    }).then(function () {
      // 重建注册表（保留未变的 ready 状态）
      var prev = entries;
      entries = Object.create(null);
      var state = readState();
      var pendingConfig = Object.create(null);
      var pendingSecrets = Object.create(null);
      var cleanups = [];

      found.forEach(function (f) {
        var e = { id: f.id, origin: f.origin, meta: null, code: f.code || "", status: "discovered", error: "" };
        if (f.invalid) {
          e.status = "invalid";
          e.error = f.invalid;
          entries[f.id] = e;
          return;
        }
        var meta;
        try {
          meta = JSON.parse(f.metaText);
        } catch (ex) {
          e.status = "invalid";
          e.error = "plugin.json 不是合法 JSON";
          entries[f.id] = e;
          return;
        }
        var errs = validateMeta(meta, f.id);
        if (errs.length) {
          e.status = "invalid";
          e.error = errs.join("；");
          e.meta = meta;
          entries[f.id] = e;
          return;
        }
        e.meta = meta;
        e.fingerprint = fingerprintOf(e);
        var st = state[f.id] || {};

        if (!isShellMode()) {
          /* 浏览器模式：沿用旧 localStorage 状态（行为不变） */
          e.enabled = !!st.enabled;
          e.fingerprintChanged = !!(st.fingerprint && st.fingerprint !== e.fingerprint);
          if (!e.enabled) e.status = "disabled";
          else if (e.fingerprintChanged) e.status = "need-confirm";
          else e.status = "pending-load";
        } else {
          /* 壳内：enabled 来自 config.json；旧 localStorage 的 enabled/配置只读一次并迁出。
           * 派生状态（fingerprint/lastError）继续留在 localStorage，不进 config。 */
          var legacyCfg = readLegacyConfig(f.id);
          var entryExists = !!pluginEntries[f.id];
          var legacyEnabled = typeof st.enabled === "boolean" ? st.enabled : null;
          var enabled = false;
          var enabledFromLegacy = false;
          if (entryExists) enabled = pluginEntries[f.id].enabled === true;
          else if (legacyEnabled !== null) { enabled = legacyEnabled; enabledFromLegacy = true; }

          var publicCfg = clone(pluginConfigs[f.id] || {});
          var secretCfg = clone(pluginSecrets[f.id] || {});
          var cfgChanged = false;
          var secChanged = false;
          if (legacyCfg.exists && !legacyCfg.invalid) {
            Object.keys(legacyCfg.values).forEach(function (k) {
              var v = legacyCfg.values[k];
              if (isSecretKey(meta, k)) {
                // 凭据字段移入 secrets.json；已有值以 secrets.json 为准
                if (!hasOwn(secretCfg, k) && v !== undefined && v !== null && v !== "") {
                  secretCfg[k] = clone(v);
                  secChanged = true;
                }
              } else if (!hasOwn(publicCfg, k)) {
                // 非敏感字段进 config.plugins.<id>.config；已有值以 config.json 为准
                publicCfg[k] = clone(v);
                cfgChanged = true;
              }
            });
          }
          if (legacyCfg.exists && legacyCfg.invalid && global.console) {
            global.console.warn("[plugins] " + f.id + " 的旧配置不是合法 JSON，保留旧键不迁移");
          }

          var needEntry = enabledFromLegacy || cfgChanged ||
            (!entryExists && legacyCfg.exists && !legacyCfg.invalid && Object.keys(publicCfg).length > 0);
          if (needEntry) {
            pendingConfig[f.id] = { enabled: enabled, config: publicCfg };
            pluginEntries[f.id] = { enabled: enabled };
          }
          if (secChanged) pendingSecrets[f.id] = secretCfg;
          pluginConfigs[f.id] = publicCfg;
          pluginSecrets[f.id] = secretCfg;

          e.enabled = enabled;
          e.fingerprintChanged = !!(st.fingerprint && st.fingerprint !== e.fingerprint);
          if (!e.enabled) e.status = "disabled";
          // enabled 是意图不是信任：本机没有上次确认过的指纹时必须重新确认
          else if (!st.fingerprint || e.fingerprintChanged) e.status = "need-confirm";
          else e.status = "pending-load";

          var clean = {
            id: f.id,
            configKey: legacyCfg.exists && !legacyCfg.invalid,
            stateEnabled: legacyEnabled !== null,
            needConfig: !!pendingConfig[f.id],
            needSecrets: !!pendingSecrets[f.id]
          };
          if (clean.configKey || clean.stateEnabled) cleanups.push(clean);
        }

        // 保留上一次成功加载的实例（同指纹时不必重新执行）
        if (prev[f.id] && prev[f.id].behavior && prev[f.id].fingerprint === e.fingerprint) {
          e.behavior = prev[f.id].behavior;
          e.spec = prev[f.id].spec;
          // 托管地址是会话内的运行时状态，重建 entries 时要一起带过去：
          // 丢了它插件会退回「引擎未启动」（服务其实还在跑，壳也不会再告诉页面地址）。
          e.ctx = prev[f.id].ctx;
          e.serviceBase = prev[f.id].serviceBase || "";
          e.status = "ready";
        }
        entries[f.id] = e;
      });

      // 停掉已经消失的插件在 sources 注册表里的条目
      Object.keys(prev).forEach(function (id) {
        if (!entries[id] && global.XPlayerSources && global.XPlayerSources.remove) {
          global.XPlayerSources.remove(id);
        }
      });

      // 一次性迁移：把旧 localStorage 的配置/启用状态写进固定文件
      var configWrite = Promise.resolve(true);
      if (isShellMode() && Object.keys(pendingConfig).length) {
        configWrite = !configLoaded ? Promise.resolve(false) : SCFG.update(function (raw) {
          if (!isObj(raw.plugins)) raw.plugins = {};
          Object.keys(pendingConfig).forEach(function (id) {
            var cur = isObj(raw.plugins[id]) ? raw.plugins[id] : {};
            var p = pendingConfig[id];
            if (typeof p.enabled === "boolean") cur.enabled = p.enabled;
            if (p.config !== undefined) cur.config = clone(p.config);
            raw.plugins[id] = cur;
          });
          return true;
        }).then(function () { return true; }, function (e) {
          if (global.console) global.console.warn("[plugins] 迁移插件配置失败（保留旧键，下次重试）", e);
          return false;
        });
      }
      var secretsWrite = Promise.resolve(true);
      if (isShellMode() && Object.keys(pendingSecrets).length) {
        secretsWrite = !secretsLoaded ? Promise.resolve(false) : SCFG.updateJson(SECRETS_FILE, function (all) {
          if (!isObj(all)) all = {};
          Object.keys(pendingSecrets).forEach(function (id) {
            var sec = pendingSecrets[id];
            if (isObj(sec) && Object.keys(sec).length) all[id] = clone(sec);
            else delete all[id];
          });
          return true;
        }, { backup: true }).then(function () { return true; }, function (e) {
          if (global.console) global.console.warn("[plugins] 迁移插件凭据失败（保留旧键，下次重试）", e);
          return false;
        });
      }

      return Promise.all([configWrite, secretsWrite]).then(function (res) {
        var cfgOk = res[0];
        var secOk = res[1];
        cleanups.forEach(function (c) {
          if (c.configKey) {
            var ok = (!c.needConfig || cfgOk) && (!c.needSecrets || secOk);
            if (ok) legacyCleanupRemoveConfigKey(c.id);
          }
          if (c.stateEnabled) {
            if (!c.needConfig || cfgOk) legacyCleanupRemoveStateEnabled(c.id);
          }
        });

        return preparePluginData().then(function () {
          scanning = false;
          emit();

          // 已启用且未变化 → 自动加载
          var jobs = Object.keys(entries).filter(function (id) { return entries[id].status === "pending-load"; });
          return jobs.reduce(function (p, id) {
            return p.then(function () { return load(id); });
          }, Promise.resolve()).then(function () { return api.list(); });
        });
      });
    });
  }

  function preparePluginData() {
    var pd = global.XPlayerPluginData;
    if (!pd || typeof pd.enabled !== "function" || !pd.enabled() ||
        typeof pd.prepare !== "function") {
      return Promise.resolve();
    }
    return Object.keys(entries).reduce(function (p, id) {
      return p.then(function () {
        var meta = entries[id] && entries[id].meta;
        if (!meta) return null;
        return pd.prepare(id, meta).catch(function (e) {
          if (global.console) global.console.warn("[plugins] 准备插件数据失败", id, e);
        });
      });
    }, Promise.resolve());
  }

  function reportL1Inventory(list) {
    if (!host || typeof host.has !== "function" || !host.has("plugin.report") ||
        typeof host.call !== "function") {
      return Promise.resolve(list);
    }
    var items = (list || []).filter(function (p) { return p && p.origin === "builtin"; })
      .map(function (p) { return { id: p.id, version: p.version || "" }; });
    return host.call("plugin.report", { plugins: items }).then(function () { return list; },
      function (e) {
        if (global.console) global.console.warn("[plugins] 上报 L1 插件清单失败", e);
        return list;
      });
  }

  function scan() {
    if (scanning) return Promise.resolve(api.list());
    scanning = true;
    return scanNow().then(reportL1Inventory).catch(function (ex) {
      scanning = false;
      emit();
      throw ex;
    });
  }

  /* ---------------- 对外 API ---------------- */

  var api = null;
  api = {
    version: API_VERSION,

    /** 插件在加载期调用；非加载期调用视为错误。 */
    define: function (spec) {
      if (!defining) throw err("EINVAL", "define() 只能在加载期调用");
      defining.spec = spec;
    },

    init: function () {
      var wait = (host && host.ready) ? host.ready : Promise.resolve();
      return wait.then(function () { return scan(); }).catch(function (e) {
        if (global.console) global.console.warn("[plugins] 扫描失败", e);
        return api.list();
      });
    },

    rescan: scan,

    /** 宿主托管扩展的逻辑地址：运行时注入 / 查询（不落 localStorage，端口换了也不用改配置）。 */
    setServiceBase: setServiceBase,
    serviceBaseOf: serviceBaseOf,

    list: function () {
      return Object.keys(entries).map(function (id) {
        var e = entries[id];
        return {
          id: id,
          name: (e.meta && e.meta.name) || id,
          version: (e.meta && e.meta.version) || "",
          api: e.meta ? e.meta.api : null,
          origin: e.origin,
          unofficial: !!(e.meta && e.meta.unofficial),
          notice: (e.meta && e.meta.notice) || "",
          description: (e.meta && e.meta.description) || "",
          capabilities: (e.meta && e.meta.capabilities) || [],
          hosts: (e.meta && e.meta.hosts) || [],
          config: (e.meta && e.meta.config) || [],
          configValues: e.meta ? mergedConfig(e.meta) : {},
          autoDiscover: (e.meta && e.meta.autoDiscover) || null,
          /** 可选：应用自带的插件（壳只做开关 + 转发，v0.4 `svc.*`）。 */
          service: (e.meta && e.meta.service) || null,
          missingConfig: e.meta ? missingConfig(e.meta).map(function (f) { return f.key; }) : [],
          fingerprint: e.fingerprint || "",
          fingerprintChanged: !!e.fingerprintChanged,
          status: e.status,
          error: e.error || "",
          enabled: !!e.enabled
        };
      }).sort(function (a, b) {
        if (a.origin !== b.origin) return a.origin === "builtin" ? -1 : 1;
        return a.name.localeCompare(b.name);
      });
    },

    /** 诊断快照：供 plugin-check.html 展示与导出（不含任何凭证值） */
    diagnostics: function () {
      var caps = (host && host.state && host.state.caps) ? host.state.caps : [];
      var granted = (host && host.state && host.state.granted) ? host.state.granted : [];
      var safe = api.list().map(function (p) {
        var copy = {};
        Object.keys(p).forEach(function (k) {
          if (k === "configValues") return; // 配置值可能含密码，永不导出
          copy[k] = p[k];
        });
        copy.configKeys = (p.config || []).map(function (f) { return f.key; });
        return copy;
      });
      return {
        generatedAt: new Date().toISOString(),
        apiVersion: API_VERSION,
        host: host ? {
          kind: host.state.kind,
          shell: host.state.shellVersion,
          bridge: host.state.bridgeVersion,
          caps: caps.map(function (c) { return c.name; }),
          granted: granted
        } : null,
        ownGrant: ownGrantId(),
        canScanPrivate: canScanPrivate(),
        plugins: safe
      };
    },

    enable: function (id) {
      var e = entries[id];
      if (!e) return Promise.reject(err("ENOENT", "没有这个插件"));
      if (e.status === "invalid") return Promise.reject(err("EINVAL", e.error));
      if (e.status === "need-confirm" || e.fingerprintChanged) {
        setStatus(id, "need-confirm", "插件文件有变化，需要重新确认");
        emit();
        return Promise.resolve(e);
      }
      return writeEnabled(id, true).then(function () {
        // 用户显式启用即确认当前这份插件文件；指纹仍只存本机（派生状态不进 config）
        patchState(id, { fingerprint: e.fingerprint });
        e.enabled = true;
        return load(id);
      });
    },

    /** UI 确认过（首次启用 / 指纹变化）后调用。 */
    confirm: function (id) {
      var e = entries[id];
      if (!e) return Promise.reject(err("ENOENT", "没有这个插件"));
      return writeEnabled(id, true).then(function () {
        patchState(id, { fingerprint: e.fingerprint });
        e.enabled = true;
        e.fingerprintChanged = false;
        return load(id);
      });
    },

    disable: function (id) {
      var e = entries[id];
      if (!e) return Promise.reject(err("ENOENT", "没有这个插件"));
      return writeEnabled(id, false).then(function () {
        e.enabled = false;
        e.behavior = null;
        e.spec = null;
        e.ctx = null;
        e.serviceBase = "";
        if (global.XPlayerSources && global.XPlayerSources.remove) global.XPlayerSources.remove(id);
        setStatus(id, "disabled");
        emit();
        return e;
      });
    },

    remove: function (id) {
      var e = entries[id];
      if (!e) return Promise.reject(err("ENOENT", "没有这个插件"));
      if (e.origin !== "private") return Promise.reject(err("EPERM", "内置插件不能删除"));
      var grant = ownGrantId();
      if (!grant) return Promise.reject(err("EUNSUPPORTED", "没有私有目录授权"));
      return host.call("fs.remove", { dir: grant, rel: "plugins/" + id, recursive: true }).then(function () {
        return removePersistent(id);
      }).then(function () {
        if (global.XPlayerSources && global.XPlayerSources.remove) global.XPlayerSources.remove(id);
        delete entries[id];
        emit();
        return true;
      });
    },

    configure: function (id, values) {
      var e = entries[id];
      if (!e) return Promise.reject(err("ENOENT", "没有这个插件"));
      // 壳内先等固定文件（含 secrets.json）读完，保存才不会把别的字段抹掉
      return ensureStore().then(function () {
        var before = JSON.stringify(configOf(id));
        return Promise.resolve(saveConfig(id, values || {}, e.meta)).then(function () {
          var changed = before !== JSON.stringify(configOf(id));
          // 保存后先确保「配置里的地址」已获主机授权，再决定是否（重新）加载
          return approveConfigHosts(e.meta, mergedConfig(e.meta)).then(function (r) {
            if (!r.ok) {
              setStatus(id, "host-denied", r.reason);
              emit();
              return false;
            }
            // 运行中的插件 ctx.config 是加载时拍的快照：配置变了必须重载，
            // 否则界面显示「已保存」但搜索/解析还在用旧地址。
            // need-confirm / invalid 例外：插件文件变了必须先让用户确认，不能借保存配置绕过。
            var blocked = e.status === "need-confirm" || e.status === "invalid";
            var needsReload = !blocked && e.enabled && (changed ||
              e.status === "need-config" || e.status === "host-denied" || e.status === "pending-load");
            if (needsReload) {
              return load(id).then(function () { return true; });
            }
            if (e.behavior && e.spec && typeof e.spec.configChanged === "function") {
              return Promise.resolve(e.spec.configChanged(mergedConfig(e.meta))).then(function () { return true; }, function () { return true; });
            }
            return true;
          });
        });
      });
    },

    test: function (id) {
      var e = entries[id];
      if (!e || !e.spec || typeof e.spec.test !== "function") {
        return Promise.resolve({ ok: false, message: "该插件没有提供测试" });
      }
      var cfg = mergedConfig(e.meta);
      // 托管模式下地址不在配置里，测试也要用运行时注入的那个
      if (e.serviceBase) cfg.baseUrl = e.serviceBase;
      return withTimeout(Promise.resolve(e.spec.test(cfg, e.ctx)), 8000)
        .catch(function (ex) { return { ok: false, message: (ex && ex.message) || String(ex) }; });
    },

    configOf: configOf,
    isSecretToken: isSecretToken,
    secretReplacements: secretReplacements,
    mediaUrl: mediaUrl,
    onChange: function (fn) {
      listeners.push(fn);
      return function () {
        var i = listeners.indexOf(fn);
        if (i >= 0) listeners.splice(i, 1);
      };
    }
  };

  global.XPlayerPlugins = api;
  // 壳内先用注入快照填一份内存镜像（首屏/早期调用可见），scan 时再以固定文件为准重读
  seedFromInjected();

  // 自启：等宿主握手完成后扫描（不阻塞首屏；失败只记警告）
  // 集成测试可置 window.__XPLAYER_NO_PLUGIN_AUTOINIT__ = true 关掉自动扫描，保证时序确定
  if (!global.__XPLAYER_NO_PLUGIN_AUTOINIT__) {
    global.setTimeout(function () {
      api.init().catch(function (e) {
        if (global.console) global.console.warn("[plugins] 初始化失败", e);
      });
    }, 800);
  }
})(window);
