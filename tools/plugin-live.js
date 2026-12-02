#!/usr/bin/env node
/* 真网冒烟：node tools/plugin-live.js <pluginId> "<query>"
 *
 * 用与生产相同的加载器把内置插件跑起来，真的发请求（会出网），
 * 验证「搜索 → 映射 → resolve」在真实 API 上的行为。
 *
 * 例：
 *   node tools/plugin-live.js itunes "blinding lights"
 *   node tools/plugin-live.js subsonic "晴天"        # 需要先在私有配置里填好地址
 *
 * 不碰私有目录里的 unofficial 插件（只跑 L1 清单里的）。
 */
"use strict";

const fs = require("fs");
const path = require("path");
const vm = require("vm");

const WEB = path.join(__dirname, "..", "web");
const PRIV = process.env.XPLAYER_PRIV_DIR || "C:/Users/boyce/XShellData/apps/23cb92d27c9f5326/data";
const pluginId = process.argv[2];
const query = process.argv[3] || "test";

if (!pluginId) {
  console.error("用法：node tools/plugin-live.js <pluginId> \"<query>\"");
  process.exit(2);
}

const store = new Map();
const sandbox = {
  console, setTimeout, clearTimeout, Promise, JSON, Date, URL, Math,
  Object, Array, String, Number, RegExp, Error, Buffer,
  location: { href: "https://music-player.xiaochengxu.dev/index.html" },
  navigator: { userAgent: "node-plugin-live" },
  localStorage: {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k)
  },
  dispatchEvent: () => {},
  CustomEvent: function (t, o) { this.type = t; this.detail = o && o.detail; },
  fetch: async (url) => {
    const p = path.join(WEB, String(url).replace(/^\.\//, ""));
    if (!fs.existsSync(p)) return { ok: false, status: 404, text: async () => "", json: async () => { throw new Error("404"); } };
    const text = fs.readFileSync(p, "utf8");
    return { ok: true, status: 200, text: async () => text, json: async () => JSON.parse(text) };
  }
};
sandbox.window = sandbox;

sandbox.XPlayerHost = {
  state: {
    kind: "xshell", shellVersion: "0.3.0", caps: [], granted: ["fs.own", "net.fetch"],
    info: { dirs: [{ grant_id: "g-own", label: "app", mode: "rw", source: "own" }] }
  },
  ready: Promise.resolve(),
  has: (n) => ["fs.list", "fs.read", "fs.write", "fs.remove", "net.fetch", "net.hosts.request"].indexOf(n) !== -1,
  call: async (cap, args) => {
    if (cap === "fs.list") {
      const dir = path.join(PRIV, args.rel || "");
      if (!fs.existsSync(dir)) { const e = new Error("no dir"); e.code = "ENOENT"; throw e; }
      return { items: fs.readdirSync(dir, { withFileTypes: true }).map((d) => ({ name: d.name, is_dir: d.isDirectory(), size: 0 })) };
    }
    if (cap === "fs.read") {
      const f = path.join(PRIV, args.rel);
      if (!fs.existsSync(f)) { const e = new Error("no file"); e.code = "ENOENT"; throw e; }
      const text = fs.readFileSync(f, "utf8");
      return { encoding: "utf8", data: text, size: text.length };
    }
    if (cap === "net.hosts.request") return { approved: true };
    if (cap === "net.fetch") {
      const rsp = await fetch(args.url, { method: args.method || "GET", headers: args.headers || {} });
      return { status: rsp.status, headers: {}, body: await rsp.text(), encoding: "utf8" };
    }
    throw new Error("未实现的宿主能力：" + cap);
  }
};

vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(WEB, "js/sources.js"), "utf8"), sandbox, { filename: "sources.js" });
vm.runInContext(fs.readFileSync(path.join(WEB, "js/plugins.js"), "utf8"), sandbox, { filename: "plugins.js" });

(async () => {
  const P = sandbox.XPlayerPlugins;
  const S = sandbox.XPlayerSources;

  const list = await P.init();
  const hit = list.filter((p) => p.id === pluginId)[0];
  if (!hit) {
    console.error("没找到插件 " + pluginId + "；L1 清单里有：" + list.filter((p) => p.origin === "builtin").map((p) => p.id).join(", "));
    process.exit(1);
  }
  console.log("\n插件：" + hit.name + " v" + hit.version + "（" + hit.origin + "）状态=" + hit.status);

  // 需要配置的插件（如引擎地址）：用环境变量喂进去
  var cfgRaw = process.env.XPLAYER_PLUGIN_CONFIG;
  if (cfgRaw) {
    try {
      await P.configure(pluginId, JSON.parse(cfgRaw));
      console.log("已写入配置：" + cfgRaw);
    } catch (e) {
      console.error("写配置失败：" + (e && e.message));
    }
  }

  await P.confirm(pluginId);
  let st = P.list().filter((p) => p.id === pluginId)[0];
  console.log("确认后状态：" + st.status + (st.error ? " / " + st.error : ""));
  if (st.status === "need-config") {
    console.log("缺配置：" + st.missingConfig.join(", ") + " —— 先在应用里填好再跑这个脚本");
    process.exit(1);
  }
  if (st.status !== "ready") {
    console.log("插件没就绪，退出");
    process.exit(1);
  }

  const t0 = Date.now();
  const res = await S.search(query, { limit: 5 });
  console.log("\n搜索「" + query + "」耗时 " + (Date.now() - t0) + "ms → " + res.tracks.length + " 条" +
    (res.errors.length ? "（错误：" + JSON.stringify(res.errors) + "）" : ""));
  res.tracks.slice(0, 3).forEach((t, i) => {
    console.log("  " + (i + 1) + ". " + t.title + " — " + t.artist +
      "  [" + t.source + "]" + (t.previewOnly ? " (试听)" : "") +
      "  " + Math.round(t.durationMs / 1000) + "s" +
      (t.coverUrl ? "  封面✓" : ""));
  });

  if (res.tracks.length) {
    const t1 = Date.now();
    try {
      const r = await S.resolve(res.tracks[0]);
      console.log("\nresolve 耗时 " + (Date.now() - t1) + "ms → " + String(r.url).slice(0, 96) + "…");
      const head = await fetch(r.url, { method: "GET", headers: { Range: "bytes=0-1023" } });
      console.log("直链探测：HTTP " + head.status + " · " + (head.headers.get("content-type") || "?") +
        (head.status === 206 ? " · Range ✓" : ""));
    } catch (e) {
      console.error("\nresolve 失败：" + (e && e.message));
      process.exit(1);
    }
  }
  console.log("");
})().catch((e) => {
  console.error("异常：", e);
  process.exit(1);
});
