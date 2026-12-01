/* PWA 装配：注册 Service Worker、安装提示、更新提示、离线状态。
 *
 * 与 XShell 的关系：壳本身不做资源落地（README「已知限制」），离线完全依赖这里的 SW；
 * 所以在壳里也照常注册 SW，只是不显示「装到桌面」——安装入口是壳自己的应用面板。
 */
(function (global) {
  "use strict";

  var DISMISS_KEY = "xplayer:pwa-install-dismissed";
  var banner = null;
  var installPrompt = null;
  var reloading = false;

  var state = {
    swSupported: false,
    registered: false,
    standalone: false,
    canInstall: false,
    updateReady: false
  };

  function isLocalhost() {
    var h = location.hostname;
    return h === "localhost" || h === "127.0.0.1" || h === "[::1]" || h === "::1";
  }

  function isSecureContextOk() {
    return location.protocol === "https:" || isLocalhost();
  }

  function inShell() {
    return !!(global.__XSHELL__ && typeof global.__XSHELL__.call === "function");
  }

  function emit() {
    try {
      global.dispatchEvent(new CustomEvent("xplayer:pwa", { detail: state }));
    } catch (err) {
      /* 老浏览器不支持 CustomEvent 构造函数时忽略 */
    }
  }

  function el(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = text;
    return node;
  }

  function ensureBanner() {
    if (banner && document.body.contains(banner)) return banner;
    banner = document.getElementById("pwa-banner");
    if (!banner) {
      banner = el("div", "pwa-banner");
      banner.id = "pwa-banner";
      banner.hidden = true;
      banner.setAttribute("role", "status");
      banner.setAttribute("aria-live", "polite");
      document.body.appendChild(banner);
    }
    return banner;
  }

  function hideBanner() {
    if (banner) banner.hidden = true;
  }

  /** actions: [{ label, primary?, ghost?, onClick }] */
  function showBanner(message, actions) {
    var bar = ensureBanner();
    bar.textContent = "";

    bar.appendChild(el("span", "pwa-banner-msg", message));

    (actions || []).forEach(function (action) {
      var btn = el("button", "btn btn-sm" + (action.primary ? " btn-primary" : action.ghost ? " btn-ghost" : ""), action.label);
      btn.type = "button";
      btn.addEventListener("click", function () {
        hideBanner();
        if (typeof action.onClick === "function") action.onClick();
      });
      bar.appendChild(btn);
    });

    var close = el("button", "btn btn-sm btn-ghost", "稍后");
    close.type = "button";
    close.addEventListener("click", function () {
      cancelIdleReload();   // 「稍后」= 连「暂停后自动刷新」也一起取消
      hideBanner();
    });
    bar.appendChild(close);

    bar.hidden = false;
  }

  /* ---------------- 安装 ---------------- */

  function setupInstall() {
    state.standalone =
      (global.matchMedia && global.matchMedia("(display-mode: standalone)").matches) ||
      global.navigator.standalone === true;

    if (state.standalone) {
      document.documentElement.setAttribute("data-display-mode", "standalone");
    }
    if (inShell() || state.standalone) return;

    global.addEventListener("beforeinstallprompt", function (event) {
      event.preventDefault();
      installPrompt = event;
      state.canInstall = true;
      emit();

      if (global.localStorage.getItem(DISMISS_KEY) === "1") return;
      showBanner("把音匣装到桌面：独立窗口运行，离线也能打开。", [
        { label: "安装", primary: true, onClick: function () { promptInstall(); } },
        { label: "不再提示", ghost: true, onClick: function () { global.localStorage.setItem(DISMISS_KEY, "1"); } }
      ]);
    });

    global.addEventListener("appinstalled", function () {
      installPrompt = null;
      state.canInstall = false;
      state.standalone = true;
      document.documentElement.setAttribute("data-display-mode", "standalone");
      emit();
      showBanner("已安装到桌面，之后可以从开始菜单或桌面图标启动音匣。", []);
    });
  }

  function promptInstall() {
    if (!installPrompt) return Promise.resolve("unavailable");
    var pending = installPrompt.prompt();
    return pending
      .then(function () {
        return installPrompt ? installPrompt.userChoice : null;
      })
      .then(function (choice) {
        if (choice && choice.outcome === "dismissed") {
          global.localStorage.setItem(DISMISS_KEY, "1");
        }
        installPrompt = null;
        state.canInstall = false;
        emit();
        return choice ? choice.outcome : "unknown";
      })
      .catch(function () {
        installPrompt = null;
        state.canInstall = false;
        emit();
        return "error";
      });
  }

  /* ---------------- 更新 ---------------- */

  function applyUpdate() {
    return navigator.serviceWorker.getRegistration().then(function (reg) {
      var target = reg && (reg.waiting || reg.installing);
      if (target) target.postMessage({ type: "SKIP_WAITING" });
      // controllerchange 里统一 reload；这里兜底，避免卡在旧页面
      global.setTimeout(function () {
        if (!reloading) global.location.reload();
      }, 2000);
    }).catch(function () {
      global.location.reload();
    });
  }

  function markUpdateReady() {
    state.updateReady = true;
    emit();
    showBanner("新版本已就绪。", [
      { label: "重新载入", primary: true, onClick: applyUpdate },
      { label: "继续使用旧版", ghost: true, onClick: function () { state.updateReady = false; emit(); } }
    ]);
  }

  /* ---------------- 播放中不打断 ----------------
   *
   * build-id 命中后默认 3 秒自动刷新，但迷你窗 / 主窗都可能在放歌：刷新会把 <audio>
   * 一起销毁（demo 曲目能恢复，用户自己文件夹里的要重新扫一遍）。所以播放中只提示，
   * 等 pause / ended 再刷；用户点「稍后」则连这个等待一起取消。
   */

  function isAudioPlaying() {
    var nodes = document.querySelectorAll("audio");
    for (var i = 0; i < nodes.length; i += 1) {
      var audio = nodes[i];
      if (!audio.paused && !audio.ended && audio.readyState > 2) return true;
    }
    return false;
  }

  var idleReload = null;   // { id, handler }：等暂停后再刷新

  function cancelIdleReload() {
    if (!idleReload) return;
    document.removeEventListener("pause", idleReload.handler, true);
    document.removeEventListener("ended", idleReload.handler, true);
    idleReload = null;
  }

  function deferReloadUntilPause(id) {
    cancelIdleReload();
    var handler = function () {
      if (isAudioPlaying()) return;
      cancelIdleReload();
      reloadForBuild(id);
    };
    document.addEventListener("pause", handler, true);
    document.addEventListener("ended", handler, true);
    idleReload = { id: id, handler: handler };
  }

  /* ---------------- 注册 ---------------- */

  function register() {
    if (!("serviceWorker" in global.navigator) || !isSecureContextOk()) return;
    state.swSupported = true;

    // 首次安装时 activate 里的 clients.claim() 也会触发 controllerchange；此时页面本来
    // 就没被 SW 控过，再刷一遍纯属白刷（首屏被完整加载两次）。只有「换人接管」才 reload。
    var hadController = !!global.navigator.serviceWorker.controller;
    global.navigator.serviceWorker.addEventListener("controllerchange", function () {
      if (!hadController) {
        hadController = true;
        return;
      }
      if (reloading) return;
      reloading = true;
      global.location.reload();
    });

    var timer = global.setTimeout(function () {
      global.navigator.serviceWorker
        .register("sw.js", { scope: "./", updateViaCache: "none" })
        .then(function (reg) {
          state.registered = true;
          emit();

          if (reg.waiting && global.navigator.serviceWorker.controller) markUpdateReady();

          reg.addEventListener("updatefound", function () {
            var installing = reg.installing;
            if (!installing) return;
            installing.addEventListener("statechange", function () {
              if (installing.state === "installed" && global.navigator.serviceWorker.controller) {
                markUpdateReady();
              }
            });
          });
        })
        .catch(function (err) {
          global.console.warn("[pwa] Service Worker 注册失败：", err);
        });
    }, 1200);

    document.addEventListener("visibilitychange", function () {
      if (document.visibilityState !== "visible") return;
      global.navigator.serviceWorker.getRegistration().then(function (reg) {
        if (reg) reg.update();
      });
    });

    global.addEventListener("pagehide", function () {
      global.clearTimeout(timer);
    });
  }

  /* ---------------- 发布版本（build-id） ----------------
   *
   * 站内资源不带内容哈希，SW 的导航又是「缓存优先」，所以「发布后多久能看到新版」
   * 不能只靠 SW 自己的更新检查（后台标签页可能几天不触发）。这里用发布时注入的
   * build-id 做主动探测：
   *
   *   页面 <meta name="build-id">  ← 流水线注入，代表「这个页面是哪次构建」
   *   /build.json                 ← 线上当前构建，SW 不拦截、带 no-store
   *
   * 两者不一致 = 有新版本：后台标签页直接刷；前台先弹 3 秒倒计时（可点「稍后」）。
   * 刷新前先让新 SW 接管（缓存名随 build-id 变），否则导航会命中旧壳，白刷一轮。
   */

  var BUILD_POLL_MS = 60000;
  var RELOAD_GRACE_MS = 3000;
  var countdownTimer = null;
  var countdownId = null;

  function pageBuildId() {
    var meta = document.querySelector('meta[name="build-id"]');
    var id = meta && meta.getAttribute("content");
    if (!id || id.indexOf("__") === 0) return null;   // 本地开发没注入，跳过
    return id;
  }

  function renderCountdown(id, seconds) {
    var bar = ensureBanner();
    bar.textContent = "";

    bar.appendChild(el("span", "pwa-banner-msg", "新版本已发布，" + seconds + " 秒后自动刷新。"));

    var now = el("button", "btn btn-sm btn-primary", "立刻刷新");
    now.type = "button";
    now.addEventListener("click", function () {
      cancelCountdown();
      reloadForBuild(id);
    });
    bar.appendChild(now);

    var later = el("button", "btn btn-sm btn-ghost", "稍后");
    later.type = "button";
    later.addEventListener("click", function () {
      cancelCountdown();
      hideBanner();
    });
    bar.appendChild(later);

    bar.hidden = false;
  }

  function cancelCountdown() {
    if (countdownTimer) {
      global.clearInterval(countdownTimer);
      countdownTimer = null;
    }
    countdownId = null;
  }

  function startCountdown(id) {
    cancelCountdown();
    countdownId = id;
    var left = Math.max(1, Math.round(RELOAD_GRACE_MS / 1000));
    renderCountdown(id, left);

    countdownTimer = global.setInterval(function () {
      left -= 1;
      if (left <= 0) {
        cancelCountdown();
        if (isAudioPlaying()) {
          state.updateReady = true;
          emit();
          deferReloadUntilPause(id);
          showBanner("新版本已发布。正在播放，暂停后自动刷新。", [
            { label: "立刻刷新", primary: true, onClick: function () { reloadForBuild(id); } }
          ]);
          return;
        }
        reloadForBuild(id);
        return;
      }
      renderCountdown(id, left);
    }, 1000);
  }

  /** 让新 SW 接管后再刷新；拿不到就直接刷，并用 sessionStorage 防「旧壳 ↔ 新 build」死循环。 */
  function reloadForBuild(id) {
    cancelIdleReload();
    var key = "xplayer:reload-for:" + id;
    var seen = 0;
    try {
      seen = Number(global.sessionStorage.getItem(key) || 0);
    } catch (err) {
      seen = 0;
    }
    if (seen >= 2) {
      // 已经刷过两次还是旧页面：说明旧 SW 一直在供旧壳，交给人工（或 bump VERSION）处理
      showBanner("有新版本，但本页仍是旧缓存。请手动刷新一次。", [
        { label: "刷新", primary: true, onClick: function () { global.location.reload(); } }
      ]);
      return;
    }
    try {
      global.sessionStorage.setItem(key, String(seen + 1));
    } catch (err) {
      /* 隐私模式下 sessionStorage 不可用，退化成不限次数（有 2s 兜底，不会立刻死循环） */
    }

    state.updateReady = true;
    emit();

    var sw = global.navigator.serviceWorker;
    if (!sw || typeof sw.getRegistration !== "function") {
      global.location.reload();
      return;
    }

    sw.getRegistration()
      .then(function (reg) {
        if (!reg) {
          global.location.reload();
          return;
        }
        if (reg.waiting || reg.installing) {
          applyUpdate();
          return;
        }
        // 新 sw.js 还没被浏览器发现：主动 update() 一次，最多等 4s 让它装上
        try {
          reg.update();
        } catch (err) {
          /* ignore */
        }
        var waited = 0;
        var timer = global.setInterval(function () {
          waited += 200;
          if (reg.waiting || reg.installing || waited >= 4000) {
            global.clearInterval(timer);
            applyUpdate();
          }
        }, 200);
      })
      .catch(function () {
        global.location.reload();
      });
  }

  function checkBuild() {
    var current = pageBuildId();
    if (!current) return;                       // 本地开发 / 还没注入 build-id
    if (!("fetch" in global)) return;

    global
      .fetch("build.json?t=" + Date.now(), { cache: "no-store" })
      .then(function (res) {
        return res && res.ok ? res.json() : null;
      })
      .then(function (info) {
        var next = info && info.buildId;
        if (!next || next === current) return;
        if (countdownId === next) return;       // 已经在倒计时了
        if (document.visibilityState === "hidden") {
          // 后台标签页：直接换掉，不打扰用户；但在放歌就等暂停（刷新会掐掉播放）
          if (isAudioPlaying()) {
            state.updateReady = true;
            emit();
            deferReloadUntilPause(next);
          } else {
            reloadForBuild(next);
          }
          return;
        }
        startCountdown(next);
      })
      .catch(function () {
        /* 404（本地）/ 离线 / 网关抖动：静默忽略 */
      });
  }

  function startBuildWatch() {
    if (!pageBuildId()) return;
    checkBuild();
    global.setInterval(checkBuild, BUILD_POLL_MS);
    global.addEventListener("focus", checkBuild);
    document.addEventListener("visibilitychange", function () {
      if (document.visibilityState === "visible") checkBuild();
    });
  }

  /* ---------------- 离线状态 ---------------- */

  function setupNetworkChip() {
    var chip = null;

    function paint() {
      if (!chip) {
        chip = document.createElement("div");
        chip.id = "offline-chip";
        chip.className = "offline-chip";
        chip.hidden = true;
        chip.setAttribute("role", "status");
        document.body.appendChild(chip);
      }
      chip.textContent = "离线：显示的是本地缓存";
      chip.hidden = global.navigator.onLine !== false;
    }

    global.addEventListener("online", paint);
    global.addEventListener("offline", paint);
    paint();
  }

  /* ---------------- 启动 ---------------- */

  state.standalone =
    (global.matchMedia && global.matchMedia("(display-mode: standalone)").matches) ||
    global.navigator.standalone === true;

  setupInstall();
  setupNetworkChip();
  register();
  startBuildWatch();

  // 先把对外入口挂好，再广播状态：设置页的监听器可能在这个事件里读 window.XPlayerPWA。
  global.XPlayerPWA = Object.freeze({
    state: state,
    install: function () { return promptInstall(); },
    applyUpdate: applyUpdate,
    inShell: inShell,
    hideBanner: hideBanner,
    buildId: pageBuildId,
    checkBuild: checkBuild
  });

  emit();
})(window);
