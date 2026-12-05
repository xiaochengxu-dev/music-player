/* 曲库持久化自检（假宿主 + 真文件系统，零依赖）
 *
 * 验的是「重装/重启不丢数据」里最容易悄悄坏掉的那几条：
 *   1. 曲目 id 是路径哈希，不是排序序号（加/删文件后歌单不会错位）
 *   2. 旧序号 id 会做一次性迁移（歌单 + xplayer.playback.v1 一起改）
 *   3. 数据真的写进 <own>/library.json，且写前留 .bak
 *   4. 重启时「文件比浏览器存储新」就采用文件
 *   5. 主文件损坏能退回 .bak
 *   6. 导出 / 导入能合并回来（重装、换机器的唯一通道）
 *
 * 用法：node tools/library-store.test.js
 * 说明：用 vm 把 host.js + library.js 装进假 window，`__XSHELL__` 的 fs.* 直接落到系统临时目录，
 *       所以不依赖真实壳，也不会碰到本机 XShellData。
 */
"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");
const vm = require("vm");

const WEB = path.join(__dirname, "..", "web");
const HOST_SRC = fs.readFileSync(path.join(WEB, "js", "host.js"), "utf8");
const LIB_SRC = fs.readFileSync(path.join(WEB, "js", "library.js"), "utf8");

let failures = 0;
let checks = 0;
function check(name, ok, extra) {
  checks += 1;
  if (ok) {
    console.log("  ✓ " + name);
    return true;
  }
  failures += 1;
  console.log("  ✗ " + name + (extra ? " → " + extra : ""));
  return false;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ---------------- 临时目录与假的壳 ---------------- */

function makeDirs() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "xplayer-store-"));
  const own = path.join(root, "own");
  const music = path.join(root, "music");
  fs.mkdirSync(own, { recursive: true });
  // 目录结构决定艺术家/专辑：Artist/Album/xx.mp3
  ["ZARD/1993/01.mp3", "ZARD/1993/02.mp3", "Bz/2000/01.mp3"].forEach((rel) => {
    const abs = path.join(music, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, "fake-audio-" + rel);
  });
  return { root, own, music };
}

function makeHost({ ownDir, musicDir, calls }) {
  const bases = { "g-own": ownDir, "g-ext": musicDir };
  const caps = ["fs.dirs", "fs.list", "fs.read", "fs.write", "fs.mkdir", "fs.remove", "fs.stat", "fs.dir.pick"];

  function base(grant) {
    if (!bases[grant]) throw { code: "EINVAL", message: "未知授权 " + grant };
    return bases[grant];
  }

  function abs(grant, rel) {
    const root = base(grant);
    const p = path.join(root, rel || "");
    const inside = path.relative(root, p);
    if (inside.startsWith("..") || path.isAbsolute(inside)) throw { code: "EPERM", message: "越界" };
    return p;
  }

  const api = {
    "sys.info": () => ({
      shell_version: "0.5.7",
      bridge_version: "0.5",
      caps: caps.map((n) => ({ name: n, since: "0.1" })),
      granted_perms: ["window.render", "fs.own", "kv"],
      dirs: [
        { grant_id: "g-own", label: "own", mode: "rw", source: "own", root_kind: "data_root", rel_path: "apps/demo/data" },
        { grant_id: "g-ext", label: "MUSIC", mode: "ro", source: "external", root_kind: "external", rel_path: "", host_root: musicDir }
      ]
    }),
    "fs.dir.pick": () => ({ grant_id: "g-ext", label: "MUSIC", mode: "ro", display_path: "MUSIC" }),
    "fs.list": (args) => {
      const dir = abs(args.dir, args.rel || "");
      let entries;
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
      } catch (e) {
        throw { code: "ENOENT", message: "目录不存在" };
      }
      const items = entries.map((e) => {
        const full = path.join(dir, e.name);
        return { name: e.name, is_dir: e.isDirectory(), size: e.isFile() ? fs.statSync(full).size : 0 };
      });
      items.sort((a, b) => (a.is_dir === b.is_dir ? a.name.localeCompare(b.name, "zh-CN") : a.is_dir ? -1 : 1));
      return { items };
    },
    "fs.read": (args) => {
      const file = abs(args.dir, args.rel || "");
      let text;
      try {
        text = fs.readFileSync(file, "utf8");
      } catch (e) {
        throw { code: "ENOENT", message: "文件不存在" };
      }
      return { encoding: "utf8", data: text, size: Buffer.byteLength(text) };
    },
    "fs.write": (args) => {
      const file = abs(args.dir, args.rel || "");
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, String(args.data == null ? "" : args.data), "utf8");
      if (calls) calls.push({ cap: "fs.write", rel: args.rel });
      return { size: Buffer.byteLength(String(args.data || "")) };
    },
    "fs.stat": (args) => {
      const file = abs(args.dir, args.rel || "");
      if (!fs.existsSync(file)) return { exists: false };
      const st = fs.statSync(file);
      return { exists: true, is_dir: st.isDirectory(), size: st.size, modified_ms: st.mtimeMs };
    },
    "fs.mkdir": (args) => {
      fs.mkdirSync(abs(args.dir, args.rel || ""), { recursive: true });
      return { ok: true };
    },
    "fs.remove": (args) => {
      fs.rmSync(abs(args.dir, args.rel || ""), { recursive: true, force: true });
      return { ok: true };
    }
  };

  return {
    version: "0.5.7",
    chrome: {},
    call(cap, args) {
      const fn = api[cap];
      if (!fn) return Promise.reject({ code: "EUNSUPPORTED", message: "假宿主不支持 " + cap });
      try {
        return Promise.resolve(fn(args || {}));
      } catch (e) {
        return Promise.reject(e);
      }
    }
  };
}

