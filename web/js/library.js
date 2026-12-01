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
    "removeDirectory", "getPlaylists", "getPlaylist"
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

  function rebuildIndexes(tracks) {
    lib.tracks = tracks;
    lib.byId = Object.create(null);
    lib.albumById = Object.create(null);
    lib.artistById = Object.create(null);
    lib.albums = [];
    lib.artists = [];

    tracks.forEach(function (tr) {
      lib.byId[tr.id] = tr;

      var al = lib.albumById[tr.albumId];
      if (!al) {
        al = {
          id: tr.albumId, title: tr.album, artist: tr.artist, artistId: tr.artistId,
          year: 0, coverId: null, trackCount: 0, durationMs: 0
        };
        lib.albumById[tr.albumId] = al;
        lib.albums.push(al);
      }
      al.trackCount += 1;
      al.durationMs += tr.durationMs || 0;

      var ar = lib.artistById[tr.artistId];
      if (!ar) {
        ar = { id: tr.artistId, name: tr.artist, albumCount: 0, trackCount: 0, coverId: null };
        lib.artistById[tr.artistId] = ar;
        lib.artists.push(ar);
      }
      ar.trackCount += 1;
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
    lib.byId = Object.create(null);
    lib.albums = [];
    lib.albumById = Object.create(null);
    lib.artists = [];
    lib.artistById = Object.create(null);
    lib.rootName = "";
    lib.displayPath = "";
    lib.grantId = null;
    lib.scanning = false;
    clearGrant();
    refreshUI();
  }

  function resetPlayback() {
    try {
      if (global.XPlayerPlayer && typeof global.XPlayerPlayer.clearPlayback === "function") {
        global.XPlayerPlayer.clearPlayback();
      }
    } catch (e) { /* 忽略 */ }
  }

  function refreshUI() {
    try {
      global.dispatchEvent(new CustomEvent("xplayer:library", {
        detail: { active: lib.active, pending: lib.pending, mode: lib.mode, count: lib.tracks.length }
      }));
    } catch (e) { /* 忽略 */ }
    try {
      global.dispatchEvent(new HashChangeEvent("hashchange"));
    } catch (e) {
      global.location.hash = global.location.hash || "#/songs";
    }
  }

  /* ---------------- 覆盖 repo 数据层（UI 契约不变） ---------------- */

  repo.getTracks = function () { return lib.active ? lib.tracks : original.getTracks(); };
  repo.getTrack = function (id) {
    if (lib.active) return lib.byId[id] || null;
    return original.getTrack(id);
  };
  repo.getAlbums = function () { return lib.active ? lib.albums : original.getAlbums(); };
  repo.getAlbum = function (id) {
    if (lib.active) return lib.albumById[id] || null;
    return original.getAlbum(id);
  };
  repo.getAlbumTracks = function (id) {
    if (!lib.active) return original.getAlbumTracks(id);
    return lib.tracks.filter(function (tr) { return tr.albumId === id; });
  };
  repo.getArtists = function () { return lib.active ? lib.artists : original.getArtists(); };
  repo.getArtist = function (id) {
    if (lib.active) return lib.artistById[id] || null;
    return original.getArtist(id);
  };
  repo.getArtistTracks = function (id) {
    if (!lib.active) return original.getArtistTracks(id);
    return lib.tracks.filter(function (tr) { return tr.artistId === id; });
  };
  repo.getArtistAlbums = function (id) {
    if (!lib.active) return original.getArtistAlbums(id);
    return lib.albums.filter(function (al) { return al.artistId === id; });
  };
  repo.search = function (query) {
    if (!lib.active) return original.search(query);
    var q = String(query || "").trim().toLowerCase();
    if (!q) return { tracks: [], albums: [], artists: [] };
    return {
      tracks: lib.tracks.filter(function (tr) {
        return (tr.title + " " + tr.artist + " " + tr.album).toLowerCase().indexOf(q) !== -1;
      }),
      albums: lib.albums.filter(function (al) {
        return (al.title + " " + al.artist).toLowerCase().indexOf(q) !== -1;
      }),
      artists: lib.artists.filter(function (ar) {
        return ar.name.toLowerCase().indexOf(q) !== -1;
      })
    };
  };
  repo.getLyric = function (id) {
    if (!lib.active) return original.getLyric(id);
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
  repo.getPlaylists = function () { return lib.active ? [] : original.getPlaylists(); };
  repo.getPlaylist = function (id) { return lib.active ? null : original.getPlaylist(id); };

  /**
   * 把在线音源的曲目挂进当前曲库（内存态，刷新即消失）。
   * 播放器按 id 从 repo.getTrack 取曲目，所以在线曲目必须先落到这里才能播。
   */
  function addTracks(list) {
    var next = lib.tracks.slice();
    var added = 0;
    (list || []).forEach(function (tr) {
      if (!tr || !tr.id || lib.byId[tr.id]) return;
      next.push(tr);
      added += 1;
    });
    if (added) rebuildIndexes(next);
    return added;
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
    state: lib,
    isActive: function () { return lib.active; },
    isPending: function () { return !!lib.pending; },
    rootName: function () { return lib.rootName; },
    rescan: function () { return lib.grantId ? scanGrant(lib.grantId, lib.rootName, lib.displayPath) : Promise.resolve(0); }
  });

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
          refreshUI();
        }
      });
  }, 500);
})(window);
