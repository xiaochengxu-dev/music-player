/* 音匣 XPlayer — Service Worker
 *
 * 这是一个没有构建步骤的多页面静态应用（index / overlay / host-check），
 * 所以版本策略刻意做得很朴素，不依赖任何构建产物哈希：
 *
 *   导航 HTML           缓存优先（本机有壳就秒开），4s 内后台刷新缓存 → 应用壳 → offline.html
 *   css/js/图标/清单    stale-while-revalidate：先给缓存，后台拉新，下次打开就是新版
 *                      （build-id 构建内 10 分钟内不重复回源：同一版本资源不会变，
 *                        每页每个资源都打一跳香港→frp→mf01 纯属白烧；本地开发不节流）
 *   /sw.js              不拦截，更新交给浏览器
 *   /build.json         不拦截（发布版本探针，必须每次打到网络，否则永远读到旧值）
 *   媒体字节             从不经过 SW（浏览器版走 Blob URL，XShell 走壳的自定义协议）
 *
 * VERSION 由发布流水线（webhook.xiaochengxu.dev）按 build-id 重写，每次发布都换缓存名，
 * 旧的 activate 时清掉；本地手工改时保持递增即可。
 * 新 worker 不自动 skipWaiting，等页面 pwa.js 发消息后再接管，避免「旧页面 + 新缓存」错配。
 */
"use strict";

const VERSION = "v20";
const CACHE_PREFIX = "xplayer";
const SHELL_CACHE = CACHE_PREFIX + "-shell-" + VERSION;
const STATIC_CACHE = CACHE_PREFIX + "-static-" + VERSION;
const NAV_TIMEOUT = 4000;
const PRECACHE_TIMEOUT = 15000;
const STATIC_MAX_ENTRIES = 160;

/* 发布构建里静态缓存与 sw.js 版本一一对应：同一版本内资源不会变，
 * 所以「每次页面加载都给每个资源回源校验一次」是白烧一跳香港→frp→mf01。
 * 带 build-id 的构建（流水线注入）里，10 分钟内直接用缓存；本地开发 VERSION 是
 * 手写值（如 "v14"），不匹配 build-id 形状，行为保持原样 —— 改文件立刻生效。 */
const STAMP_HEADER = "x-sw-cached-at";
const REVALIDATE_AFTER_MS = 10 * 60 * 1000;
const IS_RELEASE_BUILD = /^\d{8}T\d{6}Z-/.test(VERSION);

/** 应用壳：装完即可离线打开（单个失败不影响其余）。 */
const CORE = [
  "./",
  "./index.html",
  "./overlay.html",
  "./host-check.html",
  "./source-check.html",
  "./plugin-check.html",
  "./offline.html",
  "./manifest.webmanifest",
  "./demo/manifest.json",
  "./icons/icon.svg",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/icon-maskable-512.png",
  "./icons/apple-touch-icon.png",
  "./css/tokens.css",
  "./css/ui.css",
  "./css/app.css",
  "./css/mini.css",
  "./js/mock.js",
  "./js/config.js",
  "./js/plugin-data.js",
  "./js/prefs.js",
  "./js/ui.js",
  "./js/library.js",
  "./js/host.js",
  "./js/app.js",
  "./js/sources.js",
  "./js/cache.js",
  "./js/plugins.js",
  "./js/lyric.js",
  /* Phase 1a：vendored 运行时 + store 层（带版本文件名，升级时与 vendor/README.md 同改） */
  "./vendor/vue-3.5.13.global.prod.js",
  "./vendor/pinia-3.0.3.iife.prod.js",
  "./js/store/index.js",
  "./js/store/library.js",
  "./js/store/player.js",
  "./js/store/live.js",
  "./js/store/ui.js",
  "./js/store/preferences.js",
  "./js/store/sources.js",
  "./js/store/cache.js",
  "./js/store/host.js",
  "./js/store/pwa.js",
  "./js/store/downloads.js",
  "./js/store/online.js",
  "./js/store/toast.js",
  "./js/store/bridge.js",
  "./js/vue-app.js",
  "./plugins/index.json",
  "./plugins/subsonic/plugin.json",
  "./plugins/subsonic/main.js",
  "./plugins/itunes/plugin.json",
  "./plugins/itunes/main.js",
  "./js/mini.js",
  "./js/pwa.js",
  "./js/sw-register.js"
];

const ASSET_RE = /\.(?:css|js|mjs|json|webmanifest|png|jpe?g|gif|svg|webp|ico|woff2?|ttf|otf)$/i;

self.addEventListener("install", (event) => {
  event.waitUntil(precache());
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keep = new Set([SHELL_CACHE, STATIC_CACHE]);
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((key) => key.startsWith(CACHE_PREFIX) && !keep.has(key))
          .map((key) => caches.delete(key)),
      );
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") {
    self.skipWaiting();
  }
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.endsWith("/sw.js")) return;
  // 发布版本探针：绝不能走 SWR / 缓存优先，否则「新版本通知」永远读到旧 build-id
  if (url.pathname.endsWith("/build.json")) return;

  // 示例曲库清单：联网时永远拿最新（离线回退缓存），否则加歌后要等一轮 SWR
  if (url.pathname === "/demo/manifest.json") {
    event.respondWith(networkFirst(req, STATIC_CACHE));
    return;
  }

  if (req.mode === "navigate") {
    event.respondWith(navigate(req, event));
    return;
  }
  if (ASSET_RE.test(url.pathname)) {
    event.respondWith(staleWhileRevalidate(req, event));
  }
});

