/* 壳托管插件密钥冒烟测试（node tools/shell-secrets-smoke.js）
 *
 * 用 mock 的 credential.* / media.openUrl 能力跑一遍：
 *   secrets.json 迁移 → 插件配置只留 token → ctx 请求走 credential.request →
 *   封面/播放 URL 走 media.openUrl → 保存新密钥/留空不覆盖。
 *
 * 不连真实壳，不写真实 Windows 凭据管理器；临时目录用完即删。
 */
"use strict";

const fs = require("fs");
const http = require("http");
const os = require("os");
const path = require("path");
const vm = require("vm");

const WEB = path.join(__dirname, "..", "web");
const nodeFetch = global.fetch;

let failures = 0;
function check(name, ok, extra) {
  console.log((ok ? "  ✓ " : "  ✗ ") + name + (extra ? "  → " + extra : ""));
  if (!ok) failures++;
}

const seenPings = [];
const server = http.createServer((req, res) => {
  const u = new URL(req.url, "http://127.0.0.1");
  if (!u.pathname.startsWith("/rest/")) {
    res.writeHead(404);
    return res.end();
  }
  const route = u.pathname.replace("/rest/", "").replace(".view", "");
  if (route === "ping") {
    seenPings.push(u.searchParams.get("p") || "");
    res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
    return res.end(JSON.stringify({
      "subsonic-response": { status: "ok", version: "1.16.1", type: "navidrome" }
    }));
  }
  if (route === "search3") {
    res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
    return res.end(JSON.stringify({
      "subsonic-response": {
        status: "ok",
        searchResult3: {
          song: [
            { id: "tr-1", title: "晴天", artist: "周杰伦", album: "叶惠美", duration: 269, coverArt: "al-1", suffix: "flac" }
          ],
          album: [{ id: "al-1", name: "叶惠美", artist: "周杰伦", year: 2003, coverArt: "al-1", songCount: 2 }],
          artist: [{ id: "ar-1", name: "周杰伦", albumCount: 1 }]
        }
      }
    }));
  }
  res.writeHead(404);
  res.end();
});

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "xplayer-shell-secret-"));
const dataRoot = path.join(dataDir, "data");
fs.mkdirSync(dataRoot, { recursive: true });

const creds = new Map();
const mediaSeen = [];
let mediaSeq = 0;

function metaOf(id) {
  const c = creds.get(id);
  if (!c) return null;
  return {
    id: id,
    kind: c.kind,
    label: c.label,
    fields: Object.keys(c.fields),
    updated_at: Date.now()
  };
}

function applyReplace(text, repl, secretOnly) {
  let out = text;
  Object.keys(repl || {}).sort((a, b) => b.length - a.length).forEach((token) => {
    const ref = repl[token];
    const c = creds.get(ref.id);
    if (!c || c.fields[ref.field] === undefined) throw new Error("缺少凭据字段 " + ref.id + "/" + ref.field);
    const value = c.fields[ref.field];
    out = out.split(token).join(secretOnly ? encodeURIComponent(value) : value);
  });
  return out;
}

function fileOf(rel) {
  return path.join(dataRoot, String(rel || "").replace(/^\/+/, ""));
}