/* ---------------- 假 window ---------------- */

function makeStorage(seed) {
  const map = new Map(Object.entries(seed || {}));
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)); },
    removeItem: (k) => { map.delete(k); },
    dump: () => Object.fromEntries(map)
  };
}

function repoStub() {
  const names = [
    "getTracks", "getTrack", "getAlbums", "getAlbum", "getAlbumTracks", "getArtists",
    "getArtist", "getArtistTracks", "getArtistAlbums", "search", "getLyric",
    "getDirectories", "addDirectory", "recheckDirectory", "removeDirectory",
    "getPlaylists", "getPlaylist", "createPlaylist", "renamePlaylist", "deletePlaylist",
    "addTrackToPlaylist", "removeTrackFromPlaylist", "insertTrackInPlaylist", "reorderPlaylist"
  ];
  const repo = {};
  names.forEach((n) => { repo[n] = () => null; });
  repo.getTracks = () => [];
  repo.getPlaylists = () => [];
  repo.search = () => ({ tracks: [], albums: [], artists: [], playlists: [] });
  return repo;
}

async function boot({ storage, ownDir, musicDir, withShell = true, calls }) {
  const warnings = [];
  const win = {
    localStorage: storage,
    document: { createElement: () => ({}), documentElement: { setAttribute() {} } },
    location: { protocol: "https:", hash: "", origin: "https://music-player.xiaochengxu.dev" },
    console: { log() {}, info() {}, warn: (...a) => warnings.push(a.join(" ")), error: (...a) => warnings.push(a.join(" ")) },
    setTimeout,
    clearTimeout,
    addEventListener() {},
    dispatchEvent() {},
    CustomEvent: class { constructor(type, opts) { this.type = type; this.detail = opts && opts.detail; } },
    HashChangeEvent: class { constructor(type, opts) { this.type = type; Object.assign(this, opts || {}); } },
    fetch: () => Promise.reject(new Error("测试环境没有网络")),
    URL: { createObjectURL: () => "blob:test", revokeObjectURL() {} },
    XPlayerRepo: repoStub(),
    XPlayerPlayer: { getState: () => ({ trackId: null }), clearPlayback() {} }
  };
  if (withShell) win.__XSHELL__ = makeHost({ ownDir, musicDir, calls });
  win.window = win;

  const ctx = vm.createContext(win);
  vm.runInContext(HOST_SRC, ctx, { filename: "host.js" });
  vm.runInContext(LIB_SRC, ctx, { filename: "library.js" });
  await sleep(80);   // 等 host.ready 与 hydrateFromFile 的 promise 链跑完
  return { win, warnings };
}

async function chooseDir(win) {
  return win.XPlayerLibrary.choose();
}

/* ---------------- 用例 ---------------- */

