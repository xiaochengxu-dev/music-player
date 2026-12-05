/* 本地曲库适配层
 *
 * 两条数据来源，共用同一套 UI 契约（覆盖 window.XPlayerRepo 的数据方法）：
 *   shell  —— XShell v0.2：fs.dir.pick 拿持久 grant，fs.list 递归枚举，media.open 播放；
 *             一次选择，重启不用再选（grant 存 localStorage，壳里持久化）。
 *   file   —— 浏览器 / 旧壳：<input webkitdirectory> 选文件夹，Blob URL 播放；
 *             File 句柄不跨会话，每次启动要重选。
 *
 * 播放收在 mock.js 的播放器里：track.src 直接播；track.grant + track.rel 则异步调
 * media.open 换 URL 再播。
 */
(function (global) {
  "use strict";

  var repo = global.XPlayerRepo;
  var player = global.XPlayerPlayer;
  if (!repo || !player) return;

  var original = {};
  [
    "getTracks", "getTrack", "getAlbums", "getAlbum", "getAlbumTracks",
    "getArtists", "getArtist", "getArtistTracks", "getArtistAlbums",
    "search", "getLyric", "getDirectories", "addDirectory", "recheckDirectory",
    "removeDirectory", "getPlaylists", "getPlaylist", "createPlaylist", "renamePlaylist",
    "deletePlaylist", "addTrackToPlaylist", "removeTrackFromPlaylist",
    "insertTrackInPlaylist", "reorderPlaylist"
  ].forEach(function (name) {
    if (typeof repo[name] === "function") original[name] = repo[name].bind(repo);
  });

  var AUDIO_EXT = /\.(mp3|flac|m4a|aac|ogg|opus|wav|wma|ape|wv|aif|aiff|dsf|dff)\b/i;
  var FORMAT_LABEL = {
    mp3: "MP3", flac: "FLAC", m4a: "M4A", aac: "AAC", ogg: "OGG", opus: "OPUS",
    wav: "WAV", wma: "WMA", ape: "APE", wv: "WV", aif: "AIFF", aiff: "AIFF",
    dsf: "DSF", dff: "DFF"
  };
  var GRANT_KEY = "xplayer.libGrant";
  var MAX_FILES = 8000;
  var MAX_DEPTH = 6;

  var lib = {
    mode: "none",          // "none" | "shell" | "file" | "demo"
    active: false,
    pending: true,         // 曲库还没解析完（壳授权恢复 / 示例曲库拉取中）
    rootName: "",
    displayPath: "",
    grantId: null,
    tracks: [],
    byId: Object.create(null),
    albums: [],
    albumById: Object.create(null),
    artists: [],
    artistById: Object.create(null),
    builtAt: 0,
    scanning: false,
    scanComplete: false    // 本次扫描是否完整（被 MAX_FILES 截断 / 中途失败 → false，不据此迁移旧 id）
  };

  // 启动即接管数据层：曲库解析完成前返回空集，UI 显示「载入中」，
  // 而不是让 mock.js 的 5000 首原型数据冒充用户曲库（?mock=1 时才保留 mock）。
  var USE_MOCK = !!global.XPLAYER_USE_MOCK;
  lib.active = !USE_MOCK;
  lib.pending = !USE_MOCK;

  /* ---------------- 变更通知：状态契约的唯一落地点 ----------------
   * 所有写操作结束时必须 emitChange(domain)。约定（见 docs/状态管理与-Pinia-Store-方案.md §5.2）：
   *   "library"   —— 曲库扫描 / 载入 / 清空（整库重建）
   *   "saved"     —— 入库 / 移出 / 下载完成回写
   *   "playlists" —— 歌单增删改与曲目增删移
   *   "tracks"    —— 会话内临时挂载（addTracks）
   * 别绕过它直接改 lib/savedTracks/playlists，否则 store 与视图会过期。 */
  var changeListeners = [];

  function emitChange(domain) {
    for (var i = 0; i < changeListeners.length; i += 1) {
      try {
        changeListeners[i](domain || "library");
      } catch (e) {
        // 单个订阅者异常不影响已完成的写入
      }
    }
  }

  function onChange(fn) {
    if (typeof fn !== "function") return function () {};
    changeListeners.push(fn);
    return function () {
      var at = changeListeners.indexOf(fn);
      if (at >= 0) changeListeners.splice(at, 1);
    };
  }

  function hash(str) {
    var h = 2166136261;
    var s = String(str || "");
    for (var i = 0; i < s.length; i += 1) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }
  function slug(str) { return hash(str).toString(16); }

  /** 64 位路径哈希：曲目 id 用，避免 8000 首时 32 位生日碰撞（碰撞 = 两首歌合并成一条）。 */
  function hash64(str) {
    var a = 2166136261;
    var b = 0x9e3779b9;
    var s = String(str || "");
    for (var i = 0; i < s.length; i += 1) {
      var c = s.charCodeAt(i);
      a ^= c; a = Math.imul(a, 16777619);
      b ^= c; b = Math.imul(b, 2246822519);
      b = (b << 13) | (b >>> 19);
    }
    a >>>= 0; b >>>= 0;
    return ("0000000" + a.toString(16)).slice(-8) + ("0000000" + b.toString(16)).slice(-8);
  }

  function host() { return global.XPlayerHost || null; }
  function shellReady() {
    var h = host();
    if (!h) return Promise.resolve(null);
    return h.ready.then(function () { return h; });
  }

  function isFilePickerSupported() {
    try {
      var input = document.createElement("input");
      return !!(global.File && input && "webkitdirectory" in input);
    } catch (e) {
      return false;
    }
  }

  function cleanTitle(name) {
    var base = String(name || "").replace(/\.[^.]+$/, "");
    base = base.replace(/^\s*\d{1,3}\s*[-.、_ ]\s*/, "");
    return base.replace(/_/g, " ").trim() || String(name || "未命名");
  }
  function partsOf(rel) { return String(rel || "").split("/").filter(function (x) { return x; }); }
  function extOf(name) { return (String(name).split(".").pop() || "").toLowerCase(); }

  function dirEntry() {
    return {
      id: "lib_" + slug(lib.grantId || lib.rootName || "local"),
      path: lib.displayPath || lib.rootName || "本地音乐",
      type: lib.mode === "shell" ? "授权目录" : lib.mode === "demo" ? "内置" : "外部",
      status: "ok",
      trackCount: lib.tracks.length
    };
  }

  /**
   * 重建索引：local（壳/文件夹/示例）+ saved（已入库的在线曲目）。
   * 只传一份 local 时更新 lib.tracks；savedTracks 始终参与索引，所以「我的曲库」
   * 里的在线收藏会和本地曲目一起出现在歌曲/专辑/艺术家视图。
   * extraById（会话内临时在线曲目）不参与索引——播放过不等于入库。
   */
  function rebuildIndexes(localTracks) {
    if (Array.isArray(localTracks)) lib.tracks = localTracks;
    var tracks = lib.tracks.concat(savedTracks);
    lib.byId = Object.create(null);
    lib.albumById = Object.create(null);
    lib.artistById = Object.create(null);
    lib.albums = [];
    lib.artists = [];

    // 跨源同名艺术家（本地 + 在线收藏）会带不同的 artistId：按名字归并，
    // 否则「全部歌曲 / 艺术家」里会出现两个同名 ZARD。
    var artistCanon = Object.create(null);
    tracks.forEach(function (tr) {
      var nameKey = String(tr.artist || "").replace(/\s+/g, " ").trim().toLowerCase();
      if (!nameKey) return;
      if (!artistCanon[nameKey]) {
        artistCanon[nameKey] = tr.artistId || ("ar_" + slug(tr.artist));
      } else {
        tr.artistId = artistCanon[nameKey];
      }
    });

    tracks.forEach(function (tr) {
      lib.byId[tr.id] = tr;

      var al = lib.albumById[tr.albumId];
      if (!al) {
        al = {
          id: tr.albumId, title: tr.album, artist: tr.artist, artistId: tr.artistId,
          year: 0, coverId: null, coverUrl: tr.coverUrl || "", trackCount: 0, durationMs: 0
        };
        lib.albumById[tr.albumId] = al;
        lib.albums.push(al);
      }
      al.trackCount += 1;
      al.durationMs += tr.durationMs || 0;
      if (!al.coverUrl && tr.coverUrl) al.coverUrl = tr.coverUrl;

      var ar = lib.artistById[tr.artistId];
      if (!ar) {
        ar = {
          id: tr.artistId, name: tr.artist, albumCount: 0, trackCount: 0,
          coverId: null, coverUrl: tr.coverUrl || ""
        };
        lib.artistById[tr.artistId] = ar;
        lib.artists.push(ar);
      }
      ar.trackCount += 1;
      if (!ar.coverUrl && tr.coverUrl) ar.coverUrl = tr.coverUrl;
    });

    lib.artists.forEach(function (ar) {
      ar.albumCount = lib.albums.filter(function (al) { return al.artistId === ar.id; }).length;
    });
  }

  /** 把一批「相对路径 + 文件信息」变成 track。extra 里带 grant / src。 */
  function makeTrack(template, rel, size, extra) {
    var segs = partsOf(rel);
    // File API 的 webkitRelativePath 带「用户选中的根目录」，壳 grant 的相对路径不带
    var stripRoot = !(extra && extra.stripRoot === false);
    var dirs = segs.slice(stripRoot ? 1 : 0, segs.length - 1);
    var artist = dirs.length >= 1 ? dirs[0] : "未知艺术家";
    var album = dirs.length >= 2 ? dirs[dirs.length - 1] : dirs.length === 1 ? dirs[0] : "本地音乐";
    var name = segs[segs.length - 1] || rel;
    var ext = extOf(name);
    var track = Object.assign({}, template, {
      // id 必须是「文件相对路径」的函数，不能是排序序号：序号会在加/删/改名后整体位移，
      // 歌单里存的 id 就会悄悄指向别的歌（2026-12-05 修）。旧序号由 migrateTrackIds 一次性迁移。
      id: "lib_t_" + hash64(rel),
      title: cleanTitle(name),
      artist: artist,
      artistId: "lib_ar_" + slug(artist),
      album: album,
      albumId: "lib_al_" + slug(artist + "/" + album),
      albumArtist: artist,
      trackNo: segs.length,
      discNo: 1,
      year: 0,
      durationMs: 0,
      format: FORMAT_LABEL[ext] || ext.toUpperCase(),
      bitrate: 0,
      sampleRate: 0,
      coverId: null,
      path: rel,
      addedAt: Date.now(),
      source: "local",
      missing: false,
      size: size || 0
    });
    if (extra && extra.src) track.src = extra.src;
    if (extra && extra.grant) track.grant = extra.grant;
    if (extra && extra.rel) track.rel = extra.rel;
    return track;
  }

  function templateTrack() {
    return (original.getTracks && original.getTracks()[0]) || {};
  }

  /* ---------------- 文件选择（浏览器 / 旧壳） ---------------- */

  function loadFiles(files) {
    var list = Array.prototype.slice.call(files || []).filter(function (f) {
      return f && AUDIO_EXT.test(f.name || "");
    });
    if (!list.length) throw new Error("没有找到音频文件（mp3 / flac / m4a / ogg / wav …）");

    list.sort(function (a, b) {
      return String(a.webkitRelativePath || a.name).localeCompare(String(b.webkitRelativePath || b.name), "zh-CN");
    });

    var firstPath = partsOf(list[0].webkitRelativePath || list[0].name);
    var rootName = firstPath.length > 1 ? firstPath[0] : "本地音乐";
    var template = templateTrack();
    var tracks = [];

    list.forEach(function (file, idx) {
      var rel = file.webkitRelativePath || file.name;
      tracks.push(makeTrack(template, rel, file.size, {
        idx: idx,
        src: URL.createObjectURL(file)
      }));
    });

    lib.mode = "file";
    lib.active = true;
    lib.pending = false;
    lib.rootName = rootName;
    lib.displayPath = rootName;
    lib.grantId = null;
    lib.builtAt = Date.now();
    lib.scanComplete = true;   // File API 一次性拿到全部文件，不存在截断
    rebuildIndexes(tracks);
    migrateTrackIds();     // 浏览器 File 模式同样是「序号 id」，升级后一次性迁移
    resetPlayback();
    try { global.localStorage.removeItem(GRANT_KEY); } catch (e) {}
    refreshUI();
    return tracks.length;
  }

  /* ---------------- 内置示例曲库（公有领域录音） ---------------- */

  function makeDemoTrack(entry, idx, template) {
    var artist = entry.artist || "未知艺术家";
    var album = entry.album || "内置示例";
    var track = Object.assign({}, template, {
      id: "demo_" + (idx + 1),
      title: entry.title || "未命名",
      artist: artist,
      artistId: "lib_ar_" + slug(artist),
      album: album,
      albumId: "lib_al_" + slug(artist + "/" + album),
      albumArtist: artist,
      trackNo: idx + 1,
      discNo: 1,
      year: entry.year || 0,
      durationMs: Number(entry.durationMs) || 0,
      format: (entry.format || "MP3").toUpperCase(),
      bitrate: entry.bitrate || 128,
      sampleRate: entry.sampleRate || 44100,
      coverId: null,
      path: entry.url,
      addedAt: Date.now(),
      source: "demo",
      missing: false,
      src: new URL(entry.url, location.href).href
    });
    return track;
  }

  function loadDemo() {
    return fetch("demo/manifest.json", { cache: "no-cache" })
      .then(function (res) {
        if (!res.ok) throw new Error("示例曲库清单不可用");
        return res.json();
      })
      .then(function (data) {
        var list = (data && data.tracks) || [];
        if (!list.length) throw new Error("示例曲库为空");
        var template = templateTrack();
        var tracks = list.map(function (entry, idx) { return makeDemoTrack(entry, idx, template); });
        lib.mode = "demo";
        lib.active = true;
        lib.pending = false;
        lib.rootName = data.name || "内置示例曲库";
        lib.displayPath = (data.name || "内置示例曲库") + "（公有领域录音）";
        lib.grantId = null;
        lib.builtAt = Date.now();
        rebuildIndexes(tracks);
        resetPlayback();
        refreshUI();
        return tracks.length;
      })
      .catch(function () {
        // 示例曲库不可用（离线首启 / 文件缺失）时不打断 demo 数据
        return 0;
      });
  }

  function pickFiles() {
    return new Promise(function (resolve, reject) {
      if (!isFilePickerSupported()) {
        reject(new Error("当前环境不支持文件夹选择"));
        return;
      }
      var input = document.createElement("input");
      input.type = "file";
      input.webkitdirectory = true;
      input.multiple = true;
      input.style.cssText = "position:fixed;left:-9999px;top:-9999px;opacity:0";
      document.body.appendChild(input);
      var done = false;
      function cleanup() { if (input.parentNode) input.parentNode.removeChild(input); }
      function finish(result) {
        if (done) return;
        done = true;
        cleanup();
        resolve(result);
      }
      input.addEventListener("change", function () {
        var files = Array.prototype.slice.call(input.files || []);
        if (!files.length) { finish({ cancelled: true }); return; }
        try { finish({ cancelled: false, count: loadFiles(files) }); }
        catch (err) { cleanup(); reject(err); }
      });
      global.addEventListener("focus", function onFocus() {
        global.removeEventListener("focus", onFocus);
        global.setTimeout(function () { if (!done) finish({ cancelled: true }); }, 600);
      }, { once: true });
      input.click();
    });
  }

  /* ---------------- 壳授权目录（XShell v0.2） ---------------- */

  function saveGrant(grant) {
    try {
      global.localStorage.setItem(GRANT_KEY, JSON.stringify({
        grant_id: grant.grant_id,
        label: grant.label,
        display_path: grant.display_path || grant.label
      }));
    } catch (e) {}
  }

  function clearGrant() {
    try { global.localStorage.removeItem(GRANT_KEY); } catch (e) {}
    lib.grantId = null;
  }

  function loadSavedGrant() {
    try {
      var raw = global.localStorage.getItem(GRANT_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (e) {
      return null;
    }
  }

  /** 递归枚举（广度优先、有限并发），只收集音频文件。 */
  function scanGrant(grantId, label, displayPath) {
    var h = host();
    if (!h || !h.has("fs.list")) return Promise.reject(new Error("当前宿主不支持 fs.list"));
    lib.scanning = true;
    refreshUI();

    var queue = [{ rel: "", depth: 0 }];
    var files = [];
    var visited = 0;

    function step() {
      if (!queue.length || files.length >= MAX_FILES) return Promise.resolve();
      var batch = queue.splice(0, 6);
      return Promise.all(batch.map(function (job) {
        return h.listDir(grantId, job.rel).then(function (res) {
          var items = (res && res.items) || [];
          items.forEach(function (it) {
            visited += 1;
            if (it.is_dir) {
              if (job.depth + 1 <= MAX_DEPTH) {
                queue.push({ rel: job.rel ? job.rel + "/" + it.name : it.name, depth: job.depth + 1 });
              }
              return;
            }
            if (!AUDIO_EXT.test(it.name)) return;
            files.push({
              rel: job.rel ? job.rel + "/" + it.name : it.name,
              name: it.name,
              size: it.size || 0
            });
          });
        }).catch(function (err) {
          // 单个目录读失败（权限 / 竞态）不打断整体扫描
          if (err && err.code === "ENOENT") return;
          throw err;
        });
      })).then(step);
    }

    return step().then(function () {
      files.sort(function (a, b) { return a.rel.localeCompare(b.rel, "zh-CN"); });
      var template = templateTrack();
      var tracks = files.map(function (f, idx) {
        return makeTrack(template, f.rel, f.size, { idx: idx, grant: grantId, rel: f.rel, stripRoot: false });
      });
      lib.mode = "shell";
      lib.active = true;
      lib.pending = false;
      lib.grantId = grantId;
      lib.rootName = label || "音乐库";
      lib.displayPath = displayPath || label || "音乐库";
      lib.builtAt = Date.now();
      lib.scanning = false;
      // 扫描被 MAX_FILES 截断时，后面那些文件的序号不存在 → 这次不迁移（否则会把映射不上的旧 id 当成"已消失"）
      lib.scanComplete = files.length < MAX_FILES;
      rebuildIndexes(tracks);
      migrateTrackIds();   // 旧「序号 id」→「路径哈希 id」：真正曲库刚扫完，顺序才是可信的
      resetPlayback();
      refreshUI();
      return tracks.length;
    }).catch(function (err) {
      lib.scanning = false;
      refreshUI();
      throw err;
    });
  }

  function pickShellDir() {
    var h = host();
    return h.pickDir("音乐库", "ro").then(function (grant) {
      if (!grant || grant.cancelled) return { cancelled: true };
      saveGrant(grant);
      return scanGrant(grant.grant_id, grant.label, grant.display_path).then(function (count) {
        return { cancelled: false, count: count, grant: grant };
      });
    });
  }

  /** 统一入口：壳里有 fs.dir.pick 优先用壳（持久授权），否则退回 File API。 */
  function choose() {
    return shellReady().then(function (h) {
      if (!h || !h.has("fs.dir.pick") || !h.has("fs.list")) return pickFiles();
      return pickShellDir().catch(function (err) {
        // 权限未批 / 壳不支持：退回浏览器文件夹选择（本次会话可用）
        if (err && (err.code === "EPERM" || err.code === "EUNSUPPORTED")) {
          return pickFiles().then(function (res) {
            res.fallback = true;
            return res;
          });
        }
        throw err;
      });
    });
  }

  /** 启动时自动恢复壳授权库（浏览器 File 句柄不可恢复）。 */
  function restore() {
    return shellReady().then(function (h) {
      if (!h || !h.has("fs.dir.pick") || !h.has("fs.list")) return false;
      var saved = loadSavedGrant();
      if (!saved || !saved.grant_id) return false;
      return scanGrant(saved.grant_id, saved.label, saved.display_path).then(function () {
        return true;
      }).catch(function (err) {
        // 授权被撤销 / 目录被移走：清掉本地记录，交给用户重选
        if (err && (err.code === "ENOENT" || err.code === "EPERM" || err.code === "EINVAL")) {
          clearGrant();
        }
        return false;
      });
    }).catch(function () { return false; });
  }

  function clear() {
    lib.mode = "none";
    lib.active = false;
    lib.tracks = [];
    lib.rootName = "";
    lib.displayPath = "";
    lib.grantId = null;
    lib.scanning = false;
    rebuildIndexes();   // 保留已入库的在线曲目/歌单
    clearGrant();
    refreshUI();
  }

  function resetPlayback() {
    try {
      // 首次加载时播放器还是空状态：不能在这里 clear，否则会把「重启恢复」的
      // 播放进度一起抹掉。只有真的在播时才清理（换目录 / 重新扫描）。
      var st = global.XPlayerPlayer && typeof global.XPlayerPlayer.getState === "function"
        ? global.XPlayerPlayer.getState()
        : null;
      if (!st || !st.trackId) return;
      if (global.XPlayerPlayer && typeof global.XPlayerPlayer.clearPlayback === "function") {
        global.XPlayerPlayer.clearPlayback();
      }
    } catch (e) { /* 忽略 */ }
  }

  function refreshUI() {
    try {
      global.dispatchEvent(new CustomEvent("xplayer:library", {
        detail: {
          active: lib.active,
          pending: lib.pending,
          mode: lib.mode,
          count: lib.tracks.length,
          saved: savedTracks.length,
          total: allTracks().length
        }
      }));
    } catch (e) { /* 忽略 */ }
    /* 以前这里伪造一次 hashchange 逼 app.js 整页重渲染；现在改成正式的状态变更通知，
     * 由 store / 视图订阅（行为仍是"整库重建后重渲染一次"，但不再劫持路由）。
     *
     * 兼容：store 被关掉（?store=off / vendor 缺失 / 桥未加载）时，退回旧的整页重渲染，
     * 保证"设置 → store=off"也能完整工作。等 Phase 2 视图改造完成后删掉这段兜底。 */
    emitChange("library");
    var stores = global.__XPLAYER_STORES__;
    if (!(stores && stores.enabled && stores.stores && stores.stores.library)) {
      try {
        global.dispatchEvent(new HashChangeEvent("hashchange"));
      } catch (e) {
        global.location.hash = global.location.hash || "#/songs";
      }
    }
  }

  /* ---------------- 持久化：我的曲库 / 歌单（三级落盘） ----------------
   *
   * 数据只在真实曲库模式生效，mock=1 时仍用原型数据：
   *   savedTracks —— 显式「入库」的在线曲目（重启仍在；参与专辑/艺术家索引）
   *   extraById   —— 本次会话播放/入队过的在线曲目（不进列表；只为播放器能按 id 找到它）
   *   playlists   —— 用户歌单
   *
   * 三级落盘（为什么这么排，见 docs/状态管理与-Pinia-Store-方案.md §6.1）：
   *   L1 localStorage  —— 同步、最快；浏览器模式只有这一级；也是壳里写文件前的兜底。
   *   L2 <own>/library.json —— 壳里同一份数据写进应用数据目录（fs.own，bridge 0.1 就有，
   *      不用改壳）。写前把上一版存成 library.json.bak，主文件读坏可回滚。
   *   L3 导出 / 导入 —— 设置页给一个 .json，卸载重装 / 换机器时靠它把歌单带回来。
   *
   * 冲突：两边都带 updatedAt，启动时取**更新**的一份，并把结果回写到另一边。
   * 失败：以前 writeJSON 吞掉配额错误等于静默丢数据，现在记进 storageState.lastError，
   *       设置页会显示——「保存失败」必须让用户看见。
   */
  var SAVED_KEY = "xplayer.library.savedTracks.v1";
  var PLAYLISTS_KEY = "xplayer.library.playlists.v1";
  var FOLLOWS_KEY = "xplayer.library.follows.v1";
  var META_KEY = "xplayer.library.meta.v1";
  var DATA_FILE = "library.json";
  var DATA_BAK = "library.json.bak";
  var SCHEMA = 2;                       // 2 = 曲目 id 用路径哈希（1 = 排序序号，见 migrate）
  var savedTracks = [];
  var extraById = Object.create(null);
  var playlists = [];
  var follows = [];

  var storageState = {
    backend: "localStorage",            // "file" | "localStorage"
    lastSavedAt: 0,
    lastError: "",
    errorKind: "",                      // "local" | "file"：决定哪种成功可以把提示清掉
    file: false                         // 本次会话是否真的写成功过文件
  };
  var storageListeners = [];
  /* 当前落盘数据所用的 schema。迁移完成前必须是 1，否则「先写了一次 schema=2」会让
   * 迁移以为自己已经做过，旧序号 id 就永久留在歌单里。 */
  var dataSchema = 1;

  function storageInfo() {
    return {
      backend: storageState.backend,
      file: storageState.file,
      lastSavedAt: storageState.lastSavedAt,
      lastError: storageState.lastError,
      errorKind: storageState.errorKind,
      schema: dataSchema,
      playlists: playlists.length,
      follows: follows.length,
      savedTracks: savedTracks.length
    };
  }

  function onStorage(fn) {
    if (typeof fn !== "function") return function () {};
    storageListeners.push(fn);
    return function () {
      var at = storageListeners.indexOf(fn);
      if (at >= 0) storageListeners.splice(at, 1);
    };
  }

  function emitStorage() {
    var info = storageInfo();
    for (var i = 0; i < storageListeners.length; i += 1) {
      try { storageListeners[i](info); } catch (e) { /* 单个订阅者出错不影响落盘 */ }
    }
  }

  function noteStorageError(message, kind) {
    var text = message ? String(message) : "";
    var nextKind = text ? (kind || "file") : "";
    if (text === storageState.lastError && nextKind === storageState.errorKind) return;
    storageState.lastError = text;
    storageState.errorKind = nextKind;
    if (text && global.console && global.console.warn) {
      global.console.warn("[library] 曲库数据保存失败：", text);
    }
    emitStorage();
  }

  function readJSON(key, fallback) {
    try {
      var raw = global.localStorage.getItem(key);
      if (!raw) return fallback;
      var val = JSON.parse(raw);
      return val == null ? fallback : val;
    } catch (e) {
      return fallback;
    }
  }

  function writeJSON(key, value) {
    try {
      global.localStorage.setItem(key, JSON.stringify(value));
      return true;
    } catch (e) {
      return false;
    }
  }

  /* ---------------- 载荷：一个 schema，三处复用（本地 / 文件 / 导出） ---------------- */

  function sanitizeSaved(list) {
    if (!Array.isArray(list)) return [];
    var seen = Object.create(null);
    return list.filter(function (tr) {
      if (!tr || !tr.id || !tr.source || !tr.title) return false;
      if (seen[tr.id]) return false;
      seen[tr.id] = true;
      return true;
    });
  }

  function sanitizePlaylists(list) {
    if (!Array.isArray(list)) return [];
    var seen = Object.create(null);
    return list.filter(function (pl) {
      if (!pl || typeof pl.id !== "string" || typeof pl.name !== "string" || !Array.isArray(pl.trackIds)) return false;
      if (seen[pl.id]) return false;
      seen[pl.id] = true;
      pl.trackIds = pl.trackIds.filter(function (id) { return typeof id === "string" && id; });
      // 引用型歌单：只存 source+rawId，打开时按需分页；本地不保留曲目
      var ref = normalizeRef(pl.ref);
      if (ref) {
        pl.ref = ref;
        pl.trackIds = [];
      } else {
        delete pl.ref;
      }
      return true;
    });
  }

  /* 引用型歌单的 ref：{ kind: "playlist"|"album"|"artist", source, rawId, name, sourceName, trackCount } */
  var REF_KINDS = { playlist: 1, album: 1, artist: 1 };
  function normalizeRef(ref) {
    if (!ref || !REF_KINDS[ref.kind]) return null;
    var source = String(ref.source || "");
    var rawId = String(ref.rawId || "");
    if (!source || !rawId) return null;
    return {
      kind: ref.kind,
      source: source,
      rawId: rawId,
      name: String(ref.name || ""),
      sourceName: String(ref.sourceName || ""),
      trackCount: Number(ref.trackCount) || 0
    };
  }

  /* 关注 = 一条"在线实体引用"（艺术家 / 专辑 / 歌单），不复制曲目：
   *   { id, kind: "artist"|"album"|"playlist", source, rawId, name, trackCount, addedAt }
   * 打开时仍走在线详情页，按需分页；所以它不需要进曲库索引，也不占 localStorage 配额。 */
  function followKind(kind) {
    if (kind === "artists") return "artist";
    if (kind === "albums") return "album";
    if (kind === "playlists") return "playlist";
    return kind === "artist" || kind === "album" || kind === "playlist" ? kind : "";
  }

  function sanitizeFollows(list) {
    if (!Array.isArray(list)) return [];
    var seen = Object.create(null);
    var out = [];
    list.forEach(function (f) {
      if (!f || !f.source) return;
      var kind = followKind(f.kind);
      if (!kind) return;
      var id = String(f.id || (kind + ":" + f.source + ":" + (f.rawId || "")));
      if (seen[id]) return;
      seen[id] = true;
      out.push({
        id: id,
        kind: kind,
        source: String(f.source),
        rawId: String(f.rawId || ""),
        name: String(f.name || ""),
        trackCount: Number(f.trackCount) || 0,
        addedAt: Number(f.addedAt) || Date.now()
      });
    });
    return out;
  }

  function makePayload(at) {
    return {
      app: "xplayer",
      kind: "library",
      schema: dataSchema,
      updatedAt: at || Date.now(),
      savedTracks: savedTracks,
      playlists: playlists,
      follows: follows
    };
  }

  function adoptPayload(payload) {
    savedTracks = sanitizeSaved(payload && payload.savedTracks);
    playlists = sanitizePlaylists(payload && payload.playlists);
    follows = sanitizeFollows(payload && payload.follows);
  }

  /** 本地已有的时间戳：meta 优先，老版本没有 meta 就按 0（= 文件更新会赢）。 */
  function localUpdatedAt() {
    var meta = readJSON(META_KEY, null);
    return (meta && Number(meta.updatedAt)) || 0;
  }

  function loadPersisted() {
    savedTracks = sanitizeSaved(readJSON(SAVED_KEY, []));
    playlists = sanitizePlaylists(readJSON(PLAYLISTS_KEY, []));
    follows = sanitizeFollows(readJSON(FOLLOWS_KEY, []));
    dataSchema = readSchema();
    storageState.lastSavedAt = localUpdatedAt();   // 重启后设置页仍能显示「上次保存」
  }

  /* ---------------- L1 + L2 写：一次调用，两处落地 ---------------- */

  var pendingFile = null;      // 已序列化的待写 JSON（快照，避免排队期间数组被继续改）
  var fileTimer = null;
  var fileChain = Promise.resolve();

  /** 唯一写入口：先同步写 localStorage（永不失败也永不静默），再排队写文件。 */
  function persist() {
    var payload = makePayload();
    var okSaved = writeJSON(SAVED_KEY, payload.savedTracks);
    var okLists = writeJSON(PLAYLISTS_KEY, payload.playlists);
    var okFollows = writeJSON(FOLLOWS_KEY, payload.follows);
    var okMeta = writeJSON(META_KEY, { schema: dataSchema, updatedAt: payload.updatedAt });
    storageState.lastSavedAt = payload.updatedAt;
    storageState.backend = storageState.file ? "file" : "localStorage";
    if (!okSaved || !okLists || !okFollows || !okMeta) {
      noteStorageError("浏览器存储空间不足，歌单/关注只存在于本次会话；请先「导出」备份。", "local");
    } else if (storageState.errorKind === "local") {
      noteStorageError("");   // 只有 local 自己的错能被下一行成功写清掉；文件损坏的提示留给文件写恢复
    }
    scheduleFileWrite(payload);
    emitStorage();
    return okSaved && okLists && okFollows && okMeta;
  }

  function persistSaved() { persist(); }
  function persistPlaylists() { persist(); }

  function scheduleFileWrite(payload) {
    try {
      pendingFile = JSON.stringify(payload);
    } catch (e) {
      noteStorageError("曲库数据无法序列化：" + (e && e.message));
      return;
    }
    if (fileTimer) return;
    fileTimer = global.setTimeout(function () {
      fileTimer = null;
      flushFileWrite();
    }, 500);
  }

  function flushFileWrite() {
    if (!pendingFile) return Promise.resolve(false);
    var json = pendingFile;
    pendingFile = null;
    fileChain = fileChain.then(function () {
      return writeDataFile(json);
    }).catch(function () { /* 已在 writeDataFile 里记账 */ });
    return fileChain;
  }

  /** 壳里的私有目录授权（fs.own，source === "own"）。浏览器模式返回 null。 */
  function ownGrant() {
    return shellReady().then(function (h) {
      if (!h || !h.has("fs.write") || !h.state || !h.state.info) return null;
      var dirs = (h.state.info && h.state.info.dirs) || [];
      for (var i = 0; i < dirs.length; i += 1) {
        if (dirs[i] && dirs[i].source === "own" && dirs[i].grant_id) return dirs[i].grant_id;
      }
      return null;
    }).catch(function () { return null; });
  }

  function hostWrite(grant, rel, text) {
    var h = host();
    return h.call("fs.write", { dir: grant, rel: rel, data: text, encoding: "utf8" });
  }

  /** 读文本文件；不存在时把 ENOENT 原样抛给调用方（缺文件 ≠ 文件损坏）。 */
  function hostRead(grant, rel) {
    var h = host();
    return h.call("fs.read", { dir: grant, rel: rel, encoding: "utf8" }).then(function (res) {
      return res && typeof res.data === "string" ? res.data : "";
    });
  }

  function readOptional(grant, rel) {
    return hostRead(grant, rel).catch(function (err) {
      if (err && err.code === "ENOENT") return null;
      throw err;
    });
  }

  /** 写主文件前先留一份上一版：主文件写坏（断电/崩溃）时还能从 .bak 回来。 */
  function writeDataFile(json) {
    return ownGrant().then(function (grant) {
      if (!grant) return false;
      return hostRead(grant, DATA_FILE).then(function (prev) {
        if (!prev) return null;
        return hostWrite(grant, DATA_BAK, prev).catch(function () { return null; });
      }).catch(function () { return null; }).then(function () {
        return hostWrite(grant, DATA_FILE, json);
      }).then(function () {
        storageState.backend = "file";
        storageState.file = true;
        noteStorageError("");
        emitStorage();
        return true;
      });
    }).catch(function (err) {
      noteStorageError("写入应用数据目录失败（" + ((err && (err.message || err.code)) || "未知错误") + "）；数据仍在浏览器存储里。");
      return false;
    });
  }

  /* ---------------- L2 读：启动时接管（文件比本地新就采用文件） ---------------- */

  function parsePayload(text) {
    if (!text) return null;
    try {
      var v = JSON.parse(text);
      if (!v || typeof v !== "object") return null;
      if (!Array.isArray(v.savedTracks) && !Array.isArray(v.playlists)) return null;
      return v;
    } catch (e) {
      return null;
    }
  }

  /** 启动：读 library.json（读坏退 .bak），比本地新就采用；文件缺失但本地有数据则把本地种出去。 */
  function hydrateFromFile() {
    return ownGrant().then(function (grant) {
      if (!grant) return false;
      var localAt = localUpdatedAt();
      return readOptional(grant, DATA_FILE).then(function (text) {
        // 没有文件 = 首次在壳里运行（或刚清过数据）：把浏览器里的现状种出去，不是错误
        if (text === null) {
          persist();
          return false;
        }
        var payload = parsePayload(text);
        if (!payload) {
          return readOptional(grant, DATA_BAK).then(function (bakText) {
            var bak = parsePayload(bakText);
            if (!bak) {
              noteStorageError("library.json 读不出来，也不是有效的备份；先不要卸载应用，立即「导出」一次。", "file");
              return false;
            }
            noteStorageError("library.json 损坏，已从 library.json.bak 恢复。", "file");
            adoptPayload(bak);
            dataSchema = Number(bak.schema) || 1;
            rebuildIndexes();
            persist();
            return true;
          });
        }
        var at = Number(payload.updatedAt) || 0;
        if (at > localAt) {
          adoptPayload(payload);
          dataSchema = Number(payload.schema) || 1;
          rebuildIndexes();
          writeJSON(SAVED_KEY, savedTracks);
          writeJSON(PLAYLISTS_KEY, playlists);
          writeJSON(FOLLOWS_KEY, follows);
          writeJSON(META_KEY, { schema: Number(payload.schema) || 1, updatedAt: at });
          storageState.backend = "file";
          storageState.file = true;
          storageState.lastSavedAt = at;
          emitChange("library");
          emitStorage();
          return true;
        }
        // 本地不旧于文件：把本地现状同步进文件（首次升级 / 上次崩溃后补写）
        persist();
        return false;
      });
    }).catch(function (err) {
      noteStorageError("读取应用数据目录失败（" + ((err && (err.message || err.code)) || "未知错误") + "）。");
      return false;
    });
  }

  function readSchema() {
    var meta = readJSON(META_KEY, null);
    var n = meta && Number(meta.schema);
    return n > 0 ? n : 1;
  }

  /* ---------------- 迁移：旧的「排序序号 id」→「路径哈希 id」 ----------------
   *
   * schema 1 的曲目 id 是 `lib_t_<排序下标>`：加/删/改名任意一首，后面全部位移，
   * 歌单里的 id 就会指向别的歌（静默错位，比丢失更难发现）。
   * 这里只在**真实曲库刚扫描完**时按当前顺序做一次性映射；demo 模式不动，
   * 等用户重新授权目录后再迁（那时顺序才对得上）。
   */
  var LEGACY_TRACK_ID = /^lib_t_\d+$/;

  function migratePlaybackIds(map) {
    var raw = readJSON("xplayer.playback.v1", null);
    if (!raw || typeof raw !== "object") return false;
    var changed = false;
    var trackId = raw.trackId;
    if (trackId && LEGACY_TRACK_ID.test(trackId)) {
      var mapped = map[trackId] || null;
      if (mapped) { raw.trackId = mapped; changed = true; }
      else { raw.trackId = null; changed = true; }   // 原来那首已不在曲库：不留悬空 id
    }
    if (Array.isArray(raw.queue)) {
      var seen = Object.create(null);
      var next = [];
      raw.queue.forEach(function (id) {
        var out = LEGACY_TRACK_ID.test(id) ? (map[id] || null) : id;
        if (!out || seen[out]) return;
        seen[out] = 1;
        next.push(out);
      });
      if (next.join("\u0001") !== raw.queue.join("\u0001")) { raw.queue = next; changed = true; }
    }
    if (!changed) return false;
    if (!raw.trackId) {
      try { global.localStorage.removeItem("xplayer.playback.v1"); } catch (e) { /* 忽略 */ }
      return true;
    }
    writeJSON("xplayer.playback.v1", raw);
    return true;
  }

  /** 返回是否真的迁移了（true = 调用方需要重渲染）。 */
  function migrateTrackIds() {
    if (readSchema() >= SCHEMA) return false;
    if (!(lib.mode === "shell" || lib.mode === "file") || !lib.tracks.length) return false;
    // 扫描不完整（超 8000 首被截断 / 目录临时读不到）时顺序不可信：这次不迁移，等下次完整扫描
    if (!lib.scanComplete) return false;

    var map = Object.create(null);
    lib.tracks.forEach(function (tr, i) { map["lib_t_" + i] = tr.id; });

    var changed = false;
    var unmapped = 0;
    playlists.forEach(function (pl) {
      var next = [];
      var seen = Object.create(null);
      pl.trackIds.forEach(function (id) {
        // 映射不上就**原样保留**：旧版遇到这种 id 也只是显示「不可用」，
        // 静默删掉等于替用户销毁引用（删除文件后才该出现「不可用」）。
        var out = LEGACY_TRACK_ID.test(id) ? (map[id] || id) : id;
        if (LEGACY_TRACK_ID.test(id) && !map[id]) unmapped += 1;
        if (seen[out]) return;
        seen[out] = 1;
        next.push(out);
      });
      if (next.join("\u0001") !== pl.trackIds.join("\u0001")) {
        pl.trackIds = next;
        pl.updatedAt = Date.now();
        changed = true;
      }
    });
    migratePlaybackIds(map);

    dataSchema = SCHEMA;   // 先升级 schema，再落盘；否则 persist 会继续写 schema=1
    persist();             // 写进去的 meta.schema 从此是 2，不会重复迁移
    if (changed) emitChange("playlists");
    if (unmapped && global.console && global.console.warn) {
      global.console.warn("[library] 迁移旧序号 id：有 " + unmapped + " 个 id 在当前曲库里找不到对应序号，已原样保留（显示为「不可用」）");
    }
    return changed;
  }

  /* ---------------- 导出 / 导入：卸载重装、换机器的唯一通道 ---------------- */

  function exportData() {
    var payload = makePayload();
    payload.exportedAt = new Date().toISOString();
    return JSON.stringify(payload, null, 2);
  }

  function payloadOf(raw) {
    if (typeof raw === "string") {
      var parsed = parsePayload(raw);
      if (!parsed) throw new Error("不是有效的音匣曲库备份（JSON 解析失败或字段缺失）");
      return parsed;
    }
    if (!raw || typeof raw !== "object") throw new Error("不是有效的音匣曲库备份");
    if (!Array.isArray(raw.savedTracks) && !Array.isArray(raw.playlists)) {
      throw new Error("备份里没有 playlists / savedTracks");
    }
    return raw;
  }

  function previewImport(raw) {
    var payload = payloadOf(raw);
    var saved = sanitizeSaved(payload.savedTracks);
    var pls = sanitizePlaylists(payload.playlists);

    var known = Object.create(null);
    savedTracks.forEach(function (t) { known[t.id] = 1; });
    var newSavedTracks = saved.filter(function (t) { return !known[t.id]; }).length;

    var byId = Object.create(null);
    var byName = Object.create(null);
    playlists.forEach(function (p) { byId[p.id] = p; byName[p.name] = p; });
    var newPlaylists = 0;
    var newItems = 0;
    pls.forEach(function (p) {
      var target = byId[p.id] || byName[p.name];
      if (!target) { newPlaylists += 1; newItems += p.trackIds.length; return; }
      var have = Object.create(null);
      target.trackIds.forEach(function (id) { have[id] = 1; });
      p.trackIds.forEach(function (id) { if (!have[id]) newItems += 1; });
    });

    var fls = sanitizeFollows(payload.follows);
    var haveFollows = Object.create(null);
    follows.forEach(function (f) { haveFollows[f.id] = 1; });
    var newFollows = fls.filter(function (f) { return !haveFollows[f.id]; }).length;

    return {
      playlists: pls.length,
      savedTracks: saved.length,
      follows: fls.length,
      newPlaylists: newPlaylists,
      newSavedTracks: newSavedTracks,
      newFollows: newFollows,
      newItems: newItems,
      exportedAt: payload.exportedAt || (payload.updatedAt ? new Date(Number(payload.updatedAt)).toISOString() : "")
    };
  }

  /** 合并式导入：歌单按 id、其次按名字对齐；曲目按 id 去重。返回预览计数。 */
  function importData(raw, opts) {
    var payload = payloadOf(raw);
    var preview = previewImport(payload);
    if (opts && opts.dryRun) return preview;

    var saved = sanitizeSaved(payload.savedTracks);
    var pls = sanitizePlaylists(payload.playlists);
    var known = Object.create(null);
    savedTracks.forEach(function (t) { known[t.id] = 1; });
    saved.forEach(function (t) {
      if (known[t.id]) return;
      known[t.id] = 1;
      savedTracks.push(t);
    });

    var byId = Object.create(null);
    var byName = Object.create(null);
    playlists.forEach(function (p) { byId[p.id] = p; byName[p.name] = p; });
    pls.forEach(function (p) {
      var target = byId[p.id] || byName[p.name];
      if (!target) {
        var copy = {
          id: p.id, name: p.name, trackIds: p.trackIds.slice(),
          createdAt: Number(p.createdAt) || Date.now(), updatedAt: Date.now()
        };
        var ref = normalizeRef(p.ref);
        if (ref) { copy.ref = ref; copy.trackIds = []; }
        playlists.push(copy);
        byId[copy.id] = copy;
        if (!byName[copy.name]) byName[copy.name] = copy;
        return;
      }
      var have = Object.create(null);
      target.trackIds.forEach(function (id) { have[id] = 1; });
      var added = 0;
      p.trackIds.forEach(function (id) {
        if (have[id]) return;
        have[id] = 1;
        target.trackIds.push(id);
        added += 1;
      });
      if (added) target.updatedAt = Date.now();
    });

    var fls = sanitizeFollows(payload.follows);
    var knownFollows = Object.create(null);
    follows.forEach(function (f) { knownFollows[f.id] = 1; });
    fls.forEach(function (f) {
      if (knownFollows[f.id]) return;
      knownFollows[f.id] = 1;
      follows.push(f);
    });

    persist();
    rebuildIndexes();
    emitChange("saved");
    emitChange("playlists");
    emitChange("follows");
    return preview;
  }

  function allTracks() { return lib.tracks.concat(savedTracks); }

  /** 真实运行（非 mock）时数据层始终归本地库适配层管；mock=1 才退回原型数据。 */
  function ownRepo() { return !USE_MOCK || lib.active; }

  function trackCount() { return allTracks().length; }

  /* ---------------- 覆盖 repo 数据层（UI 契约不变） ---------------- */

  repo.getTracks = function () { return ownRepo() ? allTracks() : original.getTracks(); };
  repo.getTrack = function (id) {
    if (!ownRepo()) return original.getTrack(id);
    return lib.byId[id] || extraById[id] || null;
  };
  repo.getAlbums = function () { return ownRepo() ? lib.albums : original.getAlbums(); };
  repo.getAlbum = function (id) {
    if (ownRepo()) return lib.albumById[id] || null;
    return original.getAlbum(id);
  };
  repo.getAlbumTracks = function (id) {
    if (!ownRepo()) return original.getAlbumTracks(id);
    return allTracks().filter(function (tr) { return tr.albumId === id; });
  };
  repo.getArtists = function () { return ownRepo() ? lib.artists : original.getArtists(); };
  repo.getArtist = function (id) {
    if (ownRepo()) return lib.artistById[id] || null;
    return original.getArtist(id);
  };
  repo.getArtistTracks = function (id) {
    if (!ownRepo()) return original.getArtistTracks(id);
    return allTracks().filter(function (tr) { return tr.artistId === id; });
  };
  repo.getArtistAlbums = function (id) {
    if (!ownRepo()) return original.getArtistAlbums(id);
    return lib.albums.filter(function (al) { return al.artistId === id; });
  };
  repo.search = function (query) {
    if (!ownRepo()) return original.search(query);
    var q = String(query || "").trim().toLowerCase();
    if (!q) return { tracks: [], albums: [], artists: [], playlists: [] };
    var tracks = allTracks();
    return {
      tracks: tracks.filter(function (tr) {
        return (tr.title + " " + tr.artist + " " + tr.album).toLowerCase().indexOf(q) !== -1;
      }),
      albums: lib.albums.filter(function (al) {
        return (al.title + " " + al.artist).toLowerCase().indexOf(q) !== -1;
      }),
      artists: lib.artists.filter(function (ar) {
        return ar.name.toLowerCase().indexOf(q) !== -1;
      }),
      playlists: playlists.filter(function (pl) {
        return pl.name.toLowerCase().indexOf(q) !== -1;
      })
    };
  };
  repo.getLyric = function (id) {
    if (!ownRepo()) return original.getLyric(id);
    return { lines: [], offsetMs: 0, synced: false, hasWordLevel: false };
  };
  /* 曲库目录：没有真实曲库时就是**空**——不要回落到 mock 的示例目录，
   * 否则设置页会显示一个根本不存在的「本地音乐 / 外部 / 0 首歌曲」。
   * 注意判据是 `lib.mode`：`lib.active` 只表示"数据层归库管"，启动时就是 true。 */
  function hasLibrary() { return !lib.pending && lib.mode !== "none"; }

  repo.getDirectories = function () {
    return hasLibrary() ? [dirEntry()] : [];
  };
  repo.addDirectory = function () {
    return hasLibrary() ? dirEntry() : null;   // 真库模式下路径不由页面手填（走 choose()/pick()）
  };
  repo.recheckDirectory = function () {
    if (lib.mode === "shell" && lib.grantId) {
      scanGrant(lib.grantId, lib.rootName, lib.displayPath).catch(function () {});
      return dirEntry();
    }
    return hasLibrary() ? dirEntry() : null;
  };
  repo.removeDirectory = function () {
    if (hasLibrary()) { clear(); return true; }
    return false;
  };

  /* ---------------- 歌单（持久化） ---------------- */

  function findPlaylist(id) {
    for (var i = 0; i < playlists.length; i++) {
      if (playlists[i].id === id) return playlists[i];
    }
    return null;
  }

  function touchPlaylist(pl) {
    pl.updatedAt = Date.now();
    persistPlaylists();
  }

  function makePlaylistId() {
    var seed = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    return "pl_" + seed;
  }

  repo.getPlaylists = function () {
    if (!ownRepo()) return original.getPlaylists();
    return playlists.map(function (pl) {
      return {
        id: pl.id,
        name: pl.name,
        trackIds: pl.trackIds.slice(),
        ref: pl.ref ? Object.assign({}, pl.ref) : null,
        createdAt: pl.createdAt,
        updatedAt: pl.updatedAt
      };
    });
  };
  repo.getPlaylist = function (id) {
    if (!ownRepo()) return original.getPlaylist(id);
    var pl = findPlaylist(id);
    return pl ? {
      id: pl.id,
      name: pl.name,
      trackIds: pl.trackIds.slice(),
      ref: pl.ref ? Object.assign({}, pl.ref) : null,
      createdAt: pl.createdAt,
      updatedAt: pl.updatedAt
    } : null;
  };
  repo.createPlaylist = function (name, opts) {
    if (!ownRepo()) return original.createPlaylist(name);
    var trimmed = String(name || "").trim();
    if (!trimmed) return null;
    var ref = opts && opts.ref ? normalizeRef(opts.ref) : null;
    if (opts && opts.ref && !ref) return null;
    var now = Date.now();
    var pl = { id: makePlaylistId(), name: trimmed, trackIds: [], createdAt: now, updatedAt: now };
    if (ref) pl.ref = ref;
    playlists.push(pl);
    persistPlaylists();
    emitChange("playlists");
    return pl;
  };
  /** 引用型歌单换源：更新 ref（source/rawId/name/…），曲目仍为空。 */
  repo.updatePlaylistRef = function (id, ref) {
    if (!ownRepo()) return false;
    var pl = findPlaylist(id);
    var next = normalizeRef(ref);
    if (!pl || !pl.ref || !next) return false;
    pl.ref = next;
    pl.trackIds = [];
    touchPlaylist(pl);
    emitChange("playlists");
    return true;
  };
  repo.renamePlaylist = function (id, newName) {    if (!ownRepo()) return original.renamePlaylist(id, newName);
    var pl = findPlaylist(id);
    var trimmed = String(newName || "").trim();
    if (!pl || !trimmed) return false;
    pl.name = trimmed;
    touchPlaylist(pl);
    emitChange("playlists");
    return true;
  };
  repo.deletePlaylist = function (id) {
    if (!ownRepo()) return original.deletePlaylist(id);
    var idx = playlists.findIndex(function (p) { return p.id === id; });
    if (idx === -1) return false;
    playlists.splice(idx, 1);
    persistPlaylists();
    emitChange("playlists");
    return true;
  };
  repo.addTrackToPlaylist = function (plId, trackId) {
    if (!ownRepo()) return original.addTrackToPlaylist(plId, trackId);
    var pl = findPlaylist(plId);
    if (!pl || pl.ref || !repo.getTrack(trackId)) return false;
    if (pl.trackIds.indexOf(trackId) !== -1) return false; // 已在歌单里：不重复 push，返回 false = 未新增
    pl.trackIds.push(trackId);
    touchPlaylist(pl);
    emitChange("playlists");
    return true;
  };
  /** 批量加入歌单：大歌单（947 首）一次落盘/广播，不再 N 次全量写。 */
  repo.addTracksToPlaylist = function (plId, ids) {
    var list = (ids || []).filter(function (id) { return !!id; });
    if (!ownRepo()) {
      var n0 = 0;
      list.forEach(function (id) { if (original.addTrackToPlaylist(plId, id)) n0 += 1; });
      return n0;
    }
    var pl = findPlaylist(plId);
    if (!pl || pl.ref) return 0;
    var have = Object.create(null);
    pl.trackIds.forEach(function (id) { have[id] = 1; });
    var added = 0;
    list.forEach(function (id) {
      if (have[id] || !repo.getTrack(id)) return;
      have[id] = 1;
      pl.trackIds.push(id);
      added += 1;
    });
    if (added) { touchPlaylist(pl); emitChange("playlists"); }
    return added;
  };
  repo.removeTrackFromPlaylist = function (plId, index) {
    if (!ownRepo()) return original.removeTrackFromPlaylist(plId, index);
    var pl = findPlaylist(plId);
    if (!pl || index < 0 || index >= pl.trackIds.length) return null;
    var removed = pl.trackIds.splice(index, 1)[0];
    touchPlaylist(pl);
    emitChange("playlists");
    return removed;
  };
  repo.insertTrackInPlaylist = function (plId, index, trackId) {
    if (!ownRepo()) return original.insertTrackInPlaylist(plId, index, trackId);
    var pl = findPlaylist(plId);
    if (!pl) return false;
    pl.trackIds.splice(Math.max(0, Math.min(index, pl.trackIds.length)), 0, trackId);
    touchPlaylist(pl);
    emitChange("playlists");
    return true;
  };
  repo.reorderPlaylist = function (plId, fromIdx, toIdx) {
    if (!ownRepo()) return original.reorderPlaylist(plId, fromIdx, toIdx);
    var pl = findPlaylist(plId);
    if (!pl || fromIdx === toIdx) return false;
    if (fromIdx < 0 || fromIdx >= pl.trackIds.length) return false;
    var item = pl.trackIds.splice(fromIdx, 1)[0];
    var target = Math.max(0, Math.min(toIdx, pl.trackIds.length));
    pl.trackIds.splice(target, 0, item);
    touchPlaylist(pl);
    emitChange("playlists");
    return true;
  };

  /* ---------------- 关注：在线实体的引用（不复制曲目） ----------------
   * 与歌单的区别：关注只存 source + rawId，打开时仍走在线详情页按需分页，
   * 所以它不是"曲库数据"，也不参与专辑/艺术家索引。 */
  function findFollow(kind, source, rawId) {
    var k = followKind(kind);
    var id = k + ":" + String(source || "") + ":" + String(rawId || "");
    return follows.find(function (f) { return f.id === id; }) || null;
  }

  function listFollows() {
    return follows.map(function (f) { return Object.assign({}, f); });
  }

  function isFollowed(kind, source, rawId) {
    return !!findFollow(kind, source, rawId);
  }

  /** 关注 / 更新关注。返回 true=新增，false=已存在（只刷新名字与数量）。 */
  function follow(item) {
    var o = item || {};
    var kind = followKind(o.kind);
    var source = String(o.source || "");
    var rawId = String(o.rawId || "");
    if (!kind || !source || !rawId) return false;
    var existing = findFollow(kind, source, rawId);
    if (existing) {
      var changed = false;
      if (o.name && o.name !== existing.name) { existing.name = String(o.name); changed = true; }
      if (o.trackCount != null && Number(o.trackCount) !== existing.trackCount) {
        existing.trackCount = Number(o.trackCount) || 0;
        changed = true;
      }
      if (changed) { persist(); emitChange("follows"); }
      return false;
    }
    follows.push({
      id: kind + ":" + source + ":" + rawId,
      kind: kind,
      source: source,
      rawId: rawId,
      name: String(o.name || rawId),
      trackCount: Number(o.trackCount) || 0,
      addedAt: Date.now()
    });
    persist();
    emitChange("follows");
    return true;
  }

  function unfollow(kind, source, rawId) {
    var f = findFollow(kind, source, rawId);
    if (!f) return false;
    follows = follows.filter(function (x) { return x.id !== f.id; });
    persist();
    emitChange("follows");
    return true;
  }

  function toggleFollow(item) {
    var o = item || {};
    if (isFollowed(o.kind, o.source, o.rawId)) {
      return unfollow(o.kind, o.source, o.rawId) ? "off" : "";
    }
    follow(o);
    return isFollowed(o.kind, o.source, o.rawId) ? "on" : "";
  }

  /* ---------------- 我的曲库：入库 / 移出 ---------------- */

  /** 会话内临时挂载：播放器按 id 找得到，但不出现在歌曲/专辑列表里。 */
  function addTracks(list) {
    var added = 0;
    (list || []).forEach(function (tr) {
      if (!tr || !tr.id) return;
      if (lib.byId[tr.id]) {
        var patchA = Object.assign({}, tr);
        delete patchA.saved;                   // 已入库标记不能被临时挂载覆盖
        Object.assign(lib.byId[tr.id], patchA);
        return;
      }
      if (extraById[tr.id]) {
        var patchB = Object.assign({}, tr);
        delete patchB.saved;
        Object.assign(extraById[tr.id], patchB);
        return;
      }
      extraById[tr.id] = tr;
      added += 1;
    });
    if (added) emitChange("tracks");
    return added;
  }

  function normalizeSaved(track) {
    if (!track || !track.id || !track.source) return null;
    var source = track.source;
    return {
      id: track.id,
      source: source,
      sourceId: String(track.sourceId || ""),
      sourceName: track.sourceName || source,
      title: track.title || "(未知标题)",
      artist: track.artist || "未知艺术家",
      album: track.album || "在线",
      albumId: track.albumId
        ? "src_" + source + "_al_" + String(track.albumId)
        : "src_" + source + "_al_" + String(track.album || "online"),
      artistId: track.artistId
        ? "src_" + source + "_ar_" + String(track.artistId)
        : "src_" + source + "_ar_" + String(track.artist || "unknown"),
      albumArtist: track.albumArtist || track.artist || "",
      durationMs: track.previewOnly
        ? Math.min(Number(track.durationMs) || 30000, 30000)
        : (Number(track.durationMs) || 0),
      format: track.format || (/flac/i.test(track.mime || "") ? "FLAC" : "M4A"),
      coverId: null,
      coverUrl: track.coverUrl || "",
      quality: track.quality || "",
      previewOnly: !!track.previewOnly,
      year: Number(track.year) || 0,
      trackNo: Number(track.trackNo) || 0,
      discNo: Number(track.discNo) || 1,
      bitrate: Number(track.bitrate) || 0,
      sampleRate: 0,
      path: source + ":" + (track.sourceId || ""),
      saved: true,
      offline: !!track.offline,
      fileSize: Number(track.fileSize) || 0,
      addedAt: Date.now()
    };
  }

  /** 显式入库。返回 true=新增，false=已存在或数据不完整。 */
  function saveTrack(track) {
    if (!ownRepo()) return false;
    var tr = normalizeSaved(track);
    if (!tr) return false;
    if (lib.byId[tr.id]) return false;
    if (extraById[tr.id]) delete extraById[tr.id];
    savedTracks.push(tr);
    persistSaved();
    rebuildIndexes();
    emitChange("saved");
    return true;
  }

  /** 批量入库（「收藏前 100 / 全部」用）：落盘、重建索引、广播各一次。
   *  逐首 saveTrack 会对整个库做 N 次全量序列化 + N 次 store 刷新，大歌单会卡住主线程。 */
  function saveTracks(list) {
    if (!ownRepo()) return 0;
    var seen = Object.create(null);
    var added = 0;
    (list || []).forEach(function (track) {
      var tr = normalizeSaved(track);
      if (!tr || lib.byId[tr.id] || seen[tr.id]) return;
      seen[tr.id] = 1;
      if (extraById[tr.id]) delete extraById[tr.id];
      savedTracks.push(tr);
      added += 1;
    });
    if (!added) return 0;
    persistSaved();
    rebuildIndexes();
    emitChange("saved");
    return added;
  }

  /** 补写「已下载到本地」状态（元数据先入库、下载随后完成的场景）。 */
  function markSavedOffline(id, info) {
    if (!ownRepo() || !id) return false;
    var idx = savedTracks.findIndex(function (tr) { return tr.id === id; });
    if (idx === -1) return false;
    savedTracks[idx].offline = true;
    savedTracks[idx].fileSize = Number(info && info.size) || 0;
    persistSaved();
    rebuildIndexes();
    emitChange("saved");
    return true;
  }

  function removeSavedTrack(id) {    if (!ownRepo()) return null;
    var idx = savedTracks.findIndex(function (tr) { return tr.id === id; });
    if (idx === -1) return null;
    var removed = savedTracks.splice(idx, 1)[0];
    persistSaved();
    // 同步删除「入库」下载到本地的文件（只是本地副本，不动源站）
    try {
      if (global.XPlayerCache && typeof global.XPlayerCache.removePinned === "function") {
        global.XPlayerCache.removePinned(removed);
      }
    } catch (e) { /* 删除失败不影响从曲库移除 */ }
    // 从歌单里一并摘掉：曲目已不在曲库，歌单里留着只会变成「不可用」
    var changed = false;
    playlists.forEach(function (pl) {
      var at;
      while ((at = pl.trackIds.indexOf(id)) !== -1) {
        pl.trackIds.splice(at, 1);
        pl.updatedAt = Date.now();
        changed = true;
      }
    });
    if (changed) persistPlaylists();
    rebuildIndexes();
    // 如果正在播这首，留一份会话副本，别把正在播放的进度打断
    var st = global.XPlayerPlayer && typeof global.XPlayerPlayer.getState === "function"
      ? global.XPlayerPlayer.getState() : null;
    if (st && st.trackId === id) extraById[id] = removed;
    emitChange("saved");
    return removed;
  }

  function isSaved(id) {
    return !!(lib.byId[id] && lib.byId[id].saved);
  }

  global.XPlayerLibrary = Object.freeze({
    supported: isFilePickerSupported(),
    choose: choose,
    pick: pickFiles,
    load: loadFiles,
    restore: restore,
    loadDemo: loadDemo,
    clear: clear,
    addTracks: addTracks,
    saveTrack: saveTrack,
    saveTracks: saveTracks,
    markSavedOffline: markSavedOffline,
    removeSavedTrack: removeSavedTrack,
    isSaved: isSaved,
    listFollows: listFollows,
    isFollowed: isFollowed,
    follow: follow,
    unfollow: unfollow,
    toggleFollow: toggleFollow,
    savedTracks: function () { return savedTracks.map(function (tr) { return Object.assign({}, tr); }); },
    savedCount: function () { return savedTracks.length; },
    state: lib,
    isActive: function () { return lib.active; },
    isPending: function () { return !!lib.pending; },
    rootName: function () { return lib.rootName; },
    trackCount: trackCount,
    /** 状态变更订阅（Phase 1a）：fn(domain)，返回 unsubscribe。 */
    onChange: onChange,
    /* 数据持久化：状态 / 订阅 / 导出 / 导入 / 立即落盘（设置页的「数据」卡用） */
    storageInfo: storageInfo,
    onStorage: onStorage,
    exportData: exportData,
    previewImport: previewImport,
    importData: importData,
    flush: function () { return flushFileWrite(); },
    rescan: function () { return lib.grantId ? scanGrant(lib.grantId, lib.rootName, lib.displayPath) : Promise.resolve(0); }
  });

  loadPersisted();
  rebuildIndexes();

  // 启动第一步：把 library.json 接管进来（文件比浏览器存储新就用文件；首次升级把本地种进文件）。
  hydrateFromFile();

  // 启动：壳授权优先。**不再自动载入示例曲库**——demo 曲目会混进用户的歌曲/专辑/艺术家，
  // 空曲库就该显示空态（示例曲库只留 XPlayerLibrary.loadDemo() 给调试/演示显式调用）。
  if (!USE_MOCK) global.setTimeout(function () {
    restore()
      .catch(function () { return false; })
      .then(function () {
        if (!lib.tracks.length) {
          lib.pending = false;
          rebuildIndexes();   // 让已入库的在线曲目也能在没有本地目录时显示
          refreshUI();
        }
      });
  }, 500);
})(window);