const shellCall = async (cap, args) => {
  args = args || {};
  if (cap === "sys.info") {
    return {
      dirs: [{ grant_id: "g-own", label: "app", mode: "rw", source: "own" }],
      net_hosts: []
    };
  }
  if (cap === "fs.read") {
    const p = fileOf(args.rel);
    if (!fs.existsSync(p)) { const e = new Error("不存在"); e.code = "ENOENT"; throw e; }
    return { encoding: "utf8", data: fs.readFileSync(p, "utf8"), size: 0 };
  }
  if (cap === "fs.write") {
    const p = fileOf(args.rel);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, String(args.data || ""));
    return { ok: true, bytes: Buffer.byteLength(String(args.data || "")) };
  }
  if (cap === "fs.list") {
    const p = fileOf(args.rel);
    if (!fs.existsSync(p)) return { items: [] };
    return { items: fs.readdirSync(p, { withFileTypes: true }).map((d) => ({
      name: d.name, is_dir: d.isDirectory(), size: 0
    })) };
  }
  if (cap === "fs.remove") return { ok: true };
  if (cap === "net.hosts.request") return { approved: true };
  if (cap === "net.fetch") {
    const rsp = await nodeFetch(args.url, { method: args.method || "GET", headers: args.headers || {} });
    return { status: rsp.status, headers: {}, body: await rsp.text(), encoding: "utf8" };
  }
  if (cap === "credential.list") {
    return { credentials: Array.from(creds.keys()).map(metaOf).filter(Boolean) };
  }
  if (cap === "credential.save") {
    creds.set(args.id, {
      kind: args.kind || "plugin",
      label: args.label || "",
      fields: Object.assign({}, args.fields || {})
    });
    return { ok: true, credential: metaOf(args.id) };
  }
  if (cap === "credential.patch") {
    const c = creds.get(args.id);
    if (!c) throw new Error("凭据不存在");
    c.fields = Object.assign({}, c.fields, args.fields || {});
    return { ok: true, credential: metaOf(args.id) };
  }
  if (cap === "credential.delete") {
    creds.delete(args.id);
    return { ok: true, removed: true };
  }
  if (cap === "credential.request") {
    const repl = args.replace || {};
    let url = applyReplace(String(args.url || ""), repl, true);
    const headers = {};
    Object.keys(args.headers || {}).forEach((k) => {
      headers[k] = applyReplace(String(args.headers[k]), repl, false);
    });
    const rsp = await nodeFetch(url, { method: args.method || "GET", headers: headers });
    const buf = Buffer.from(await rsp.arrayBuffer());
    return { status: rsp.status, headers: {}, body: buf.toString("base64"), bodyEncoding: "base64" };
  }
  if (cap === "media.openUrl") {
    mediaSeq += 1;
    const id = "m" + mediaSeq;
    mediaSeen.push({ url: args.url || "", replace: args.replace || {}, mime: args.mime || "" });
    return {
      media_id: id,
      url: "https://music.localhost/m/" + id,
      expires_at: Date.now() + 3600 * 1000
    };
  }
  throw new Error("冒烟测试没实现的宿主能力：" + cap);
};

const store = new Map();
const caps = [
  "fs.list", "fs.read", "fs.write", "fs.remove", "sys.info",
  "net.fetch", "net.hosts.request",
  "credential.list", "credential.save", "credential.patch", "credential.delete",
  "credential.request", "media.openUrl"
];

