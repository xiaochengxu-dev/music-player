/* XPlayer 偏好统一存取（v3）—— 主题 / 换皮 / 界面偏好
 *
 * 为什么单独一个文件：
 *   以前主题只存在迷你播放器（xplayer.mini.prefs），大界面既不读也不写，
 *   于是「迷你切了浅色，回大界面又变黑」。现在这里是**唯一持久化与 DOM 应用者**，
 *   其它页面（歌词窗、迷你视图）通过 BroadcastChannel 同步，重启也记得。
 *
 * v3（XShell 固定配置）：
 *   - XShell 里主题/偏好以 <AppData>/config.json 为唯一真值（xshell/docs/应用配置规范.md）：
 *     主题写标准 `theme`（mode/skin/customAccent/density/motion），其余偏好写 `app`；
 *     写回走 XPlayerConfig（读最新 → 只改自己动的字段 → 写回），不抹掉未知字段；
 *   - 旧 `xplayer.prefs` / 旧散键 / `xplayer.mini.prefs` 只读一次，合并进 config 后删除，
 *     之后壳内不再双写 localStorage（浏览器模式继续保持 localStorage，不迁移）；
 *   - 读初值用壳在文档开始时同步注入的 `window.__XSHELL__.config`，首屏不闪。
 *
 * 浏览器/无注入（或旧缓存里没有 config.js）时行为与 v2 完全一致。
 *
 * 用法：
 *   XPlayerPrefs.get()               → { theme, skin }（老接口，保持不变）
 *   XPlayerPrefs.getAll()            → 全部偏好（含 v2 字段）
 *   XPlayerPrefs.configure(patch)    → 合并 · 落盘 · 应用 · 广播（返回是否有变化）
 *   XPlayerPrefs.setTheme / setSkin  → 单字段快捷方式
 *   XPlayerPrefs.onChange(fn)        → 任意来源（本窗/跨窗）改动后回调，参数是 getAll()
 *   ?theme=light&skin=jade           → 调试/深链临时覆盖（默认不落盘）
 *
 * 加载位置：放在 <head> 里（紧跟在 theme-color 之后），避免切页时闪一下旧主题。
 */
