/* 只做一件事：确保本站 origin 的 Service Worker 已注册（幂等）。
 *
 * 给 overlay.html / host-check.html 这类「伴生页面」用：
 *   - SW 是按 origin 注册一次、scope=./，之后同源所有页面（主窗、迷你窗、歌词浮层、
 *     自检页）自动由同一个 SW 控制，**不需要每个窗口各自写一套**；
 *   - 但如果伴生页面恰好是「第一个打开的同源页面」（壳直接开浮层、或只开自检页），
 *     之前就没有任何页面注册 SW → 该窗口离线不可用、自检页显示「未接管」。
 *     这里补上注册，保证谁先开谁把它装上。
 *
 * 刻意不做的两件事：
 *   - 不轮询 build.json：歌词浮层/自检页不该弹「新版本」提示或自己刷新；
 *   - 不显示安装横幅：那是主界面（js/pwa.js）的事。
 */
(function (global) {
  "use strict";

  if (!("serviceWorker" in global.navigator)) return;

  var host = location.hostname;
  var local = host === "localhost" || host === "127.0.0.1" || host === "[::1]" || host === "::1";
  if (location.protocol !== "https:" && !local) return;

  var timer = global.setTimeout(function () {
    global.navigator.serviceWorker
      .register("sw.js", { scope: "./", updateViaCache: "none" })
      .catch(function (err) {
        global.console.warn("[sw] Service Worker 注册失败：", err);
      });
  }, 1200);

  global.addEventListener("pagehide", function () {
    global.clearTimeout(timer);
  });
})(window);
