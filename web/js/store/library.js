/* useLibraryStore —— 曲库/歌单/入库的数据镜像（Phase 1a）
 *
 * 设计（对应 docs/状态管理与-Pinia-Store-方案.md §5.2 / §6.1）：
 *   - 数据所有权仍在 library.js（L1）；store 只做**只读镜像 + 命令入口**。
 *   - 写操作后 L1 调 emitChange(domain)，store 收到后 refresh()：重读数组**替换引用**并 version++。
 *   - 曲目/专辑/艺术家用 shallowRef（8000 首上限，不深代理）；索引表不进 store。
 *   - 参数化查询（isSaved/getTrack/...）做成 action，不做 getter（Pinia getter 无参）。
 */
(function (global) {
  "use strict";

  var api = global.__XPLAYER_STORES__;
  if (!api || !api.enabled) return;

  var Vue = global.Vue;
  var Pinia = global.Pinia;
  var L = global.XPlayerLibrary;
  var repo = global.XPlayerRepo;
  var libState = (L && L.state) || {};

  var useLibraryStore = Pinia.defineStore("library", function () {
    var version = Vue.ref(0);
    var mode = Vue.ref(libState.mode || "none");
    var active = Vue.ref(!!libState.active);
    var pending = Vue.ref(libState.pending !== false);
    var scanning = Vue.ref(!!libState.scanning);
    var rootName = Vue.ref(libState.rootName || "");
    var displayPath = Vue.ref(libState.displayPath || "");
    var grantId = Vue.ref(libState.grantId || null);
    var builtAt = Vue.ref(libState.builtAt || 0);
    var tracks = Vue.shallowRef([]);
    var albums = Vue.shallowRef([]);
    var artists = Vue.shallowRef([]);
    var playlists = Vue.shallowRef([]);
    var savedTotal = Vue.ref(0);
    var lastDomain = Vue.ref("library");

    /** 唯一写后同步点：重读 L1 并替换引用（不能只 version++，否则 computed 结果 === 旧值）。 */
    function sync(domain) {
      lastDomain.value = domain || "library";
      var st = (L && L.state) || {};
      mode.value = st.mode || "none";
      active.value = !!st.active;
      pending.value = st.pending !== false;
      scanning.value = !!st.scanning;
      rootName.value = st.rootName || "";
      displayPath.value = st.displayPath || "";
      grantId.value = st.grantId || null;
      builtAt.value = st.builtAt || 0;
      tracks.value = repo ? repo.getTracks() : [];
      albums.value = repo ? repo.getAlbums() : [];
      artists.value = repo ? repo.getArtists() : [];
      playlists.value = repo ? repo.getPlaylists() : [];
      savedTotal.value = L && typeof L.savedCount === "function" ? L.savedCount() : 0;
      version.value += 1;
    }

    /* ---------- 只读查询（带参 → action） ---------- */
    function isSaved(trackId) { return !!(L && L.isSaved && L.isSaved(trackId)); }
    function getTrack(trackId) { return repo ? repo.getTrack(trackId) : null; }
    function getPlaylist(playlistId) { return repo ? repo.getPlaylist(playlistId) : null; }
    function search(query) { return repo ? repo.search(query) : { tracks: [], albums: [], artists: [], playlists: [] }; }
    function getAlbumTracks(albumId) { return repo ? repo.getAlbumTracks(albumId) : []; }
    function getArtistTracks(artistId) { return repo ? repo.getArtistTracks(artistId) : []; }
    function getDirectories() { return repo ? repo.getDirectories() : []; }
    function savedTracks() { return L ? L.savedTracks() : []; }

    /* ---------- 命令入口（全部透传 L1；同步失败由 L1 返回 false） ---------- */
    function choose() { return L.choose(); }
    function pick() { return L.pick(); }
    function loadDemo() { return L.loadDemo(); }
    function restore() { return L.restore(); }
    function clear() { return L.clear(); }
    function rescan() { return L.rescan(); }
    function addTracks(list) { return L.addTracks(list); }
    function saveTrack(track) { return L.saveTrack(track); }
    function removeSavedTrack(id) { return L.removeSavedTrack(id); }
    function markSavedOffline(id, info) { return L.markSavedOffline(id, info); }

    function createPlaylist(name) { return repo.createPlaylist(name); }
    function renamePlaylist(id, name) { return repo.renamePlaylist(id, name); }
    function deletePlaylist(id) { return repo.deletePlaylist(id); }
    function addTrackToPlaylist(plId, trackId) { return repo.addTrackToPlaylist(plId, trackId); }
    function removeTrackFromPlaylist(plId, index) { return repo.removeTrackFromPlaylist(plId, index); }
    function insertTrackInPlaylist(plId, index, trackId) { return repo.insertTrackInPlaylist(plId, index, trackId); }
    function reorderPlaylist(plId, from, to) { return repo.reorderPlaylist(plId, from, to); }

    function addDirectory(path) { return repo.addDirectory(path); }
    function recheckDirectory(id) { return repo.recheckDirectory(id); }
    function removeDirectory(id) { return repo.removeDirectory(id); }

    var count = Vue.computed(function () {
      version.value; // 建立对非响应式 L1 的依赖
      return tracks.value.length;
    });
    var playlistCount = Vue.computed(function () {
      version.value;
      return playlists.value.length;
    });

    sync();

    return {
      /* state */
      version: version,
      mode: mode,
      active: active,
      pending: pending,
      scanning: scanning,
      rootName: rootName,
      displayPath: displayPath,
      grantId: grantId,
      builtAt: builtAt,
      tracks: tracks,
      albums: albums,
      artists: artists,
      playlists: playlists,
      savedTotal: savedTotal,
      lastDomain: lastDomain,
      /* computed */
      count: count,
      playlistCount: playlistCount,
      /* actions */
      refresh: sync,
      sync: sync,
      isSaved: isSaved,
      getTrack: getTrack,
      getPlaylist: getPlaylist,
      search: search,
      getAlbumTracks: getAlbumTracks,
      getArtistTracks: getArtistTracks,
      getDirectories: getDirectories,
      savedTracks: savedTracks,
      choose: choose,
      pick: pick,
      loadDemo: loadDemo,
      restore: restore,
      clear: clear,
      rescan: rescan,
      addTracks: addTracks,
      saveTrack: saveTrack,
      removeSavedTrack: removeSavedTrack,
      markSavedOffline: markSavedOffline,
      createPlaylist: createPlaylist,
      renamePlaylist: renamePlaylist,
      deletePlaylist: deletePlaylist,
      addTrackToPlaylist: addTrackToPlaylist,
      removeTrackFromPlaylist: removeTrackFromPlaylist,
      insertTrackInPlaylist: insertTrackInPlaylist,
      reorderPlaylist: reorderPlaylist,
      addDirectory: addDirectory,
      recheckDirectory: recheckDirectory,
      removeDirectory: removeDirectory
    };
  });

  var store = useLibraryStore(api.pinia);
  api.stores.library = store;

  /* L1 变更 → store 刷新。这是 Phase 1a 的核心链路：写 → emit → version++ → 订阅。 */
  var unsubscribe = (L && typeof L.onChange === "function")
    ? L.onChange(function (domain) { store.refresh(domain); })
    : null;

  /* 自检/诊断用（不是业务状态） */
  api.libraryUnsubscribe = function () {
    if (unsubscribe) unsubscribe();
  };
})(window);