server.listen(0, "127.0.0.1", async () => {
  const base = "http://127.0.0.1:" + server.address().port + "/rest";
  try {
    const initialConfig = {
      schemaVersion: 1,
      plugins: {
        subsonic: { enabled: true, config: { baseUrl: base, user: "demo" } }
      }
    };
    fs.writeFileSync(path.join(dataRoot, "config.json"), JSON.stringify(initialConfig));
    fs.writeFileSync(path.join(dataRoot, "secrets.json"),
      JSON.stringify({ subsonic: { password: "secret" } }));

    const sandbox = {
      console, setTimeout, clearTimeout, Promise, JSON, Date, URL, Math,
      Object, Array, String, Number, RegExp, Error, Buffer, Uint8Array, TextDecoder,
      atob: global.atob,
      location: { href: "https://example.test/index.html" },
      navigator: { userAgent: "node-shell-secret-smoke" },
      localStorage: {
        getItem: (k) => (store.has(k) ? store.get(k) : null),
        setItem: (k, v) => store.set(k, String(v)),
        removeItem: (k) => store.delete(k)
      },
      dispatchEvent: () => {},
      CustomEvent: function (t, o) { this.type = t; this.detail = o && o.detail; },
      fetch: async (url) => {
        const p = path.join(WEB, String(url).replace(/^\.\//, ""));
        if (!fs.existsSync(p)) {
          return { ok: false, status: 404, text: async () => "", json: async () => { throw new Error("404"); } };
        }
        const text = fs.readFileSync(p, "utf8");
        return { ok: true, status: 200, text: async () => text, json: async () => JSON.parse(text) };
      }
    };
    sandbox.window = sandbox;
    sandbox.globalThis = sandbox;
    sandbox.__XPLAYER_NO_PLUGIN_AUTOINIT__ = true;
    sandbox.__XSHELL__ = {
      config: initialConfig,
      call: shellCall,
      version: "0.9.0-test"
    };
    sandbox.XPlayerHost = {
      state: {
        kind: "xshell",
        shellVersion: "0.9.0-test",
        caps: caps.map((name) => ({ name: name })),
        granted: ["fs.own", "net.fetch"],
        info: { dirs: [{ grant_id: "g-own", label: "app", mode: "rw", source: "own" }], net_hosts: [] }
      },
      ready: Promise.resolve(),
      has: (n) => caps.indexOf(n) !== -1,
      call: shellCall
    };

    vm.createContext(sandbox);
    vm.runInContext(fs.readFileSync(path.join(WEB, "js/config.js"), "utf8"), sandbox, { filename: "config.js" });
    vm.runInContext(fs.readFileSync(path.join(WEB, "js/sources.js"), "utf8"), sandbox, { filename: "sources.js" });
    vm.runInContext(fs.readFileSync(path.join(WEB, "js/plugins.js"), "utf8"), sandbox, { filename: "plugins.js" });

    const P = sandbox.XPlayerPlugins;
    const S = sandbox.XPlayerSources;

    const list = await P.init();
    const sub = list.filter((p) => p.id === "subsonic")[0];
    check("内置 subsonic 被发现", !!sub && sub.origin === "builtin", sub ? sub.origin + "/" + sub.status : "missing");
    if (!sub) throw new Error("没找到 subsonic");
    await P.confirm("subsonic");
    let cur = P.list().filter((p) => p.id === "subsonic")[0];
    check("迁移后插件 ready", cur.status === "ready", cur.status + (cur.error ? " / " + cur.error : ""));

    const secretFile = JSON.parse(fs.readFileSync(path.join(dataRoot, "secrets.json"), "utf8"));
    check("secrets.json 已清空密码", !secretFile.subsonic || !secretFile.subsonic.password,
      JSON.stringify(secretFile));
    const saved = creds.get("xp-subsonic");
    check("密钥已存入壳凭据", !!saved && saved.fields.password === "secret",
      saved ? Object.keys(saved.fields).join(",") : "missing");
    check("插件配置只拿 token", typeof cur.configValues.password === "string" &&
      /^__XSHELL_CRED_/.test(cur.configValues.password) && cur.configValues.password !== "secret",
      cur.configValues.password.slice(0, 32));

    const t = await P.test("subsonic");
    check("test() 通过壳凭据请求 ping", !!(t && t.ok) && seenPings.indexOf("secret") !== -1,
      JSON.stringify(t) + " pings=" + seenPings.join(","));

    const res = await S.search("晴天", { limit: 10 });
    check("搜索通过 credential.request 完成", res.tracks.length === 1, JSON.stringify(res.errors));
    check("封面 URL 经媒体代理", res.tracks.length === 1 &&
      res.tracks[0].coverUrl.indexOf("https://music.localhost/m/") === 0 &&
      res.tracks[0].coverUrl.indexOf("secret") === -1,
      res.tracks[0] ? res.tracks[0].coverUrl : "no track");
    if (res.tracks.length) {
      const r = await S.resolve(res.tracks[0]);
      check("播放 URL 经媒体代理", r.url.indexOf("https://music.localhost/m/") === 0 &&
        r.url.indexOf("secret") === -1, r.url);
    }
    check("媒体代理请求里没有明文密钥",
      mediaSeen.length >= 2 && mediaSeen.every((m) => m.url.indexOf("secret") === -1),
      "media calls=" + mediaSeen.length);
    check("媒体代理带 replace 引用", mediaSeen.every((m) => Object.keys(m.replace).length === 1),
      JSON.stringify(mediaSeen[0] && Object.values(mediaSeen[0].replace)[0]));

    await P.configure("subsonic", { baseUrl: base, user: "demo", password: "newsecret" });
    cur = P.list().filter((p) => p.id === "subsonic")[0];
    check("保存新密钥后仍是 token", cur.configValues.password !== "newsecret" &&
      /^__XSHELL_CRED_/.test(cur.configValues.password), cur.configValues.password.slice(0, 32));
    check("壳凭据更新为新值", creds.get("xp-subsonic").fields.password === "newsecret",
      creds.get("xp-subsonic").fields.password);
    seenPings.length = 0;
    const t2 = await P.test("subsonic");
    check("新密钥可被壳请求使用", !!(t2 && t2.ok) && seenPings.indexOf("newsecret") !== -1,
      JSON.stringify(t2) + " pings=" + seenPings.join(","));

    await P.configure("subsonic", {
      baseUrl: base, user: "demo", password: cur.configValues.password
    });
    check("保存 token 不会覆盖壳里的值", creds.get("xp-subsonic").fields.password === "newsecret",
      creds.get("xp-subsonic").fields.password);
    await P.configure("subsonic", { baseUrl: base, user: "demo", password: "" });
    check("留空不会清掉壳里的值", creds.get("xp-subsonic").fields.password === "newsecret",
      creds.get("xp-subsonic").fields.password);
  } catch (e) {
    console.error(e && e.stack ? e.stack : e);
    failures++;
  } finally {
    server.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
  console.log(failures === 0 ? "\n全部通过 ✅\n" : "\n有 " + failures + " 项失败 ❌\n");
  process.exit(failures === 0 ? 0 : 1);
});