(function (global) {
  "use strict";

  var KEY = "xplayer.prefs";
  var SCHEMA = 2;

  var LEGACY_KEY = "xplayer.mini.prefs";      // 旧迷你播放器偏好（mode/pin/viz，另含 theme/skin 副本）
  var LEGACY_MAP = [
    { key: "xplayer.overlayFontSize", field: "overlayFontSize" },
    { key: "xplayer.overlayStyle", field: "overlayStyle" },
    { key: "xplayer.download.autoPlaylist.v1", field: "downloadPlaylist" },
    { key: "xplayer.searchSort", field: "searchSort" },
    { key: "xplayer.main.size", field: "mainSize" }
  ];

  var THEMES = { dark: 1, light: 1 };
  var SKINS = { amber: 1, jade: 1, azure: 1, violet: 1, crimson: 1 };
  var DENSITIES = { comfortable: 1, compact: 1 };
  var OVERLAY_STYLES = { "two-line": 1, "single-line": 1 };
  var SORTS = { relevance: 1, duration: 1, format: 1, title: 1 };
  var MINI_MODES = { bar: 1, player: 1, "player-list": 1 };
  var MINI_VIZ = { bars: 1, wave: 1 };

  /* 标准 config 的 theme 枚举（规范 §3）。customAccent 单独处理。 */
  var STD_MODES = { dark: 1, light: 1, system: 1 };
  var STD_SKINS = { amber: 1, jade: 1, azure: 1, violet: 1, crimson: 1, slate: 1, custom: 1 };
  var STD_DENSITIES = { compact: 1, default: 1, comfortable: 1 };
  var STD_MOTIONS = { full: 1, subtle: 1, reduced: 1, none: 1 };
  var ACCENT_RE = /^#[0-9a-fA-F]{6}$/;

  /* 进 config.app 的 XPlayer 私有偏好（schema 是 App 内部版本号，规范 §2 允许放 app） */
  var APP_FIELDS = ["schema", "desktopLyric", "overlayFontSize", "overlayStyle", "downloadPlaylist", "searchSort", "mainSize", "mini"];

  var DEFAULT = {
    schema: SCHEMA,
    theme: "dark",
    skin: "amber",
    density: "comfortable",
    desktopLyric: true,
    overlayFontSize: 36,
    overlayStyle: "two-line",
    downloadPlaylist: false,
    searchSort: "relevance",
    mainSize: { w: 1200, h: 800 },
    mini: { mode: "player", pin: false, viz: "bars" }
  };

  var CFG = global.XPlayerConfig || null;
  var SHELL = !!(CFG && typeof CFG.isShell === "function" && CFG.isShell());

  var prefs = null;
  var storedBase = null;      // URL 覆盖前的落盘值（避免把 ?theme= 写进存储）
  var urlOverride = null;     // { theme?, skin? }
  var userSet = {};           // 用户显式 configure 过的字段（覆盖 URL 临时值）
  var subscribers = [];
  var channel = null;

  function isObj(v) {
    return !!v && typeof v === "object" && !Array.isArray(v);
  }
  function has(obj, key) {
    return !!obj && Object.prototype.hasOwnProperty.call(obj, key);
  }
  function clone(v) {
    if (v === undefined) return undefined;
    try { return JSON.parse(JSON.stringify(v)); } catch (e) { return v; }
  }
  function warn(msg, err) {
    if (global.console) global.console.warn("[prefs] " + msg, err || "");
  }

  function clampSize(n) {
    var v = Number(n);
    if (!isFinite(v)) return DEFAULT.overlayFontSize;
    return Math.max(24, Math.min(72, Math.round(v)));
  }

  function sanitizeSizePair(obj) {
    var out = { w: DEFAULT.mainSize.w, h: DEFAULT.mainSize.h };
    if (obj && typeof obj === "object") {
      var w = Number(obj.w);
      var h = Number(obj.h);
      if (isFinite(w) && w >= 320 && w <= 8000) out.w = Math.round(w);
      if (isFinite(h) && h >= 240 && h <= 8000) out.h = Math.round(h);
    }
    return out;
  }

  function sanitizeMini(obj) {
    var out = { mode: DEFAULT.mini.mode, pin: false, viz: DEFAULT.mini.viz };
    if (obj && typeof obj === "object") {
      if (MINI_MODES[obj.mode]) out.mode = obj.mode;
      if (typeof obj.pin === "boolean") out.pin = obj.pin;
      else if (obj.pin != null) out.pin = !!obj.pin;
      if (MINI_VIZ[obj.viz]) out.viz = obj.viz;
    }
    return out;
  }

  function sanitize(obj, base) {
    var b = base || DEFAULT;
    var out = {
      schema: SCHEMA,
      theme: b.theme,
      skin: b.skin,
      density: b.density,
      desktopLyric: b.desktopLyric,
      overlayFontSize: b.overlayFontSize,
      overlayStyle: b.overlayStyle,
      downloadPlaylist: b.downloadPlaylist,
      searchSort: b.searchSort,
      mainSize: sanitizeSizePair(b.mainSize),
      mini: sanitizeMini(b.mini)
    };
    if (!obj || typeof obj !== "object") return out;

    if (THEMES[obj.theme]) out.theme = obj.theme;
    if (SKINS[obj.skin]) out.skin = obj.skin;
    if (DENSITIES[obj.density]) out.density = obj.density;
    if (typeof obj.desktopLyric === "boolean") out.desktopLyric = obj.desktopLyric;
    if (obj.overlayFontSize != null) out.overlayFontSize = clampSize(obj.overlayFontSize);
    if (OVERLAY_STYLES[obj.overlayStyle]) out.overlayStyle = obj.overlayStyle;
    if (typeof obj.downloadPlaylist === "boolean") out.downloadPlaylist = obj.downloadPlaylist;
    if (SORTS[obj.searchSort]) out.searchSort = obj.searchSort;
    if (obj.mainSize) out.mainSize = sanitizeSizePair(obj.mainSize);
    if (obj.mini) out.mini = sanitizeMini(obj.mini);
    return out;
  }

  function same(a, b) {
    return JSON.stringify(a) === JSON.stringify(b);
  }

  function safeParse(raw) {
    if (!raw) return null;
    try { return JSON.parse(raw); } catch (e) { return null; }
  }

  /** 旧散键 → v2 字段（只补缺失的，不覆盖已存的 v2 值）。 */
  function readLegacy() {
    var out = {};
    for (var i = 0; i < LEGACY_MAP.length; i += 1) {
      var m = LEGACY_MAP[i];
      try {
        var raw = global.localStorage.getItem(m.key);
        if (raw == null) continue;
        if (m.field === "downloadPlaylist") out.downloadPlaylist = raw === "1" || raw === "true";
        else if (m.field === "overlayFontSize") out.overlayFontSize = raw;
        else if (m.field === "mainSize") out.mainSize = safeParse(raw);
        else out[m.field] = raw;
      } catch (e) { /* 隐私模式忽略 */ }
    }
    try {
      var mini = safeParse(global.localStorage.getItem(LEGACY_KEY));
      if (mini && typeof mini === "object") {
        out.mini = { mode: mini.mode, pin: mini.pin, viz: mini.viz };
      }
    } catch (e) { /* 忽略 */ }
    return out;
  }

  function readStore() {
    var raw = safeParse((function () {
      try { return global.localStorage.getItem(KEY); } catch (e) { return null; }
    })());
    if (raw && typeof raw === "object") {
      // v1（只有 theme/skin）→ 合并旧散键
      if (raw.schema !== SCHEMA) return Object.assign({}, readLegacy(), raw);
      return raw;
    }
    if (raw === null) {
      // 完全没有 v2 键：从旧键迁移
      var legacy = readLegacy();
      try {
        var oldMini = safeParse(global.localStorage.getItem(LEGACY_KEY));
        if (oldMini && oldMini.theme && !legacy.theme) legacy.theme = oldMini.theme;
        if (oldMini && oldMini.skin && !legacy.skin) legacy.skin = oldMini.skin;
      } catch (e) { /* 忽略 */ }
      return legacy;
    }
    return null;
  }

  function hasLegacyKeys() {
    try {
      if (global.localStorage.getItem(KEY) != null) return true;
      if (global.localStorage.getItem(LEGACY_KEY) != null) return true;
      for (var i = 0; i < LEGACY_MAP.length; i += 1) {
        if (global.localStorage.getItem(LEGACY_MAP[i].key) != null) return true;
      }
    } catch (e) { /* 隐私模式 */ }
    return false;
  }

  function clearLegacyKeys() {
    try {
      global.localStorage.removeItem(KEY);
      global.localStorage.removeItem(LEGACY_KEY);
      for (var i = 0; i < LEGACY_MAP.length; i += 1) {
        global.localStorage.removeItem(LEGACY_MAP[i].key);
      }
    } catch (e) { /* 忽略 */ }
  }

  function readQuery() {
    try {
      var p = new URLSearchParams(global.location.search);
      if (p.get("theme") || p.get("skin")) return { theme: p.get("theme"), skin: p.get("skin") };
    } catch (e) { /* 忽略 */ }
    return null;
  }

  /* ---------------- 标准 config ↔ XPlayer 偏好 ---------------- */

  function systemTheme() {
    try {
      if (global.matchMedia && global.matchMedia("(prefers-color-scheme: light)").matches) return "light";
    } catch (e) { /* 忽略 */ }
    return "dark";
  }

  function modeFromConfig(mode) {
    if (mode === "dark" || mode === "light") return mode;
    if (mode === "system") return systemTheme();
    return null;
  }

  function skinFromConfig(skin) {
    return SKINS[skin] ? skin : null;
  }

  function densityFromConfig(d) {
    if (d === "compact" || d === "comfortable") return d;
    if (d === "default") return "comfortable";   // 标准默认值 ↔ XPlayer 舒适
    return null;
  }

  /**
   * 合并两份来源：config.json 为准（字段存在即用），旧 localStorage 只补 config 缺的字段。
   * 这样「已有 config」不会因为残留旧键把用户改过的值盖回去。
   */
  function prefsFromConfig(raw, legacy) {
    var out = {};
    var theme = isObj(raw) && isObj(raw.theme) ? raw.theme : null;
    var app = isObj(raw) && isObj(raw.app) ? raw.app : null;
    var leg = isObj(legacy) ? legacy : {};

    if (theme && typeof theme.mode === "string" && theme.mode !== "") {
      var m = modeFromConfig(theme.mode);
      if (m) out.theme = m;
    } else if (leg.theme != null) out.theme = leg.theme;

    if (theme && typeof theme.skin === "string" && theme.skin !== "") {
      var s = skinFromConfig(theme.skin);
      if (s) out.skin = s;
    } else if (leg.skin != null) out.skin = leg.skin;

    if (theme && has(theme, "density") && theme.density != null && theme.density !== "") {
      var d = densityFromConfig(theme.density);
      if (d) out.density = d;
    } else if (leg.density != null) out.density = leg.density;

    APP_FIELDS.forEach(function (f) {
      if (f === "schema") return;
      if (app && has(app, f)) out[f] = clone(app[f]);
      else if (has(leg, f)) out[f] = clone(leg[f]);
    });
    return out;
  }

  /** 保证 config.theme 是标准信封；已有合法值（含 system / slate / custom / default）一律保留。 */
  function ensureTheme(cfg) {
    if (!isObj(cfg.theme)) cfg.theme = {};
    var t = cfg.theme;
    if (typeof t.mode !== "string" || !STD_MODES[t.mode]) t.mode = prefs.theme;
    if (typeof t.skin !== "string" || !STD_SKINS[t.skin]) t.skin = prefs.skin;
    if (typeof t.density !== "string" || !STD_DENSITIES[t.density]) t.density = prefs.density;
    if (typeof t.motion !== "string" || !STD_MOTIONS[t.motion]) t.motion = "full";
    if (!has(t, "customAccent")) t.customAccent = null;
    else if (t.customAccent !== null && !(typeof t.customAccent === "string" && ACCENT_RE.test(t.customAccent))) {
      t.customAccent = null;
    }
  }

  /**
   * 把当前偏好写回 config.json。
   * full=true：迁移（写全部 app 字段 + 补齐 theme 缺省）；
   * full=false：只写 patch 里动到的字段，其余保持文件里的最新值。
   */
  function persistShell(full, patch) {
    if (!SHELL) return Promise.resolve(false);
    var p = isObj(patch) ? patch : {};
    return CFG.update(function (raw) {
      var cfg = raw;
      ensureTheme(cfg);

      if (full) {
        // 迁移：theme 缺的已由 ensureTheme 用（合并旧键后的）prefs 补齐，已有标准值不动
      } else {
        if (has(p, "theme")) cfg.theme.mode = prefs.theme;
        if (has(p, "skin")) cfg.theme.skin = prefs.skin;
        if (has(p, "density")) cfg.theme.density = prefs.density;
      }

      if (!isObj(cfg.app)) cfg.app = {};
      APP_FIELDS.forEach(function (f) {
        if (!full && !has(p, f)) return;
        // 迁移只补 config 里还没有的字段：文件里已有（或被别的窗口刚改过的）值优先
        if (full && has(cfg.app, f)) return;
        cfg.app[f] = clone(prefs[f]);
      });
      return true;
    }).then(function () { return true; });
  }

  /** 浏览器模式/无注入：v2 主键 + 旧键双写（overlay.html / mini.js / app.js 仍读旧键）。 */
  function persist() {
    var out = Object.assign({}, prefs);
    if (urlOverride) {
      if (urlOverride.theme && !userSet.theme) out.theme = storedBase.theme;
      if (urlOverride.skin && !userSet.skin) out.skin = storedBase.skin;
    }
    try { global.localStorage.setItem(KEY, JSON.stringify(out)); } catch (e) { /* 配额/隐私模式 */ }

    // 旧键双写：读方（overlay.html、mini.js、app.js）在浏览器模式下继续兼容
    try {
      global.localStorage.setItem("xplayer.overlayFontSize", String(prefs.overlayFontSize));
      global.localStorage.setItem("xplayer.overlayStyle", prefs.overlayStyle);
      global.localStorage.setItem("xplayer.download.autoPlaylist.v1", prefs.downloadPlaylist ? "1" : "0");
      global.localStorage.setItem("xplayer.searchSort", prefs.searchSort);
      global.localStorage.setItem("xplayer.main.size", JSON.stringify(prefs.mainSize));
      global.localStorage.setItem(LEGACY_KEY, JSON.stringify({
        mode: prefs.mini.mode, pin: prefs.mini.pin, viz: prefs.mini.viz
      }));
    } catch (e) { /* 旧键写失败不影响 v2 */ }
  }

  function apply() {
    var doc = global.document;
    if (!doc || !doc.documentElement) return;
    var root = doc.documentElement;
    if (prefs.theme === "dark") root.removeAttribute("data-theme");
    else root.setAttribute("data-theme", prefs.theme);
    if (prefs.skin === "amber") root.removeAttribute("data-skin");
    else root.setAttribute("data-skin", prefs.skin);
    var meta = doc.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", prefs.theme === "light" ? "#F2F4F7" : "#0B0C0E");
  }

  function get() {
    return { theme: prefs.theme, skin: prefs.skin };
  }

  function getAll() {
    return JSON.parse(JSON.stringify(prefs));
  }

  function notify() {
    var snapshot = getAll();
    for (var i = 0; i < subscribers.length; i += 1) {
      try { subscribers[i](snapshot); } catch (e) { /* 单个订阅者出错不影响其它 */ }
    }
  }

  function broadcast() {
    if (!channel) return;
    try { channel.postMessage({ type: "prefs", prefs: getAll() }); } catch (e) { /* 忽略 */ }
  }

  /** 合并 · 落盘 · 应用 · 广播。返回 true 表示真的有变化。 */
  function configure(patch) {
    if (!patch || typeof patch !== "object") return false;
    var merged = Object.assign({}, prefs, patch);
    if (patch.mini && typeof patch.mini === "object") {
      merged.mini = Object.assign({}, prefs.mini, patch.mini);
    }
    if (patch.mainSize && typeof patch.mainSize === "object") {
      merged.mainSize = Object.assign({}, prefs.mainSize, patch.mainSize);
    }
    var next = sanitize(merged, prefs);
    ["theme", "skin"].forEach(function (k) {
      if (patch[k] != null) userSet[k] = true;
    });
    if (same(next, prefs)) return false;
    prefs = next;
    if (SHELL) {
      persistShell(false, patch).catch(function (e) { warn("写 config.json 失败", e); });
    } else {
      persist();
    }
    apply();
    notify();
    broadcast();
    return true;
  }

  function setTheme(theme) { if (THEMES[theme]) return configure({ theme: theme }); return false; }
  function setSkin(skin) { if (SKINS[skin]) return configure({ skin: skin }); return false; }
  function toggleTheme() {
    setTheme(prefs.theme === "dark" ? "light" : "dark");
    return prefs.theme;
  }
  function onChange(fn) {
    if (typeof fn === "function") subscribers.push(fn);
  }

  try {
    if (typeof global.BroadcastChannel !== "undefined") {
      channel = new global.BroadcastChannel("xplayer-sync");
      channel.onmessage = function (ev) {
        var msg = ev.data || {};
        if (msg.type !== "prefs" || !msg.prefs) return;
        var next = sanitize(msg.prefs, prefs);
        if (same(next, prefs)) return;
        prefs = next;
        // 壳内：改动方已经写回 config.json，收方只同步内存，绝不回写（避免用旧快照覆盖）
        if (!SHELL) persist();
        apply();
        notify();
      };
    }
  } catch (e) { channel = null; }

  var legacyKeysFound = false;
  if (SHELL) {
    // 壳内：config.json 注入快照优先；旧 localStorage 只补缺字段，随后一次性迁移并清理
    var rawConfig = null;
    try { rawConfig = CFG.initial(); } catch (e) { rawConfig = null; }
    var legacy = null;
    try {
      legacyKeysFound = hasLegacyKeys();
      if (legacyKeysFound) legacy = readStore();
    } catch (e) { legacy = null; }
    storedBase = sanitize(prefsFromConfig(rawConfig, legacy), DEFAULT);
    prefs = sanitize(storedBase, DEFAULT);
  } else {
    storedBase = sanitize(readStore(), DEFAULT);
    prefs = sanitize(storedBase, DEFAULT);
  }

  var q = readQuery();
  if (q) {
    urlOverride = { theme: q.theme || null, skin: q.skin || null };
    prefs = sanitize({ theme: q.theme || prefs.theme, skin: q.skin || prefs.skin }, prefs); // 临时覆盖，不落盘
  }

  if (SHELL) {
    // 旧键一次性迁移：写成功后才删旧副本；写失败保留旧键，下次启动再试
    if (legacyKeysFound) {
      persistShell(true, null).then(function () {
        clearLegacyKeys();
      }, function (e) {
        warn("旧偏好迁移失败（保留 localStorage 旧键，下次重试）", e);
      });
    }
  } else {
    // 首次加载即把 v2 结构写回（迁移只发生一次；之后就是纯读）
    try {
      var existing = global.localStorage.getItem(KEY);
      if (!existing || safeParse(existing) === null || (safeParse(existing) || {}).schema !== SCHEMA) persist();
    } catch (e) { /* 忽略 */ }
  }
  apply();

  global.XPlayerPrefs = {
    get: get,
    getAll: getAll,
    configure: configure,
    setTheme: setTheme,
    setSkin: setSkin,
    toggleTheme: toggleTheme,
    apply: apply,
    onChange: onChange
  };
})(window);
