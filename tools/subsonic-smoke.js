/* Subsonic 适配器冒烟测试（node tools/subsonic-smoke.js）
 *
 * 起一个本地假 Subsonic 服务器（只实现 ping / search3 / stream 的响应形状），
 * 把内置插件 plugins/subsonic 装进与生产相同的加载器里，验证：
 *   配置 → 主机授权 → 加载 → 搜索映射 → resolve URL → test()
 *
 * 不碰任何真实服务器，不发任何外网请求。
 */
"use strict";

const fs = require("fs");
const http = require("http");
const path = require("path");
const vm = require("vm");

const WEB = path.join(__dirname, "..", "web");
const PRIV = process.argv[2] || "C:/Users/boyce/XShellData/apps/23cb92d27c9f5326/data";

let failures = 0;
function check(name, ok, extra) {
  console.log((ok ? "  ✓ " : "  ✗ ") + name + (extra ? "  → " + extra : ""));
  if (!ok) failures++;
}

/* ---------- 假 Subsonic 服务器 ---------- */
const SONGS = [
  { id: "tr-1", title: "晴天", artist: "周杰伦", album: "叶惠美", duration: 269, coverArt: "al-1", suffix: "flac" },
  { id: "tr-2", title: "晴天 (Live)", artist: "周杰伦", album: "演唱会", duration: 301, coverArt: "al-2", suffix: "mp3" }
];

const server = http.createServer((req, res) => {
  const u = new URL(req.url, "http://127.0.0.1");
  const json = (obj) => {
    res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
    res.end(JSON.stringify(obj));
  };
  if (!u.pathname.startsWith("/rest/")) {
    res.writeHead(404);
    return res.end();
  }
  const route = u.pathname.replace("/rest/", "").replace(".view", "");
  if (route === "ping") {
    return json({ "subsonic-response": { status: "ok", version: "1.16.1", type: "navidrome" } });
  }
  if (route === "search3") {
    const q = u.searchParams.get("query") || "";
    const songs = SONGS.filter((s) => s.title.indexOf(q.split(" ")[0]) !== -1 || q === "晴天");
    return json({ "subsonic-response": { status: "ok", searchResult3: {
      song: songs,
      album: [{ id: "al-1", name: "叶惠美", artist: "周杰伦", year: 2003, coverArt: "al-1", songCount: 2 }],
      artist: [{ id: "ar-1", name: "周杰伦", albumCount: 2 }]
    } } });
  }
  if (route === "stream") {
    res.writeHead(200, { "content-type": "audio/mpeg", "accept-ranges": "bytes" });
    return res.end(Buffer.from([0x49, 0x44, 0x33, 0x04, 0x00]));
  }
  if (route === "getLyrics") {
    return json({ "subsonic-response": { status: "ok", lyrics: { lyrics: "[00:01.00]故事的小黄花" } } });
  }
  if (route === "getAlbumList2") {
    return json({ "subsonic-response": { status: "ok", albumList2: { album: [
      { id: "al-1", name: "叶惠美", artist: "周杰伦", year: 2003, coverArt: "al-1", songCount: 2, duration: 400 }
    ] } } });
  }
  if (route === "getAlbum") {
    return json({ "subsonic-response": { status: "ok", album: {
      id: "al-1", name: "叶惠美", artist: "周杰伦", coverArt: "al-1",
      song: [
        { id: "tr-1", title: "晴天", artist: "周杰伦", album: "叶惠美", duration: 269, coverArt: "al-1", suffix: "flac" },
        { id: "tr-2", title: "以父之名", artist: "周杰伦", album: "叶惠美", duration: 331, coverArt: "al-1", suffix: "flac" }
      ]
    } } });
  }
  if (route === "getArtists") {
    return json({ "subsonic-response": { status: "ok", artists: { index: [
      { name: "Z", artist: [{ id: "ar-1", name: "周杰伦", albumCount: 2 }] }
    ] } } });
  }
  if (route === "getArtist") {
    return json({ "subsonic-response": { status: "ok", artist: {
      id: "ar-1", name: "周杰伦", albumCount: 2,
      album: [{ id: "al-1", name: "叶惠美", artist: "周杰伦", coverArt: "al-1" }]
    } } });
  }
  if (route === "getTopSongs") {
    return json({ "subsonic-response": { status: "ok", topSongs: { song: [
      { id: "tr-1", title: "晴天", artist: "周杰伦", album: "叶惠美", duration: 269, coverArt: "al-1", suffix: "flac" }
    ] } } });
  }
  if (route === "getPlaylists") {
    return json({ "subsonic-response": { status: "ok", playlists: { playlist: [
      { id: "pl-1", name: "我喜欢的音乐", songCount: 2, owner: "demo" }
    ] } } });
  }
  if (route === "getPlaylist") {
    return json({ "subsonic-response": { status: "ok", playlist: {
      id: "pl-1", name: "我喜欢的音乐", entry: [
        { id: "tr-1", title: "晴天", artist: "周杰伦", album: "叶惠美", duration: 269, coverArt: "al-1", suffix: "flac" },
        { id: "tr-2", title: "以父之名", artist: "周杰伦", album: "叶惠美", duration: 331, coverArt: "al-1", suffix: "flac" }
      ]
    } } });
  }
  res.writeHead(404);
  res.end();
});