async function main() {
  const dirs = makeDirs();
  const ownFile = path.join(dirs.own, "library.json");
  const ownBak = path.join(dirs.own, "library.json.bak");

  /* ---- 1. 旧序号 id：迁移成路径哈希 + 落盘 + playback 一起改 ---- */
  console.log("\n[1] 旧「序号 id」迁移与首次落盘");
  const legacyIds = ["lib_t_1", "lib_t_2", "lib_t_99"];   // lib_t_99 越界：迁移时必须原样保留
  const storage1 = makeStorage({
    "xplayer.library.playlists.v1": JSON.stringify([
      { id: "pl_commute", name: "通勤", trackIds: legacyIds.slice(), createdAt: 1, updatedAt: 1 }
    ]),
    "xplayer.library.savedTracks.v1": "[]",
    "xplayer.playback.v1": JSON.stringify({
      trackId: "lib_t_2", positionMs: 1234, durationMs: 0,
      queue: ["lib_t_0", "lib_t_2"], queueIndex: 0, volume: 0.8, repeat: "all", shuffle: false
    })
  });
  const calls1 = [];
  const b1 = await boot({ storage: storage1, ownDir: dirs.own, musicDir: dirs.music, calls: calls1 });

  // 还没扫真实曲库：不能迁移（顺序不可信），旧 id 原样保留
  check("demo 前不迁移旧 id", b1.win.XPlayerRepo.getPlaylists()[0].trackIds.join() === legacyIds.join());

  const picked = await chooseDir(b1.win);
  check("扫描到 3 首", picked && picked.count === 3, JSON.stringify(picked));

  const tracks = b1.win.XPlayerRepo.getTracks();
  check("曲目 id 是 16 位路径哈希", tracks.every((t) => /^lib_t_[0-9a-f]{16}$/.test(t.id)),
    tracks.map((t) => t.id).join(","));
  check("曲目 id 不再是排序序号", tracks.every((t) => !/^lib_t_\d+$/.test(t.id)));
  check("相对路径就是艺术家/专辑的来源", tracks[1].path === "ZARD/1993/01.mp3" &&
    tracks[1].artist === "ZARD" && tracks[1].album === "1993");

  const pl = b1.win.XPlayerRepo.getPlaylists()[0];
  check("歌单旧 id 按当前顺序迁移（lib_t_1 → 第 2 首）", pl.trackIds[0] === tracks[1].id);
  check("歌单旧 id 按当前顺序迁移（lib_t_2 → 第 3 首）", pl.trackIds[1] === tracks[2].id);
  check("映射不上的旧 id 原样保留（不静默删条目）", pl.trackIds.length === 3 && pl.trackIds[2] === "lib_t_99");

  const playback = JSON.parse(storage1.getItem("xplayer.playback.v1"));
  check("播放进度里的旧 id 一起迁移", playback.trackId === tracks[2].id);
  check("队列里的旧 id 一起迁移", playback.queue[0] === tracks[0].id && playback.queue[1] === tracks[2].id);

  await sleep(700);   // 等 500ms 防抖写文件
  check("写到了应用数据目录 library.json", fs.existsSync(ownFile));
  const file1 = JSON.parse(fs.readFileSync(ownFile, "utf8"));
  check("文件 schema = 2", file1.schema === 2, String(file1.schema));
  check("文件里的歌单已迁移", file1.playlists[0].trackIds[0] === tracks[1].id);
  check("文件带 updatedAt", Number(file1.updatedAt) > 0);
  check("首次写没有上一版，不生成 .bak", !fs.existsSync(ownBak));

  // 第二次改动：写主文件前应该把上一版留进 .bak
  const prevUpdatedAt = file1.updatedAt;
  b1.win.XPlayerRepo.createPlaylist("第二张");
  await sleep(700);
  check("第二次写把上一版留进 .bak", fs.existsSync(ownBak) &&
    JSON.parse(fs.readFileSync(ownBak, "utf8")).updatedAt === prevUpdatedAt);
  check("主文件包含新歌单", JSON.parse(fs.readFileSync(ownFile, "utf8")).playlists.some((p) => p.name === "第二张"));

  /* ---- 2. 重启：文件比浏览器存储新 → 采用文件 ---- */
  console.log("\n[2] 重启时「文件更新」优先");
  const stale = storage1.dump();
  stale["xplayer.library.playlists.v1"] = "[]";
  stale["xplayer.library.savedTracks.v1"] = "[]";
  const newer = JSON.parse(fs.readFileSync(ownFile, "utf8"));
  newer.updatedAt = Date.now() + 60 * 1000;
  newer.playlists.push({ id: "pl_cloud", name: "云上的", trackIds: [tracks[0].id], createdAt: 1, updatedAt: 1 });
  newer.savedTracks.push({
    id: "gomusicdl:j:dGVzdA", source: "gomusicdl", sourceId: "j:dGVzdA",
    title: "在线一首", artist: "在线歌手", album: "在线专辑"
  });
  fs.writeFileSync(ownFile, JSON.stringify(newer, null, 2), "utf8");

  const b2 = await boot({ storage: makeStorage(stale), ownDir: dirs.own, musicDir: dirs.music });
  const lists2 = b2.win.XPlayerRepo.getPlaylists();
  check("从文件恢复了新歌单", lists2.some((p) => p.name === "云上的"));
  check("从文件恢复了入库曲目", b2.win.XPlayerLibrary.savedCount() === 1);
  check("恢复后后端标记为 file", b2.win.XPlayerLibrary.storageInfo().backend === "file");
  check("没有报告保存错误", !b2.win.XPlayerLibrary.storageInfo().lastError,
    b2.win.XPlayerLibrary.storageInfo().lastError);

  /* ---- 3. 主文件损坏 → 退回 .bak ---- */
  console.log("\n[3] library.json 损坏时从 .bak 回滚");
  const good = fs.readFileSync(ownFile, "utf8");
  fs.writeFileSync(ownBak, good, "utf8");
  fs.writeFileSync(ownFile, '{"schema":2,"playlists":[', "utf8");
  const b3 = await boot({
    storage: makeStorage({}),
    ownDir: dirs.own,
    musicDir: dirs.music
  });
  const info3 = b3.win.XPlayerLibrary.storageInfo();
  check("从 .bak 恢复了数据", b3.win.XPlayerRepo.getPlaylists().some((p) => p.name === "云上的"));
  check("明确报告了损坏并恢复", /损坏/.test(info3.lastError), info3.lastError);

  /* ---- 4. 导出 / 导入 ---- */
  console.log("\n[4] 导出与导入");
  const b4 = await boot({ storage: makeStorage({}), ownDir: path.join(dirs.root, "own4"), musicDir: dirs.music });
  const L4 = b4.win.XPlayerLibrary;
  fs.mkdirSync(path.join(dirs.root, "own4"), { recursive: true });

  const backup = {
    app: "xplayer", kind: "library", schema: 2, updatedAt: Date.now(),
    savedTracks: [
      { id: "gomusicdl:j:abc", source: "gomusicdl", sourceId: "j:abc", title: "备份里的歌", artist: "A", album: "B" }
    ],
    playlists: [
      { id: "pl_backup", name: "备份歌单", trackIds: ["gomusicdl:j:abc"], createdAt: 1, updatedAt: 1 }
    ]
  };
  const brief = L4.previewImport(JSON.stringify(backup));
  check("预演：1 个新歌单 / 1 首新曲目", brief.newPlaylists === 1 && brief.newSavedTracks === 1,
    JSON.stringify(brief));

  L4.importData(JSON.stringify(backup));
  check("导入后有歌单", b4.win.XPlayerRepo.getPlaylists().some((p) => p.name === "备份歌单"));
  check("导入后有入库曲目", L4.savedCount() === 1);
  check("导入的曲目进了索引（艺术家可见）",
    b4.win.XPlayerRepo.getArtists().some((a) => a.name === "A"));

  const again = L4.previewImport(JSON.stringify(backup));
  check("再导入一次是幂等的", again.newPlaylists === 0 && again.newSavedTracks === 0 && again.newItems === 0,
    JSON.stringify(again));

  const exported = JSON.parse(L4.exportData());
  check("导出带 schema 与 payload", typeof exported.schema === "number" && exported.playlists.length === 1);
  check("导出带 exportedAt", !!exported.exportedAt);

  await sleep(700);
  const own4 = path.join(dirs.root, "own4", "library.json");
  check("导入的数据也落了盘", fs.existsSync(own4) && fs.readFileSync(own4, "utf8").includes("备份歌单"));

  /* ---- 6. 关注（在线引用）与批量入库 ---- */
  console.log("\n[6] 关注与批量入库");
  const own6 = path.join(dirs.root, "own6");
  fs.mkdirSync(own6, { recursive: true });
  const storage6 = makeStorage({});
  const b6 = await boot({ storage: storage6, ownDir: own6, musicDir: dirs.music });
  const L6 = b6.win.XPlayerLibrary;
  let savedEvents = 0;
  let followEvents = 0;
  L6.onChange((d) => { if (d === "saved") savedEvents += 1; if (d === "follows") followEvents += 1; });

  const batch = L6.saveTracks([
    { id: "gomusicdl:j:b1", source: "gomusicdl", sourceId: "b1", title: "批量一", artist: "刘德华", album: "专辑" },
    { id: "gomusicdl:j:b2", source: "gomusicdl", sourceId: "b2", title: "批量二", artist: "刘德华", album: "专辑" },
    { id: "gomusicdl:j:b1", source: "gomusicdl", sourceId: "b1", title: "批量一", artist: "刘德华", album: "专辑" }
  ]);
  check("批量入库 2 首（同批重复被去掉）", batch === 2, String(batch));
  check("批量入库只广播一次 saved", savedEvents === 1, String(savedEvents));

  check("follow 新增返回 true",
    L6.follow({ kind: "artist", source: "gomusicdl", rawId: "artist:x", name: "刘德华", trackCount: 947 }) === true);
  check("isFollowed 命中", L6.isFollowed("artist", "gomusicdl", "artist:x"));
  check("重复关注只更新数量，不重复插入",
    L6.follow({ kind: "artists", source: "gomusicdl", rawId: "artist:x", name: "刘德华", trackCount: 950 }) === false &&
    L6.listFollows().length === 1 && L6.listFollows()[0].trackCount === 950);
  check("关注广播 follows 域", followEvents >= 1, String(followEvents));

  await sleep(700);
  const file6 = JSON.parse(fs.readFileSync(path.join(own6, "library.json"), "utf8"));
  check("library.json 带 follows", Array.isArray(file6.follows) && file6.follows.length === 1 &&
    file6.follows[0].name === "刘德华" && file6.follows[0].kind === "artist", JSON.stringify(file6.follows));

  const b6b = await boot({ storage: makeStorage(storage6.dump()), ownDir: own6, musicDir: dirs.music });
  check("重启后关注仍在（文件/本地任一来源）",
    b6b.win.XPlayerLibrary.listFollows().some((f) => f.id === "artist:gomusicdl:artist:x"));
  check("storageInfo 带关注数", b6b.win.XPlayerLibrary.storageInfo().follows === 1,
    JSON.stringify(b6b.win.XPlayerLibrary.storageInfo()));

  const b6c = await boot({ storage: makeStorage({}), ownDir: path.join(dirs.root, "own6c"), musicDir: dirs.music, withShell: false });
  fs.mkdirSync(path.join(dirs.root, "own6c"), { recursive: true });
  const backup6 = {
    app: "xplayer", kind: "library", schema: 2, updatedAt: Date.now(),
    savedTracks: [], playlists: [],
    follows: [{ kind: "album", source: "gomusicdl", rawId: "album:1", name: "在线专辑", trackCount: 12 }]
  };
  const brief6 = b6c.win.XPlayerLibrary.previewImport(JSON.stringify(backup6));
  check("导入预演能数出关注", brief6.newFollows === 1, JSON.stringify(brief6));
  b6c.win.XPlayerLibrary.importData(JSON.stringify(backup6));
  check("导入后关注生效", b6c.win.XPlayerLibrary.isFollowed("album", "gomusicdl", "album:1"));
  check("导出带 follows",
    JSON.parse(b6c.win.XPlayerLibrary.exportData()).follows.some((f) => f.kind === "album"));

  L6.unfollow("artist", "gomusicdl", "artist:x");
  check("取消关注后移除", !L6.isFollowed("artist", "gomusicdl", "artist:x"));

  /* ---- 7. 引用型歌单（在线引用，不复制曲目） ---- */
  console.log("\n[7] 引用型歌单");
  const own7 = path.join(dirs.root, "own7");
  fs.mkdirSync(own7, { recursive: true });
  const storage7 = makeStorage({});
  const b7 = await boot({ storage: storage7, ownDir: own7, musicDir: dirs.music });
  const R7 = b7.win.XPlayerRepo;
  const refPl = R7.createPlaylist("刘德华", {
    ref: { kind: "playlist", source: "gomusicdl", rawId: "j%3Apl", name: "刘德华", trackCount: 947 }
  });
  check("创建引用型歌单", !!refPl && !!refPl.ref && refPl.ref.kind === "playlist", JSON.stringify(refPl && refPl.ref));
  const got7 = R7.getPlaylists()[0];
  check("getPlaylists 带 ref 且不带曲目", !!got7.ref && got7.ref.trackCount === 947 && got7.trackIds.length === 0,
    JSON.stringify(got7));
  check("引用型歌单拒绝加歌（只读）",
    R7.addTrackToPlaylist(refPl.id, "gomusicdl:j:1") === false &&
    R7.addTracksToPlaylist(refPl.id, ["gomusicdl:j:1", "gomusicdl:j:2"]) === 0);
  check("错误 ref 被拒绝", R7.createPlaylist("坏的", { ref: { kind: "playlist" } }) === null);

  await sleep(700);
  const file7 = JSON.parse(fs.readFileSync(path.join(own7, "library.json"), "utf8"));
  check("library.json 带 ref", !!file7.playlists[0].ref && file7.playlists[0].ref.source === "gomusicdl",
    JSON.stringify(file7.playlists[0]));

  const b7b = await boot({ storage: makeStorage(storage7.dump()), ownDir: own7, musicDir: dirs.music });
  const got7b = b7b.win.XPlayerRepo.getPlaylists()[0];
  check("重启后引用仍在", !!got7b.ref && got7b.ref.rawId === "j%3Apl" && got7b.trackIds.length === 0);

  const R7b = b7b.win.XPlayerRepo;
  check("引用歌单换源",
    R7b.updatePlaylistRef(got7b.id, {
      kind: "playlist", source: "alt", rawId: "x", name: "刘德华", sourceName: "备选源", trackCount: 500
    }) === true &&
    R7b.getPlaylist(got7b.id).ref.source === "alt" &&
    R7b.getPlaylist(got7b.id).ref.sourceName === "备选源" &&
    R7b.getPlaylist(got7b.id).trackIds.length === 0);
  const static7 = R7b.createPlaylist("静态歌单");
  check("静态歌单不能换源",
    R7b.updatePlaylistRef(static7.id, { kind: "playlist", source: "alt", rawId: "x", name: "x" }) === false);

  const b7c = await boot({ storage: makeStorage({}), ownDir: path.join(dirs.root, "own7c"), musicDir: dirs.music, withShell: false });
  fs.mkdirSync(path.join(dirs.root, "own7c"), { recursive: true });
  b7c.win.XPlayerLibrary.importData(JSON.stringify({
    app: "xplayer", kind: "library", schema: 2, updatedAt: Date.now(),
    savedTracks: [], playlists: [{ id: "pl_ref_x", name: "导入引用", trackIds: [], ref: { kind: "artist", source: "gomusicdl", rawId: "artist:z", name: "ZARD", trackCount: 300 }, createdAt: 1, updatedAt: 1 }]
  }));
  const got7c = b7c.win.XPlayerRepo.getPlaylists().filter((p) => p.name === "导入引用")[0];
  check("导入的引用歌单带 ref", !!got7c && got7c.ref && got7c.ref.kind === "artist" && got7c.trackIds.length === 0,
    JSON.stringify(got7c));

  /* ---- 5. 浏览器模式：没有壳就只有 localStorage，导出照样能用 ---- */
  console.log("\n[5] 浏览器模式（无壳）");
  const b5 = await boot({
    storage: makeStorage({}), ownDir: path.join(dirs.root, "own5"), musicDir: dirs.music, withShell: false
  });
  const info5 = b5.win.XPlayerLibrary.storageInfo();
  check("后端是 localStorage", info5.backend === "localStorage");
  check("没有壳时导出仍然可用", typeof JSON.parse(b5.win.XPlayerLibrary.exportData()).schema === "number");
  check("没有壳时不报错", !info5.lastError, info5.lastError);

  console.log("\n" + (failures === 0
    ? "曲库持久化自检全部通过 ✅（" + checks + " 项）"
    : "有 " + failures + " 项失败 ❌（共 " + checks + " 项）") + "\n");

  try { fs.rmSync(dirs.root, { recursive: true, force: true }); } catch (e) { /* 忽略 */ }
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error("自检崩溃：", err);
  process.exit(1);
});
