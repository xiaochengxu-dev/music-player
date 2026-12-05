/* Store → 视图桥（Phase 1a，独立文件）
 *
 * 为什么单独一个文件：Phase 1a 约定**不改 app.js 的渲染逻辑**（它当时正被别人并发修改）。
 * 这里通过 app 已公开的 `XPlayerApp.go(name, params)` 触发一次"同路由重渲染"，
 * 行为等价于旧的伪造 hashchange：整页重绘一次，但不再劫持 location.hash。
 *
 * 链路：L1 写 → emitChange(domain) → store.refresh(domain) → version++ → $subscribe → 这里 → rAF 合并 → App.go
 *
 * 关闭方式：`?store=off`（此时 library.js 会退回旧的 hashchange 兜底）。
 * 删除时机：Phase 3 视图迁到 Vue 后，本文件由组件自身的 store 订阅取代。
 */
(function (global) {
  "use strict";

  var stores = global.__XPLAYER_STORES__;
  if (!stores || !stores.enabled) return;

  var App = global.XPlayerApp;
  var store = stores.stores && stores.stores.library;
  if (!App || typeof App.go !== "function" || !store) return;

  var scheduled = false;

  /** 把当前 hash 解析回 navigate() 需要的参数，保证"同路由重渲染"而不是跳走。 */
  function currentRoute() {
    var raw = String(global.location.hash || "#/songs").replace(/^#\/?/, "");
    var qIdx = raw.indexOf("?");
    var pathPart = qIdx === -1 ? raw : raw.slice(0, qIdx);
    var queryPart = qIdx === -1 ? "" : raw.slice(qIdx + 1);
    var segs = pathPart.split("/").filter(Boolean);
    var params = {};
    if (segs[0]) params.name = segs[0];
    if (segs[1]) params.id = segs[1];
    /* 查询串**整段原样**带回：在线详情把 id 放在 ?kind=…&id=… 里（见 openOnlineDetail）。
     * 旧实现只挑 q/type/kind/query 白名单，id 会被丢掉——收藏/保存触发库变更 → 本文件重渲染
     * → navigate() 重建出一个没有 id 的 #/online?kind=…，详情页直接掉回列表页。 */
    if (queryPart) params.query = queryPart;
    return params;
  }

  function isMiniView() {
    var ui = stores.stores && stores.stores.ui;
    if (ui) return ui.viewMode === "mini";
    return global.document && global.document.documentElement.getAttribute("data-view") === "mini";
  }

  function rerender() {
    // 迷你视图下的完整界面是隐藏的，没必要重绘（与旧 hashchange 分支一致）
    if (isMiniView()) return;
    /* addTracks（播放前把在线曲目临时挂给播放器）只发 "tracks"：它不改任何列表视图
     * （repo.getTracks 不含临时轨道），重挂一次只会把搜索页的滚动/焦点/展开态清掉。
     * 其它域（saved / playlists / library）才需要整页同步。 */
    if (store.lastDomain === "tracks") return;
    var route = currentRoute();
    var name = route.name || "songs";
    delete route.name;
    try {
      // replaceState：同路由重渲染不该在 app.js 的自建返回栈里再压一条（回退会退到"自己"）
      App.go(name, route, { replaceState: true });
    } catch (e) {
      if (global.console) global.console.warn("[store] 视图重渲染失败", e);
    }
  }

  // 订阅用 Vue.watch 盯 version，而不是 store.$subscribe：
  //   $subscribe 默认 deep:true（会每 tick 遍历 tracks 数组），deep:false 又只在对象引用变化时触发，
  //   两种都不合适。盯单一 version 字段最省且语义准确（评审 S5 提过这个坑）。
  var Vue = global.Vue;
  var stopWatch = Vue.watch(
    function () { return store.version; },
    function () {
      if (scheduled) return;
      scheduled = true;
      var run = function () {
        scheduled = false;
        rerender();
      };
      if (typeof global.requestAnimationFrame === "function") global.requestAnimationFrame(run);
      else global.setTimeout(run, 16);
    }
  );

  // 诊断：让自检页/控制台能看到桥已就位
  stores.bridge = { ready: true, rerender: rerender, route: currentRoute, stop: stopWatch };
})(window);
