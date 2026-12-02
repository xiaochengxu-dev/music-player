/* XPlayer 偏好统一存取 —— 主题 / 换皮（完整界面、迷你播放器、歌词窗共用一份）
 *
 * 为什么单独一个文件：
 *   以前主题只存在迷你播放器（xplayer.mini.prefs），大界面既不读也不写，
 *   于是「迷你切了浅色，回大界面又变黑」。这里把主题/换皮收成唯一一份，
 *   任何页面改一次，其它窗口通过 BroadcastChannel 同步，重启也记得。
 *
 * 用法：
 *   XPlayerPrefs.get()              → { theme: "dark"|"light", skin: "amber"|... }
 *   XPlayerPrefs.setTheme("light")  → 落盘 + 立即生效 + 广播
 *   XPlayerPrefs.onChange(fn)       → 其它窗口改了主题时回调
 *   ?theme=light&skin=jade          → 调试/深链临时覆盖（不落盘）
 *
 * 加载位置：放在 <head> 里（紧跟在 theme-color 之后），避免切页时闪一下旧主题。
 */
(function (global) {
  "use strict";

  var KEY = "xplayer.prefs";
  var LEGACY_KEY = "xplayer.mini.prefs"; // 旧迷你播放器偏好，只迁移主题/换皮
  var THEMES = { dark: 1, light: 1 };
  var SKINS = { amber: 1, jade: 1, azure: 1, violet: 1, crimson: 1 };
  var DEFAULT = { theme: "dark", skin: "amber" };

  var prefs = null;
  var subscribers = [];
  var channel = null;

  function sanitize(obj, base) {
    var out = { theme: base.theme, skin: base.skin };
    if (obj && typeof obj === "object") {
      if (THEMES[obj.theme]) out.theme = obj.theme;
      if (SKINS[obj.skin]) out.skin = obj.skin;
    }
    return out;
  }

  function readStore() {
    try {
      var raw = global.localStorage.getItem(KEY);
      if (raw) return JSON.parse(raw);
      var legacy = JSON.parse(global.localStorage.getItem(LEGACY_KEY) || "null");
      if (legacy) return { theme: legacy.theme, skin: legacy.skin };
    } catch (e) { /* 隐私模式 / file:// 受限：用默认值 */ }
    return null;
  }

  function readQuery() {
    try {
      var p = new URLSearchParams(global.location.search);
      if (p.get("theme") || p.get("skin")) return { theme: p.get("theme"), skin: p.get("skin") };
    } catch (e) { /* 忽略 */ }
    return null;
  }

  function persist() {
    try { global.localStorage.setItem(KEY, JSON.stringify(prefs)); } catch (e) { /* 忽略 */ }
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

  function notify() {
    for (var i = 0; i < subscribers.length; i++) {
      try { subscribers[i](get()); } catch (e) { /* 单个订阅者出错不影响其它 */ }
    }
  }

  function broadcast() {
    if (!channel) return;
    try { channel.postMessage({ type: "prefs", prefs: get() }); } catch (e) { /* 忽略 */ }
  }

  function commit(patch) {
    var next = sanitize(
      {
        theme: patch && patch.theme != null ? patch.theme : prefs.theme,
        skin: patch && patch.skin != null ? patch.skin : prefs.skin
      },
      prefs
    );
    if (next.theme === prefs.theme && next.skin === prefs.skin) return;
    prefs = next;
    persist();
    apply();
    notify();
    broadcast();
  }

  function setTheme(theme) { if (THEMES[theme]) commit({ theme: theme }); }
  function setSkin(skin) { if (SKINS[skin]) commit({ skin: skin }); }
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
        if (next.theme === prefs.theme && next.skin === prefs.skin) return;
        prefs = next;
        persist();
        apply();
        notify();
      };
    }
  } catch (e) { channel = null; }

  prefs = sanitize(readStore(), DEFAULT);
  var q = readQuery();
  if (q) prefs = sanitize(q, prefs); // 临时覆盖，不落盘
  apply();

  global.XPlayerPrefs = {
    get: get,
    setTheme: setTheme,
    setSkin: setSkin,
    toggleTheme: toggleTheme,
    apply: apply,
    onChange: onChange
  };
})(window);
