/* 宿主适配层（js/host.js）
 *
 * 把「浏览器」和「XShell 壳」两种运行环境收敛成一套 API，供 UI 做渐进增强：
 *
 *   window.__XSHELL__ 存在  → 走壳能力桥 call(cap, args)，能力清单取自 sys.info.caps
 *   不存在                  → 浏览器降级：File System Access API（目录/文件读取），其余显式不支持
 *
 * 三条规则（与 XShell 设计文档 §2.1 / v0.2 需求文档 §3 对齐）：
 *   1. 能力可探测：一切以 has(name) 判断，绝不按版本号猜；
 *   2. 无旁路：壳里的路径只认 grant_id，页面永远拿不到绝对路径；
 *   3. 失败要响：不支持就抛 code=EUNSUPPORTED，让 UI 降级，不假装成功。
 */
(function (global) {
  "use strict";

  /** 播放器关心的壳能力（v0.2 P1/P2）。 */
  var CAPS = [
    { name: "fs.dir.pick", label: "直读音乐目录", since: "0.2" },
    { name: "fs.readRange", label: "大文件定点读", since: "0.2" },
    { name: "media.open", label: "音频流播放", since: "0.2" },
    { name: "win.chrome", label: "窗口控制", since: "0.2" },
    { name: "hotkey.bind", label: "全局快捷键", since: "0.2" },
    { name: "win.create", label: "桌面歌词浮层", since: "0.2" },
    { name: "ev.publish", label: "多窗口同步", since: "0.2" },
    { name: "net.fetch", label: "在线音源出网", since: "0.3" },
    { name: "net.download", label: "在线音源下载", since: "0.3" },
    { name: "plugin.report", label: "上报 L1 插件清单", since: "0.6" }
  ];

  var shell = global.__XSHELL__;
  var capIndex = Object.create(null);

  var state = {
    kind: "browser",          // "xshell" | "browser" | "file"
    shellVersion: shell && shell.version ? shell.version : null,
    bridgeVersion: null,
    caps: [],
    granted: [],
    info: null,
    error: null,
    fsAccess: typeof global.showDirectoryPicker === "function",
    picker: null,             // 浏览器降级时用户手选的目录句柄
    chrome: { frameless: false, windowId: "", controls: [] }  // 壳注入的窗口外观/控制能力
  };

  function makeError(code, message) {
    var err = new Error(message || code);
    err.code = code;
    return err;
  }

  function normalizeError(raw) {
    if (raw && raw.code) return makeError(raw.code, raw.message || raw.code);
    return makeError("EIO", raw && raw.message ? raw.message : String(raw));
  }

  function unsupported(message) {
    return makeError("EUNSUPPORTED", message);
  }

  function call(cap, args) {
    if (!shell || typeof shell.call !== "function") {
      return Promise.reject(unsupported("当前宿主没有能力桥（不在 XShell 中）"));
    }
    return shell.call(cap, args || {}).catch(function (raw) {
      throw normalizeError(raw);
    });
  }

  function setCaps(list) {
    capIndex = Object.create(null);
    state.caps = Array.isArray(list) ? list : [];
    state.caps.forEach(function (cap) {
      if (cap && cap.name) capIndex[cap.name] = { name: cap.name, since: cap.since || "" };
    });
  }

  function has(name) {
    return !!capIndex[name];
  }

  /** 该 App 在壳里已获批的权限（sys.info.granted_perms）。 */
  function hasPerm(name) {
    return state.granted.indexOf(name) !== -1;
  }

  function capabilities() {
    return CAPS.map(function (cap) {
      return { name: cap.name, label: cap.label, since: cap.since, available: has(cap.name) };
    });
  }

  /* ---------------- 浏览器降级：File System Access ---------------- */

  function isBrowserGrant(grant) {
    return !!(grant && grant.browser === true);
  }

  function browserPick() {
    return global.showDirectoryPicker({ mode: "read" })
      .then(function (handle) {
        state.picker = handle;
        return {
          grant_id: "browser:" + handle.name,
          label: handle.name,
          mode: "ro",
          display_path: handle.name,
          browser: true
        };
      })
      .catch(function (err) {
        if (err && err.name === "AbortError") return { cancelled: true };
        throw normalizeError({ code: "EUNSUPPORTED", message: err && err.message });
      });
  }

  function browserDirHandle(rel) {
    if (!state.picker) return Promise.reject(unsupported("还没有选择目录"));
    var parts = String(rel || "").split("/").filter(Boolean);
    return parts.reduce(function (pending, name) {
      return pending.then(function (dir) { return dir.getDirectoryHandle(name); });
    }, Promise.resolve(state.picker));
  }

  function browserFileHandle(rel) {
    var parts = String(rel || "").split("/").filter(Boolean);
    if (!parts.length) return Promise.reject(makeError("EINVAL", "缺少文件路径"));
    var name = parts.pop();
    return browserDirHandle(parts.join("/")).then(function (dir) {
      return dir.getFileHandle(name);
    });
  }

  function browserList(rel) {
    return browserDirHandle(rel).then(function (dir) {
      var items = [];
      var iter = dir.values();
      function step() {
        return iter.next().then(function (res) {
          if (res.done) {
            items.sort(function (a, b) {
              if (a.is_dir !== b.is_dir) return a.is_dir ? -1 : 1;
              return a.name.localeCompare(b.name);
            });
            return { items: items };
          }
          var entry = res.value;
          items.push({ name: entry.name, is_dir: entry.kind === "directory", size: 0 });
          return step();
        });
      }
      return step();
    });
  }

  function mimeOf(name) {
    var ext = String(name).split(".").pop().toLowerCase();
    var map = {
      mp3: "audio/mpeg",
      flac: "audio/flac",
      m4a: "audio/mp4",
      aac: "audio/aac",
      ogg: "audio/ogg",
      opus: "audio/ogg",
      wav: "audio/wav",
      webm: "audio/webm"
    };
    return map[ext] || "application/octet-stream";
  }

  function browserOpenMedia(rel) {
    return browserFileHandle(rel).then(function (handle) {
      return handle.getFile();
    }).then(function (file) {
      return {
        media_id: "browser",
        url: global.URL.createObjectURL(file),
        mime: file.type || mimeOf(file.name),
        size: file.size,
        expires_at: 0,
        browser: true
      };
    });
  }

  function browserReadRange(rel, offset, len) {
    return browserFileHandle(rel).then(function (handle) {
      return handle.getFile();
    }).then(function (file) {
      var start = Math.max(0, offset || 0);
      var end = Math.min(file.size, start + Math.max(0, len || 0));
      if (start >= file.size) {
        return { offset: start, len: 0, size: file.size, bytes: new Uint8Array(0) };
      }
      return file.slice(start, end).arrayBuffer().then(function (buf) {
        return { offset: start, len: end - start, size: file.size, bytes: new Uint8Array(buf) };
      });
    });
  }

  /* ---------------- 对外 API ---------------- */

  function decodeBase64(text) {
    var bin = global.atob(String(text || ""));
    var bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
    return bytes;
  }

  function pickDir(label, mode) {
    if (has("fs.dir.pick")) {
      return call("fs.dir.pick", { label: label || "音乐库", mode: mode || "ro" });
    }
    if (global.showDirectoryPicker) return browserPick();
    return Promise.reject(unsupported("宿主不支持目录选择（需要 XShell v0.2 或 Chrome/Edge）"));
  }

  function listDir(grant, rel) {
    if (isBrowserGrant(grant)) return browserList(rel);
    var args = { dir: grant };
    if (rel) args.rel = rel;
    return call("fs.list", args);
  }

  function readRange(grant, rel, offset, len) {
    if (isBrowserGrant(grant)) return browserReadRange(rel, offset, len);
    if (!has("fs.readRange")) {
      return Promise.reject(unsupported("宿主不支持 fs.readRange（需要 XShell v0.2）"));
    }
    return call("fs.readRange", {
      dir: grant,
      rel: rel,
      offset: offset || 0,
      len: len || 0
    }).then(function (res) {
      return {
        offset: Number(res.offset) || 0,
        len: Number(res.len) || 0,
        size: Number(res.size) || 0,
        bytes: res.data ? decodeBase64(res.data) : new Uint8Array(0)
      };
    });
  }

  function openMedia(grant, rel) {
    if (isBrowserGrant(grant)) return browserOpenMedia(rel);
    if (!has("media.open")) {
      return Promise.reject(unsupported("宿主不支持 media.open（需要 XShell v0.2）"));
    }
    return call("media.open", { dir: grant, rel: rel }).then(function (res) {
      return {
        media_id: res.media_id,
        url: res.url,
        mime: res.mime,
        size: Number(res.size) || 0,
        expires_at: res.expires_at || 0
      };
    });
  }

  function publish(topic, data) {
    if (!has("ev.publish")) {
      return Promise.reject(unsupported("宿主不支持事件通道 ev.publish（需要 XShell v0.2）"));
    }
    return call("ev.publish", { topic: topic, data: data == null ? null : data });
  }

  /** 订阅壳推来的事件：壳调用 window.__XSHELL_EV__(topic, data)。 */
  function onEvent(handler) {
    var previous = global.__XSHELL_EV__;
    global.__XSHELL_EV__ = function (topic, data) {
      try {
        if (typeof previous === "function") previous(topic, data);
      } catch (err) {
        /* 前一个订阅者出错不阻断后来者 */
      }
      try {
        handler(topic, data);
      } catch (err) {
        global.console.error("[host] 事件处理失败：", err);
      }
    };
    return function unsubscribe() {
      global.__XSHELL_EV__ = previous;
    };
  }

  /** 系统通知：XShell 用 WebView2 的权限处理器放行（manifest 的 notify），页面侧就是标准 API。 */
  function notify(title, body) {
    if (!("Notification" in global)) {
      return Promise.reject(unsupported("宿主不支持系统通知"));
    }
    if (global.Notification.permission === "granted") {
      new global.Notification(title, { body: body });
      return Promise.resolve(true);
    }
    if (global.Notification.permission === "denied") {
      return Promise.reject(unsupported("通知权限被拒绝，可在壳的权限详情里重新授权"));
    }
    return global.Notification.requestPermission().then(function (permission) {
      if (permission === "granted") {
        new global.Notification(title, { body: body });
        return true;
      }
      throw unsupported("用户未授予通知权限");
    });
  }

  /** 窗口控制：minimize / toggle_maximize / restore / close / start_drag / set_size（仅无边框主窗口）。 */
  function chrome(action) {
    if (!has("win.chrome")) {
      return Promise.reject(unsupported("当前宿主不支持窗口控制（需要 XShell v0.2 + window.frameless 权限）"));
    }
    return call("win.chrome", { action: action }).then(function () { return true; });
  }

  /** 对指定窗口（主窗 / 自己这个浮层）发原生窗口动作，浮层用它做拖动与边缘改尺寸。 */
  function chromeOn(windowId, action, extra) {
    if (!has("win.chrome")) {
      return Promise.reject(unsupported("当前宿主不支持窗口控制（需要 XShell v0.2 + window.frameless 权限）"));
    }
    var args = { action: action };
    if (windowId) args.window_id = windowId;
    if (extra) {
      for (var k in extra) {
        if (Object.prototype.hasOwnProperty.call(extra, k)) args[k] = extra[k];
      }
    }
    return call("win.chrome", args).then(function () { return true; });
  }

  function minimize() { return chrome("minimize"); }
  function toggleMaximize() { return chrome("toggle_maximize"); }
  /** 只读查询主窗是否最大化（壳 0.5.7+ 返回 `{ ok, maximized }`）。 */
  function windowState() { return chrome("state"); }
  /** 把隐藏/最小化的主窗口捞回前台。 */
  function restore() { return chrome("restore"); }
  function closeWindow() { return chrome("close"); }
  /** 原生拖动窗口：不传 windowId 就是主窗；浮层传自己的 window_id 也一样顺滑。 */
  function startDrag(windowId) { return chromeOn(windowId, "start_drag"); }
  /** 隐藏到托盘（任务栏按钮一起消失）；从壳面板点应用可恢复。 */
  function hideToTray() { return chrome("hide_to_tray"); }

  /**
   * 改主窗口尺寸（逻辑像素）。迷你播放器就是主窗：列表展开/收起、迷你 ↔ 完整界面都靠它。
   * anchor "east" = 保持右边缘不动（窗口往左长），不传则左上角不动。
   */
  function setMainSize(width, height, anchor) {
    if (!has("win.chrome")) {
      return Promise.reject(unsupported("当前宿主不支持窗口改尺寸（需要 XShell v0.2 + window.frameless 权限）"));
    }
    var args = { action: "set_size", width: Math.round(width), height: Math.round(height) };
    if (anchor) args.anchor = anchor;
    return call("win.chrome", args).then(function () { return true; });
  }

  function startResize(direction, windowId) {
    if (!has("win.chrome")) {
      return Promise.reject(unsupported("当前宿主不支持窗口拖拽改尺寸"));
    }
    return call("win.chrome", {
      action: "start_resize",
      direction: direction || "south_east",
      window_id: windowId || undefined
    });
  }

  /* ---------------- 浮层窗口（R4） ---------------- */

  function openOverlay(name, path, opts) {
    if (!has("win.create")) {
      return Promise.reject(unsupported("当前宿主不支持浮层窗口（需要 win.overlay 权限）"));
    }
    return call("win.create", { name: name, path: path, opts: opts || {} }).then(function (res) {
      return res && res.window_id ? res.window_id : "overlay:" + name;
    });
  }

  function setOverlay(windowId, opts) {
    if (!has("win.set")) {
      return Promise.reject(unsupported("当前宿主不支持调整浮层窗口"));
    }
    return call("win.set", { window_id: windowId, opts: opts || {} }).then(function () { return true; });
  }

  function closeOverlay(windowId) {
    if (!has("win.close")) {
      return Promise.reject(unsupported("当前宿主不支持关闭浮层窗口"));
    }
    return call("win.close", { window_id: windowId }).then(function () { return true; });
  }

  function listWindows() {
    if (!has("win.list")) return Promise.reject(unsupported("当前宿主不支持窗口列表"));
    return call("win.list", {}).then(function (res) {
      // 壳回的是裸数组（契约 §6.1），也兜一手 { windows: [...] } 的老形状
      if (Array.isArray(res)) return res;
      return (res && res.windows) || [];
    });
  }

  /* ---------------- 全局快捷键（R10） ---------------- */

  function bindHotkey(accelerator, action, title) {
    if (!has("hotkey.bind")) {
      return Promise.reject(unsupported("当前宿主不支持全局快捷键（需要 hotkey.global 权限）"));
    }
    return call("hotkey.bind", { accelerator: accelerator, action: action, title: title || action });
  }

  function unbindHotkey(bindingId) {
    if (!has("hotkey.unbind")) return Promise.reject(unsupported("当前宿主不支持全局快捷键"));
    return call("hotkey.unbind", { binding_id: bindingId }).then(function () { return true; });
  }

  function listHotkeys() {
    if (!has("hotkey.list")) return Promise.resolve([]);
    return call("hotkey.list", {}).then(function (res) {
      return (res && res.bindings) || [];
    });
  }

  function describe() {
    if (state.kind === "xshell") {
      return "XShell " + (state.shellVersion || "(未知版本)") + (state.bridgeVersion ? " · bridge " + state.bridgeVersion : "");
    }
    if (state.kind === "file") return "本地文件（file://）";
    return "浏览器";
  }

  function publishHostState() {
    try {
      document.documentElement.setAttribute("data-frameless", state.chrome.frameless ? "1" : "0");
    } catch (e) { /* 忽略 */ }
    try {
      global.dispatchEvent(new CustomEvent("xplayer:host", { detail: state }));
    } catch (e) { /* 忽略 */ }
  }

  var ready = (async function bootstrap() {
    if (!shell) {
      state.kind = location.protocol === "file:" ? "file" : "browser";
      publishHostState();
      return state;
    }
    state.kind = "xshell";
    try {
      var info = await call("sys.info", {});
      state.info = info;
      state.shellVersion = info.shell_version || state.shellVersion;
      state.bridgeVersion = info.bridge_version || null;
      setCaps(info.caps || []);   // v0.1 没有 caps 字段 → 空清单，全部按不可用处理
      state.granted = Array.isArray(info.granted_perms) ? info.granted_perms.slice() : [];
      if (shell.chrome && has("win.chrome")) {
        state.chrome = {
          frameless: !!shell.chrome.frameless,
          windowId: shell.chrome.window_id || "main",
          controls: Array.isArray(shell.chrome.controls) ? shell.chrome.controls.slice() : []
        };
      }
    } catch (err) {
      state.error = { code: err.code, message: err.message };
    }
    publishHostState();
    return state;
  })();

  global.XPlayerHost = Object.freeze({
    CAPS: CAPS,
    state: state,
    ready: ready,
    call: call,
    has: has,
    hasPerm: hasPerm,
    capabilities: capabilities,
    describe: describe,
    pickDir: pickDir,
    listDir: listDir,
    readRange: readRange,
    openMedia: openMedia,
    publish: publish,
    onEvent: onEvent,
    notify: notify,
    chrome: chrome,
    minimize: minimize,
    toggleMaximize: toggleMaximize,
    windowState: windowState,
    restore: restore,
    closeWindow: closeWindow,
    startDrag: startDrag,
    hideToTray: hideToTray,
    setMainSize: setMainSize,
    startResize: startResize,
    openOverlay: openOverlay,
    setOverlay: setOverlay,
    closeOverlay: closeOverlay,
    listWindows: listWindows,
    bindHotkey: bindHotkey,
    unbindHotkey: unbindHotkey,
    listHotkeys: listHotkeys,
    isBrowserGrant: isBrowserGrant
  });
})(window);
