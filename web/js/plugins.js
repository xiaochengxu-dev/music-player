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

  function readState() {
    try { return JSON.parse(global.localStorage.getItem(STATE_KEY) || "{}"); } catch (e) { return {}; }
  }
  function writeState(s) {
    try { global.localStorage.setItem(STATE_KEY, JSON.stringify(s)); } catch (e) {}
  }
  function patchState(id, patch) {
    var s = readState();
    s[id] = Object.assign({}, s[id] || {}, patch);
    writeState(s);
  }
  function configOf(id) {
    try { return JSON.parse(global.localStorage.getItem(CONFIG_KEY + id) || "{}"); } catch (e) { return {}; }
  }
  function saveConfig(id, cfg) {
    try { global.localStorage.setItem(CONFIG_KEY + id, JSON.stringify(cfg || {})); } catch (e) {}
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

  function scan() {
    if (scanning) return Promise.resolve(api.list());
    scanning = true;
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
      // 重建注册表（保留未变的 ready 状态）
      var prev = entries;
      entries = Object.create(null);
      var state = readState();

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
        e.enabled = !!st.enabled;
        e.fingerprintChanged = !!(st.fingerprint && st.fingerprint !== e.fingerprint);
        if (!e.enabled) e.status = "disabled";
        else if (e.fingerprintChanged) e.status = "need-confirm";
        else e.status = "pending-load";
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

      scanning = false;
      emit();

      // 已启用且未变化 → 自动加载
      var jobs = Object.keys(entries).filter(function (id) { return entries[id].status === "pending-load"; });
      return jobs.reduce(function (p, id) {
        return p.then(function () { return load(id); });
      }, Promise.resolve()).then(function () { return api.list(); });
    }).catch(function (ex) {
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
      patchState(id, { enabled: true });
      e.enabled = true;
      return load(id);
    },

    /** UI 确认过（首次启用 / 指纹变化）后调用。 */
    confirm: function (id) {
      var e = entries[id];
      if (!e) return Promise.reject(err("ENOENT", "没有这个插件"));
      patchState(id, { enabled: true });
      e.enabled = true;
      e.fingerprintChanged = false;
      return load(id);
    },

    disable: function (id) {
      var e = entries[id];
      if (!e) return Promise.reject(err("ENOENT", "没有这个插件"));
      patchState(id, { enabled: false });
      e.enabled = false;
      e.behavior = null;
      e.spec = null;
      e.ctx = null;
      e.serviceBase = "";
      if (global.XPlayerSources && global.XPlayerSources.remove) global.XPlayerSources.remove(id);
      setStatus(id, "disabled");
      emit();
      return Promise.resolve(e);
    },

    remove: function (id) {
      var e = entries[id];
      if (!e) return Promise.reject(err("ENOENT", "没有这个插件"));
      if (e.origin !== "private") return Promise.reject(err("EPERM", "内置插件不能删除"));
      var grant = ownGrantId();
      if (!grant) return Promise.reject(err("EUNSUPPORTED", "没有私有目录授权"));
      return host.call("fs.remove", { dir: grant, rel: "plugins/" + id, recursive: true }).then(function () {
        var s = readState();
        delete s[id];
        writeState(s);
        try { global.localStorage.removeItem(CONFIG_KEY + id); } catch (err2) {}
        if (global.XPlayerSources && global.XPlayerSources.remove) global.XPlayerSources.remove(id);
        delete entries[id];
        emit();
        return true;
      });
    },

    configure: function (id, values) {
      var e = entries[id];
      if (!e) return Promise.reject(err("ENOENT", "没有这个插件"));
      var before = JSON.stringify(configOf(id));
      saveConfig(id, values || {});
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
    },

    test: function (id) {
      var e = entries[id];
      if (!e || !e.spec || typeof e.spec.test !== "function") {
        return Promise.resolve({ ok: false, message: "该插件没有提供测试" });
      }
      var cfg = mergedConfig(e.meta);
      // 托管模式下地址不在配置里，测试也要用运行时注入的那个
      if (e.serviceBase) cfg.baseUrl = e.serviceBase;
      return withTimeout(Promise.resolve(e.spec.test(cfg)), 8000)
        .catch(function (ex) { return { ok: false, message: (ex && ex.message) || String(ex) }; });
    },

    configOf: configOf,
    onChange: function (fn) {
      listeners.push(fn);
      return function () {
        var i = listeners.indexOf(fn);
        if (i >= 0) listeners.splice(i, 1);
      };
    }
  };

  global.XPlayerPlugins = api;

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