/* ---------------- 应用壳 ---------------- */

/**
 * 预缓存必须给每个资源兜一个超时：香港链路/系统代理抽风时，单个请求可能挂很久，
 * 没有超时的话 install 永远不完成 → 新 worker 永远停在 installing，页面没有 controller
 * （表现为「离线没生效、每次打开都回源」）。超时按失败处理，其余资源照常缓存。
 */
async function precache() {
  const cache = await caches.open(SHELL_CACHE);
  await Promise.all(
    CORE.map(async (url) => {
      try {
        const res = await fetchWithTimeout(new Request(url, { cache: "reload" }), PRECACHE_TIMEOUT);
        if (res && res.ok) await cache.put(url, res);
      } catch (err) {
        /* 单个资源失败不影响其余；至少 offline.html 会尽力保留 */
      }
    }),
  );
}

function fetchWithTimeout(req, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  return fetch(req, { signal: controller.signal }).finally(() => clearTimeout(timer));
}

/* ---------------- 策略 ---------------- */

/**
 * 导航：**缓存优先 + 后台更新**。
 *
 * 为什么不做 network-first：XShell 每次开窗都是一次冷启动，network-first 会把
 * 香港入口的 RTT（弱网时还要等满 4s 超时）直接加在「打开」上；而应用壳已完整
 * 缓存在本机，先给缓存才能做到「秒开」。后台那一发请求会把新 HTML 写回缓存，
 * 下次打开即最新；要强制立刻生效就 bump 上面的 VERSION。
 */
async function navigate(req, event) {
  const cache = await caches.open(SHELL_CACHE);
  const cached = await cache.match(req, { ignoreSearch: true });

  const refresh = fetchWithTimeout(req, NAV_TIMEOUT)
    .then(async (res) => {
      if (res && res.ok && res.type === "basic") {
        await cache.put(req, res.clone());
        // 根路径顺带刷新 ./index.html：离线兜底与首页保持同一份
        if (new URL(req.url).pathname === "/") {
          await cache.put("./index.html", res.clone());
        }
      }
      return res;
    })
    .catch(() => null);

  if (cached) {
    if (event && typeof event.waitUntil === "function") {
      event.waitUntil(refresh.then(() => undefined));
    }
    return cached;
  }

  const fresh = await refresh;
  if (fresh) return fresh;

  const shell = await cache.match("./index.html");
  if (shell) return shell;

  const offline = await cache.match("./offline.html");
  if (offline) return offline;

  return new Response("离线且没有可用缓存", {
    status: 503,
    headers: { "content-type": "text/plain; charset=utf-8" },
  });
}

async function networkFirst(req, cacheName) {
  const cache = await caches.open(cacheName);
  try {
    const res = await fetchWithTimeout(req, NAV_TIMEOUT);
    if (res && res.ok && res.type === "basic") await cache.put(req, res.clone());
    return res;
  } catch (err) {
    const hit = await cache.match(req, { ignoreSearch: true });
    if (hit) return hit;
    throw err;
  }
}

async function staleWhileRevalidate(req, event) {
  const cache = await caches.open(STATIC_CACHE);
  const cached = await cache.match(req, { ignoreSearch: true });

  if (cached && IS_RELEASE_BUILD) {
    const at = Number(cached.headers.get(STAMP_HEADER) || 0);
    // 同一构建内 10 分钟内不重复校验：省掉每页每个资源一跳回源
    if (at && Date.now() - at < REVALIDATE_AFTER_MS) return cached;
  }

  const network = fetch(req)
    .then(async (res) => {
      if (res && res.ok && res.type === "basic") {
        await putStamped(cache, req, res.clone());
        await prune(cache);
      }
      return res;
    })
    .catch(() => null);

  if (cached) {
    // 命中缓存时后台更新不能随响应返回而中断
    if (event && typeof event.waitUntil === "function") {
      event.waitUntil(network.then(() => undefined));
    }
    return cached;
  }

  const res = await network;
  if (res) return res;
  throw new Error("网络不可用且无缓存");
}

/** 写缓存时打时间戳。响应体读出来再包一层，原响应（res.clone()）留给页面用。 */
async function putStamped(cache, req, res) {
  const headers = new Headers(res.headers);
  headers.set(STAMP_HEADER, String(Date.now()));
  const body = await res.blob();
  await cache.put(req, new Response(body, { status: res.status, statusText: res.statusText, headers }));
}

async function prune(cache) {
  try {
    const keys = await cache.keys();
    if (keys.length <= STATIC_MAX_ENTRIES) return;
    for (const key of keys.slice(0, keys.length - STATIC_MAX_ENTRIES)) {
      await cache.delete(key);
    }
  } catch (err) {
    /* 清理失败不影响使用 */
  }
}
