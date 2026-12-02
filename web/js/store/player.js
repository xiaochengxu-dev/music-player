/* usePlayerStore —— 播放状态的低频镜像（Phase 1b）
 *
 * 边界（docs/状态管理与-Pinia-Store-方案.md §5.3）：
 *   - 只镜像低频字段：trackId/status/durationMs/volume/repeat/shuffle/queue/queueIndex；
 *   - positionMs **不进这里**（20Hz，走 store/live.js 的原子快照）；
 *   - 持久化仍由引擎单写 xplayer.playback.v1，store 不重复落盘。
 *
 * 关键性能约定：`apply()` 只在字段真的变化时写 + version++。
 * 播放中每 50ms 一次的 tick 只改 positionMs → 本 store **零写入**（DoD：20Hz 不进 Pinia）。
 */
(function (global) {
  "use strict";

  var api = global.__XPLAYER_STORES__;
  if (!api || !api.enabled) return;

  var Vue = global.Vue;
  var Pinia = global.Pinia;
  var player = global.XPlayerPlayer;
  if (!player) return;

  function queueSig(q) {
    var list = q || [];
    return list.length + "|" + (list[0] || "") + "|" + (list[list.length - 1] || "");
  }

  var usePlayerStore = Pinia.defineStore("player", function () {
    var version = Vue.ref(0);
    var trackId = Vue.ref(null);
    var status = Vue.ref("idle");
    var durationMs = Vue.ref(0);
    var volume = Vue.ref(0.8);
    var repeat = Vue.ref("all");
    var shuffle = Vue.ref(false);
    var queue = Vue.shallowRef([]);
    var queueIndex = Vue.ref(0);
    var sig = "";

    /** 差分落地：没有变化就一次都不写（这是 20Hz 不进 Pinia 的实现点）。 */
    function apply(st) {
      if (!st) return;
      var changed = false;
      if (trackId.value !== st.trackId) { trackId.value = st.trackId; changed = true; }
      if (status.value !== st.status) { status.value = st.status; changed = true; }
      if (durationMs.value !== st.durationMs) { durationMs.value = st.durationMs; changed = true; }
      if (volume.value !== st.volume) { volume.value = st.volume; changed = true; }
      if (repeat.value !== st.repeat) { repeat.value = st.repeat; changed = true; }
      if (shuffle.value !== st.shuffle) { shuffle.value = st.shuffle; changed = true; }
      var nextSig = queueSig(st.queue);
      if (sig !== nextSig) {
        queue.value = (st.queue || []).slice();
        sig = nextSig;
        changed = true;
      }
      if (queueIndex.value !== st.queueIndex) { queueIndex.value = st.queueIndex; changed = true; }
      if (changed) version.value += 1;
      return changed;
    }

    function refresh() { return apply(player.getState()); }

    var currentTrack = Vue.computed(function () {
      version.value; // 依赖播放域版本
      return trackId.value ? global.XPlayerRepo.getTrack(trackId.value) : null;
    });
    var queueTracks = Vue.computed(function () {
      version.value;
      return queue.value.map(function (id) { return global.XPlayerRepo.getTrack(id); }).filter(Boolean);
    });
    var isPlaying = Vue.computed(function () { return status.value === "playing"; });
    var hasTrack = Vue.computed(function () { return !!trackId.value; });

    /* ---------- 命令入口：一律透传引擎 ---------- */
    function play() { return player.play(); }
    function pause() { return player.pause(); }
    function toggle() { return player.togglePlay(); }
    function next(auto) { return player.next(auto); }
    function prev() { return player.prev(); }
    function seek(ms) { return player.seek(ms); }
    function seekRelative(delta) { return player.seekRelative(delta); }
    function setVolume(v) { return player.setVolume(v); }
    function toggleMute() { return player.toggleMute(); }
    function cycleRepeat() { return player.cycleRepeat(); }
    function toggleShuffle() { return player.toggleShuffle(); }
    function playTrack(id, newQueue) { return player.playTrack(id, newQueue); }
    function selectTrack(id, newQueue) { return player.selectTrack(id, newQueue); }
    function appendQueue(ids) { return player.appendQueue(ids); }
    function playNextInQueue(id) { return player.playNextInQueue(id); }
    function moveQueueItem(from, to) { return player.moveQueueItem(from, to); }
    function removeQueueItem(index) { return player.removeQueueItem(index); }
    function clearQueue() { return player.clearQueue(); }
    function clearPlayback() { return player.clearPlayback(); }
    function setNormalize(on) { return player.setNormalize(on); }
    function setPreload(on) { return player.setPreload(on); }

    apply(player.getState());

    return {
      version: version,
      trackId: trackId,
      status: status,
      durationMs: durationMs,
      volume: volume,
      repeat: repeat,
      shuffle: shuffle,
      queue: queue,
      queueIndex: queueIndex,
      currentTrack: currentTrack,
      queueTracks: queueTracks,
      isPlaying: isPlaying,
      hasTrack: hasTrack,
      apply: apply,
      refresh: refresh,
      play: play,
      pause: pause,
      toggle: toggle,
      next: next,
      prev: prev,
      seek: seek,
      seekRelative: seekRelative,
      setVolume: setVolume,
      toggleMute: toggleMute,
      cycleRepeat: cycleRepeat,
      toggleShuffle: toggleShuffle,
      playTrack: playTrack,
      selectTrack: selectTrack,
      appendQueue: appendQueue,
      playNextInQueue: playNextInQueue,
      moveQueueItem: moveQueueItem,
      removeQueueItem: removeQueueItem,
      clearQueue: clearQueue,
      clearPlayback: clearPlayback,
      setNormalize: setNormalize,
      setPreload: setPreload
    };
  });

  var store = usePlayerStore(api.pinia);
  api.stores.player = store;

  /* 引擎 → store：同一份 state 只做差分，不解读成"每次都变"。 */
  player.on("state", function (st) { store.apply(st); });
  player.on("track", function () { store.refresh(); });
})(window);
