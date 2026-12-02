/* 插件加载器冒烟测试（node tools/plugin-smoke.js）
 *
 * 不开浏览器、不开壳：用 mock 宿主 + 真实磁盘上的私有插件目录，
 * 跑通「fs.list → fs.read → 校验 → 确认 → new Function → define → 注册 → 搜索 → resolve」。
 *
 * 用法：
 *   node tools/plugin-smoke.js                       # 用默认私有目录
 *   node tools/plugin-smoke.js "<私有目录绝对路径>"   # 指定 <DataRoot>/apps/<app_id>/data
 */
"use strict";

const fs = require("fs");
const path = require("path");
const vm = require("vm");

const WEB = path.join(__dirname, "..", "web");
const PRIV = process.argv[2] || "C:/Users/boyce/XShellData/apps/23cb92d27c9f5326/data";

let failures = 0;
function check(name, ok, extra) {
  console.log((ok ? "  ✓ " : "  ✗ ") + name + (extra ? "  → " + extra : ""));
  if (!ok) failures++;
}

/* ---------- 假宿主 ---------- */
const store = new Map();
const sandbox = {
  console,
  setTimeout,
  clearTimeout,
  Promise,
  JSON,
  Date,
  URL,
  Math,
  Object,
  Array,
  String,
  Number,
  RegExp,
  Error,
  location: { href: "https://example.test/index.html" },
  navigator: { userAgent: "node-smoke" },
  localStorage: {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k)
  },
  dispatchEvent: () => {},
  CustomEvent: function (type, opts) {
    this.type = type;
    this.detail = opts && opts.detail;
  },
  fetch: async (url) => {
    const p = path.join(WEB, String(url).replace(/^\.\//, ""));
    if (!fs.existsSync(p)) {
      return { ok: false, status: 404, text: async () => "", json: async () => { throw new Error("404 " + url); } };
    }
    const text = fs.readFileSync(p, "utf8");
    return { ok: true, status: 200, text: async () => text, json: async () => JSON.parse(text) };
  }
};
sandbox.window = sandbox;
sandbox.globalThis = sandbox;

sandbox.XPlayerHost = {
  state: {
    kind: "xshell",
    shellVersion: "0.3.0",
    caps: [],
    granted: ["fs.own", "net.fetch"],
    info: { dirs: [{ grant_id: "g-own", label: "app", mode: "rw", source: "own" }] }
  },
  ready: Promise.resolve(),
  has: (n) => ["fs.list", "fs.read", "fs.write", "fs.remove", "net.fetch", "net.hosts.request"].indexOf(n) !== -1,
  call: async (cap, args) => {
    if (cap === "fs.list") {
      const dir = path.join(PRIV, args.rel || "");
      if (!fs.existsSync(dir)) {
        const e = new Error("目录不存在");
        e.code = "ENOENT";
        throw e;
      }
      return {
        items: fs.readdirSync(dir, { withFileTypes: true })
          .map((d) => ({ name: d.name, is_dir: d.isDirectory(), size: 0 }))
      };
    }
    if (cap === "fs.read") {
      const f = path.join(PRIV, args.rel);
      if (!fs.existsSync(f)) {
        const e = new Error("文件不存在");
        e.code = "ENOENT";
        throw e;
      }
      const text = fs.readFileSync(f, "utf8");
      return { encoding: "utf8", data: text, size: text.length };
    }
    if (cap === "fs.remove") return true;
    if (cap === "net.hosts.request") return { approved: true };
    throw new Error("冒烟测试没实现的宿主能力：" + cap);
  }
};

vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(WEB, "js/sources.js"), "utf8"), sandbox, { filename: "sources.js" });
vm.runInContext(fs.readFileSync(path.join(WEB, "js/plugins.js"), "utf8"), sandbox, { filename: "plugins.js" });

(async () => {
  const P = sandbox.XPlayerPlugins;
  const S = sandbox.XPlayerSources;
  console.log("\n私有插件目录：" + PRIV + "\n");

  const list = await P.init();
  check("扫描到插件", list.length > 0, list.map((p) => p.id + "(" + p.status + ")").join(", "));

  const byId = (id) => P.list().filter((p) => p.id === id)[0];

  const hello = byId("hello");
  check("hello 被发现且校验通过", !!hello && hello.status === "disabled", hello ? hello.status : "missing");
  check("config 默认值参与合并（hello.greeting）", !!hello && hello.configValues && hello.configValues.greeting === "你好",
    hello ? JSON.stringify(hello.configValues) : "missing");
  const sub = byId("subsonic");
  check("subsonic 作为内置插件被发现", !!sub && sub.origin === "builtin", sub ? sub.origin + "/" + sub.status : "missing");
  const ne = byId("netease");
  check("netease 作为私有插件被发现且标记 unofficial", !!ne && ne.origin === "private" && ne.unofficial === true,
    ne ? ne.origin + "/" + ne.status + "/" + ne.unofficial : "missing");
  if (!hello) { console.log("\n失败：没找到 hello 插件（先按文档把 fixture 放进私有目录）"); process.exit(1); }

  const before = S.list().length;
  await P.confirm("hello");
  const afterEntry = byId("hello");
  check("确认后状态为 ready", afterEntry.status === "ready", afterEntry.status + (afterEntry.error ? " / " + afterEntry.error : ""));
  check("已注册进音源表", S.list().length === before + 1, "源数 " + before + " → " + S.list().length);

  const res = await S.search("测试", { limit: 5 });
  check("搜索能路由到插件", res.tracks.length === 1, JSON.stringify(res.errors));
  if (res.tracks.length) {
    check("返回曲目字段正确", res.tracks[0].source === "hello" && !!res.tracks[0].title, res.tracks[0].title);
    const r = await S.resolve(res.tracks[0]);
    check("resolve 返回可播 URL", /\.mp3$/.test(r.url), r.url.slice(0, 60) + "…");
  }

  const t = await P.test("hello");
  check("test() 可用", !!(t && t.ok), JSON.stringify(t));

  // 保存配置后必须立刻生效（重载插件），不能等重启
  await P.configure("hello", { greeting: "再见" });
  const res3 = await S.search("测试", { limit: 1 });
  check("保存配置后插件立即生效", !!(res3.tracks[0] && res3.tracks[0].title.indexOf("再见") === 0),
    res3.tracks[0] ? res3.tracks[0].title : "no track");
  await P.configure("hello", {});
  const t2 = await P.test("hello");
  check("清空保存值后回落到 default", !!(t2 && /你好/.test(t2.message)), JSON.stringify(t2));

  // 需要必填配置的插件：确认后应停在 need-config，而不是硬加载
  await P.confirm("subsonic");
  const subAfter = byId("subsonic");
  check("subsonic 缺配置时为 need-config", subAfter.status === "need-config", subAfter.status + " / " + subAfter.error);

  await P.disable("hello");
  check("停用后从音源表移除", S.list().length === before, "源数 " + S.list().length);
  const res2 = await S.search("测试", { limit: 5 });
  check("停用后不再参与搜索", res2.tracks.length === 0, "命中 " + res2.tracks.length);

  console.log(failures === 0 ? "\n全部通过 ✅\n" : "\n有 " + failures + " 项失败 ❌\n");
  process.exit(failures === 0 ? 0 : 1);
})().catch((e) => {
  console.error("\n冒烟测试异常：", e);
  process.exit(1);
});
