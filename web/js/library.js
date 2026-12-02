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
    scanning: false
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
      id: "lib_t_" + (extra && extra.idx != null ? extra.idx : slug(rel)),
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
    rebuildIndexes(tracks);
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
      rebuildIndexes(tracks);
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

  /* ---------------- 持久化：我的曲库 / 歌单 ----------------
   *
   * 两类数据只在真实曲库模式生效，mock=1 时仍用原型数据：
   *   savedTracks —— 显式「入库」的在线曲目（重启仍在；参与专辑/艺术家索引）
   *   extraById   —— 本次会话播放/入队过的在线曲目（不进列表；只为播放器能按 id 找到它）
   *   playlists   —— 用户歌单（真实模式可用；不再是内存空数组）
   */
  var SAVED_KEY = "xplayer.library.savedTracks.v1";
  var PLAYLISTS_KEY = "xplayer.library.playlists.v1";
  var savedTracks = [];
  var extraById = Object.create(null);
  var playlists = [];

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

  function loadPersisted() {
    var saved = readJSON(SAVED_KEY, []);
    if (Array.isArray(saved)) {
      var seen = Object.create(null);
      savedTracks = saved.filter(function (tr) {
        return tr && tr.id && tr.source && tr.title && !seen[tr.id] && (seen[tr.id] = true);
      });
    }
    var pls = readJSON(PLAYLISTS_KEY, []);
    if (Array.isArray(pls)) {
      playlists = pls.filter(function (pl) {
        return pl && typeof pl.id === "string" && typeof pl.name === "string" && Array.isArray(pl.trackIds);
      });
    }
  }

  function persistSaved() { writeJSON(SAVED_KEY, savedTracks); }
  function persistPlaylists() { writeJSON(PLAYLISTS_KEY, playlists); }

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
  repo.getDirectories = function () {
    if (lib.pending) return [];
    return lib.active ? [dirEntry()] : original.getDirectories();
  };
  repo.addDirectory = function (pathStr) {
    if (lib.active) return dirEntry();
    return original.addDirectory(pathStr);
  };
  repo.recheckDirectory = function () {
    if (lib.mode === "shell" && lib.grantId) {
      scanGrant(lib.grantId, lib.rootName, lib.displayPath).catch(function () {});
      return dirEntry();
    }
    if (lib.active) return dirEntry();
    return original.recheckDirectory.apply(null, arguments);
  };
  repo.removeDirectory = function () {
    if (lib.active) { clear(); return true; }
    return original.removeDirectory.apply(null, arguments);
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
      createdAt: pl.createdAt,
      updatedAt: pl.updatedAt
    } : null;
  };
  repo.createPlaylist = function (name) {
    if (!ownRepo()) return original.createPlaylist(name);
    var trimmed = String(name || "").trim();
    if (!trimmed) return null;
    var now = Date.now();
    var pl = { id: makePlaylistId(), name: trimmed, trackIds: [], createdAt: now, updatedAt: now };
    playlists.push(pl);
    persistPlaylists();
    emitChange("playlists");
    return pl;
  };
  repo.renamePlaylist = function (id, newName) {
    if (!ownRepo()) return original.renamePlaylist(id, newName);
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
    if (!pl || !repo.getTrack(trackId)) return false;
    if (pl.trackIds.indexOf(trackId) !== -1) return false; // 已在歌单里：不重复 push，返回 false = 未新增
    pl.trackIds.push(trackId);
    touchPlaylist(pl);
    emitChange("playlists");
    return true;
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
    markSavedOffline: markSavedOffline,
    removeSavedTrack: removeSavedTrack,
    isSaved: isSaved,
    savedTracks: function () { return savedTracks.map(function (tr) { return Object.assign({}, tr); }); },
    savedCount: function () { return savedTracks.length; },
    state: lib,
    isActive: function () { return lib.active; },
    isPending: function () { return !!lib.pending; },
    rootName: function () { return lib.rootName; },
    trackCount: trackCount,
    /** 状态变更订阅（Phase 1a）：fn(domain)，返回 unsubscribe。 */
    onChange: onChange,
    rescan: function () { return lib.grantId ? scanGrant(lib.grantId, lib.rootName, lib.displayPath) : Promise.resolve(0); }
  });

  loadPersisted();
  rebuildIndexes();

  // 启动：壳授权优先 → 内置示例曲库 → 都没有就显示空曲库（不拿 mock 原型数据充数）
  if (!USE_MOCK) global.setTimeout(function () {
    restore()
      .then(function (ok) {
        if (!ok) return loadDemo();
        return 0;
      })
      .catch(function () { return loadDemo(); })
      .then(function () {
        if (!lib.tracks.length) {
          lib.pending = false;
          rebuildIndexes();   // 让已入库的在线曲目也能在没有本地目录时显示
          refreshUI();
        }
      });
  }, 500);
})(window);
