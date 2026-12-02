/* XPlayer 偏好统一存取（v2）—— 主题 / 换皮 / 界面偏好
 *
 * 为什么单独一个文件：
 *   以前主题只存在迷你播放器（xplayer.mini.prefs），大界面既不读也不写，
 *   于是「迷你切了浅色，回大界面又变黑」。现在这里是**唯一持久化与 DOM 应用者**，
 *   其它页面（歌词窗、迷你视图）通过 BroadcastChannel 同步，重启也记得。
 *
 * v2（Phase 2）新增：
 *   - 偏好从「只有 theme/skin」扩到一整套界面偏好（见 DEFAULT），全部落在一个键里；
 *   - 旧散键（overlayFontSize / overlayStyle / downloadPlaylist / searchSort / main.size /
 *     mini.prefs）**双读迁移 + 双写兼容**：迁移只做一次，写的时候旧键继续同步，
 *     这样 overlay.html / mini.js 这些还没改的读取方不会看到两套值。
 *   - `configure(patch)`：一次提交多个字段（store 的唯一写入口）。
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

  var prefs = null;
  var storedBase = null;      // URL 覆盖前的落盘值（避免把 ?theme= 写进存储）
  var urlOverride = null;     // { theme?, skin? }
  var userSet = {};           // 用户显式 configure 过的字段（覆盖 URL 临时值）
  var subscribers = [];
  var channel = null;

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

  function readQuery() {
    try {
      var p = new URLSearchParams(global.location.search);
      if (p.get("theme") || p.get("skin")) return { theme: p.get("theme"), skin: p.get("skin") };
    } catch (e) { /* 忽略 */ }
    return null;
  }

  /** 落盘：v2 主键 + 旧键双写（兼容还没改的读取方：overlay.html / mini.js / app.js）。 */
  function persist() {
    var out = Object.assign({}, prefs);
    if (urlOverride) {
      if (urlOverride.theme && !userSet.theme) out.theme = storedBase.theme;
      if (urlOverride.skin && !userSet.skin) out.skin = storedBase.skin;
    }
    try { global.localStorage.setItem(KEY, JSON.stringify(out)); } catch (e) { /* 配额/隐私模式 */ }

    // 旧键双写：读方（overlay.html 398-401、mini.js 67、app.js 5942-5946/5186/5197/5070/3077/4836）
    // 在 Phase 3-5 逐个改读 v2 之前，必须保证它们看到的是同一份值。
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
    persist();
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
        persist();
        apply();
        notify();
      };
    }
  } catch (e) { channel = null; }

  storedBase = sanitize(readStore(), DEFAULT);
  prefs = sanitize(storedBase, DEFAULT);
  var q = readQuery();
  if (q) {
    urlOverride = { theme: q.theme || null, skin: q.skin || null };
    prefs = sanitize({ theme: q.theme || prefs.theme, skin: q.skin || prefs.skin }, prefs); // 临时覆盖，不落盘
  }
  // 首次加载即把 v2 结构写回（迁移只发生一次；之后就是纯读）
  try {
    var existing = global.localStorage.getItem(KEY);
    if (!existing || safeParse(existing) === null || (safeParse(existing) || {}).schema !== SCHEMA) persist();
  } catch (e) { /* 忽略 */ }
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