/* ---------- 沙箱 ---------- */
const store = new Map();
const sandbox = {
  console, setTimeout, clearTimeout, Promise, JSON, Date, URL, Math,
  Object, Array, String, Number, RegExp, Error, Buffer,
  location: { href: "https://example.test/index.html" },
  navigator: { userAgent: "node-subsonic-smoke" },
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
      if (!fs.existsSync(dir)) { const e = new Error("目录不存在"); e.code = "ENOENT"; throw e; }
      return { items: fs.readdirSync(dir, { withFileTypes: true }).map((d) => ({ name: d.name, is_dir: d.isDirectory(), size: 0 })) };
    }
    if (cap === "fs.read") {
      const f = path.join(PRIV, args.rel);
      if (!fs.existsSync(f)) { const e = new Error("文件不存在"); e.code = "ENOENT"; throw e; }
      const text = fs.readFileSync(f, "utf8");
      return { encoding: "utf8", data: text, size: text.length };
    }
    if (cap === "net.hosts.request") return { approved: true };
    if (cap === "net.fetch") {
      // 冒烟里用 node 的 fetch 代替壳（同一个 HTTP 语义，够验解析）
      const rsp = await fetch(args.url, { method: args.method || "GET", headers: args.headers || {} });
      const body = await rsp.text();
      return { status: rsp.status, headers: {}, body, encoding: "utf8" };
    }
    throw new Error("冒烟测试没实现的宿主能力：" + cap);
  }
};

vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(WEB, "js/sources.js"), "utf8"), sandbox, { filename: "sources.js" });
vm.runInContext(fs.readFileSync(path.join(WEB, "js/plugins.js"), "utf8"), sandbox, { filename: "plugins.js" });

server.listen(0, "127.0.0.1", async () => {
  const port = server.address().port;
  const base = "http://127.0.0.1:" + port + "/rest";
  console.log("\n假 Subsonic 服务器： " + base + "\n");

  try {
    const P = sandbox.XPlayerPlugins;
    const S = sandbox.XPlayerSources;

    const list = await P.init();
    const sub = list.filter((p) => p.id === "subsonic")[0];
    check("内置 subsonic 被发现", !!sub && sub.origin === "builtin", sub ? sub.origin + "/" + sub.status : "missing");
    if (!sub) throw new Error("没找到 subsonic 插件");

    await P.confirm("subsonic");
    let st = P.list().filter((p) => p.id === "subsonic")[0];
    check("缺配置时为 need-config", st.status === "need-config", st.status);

    await P.configure("subsonic", { baseUrl: base, user: "demo", password: "secret" });
    st = P.list().filter((p) => p.id === "subsonic")[0];
    check("填完配置后 ready", st.status === "ready", st.status + (st.error ? " / " + st.error : ""));

    const t = await P.test("subsonic");
    check("test() 通过 ping 回显服务器信息", !!(t && t.ok) && /navidrome/.test(t.message || ""), JSON.stringify(t));

    const res = await S.search("晴天", { limit: 10 });
    check("搜索返回 2 首", res.tracks.length === 2, JSON.stringify(res.errors));
    check("搜索返回专辑分组", res.albums.length === 1 && res.albums[0].title === "叶惠美",
      res.albums.map(function (a) { return a.title; }).join(","));
    check("搜索返回艺术家分组", res.artists.length === 1 && res.artists[0].name === "周杰伦",
      res.artists.map(function (a) { return a.name; }).join(","));
    const resPl = await S.search("喜欢", { limit: 5 });
    check("搜索返回歌单分组（按名字过滤）", resPl.playlists.length === 1,
      resPl.playlists.map(function (p) { return p.name; }).join(","));
    if (res.tracks.length) {
      const tr = res.tracks[0];
      check("字段映射正确（时长/封面）",
        tr.durationMs === 269000 && /getCoverArt/.test(tr.coverUrl || "") && tr.artist === "周杰伦",
        tr.durationMs + "ms / " + (tr.coverUrl || "").slice(0, 48) + "…");
      const r = await S.resolve(tr);
      check("resolve 产出 stream URL", /\/rest\/stream\.view\?.*id=tr-1/.test(r.url), r.url.slice(0, 64) + "…");
      const lyr = await S.lyric(tr);
      check("歌词可取", !!(lyr && lyr.lrc && lyr.lrc.indexOf("小黄花") !== -1), lyr ? String(lyr.lrc).slice(0, 24) : "null");
    }

    /* ---------- 浏览：专辑 / 艺术家 / 歌单 ---------- */
    const albums = await S.listAlbums({ limit: 10 });
    check("listAlbums 返回专辑（含封面）", albums.length === 1 && albums[0].title === "叶惠美" &&
      /getCoverArt/.test(albums[0].coverUrl || ""), JSON.stringify(albums[0] || {}).slice(0, 70));

    if (albums.length) {
      const ad = await S.getAlbum(albums[0].id);
      check("getAlbum 返回曲目", ad.tracks.length === 2 && ad.info.title === "叶惠美", "曲目 " + ad.tracks.length);
    }

    const artists = await S.listArtists();
    check("listArtists 返回艺术家", artists.length === 1 && artists[0].name === "周杰伦",
      artists.map(function (a) { return a.name; }).join(","));

    if (artists.length) {
      const arD = await S.getArtist(artists[0].id);
      check("getArtist 返回热门曲目", arD.tracks.length >= 1, "曲目 " + arD.tracks.length);
    }

    const pls = await S.listPlaylists();
    check("listPlaylists 返回歌单", pls.length === 1 && pls[0].name === "我喜欢的音乐",
      pls.map(function (p) { return p.name; }).join(","));

    if (pls.length) {
      const plD = await S.getPlaylist(pls[0].id);
      check("getPlaylist 返回曲目", plD.tracks.length === 2, "曲目 " + plD.tracks.length);
    }

    console.log(failures === 0 ? "\n全部通过 ✅\n" : "\n有 " + failures + " 项失败 ❌\n");
    server.close();
    process.exit(failures === 0 ? 0 : 1);
  } catch (e) {
    console.error("\n冒烟测试异常：", e);
    server.close();
    process.exit(1);
  }
});
