/* live —— 高频播放进度（Phase 1b，**不是 Pinia store**）
 *
 * 为什么单独一层：引擎每 50ms 发一次 state（docs/状态管理与-Pinia-Store-方案.md §5.4）。
 * 放进 Pinia 会让 `$subscribe` / devtools / watch 深遍历被 20Hz 放大，而这段数据：
 *   - 不需要持久化（引擎自己写 xplayer.playback.v1）；
 *   - 不需要跨窗口一致（歌词窗走 BroadcastChannel 的 player-state）；
 *   - 只有播放条 / now 视图 / 歌词要。
 *
 * 约定：一个 tick 只写**一个** snapshot 对象（position/duration/status 原子更新），
 * 避免"新 duration + 旧 position"的撕裂与一 tick 两次渲染。
 */
(function (global) {
  "use strict";

  var api = global.__XPLAYER_STORES__;
  if (!api || !api.enabled) return;

  var Vue = global.Vue;
  var player = global.XPlayerPlayer;
  if (!player) return;

  function snapOf(st) {
    return {
      positionMs: (st && st.positionMs) || 0,
      durationMs: (st && st.durationMs) || 0,
      status: (st && st.status) || "idle"
    };
  }

  var snapshot = Vue.shallowRef(snapOf(null));

  /** boot/恢复后立刻对齐一帧，否则首帧进度是 0。 */
  function init(st) {
    snapshot.value = snapOf(st || player.getState());
    return snapshot.value;
  }

  player.on("state", function (st) {
    snapshot.value = snapOf(st);
  });

  var live = {
    snapshot: snapshot,
    init: init,
    reset: function () { snapshot.value = snapOf(null); }
  };

  api.stores.live = live;
  if (global.XPlayerStore) global.XPlayerStore.live = live;

  // 首帧对齐（restorePlayback 之后可能再推一次，幂等）
  init();
})(window);
