/* UI 闭环钩子检查（node tools/check-ui-hooks.js）
 *
 * 这不是 UI 端到端测试，而是「协议门禁」：搜索分组 / 卡片 / 入库 / 移除 / 队列 /
 * 重启恢复这些闭环所依赖的 DOM 钩子与数据层 API 必须一直存在。
 * 任何一条被删掉（例如重构时漏了 testid 或删了 saveTrack），这里就先红灯，
 * 再去跑浏览器里的 E2E。
 */
"use strict";

const fs = require("fs");
const path = require("path");

const WEB = path.join(__dirname, "..", "web");
let failures = 0;

function read(rel) {
  return fs.readFileSync(path.join(WEB, rel), "utf8");
}

function check(name, ok, extra) {
  console.log((ok ? "  ✓ " : "  ✗ ") + name + (extra ? "  → " + extra : ""));
  if (!ok) failures++;
}

const app = read("js/app.js");
const ui = read("js/ui.js");
const prefs = read("js/prefs.js");
const appCss = read("css/app.css");
const uiCss = read("css/ui.css");
const library = read("js/library.js");
const mock = read("js/mock.js");
const cache = read("js/cache.js");
const sources = read("js/sources.js");
const vueApp = read("js/vue-app.js");
const indexHtml = read("index.html");
const itunes = read("plugins/itunes/main.js");
const subsonic = read("plugins/subsonic/main.js");

const APP_HOOKS = [
  ["搜索页根节点", 'data-testid="search-view"'],
  ["歌曲分组", 'search-group-songs'],
  ["专辑分组", 'search-group-albums'],
  ["艺术家分组", 'search-group-artists'],
  ["歌单分组", 'search-group-playlists'],
  ["在线入口", 'data-testid="online-search"'],
  ["在线行", 'data-testid="online-row"'],
  ["在线详情", 'data-testid="online-detail"'],
  ["在线详情动作条", 'data-testid="online-detail-actions"'],
  ["队列行", 'data-testid="queue-item"'],
  ["查看全部（带 q）", 'data-back-search'],
  ["入库（在线详情）", 'data-online-detail-save'],
  ["队列调整/移除", 'data-queue-act'],
  ["空态去音源", 'data-go-sources'],
  ["入库函数", "function saveOnlineTrack"],
  ["入库=下载", "function downloadOnlineTrack"],
  ["平台标记", "t.platform ?"],
  ["搜索上限 200", "limit: 200"],
  ["在线艺术家归并", "function mergeOnlineArtists"],
  ["试听徽标", "is-preview"],
  ["仅收藏标识", "仅收藏"],
  ["下载到本地菜单", "入库（下载到本地）"],
  ["整张下载", "data-online-detail-download"],
  ["本地专辑下载整张", "js-album-download"],
  ["本地专辑自动换源下载", "js-album-redownload"],
  ["本地专辑移除整张", "js-album-remove"],
  ["下载管理路由", 'case "downloads"'],
  ["下载队列持久化", "xplayer.downloads.v1"],
  ["下载失败重试", "data-dl-retry"],
  ["下载删除文件", "data-dl-delete"],
  ["下载暂停队列", "data-dl-pause"],
  ["下载取消", "data-dl-cancel"],
  ["下载进度", "next.progress"],
  ["下载自动重试", "正在自动重试一次"],
  ["整张移除撤销", "已恢复收藏状态"],
  ["下载自动歌单", "xplayer.download.autoPlaylist.v1"],
  ["下载记录导出", "data-dl-export"],
  ["下载管理入口", "data-open-downloads"],
  ["在线歌单保存为我的歌单", "data-online-detail-saveplaylist"],
  ["在线歌单保存函数", "function saveOnlinePlaylist"],
  ["在线歌单封面", "online-detail-cover"],
  ["在线歌单截断提示", "online-playlist-truncated"],
  ["在线歌单关键词搜索", 'data-testid="online-playlist-search"'],
  ["在线页歌单搜索回退", '!S.supports("listPlaylists")'],
  ["在线页专辑/艺术家搜索回退", '!S.supports(tab === "albums" ? "listAlbums" : "listArtists")'],
  ["在线关键词搜索框", 'data-testid="online-keyword-search"'],
  ["在线详情加载更多", "data-online-load-more"],
  ["在线详情滚动自动加载", "footNearViewport"],
  ["在线详情短列表自动补页", "function autoFill"],
  ["在线页只搜支持歌单的源", 'capSources("playlists")'],
  ["在线详情增量追加", "function appendTracks"],
  ["在线曲目加入歌单", "function addOnlineTrackToPlaylist"],
  ["同名歌单去重", "function uniquePlaylistName"],
  ["整张下载函数", "function downloadOnlineTracks"],
  ["在线分组展开", "data-online-more"],
  ["已下载徽标", 'track.offline ? "已下载"'],
  ["派生专辑分组", "function deriveOnlineAlbums"],
  ["派生艺术家分组", "function deriveOnlineArtists"],
  ["派生分组详情", "function showOnlineGroup"],
  ["合成卡片标记", "data-online-synthetic"],
  ["行内移出曲库", "function removeSavedTrack"],
  ["整张播放（在线）", "function playOnlineCollection"],
  ["在线详情返回上下文", "function onlineBack"],
  ["在线结果缓存恢复", "restoreOnlineResults"],
  ["关注入口（侧栏）", 'data-testid="follow-group"'],
  ["关注入口（在线详情）", "data-online-follow"],
  ["关注项源未启用", "data-follow-off"],
  ["收藏范围选择", "function collectionScopeDialog"],
  ["引用型歌单入口", "只保存在线引用"],
  ["引用歌单换源", "js-ref-switch"],
  ["艺术家网格绑定", "function bindArtistGrid"],
  ["歌单网格绑定", "function bindPlaylistGrid"],
  ["分组播放全部", "function playSearchGroup"],
  ["歌单一键播放", "function playPlaylist"]
];

APP_HOOKS.forEach(([name, needle]) => check(name, app.includes(needle)));

/* 数据层闭环（library.js）：关注（在线引用）与批量入库 API 不能被删掉 */
check("数据层：关注 API", library.includes("function listFollows") &&
  library.includes("function follow(") && library.includes("xplayer.library.follows.v1"));
check("数据层：批量入库", library.includes("function saveTracks(") &&
  library.includes("repo.addTracksToPlaylist"));
check("数据层：引用型歌单", library.includes("function normalizeRef(") &&
  library.includes("normalizeRef(pl.ref)"));
check("数据层：引用换源", library.includes("repo.updatePlaylistRef"));
check("数据层：在线浏览现场进 store",
  read("js/store/online.js").includes("browseCache") && app.includes("setOnlineKeywordState"));
check("Vue 视图：在线浏览页模板", indexHtml.includes('id="tpl-online-view"') &&
  indexHtml.includes('data-testid="online-view-vue"'));
check("Vue 视图：在线详情页模板", indexHtml.includes('id="tpl-online-detail"'));
check("Vue 视图：下载页模板", indexHtml.includes('id="tpl-downloads-view"') &&
  vueApp.includes("DownloadsView") && app.includes("dlProgressMap: function"));
check("Vue 视图：现在播放模板", indexHtml.includes('id="tpl-now-view"') &&
  vueApp.includes("NowView") && app.includes("lyricTickNow: function"));
check("Vue 视图：搜索页模板", indexHtml.includes('id="tpl-search-view"') &&
  vueApp.includes("SearchView") && app.includes("searchPage: searchPageOf"));
check("Vue 视图：设置页模板", indexHtml.includes('id="tpl-settings-view"') &&
  vueApp.includes("SettingsView") && app.includes("settingsPage: settingsPageHtml"));
check("Vue 视图：列表页模板", indexHtml.includes('id="tpl-grid-view"') &&
  vueApp.includes("GridView") && app.includes("gridPage: gridPageOf"));
check("Vue 视图：详情页模板", indexHtml.includes('id="tpl-detail-view"') &&
  vueApp.includes("DetailView") && app.includes("detailPage: function"));
check("Vue 视图：歌单详情模板", indexHtml.includes('id="tpl-playlist-view"') &&
  vueApp.includes("PlaylistView") && app.includes("playlistDetailPage: playlistDetailPage"));
check("Vue 视图：音源页模板", indexHtml.includes('id="tpl-sources-view"') &&
  vueApp.includes("SourcesView") && app.includes("paintSources: renderPluginsCard"));
check("Vue 视图：欢迎页模板", indexHtml.includes('id="tpl-welcome-view"') &&
  vueApp.includes("WelcomeView") && app.includes("paintWizard: paintWizard"));
check("Vue 视图：迷你队列模板", indexHtml.includes('id="tpl-mini-queue"') &&
  vueApp.includes("MiniQueue") && read("js/mini.js").includes("__XPLAYER_MINI_QUEUE__"));
check("Vue 视图：迷你控制区模板", indexHtml.includes('id="tpl-mini-controls"') &&
  vueApp.includes("MiniControls") && read("js/mini.js").includes("__XPLAYER_MINI_CONTROLS_MOUNT__"));
check("Vue 视图：迷你歌词模板", indexHtml.includes('id="tpl-mini-lyric"') &&
  vueApp.includes("MiniLyric") && read("js/mini.js").includes("__XPLAYER_MINI_LYRIC_MOUNT__"));
check("Vue 视图：迷你标题栏模板", indexHtml.includes('id="tpl-mini-bar"') &&
  vueApp.includes("MiniBar") && read("js/mini.js").includes("__XPLAYER_MINI_BAR_MOUNT__"));
check("Vue 视图：迷你档位台模板", indexHtml.includes('id="tpl-mini-harness"') &&
  vueApp.includes("MiniHarness") && read("js/mini.js").includes("__XPLAYER_MINI_HARNESS_MOUNT__"));
check("Vue 视图：在线接管（详情动作转调 XPlayerApp）", vueApp.includes("OnlineDetailView") &&
  app.includes("onlineFetchPage: fetchOnlineDetailPage") && app.includes("scopeDialog: collectionScopeDialog"));
check("Vue 视图：在线浏览页接管（详情仍走命令式）", vueApp.includes("function ownsRoute(") &&
  vueApp.includes('r.name === "online"') && app.includes("vue.owns(app.route)"));

/* 卡片 / 封面 / 图标 已迁到共享组件层（web/js/ui.js）：
 * testid 目录在组件里，页面只传 kind；这里同时守住「唯一实现」，防止又被复制一份。 */
check("组件层：封面唯一实现", ui.includes("function cover(") && !app.includes("function coverBox("));
check("组件层：空态唯一实现", ui.includes("function emptyState(") && !app.includes("function emptyState("));
check("组件层：空态样式只在 ui.css", uiCss.includes(".state-center {") && !appCss.includes(".state-center {"));
check("组件层：列表行唯一实现", ui.includes("function trackRow(") && app.includes("UI.trackRow("));
check("组件层：列表行 testid", ui.includes('data-testid="track-row"'));
check("组件层：列表样式只在 ui.css", /^\.track-row \{/m.test(uiCss) && !/^\.track-row \{/m.test(appCss));
check("组件层：行内徽标样式只在 ui.css", /^\.src-badge \{/m.test(uiCss) && !/^\.src-badge \{/m.test(appCss));
check("组件层：图标唯一实现", ui.includes("function icon(") && !app.includes("function svgIcon("));
check("组件层：卡片唯一实现", ui.includes("function card(") && app.includes("UI.card("));
check("组件层：卡片事件委托", ui.includes("function bindCards(") && app.includes("UI.bindCards("));
check("组件层：四类卡片 testid", ["album-card", "artist-card", "playlist-card", "online-card"].every((t) => ui.includes(t)));
check("组件层：卡片样式只在 ui.css", uiCss.includes(".album-card {") && !appCss.includes(".album-card {"));
check("组件层：封面样式只在 ui.css", /^\.cover-box \{/m.test(uiCss) && !/^\.cover-box \{/m.test(appCss));
check("组件层：FAB 只有一套", uiCss.includes(".card-play-fab") && !uiCss.includes(".album-play-fab") && !appCss.includes(".album-play-fab"));
check("组件层：页面不再自带卡片样式", !appCss.includes(".artist-card {") && !appCss.includes(".album-cover-wrap {"));

/* 主题 / 换皮：全应用共用 XPlayerPrefs，任何页面都不许再自己存一份 theme/skin。 */
check("偏好层：统一存储键", prefs.includes('"xplayer.prefs"') && prefs.includes("XPlayerPrefs"));
check("偏好层：入口页接入", read("index.html").includes('js/prefs.js'));
check("主题：主界面可切换", app.includes('id="select-theme"') && app.includes("XPlayerPrefs.setTheme"));
check("主题：迷你视图跟随统一偏好", read("js/mini.js").includes("XPlayerPrefs.get()") && read("js/mini.js").includes("XPlayerPrefs.setTheme"));
check("主题：切视图不闪（head 预加载）", /<head>[\s\S]*js\/prefs\.js[\s\S]*<\/head>/.test(read("index.html")));

/* ---------- 单文档多视图（P1）----------
 * 迷你播放器不再是独立页面：DOM 常驻 index.html 的 #mini-view，切视图不销毁 <audio>。
 * 这几条防止回退成"两个页面 / 两个引擎 / 两份运行时"。 */
const indexScripts = Array.from(indexHtml.matchAll(/<script src="([^"]+)"><\/script>/g), (m) => m[1]);
/* Phase 1a：vendored 运行时与 store 层也纳入装配顺序校验（vendor → store → app → bridge） */
const RUNTIME_ORDER = [
  "js/config.js", "js/host.js", "js/sources.js", "js/cache.js", "js/plugins.js", "js/lyric.js", "js/library.js",
  "vendor/vue-3.5.13.global.prod.js", "vendor/pinia-3.0.3.iife.prod.js",
  "js/store/index.js", "js/store/library.js", "js/store/player.js", "js/store/live.js", "js/store/ui.js",
  "js/store/preferences.js", "js/store/sources.js", "js/store/cache.js", "js/store/host.js",
  "js/store/pwa.js", "js/store/downloads.js", "js/store/online.js", "js/store/toast.js",
  "js/app.js", "js/store/bridge.js", "js/vue-app.js", "js/mini.js"
];

check("单页：迷你 DOM 常驻 index", indexHtml.includes('id="mini-view"') && indexHtml.includes("js/mini.js"));
check("单页：迷你 HTML 已删除", !fs.existsSync(path.join(WEB, "mini.html")));
check("单页：只有一个播放引擎", indexHtml.includes("js/mock.js") && !read("overlay.html").includes("js/mock.js"));
check("单页：运行时装配顺序", RUNTIME_ORDER.every((f, i) => i === 0 || indexScripts.indexOf(RUNTIME_ORDER[i - 1]) < indexScripts.indexOf(f)),
  indexScripts.join(" → "));
check("单页：视图契约", app.includes("function setView(") && app.includes("XPlayerApp =") && read("js/mini.js").includes("XPlayerMiniView"));
check("单页：迷你视图只转调歌词窗", read("js/mini.js").includes("api.lyricWindow") && !read("js/mini.js").includes("host.openOverlay("));
check("单页：迷你样式已作用域化", /html\[data-view="mini"\] body \{/.test(read("css/mini.css")) &&
  !/^body \{/m.test(read("css/mini.css")) && !/^html,\s*$/m.test(read("css/mini.css")));
check("单页：manifest 快捷方式指向视图", read("manifest.webmanifest").includes('"./index.html?view=mini"'));
check("单页：SW 不再预缓存 mini.html", read("sw.js").includes('"./index.html"') && !read("sw.js").includes('"./mini.html"'));

/* 桌面歌词浮层的 payload 必须走 UI 注册的歌词源（本地 + 在线），不能只读 repo.getLyric
 * —— 真实曲库的 repo.getLyric 恒为空，浮层会永远没歌词。 */
check("播放器：歌词数据源可注入", mock.includes("setLyricProvider") && mock.includes("lyricProvider("));
check("播放器：UI 注册歌词源", app.includes("setLyricProvider(") && app.includes("function lyricOf("));
check("播放器：预载下一首可开关", mock.includes("function schedulePreload(") && mock.includes("setPreload") && app.includes("player.setPreload("));

check("不再有 app.online.detail 内存态", !app.includes("app.online.detail"));

check("数据层：已入库曲目存储键", library.includes("xplayer.library.savedTracks.v1"));
check("数据层：歌单存储键", library.includes("xplayer.library.playlists.v1"));
check("数据层：入库 API", library.includes("saveTrack: saveTrack"));
check("数据层：已下载状态", library.includes("markSavedOffline"));
check("数据层：移出 API", library.includes("removeSavedTrack: removeSavedTrack"));
check("数据层：歌单搜索", library.includes("playlists: playlists.filter"));
check("数据层：真实模式不再空歌单", library.includes("function ownRepo()"));
check("数据层：同名艺术家归并", library.includes("artistCanon"));
/* 曲库持久化（2026-12-05）：id 必须跟路径走、数据必须落到 library.json、旧序号 id 要迁移、
 * 写失败必须让用户看见。这四条掉了，就是「歌单重启错位 / 卸载即清空」回潮。 */
check("数据层：曲目 id 用路径哈希", library.includes('"lib_t_" + hash64(rel)'));
check("数据层：落盘到 library.json 且写前备份", library.includes('DATA_FILE = "library.json"') && library.includes('DATA_BAK = "library.json.bak"'));
check("数据层：旧序号 id 一次性迁移（含播放进度）", library.includes("function migrateTrackIds") && library.includes("function migratePlaybackIds"));
check("数据层：写失败要响", library.includes("function noteStorageError") && app.includes("data-data-warn"));
check("数据层：导出/导入入口", library.includes("function exportData") && library.includes("function importData") &&
  app.includes("btn-data-export") && app.includes("btn-data-import"));
check("数据层：持久化自检脚本存在", fs.existsSync(path.join(__dirname, "library-store.test.js")));
/* 没有真实曲库时，设置页的「曲库目录」必须是空的——以前回落到 mock 的示例目录，
 * 会显示一个根本不存在的「本地音乐 / 外部 / 0 首歌曲」。 */
check("数据层：无曲库时不回落 mock 目录", library.includes('function hasLibrary() { return !lib.pending && lib.mode !== "none"; }'));

check("播放器：重启恢复", mock.includes("xplayer.playback.v1") && mock.includes("function restorePlayback"));
check("播放器：在线曲目解析", mock.includes("function resolveOnline"));
check("播放器：恢复进度落位", mock.includes("pendingSeek"));
check("播放器：队列移动", mock.includes("moveQueueItem"));
check("播放器：队列移除", mock.includes("removeQueueItem"));
check("播放器：清空队列", mock.includes("clearQueue"));
check("播放器：解析中不用假时钟", mock.includes("pendingTrack.source"));
check("播放器：本地优先于联网", mock.includes("cache.tryOpen(tr)"));

check("下载层：入库目录", cache.includes('LIB_DIR = "library/media"'));
check("下载层：独立索引", cache.includes("xplayer.library.media.index"));
check("下载层：入库下载 API", cache.includes("storePinned") && cache.includes("removePinned"));
check("下载层：文件名防撞", cache.includes("hashStr(track.sourceId)"));
check("缓存层：本地文件优先", cache.includes("peekPinned(track) || peek(track)"));
check("适配层：平台标记", sources.includes("platform: raw.platform"));
check("适配层：解析码率/体积", sources.includes("bitrate: Number(r.bitrate)") && sources.includes("size: Number(r.size)"));
check("适配层：详情分页透传", sources.includes("hasMore: !!res.hasMore"));
check("适配层：能力/方法探测", sources.includes("function supports(method)") && sources.includes("function capSources"));

check("iTunes：专辑搜索", itunes.includes('"album"'));
check("iTunes：艺术家搜索", itunes.includes('"musicArtist"'));
check("iTunes：专辑详情", itunes.includes("async getAlbum"));
check("iTunes：艺术家详情", itunes.includes("async getArtist"));
check("Subsonic：曲目带专辑/艺术家 id", subsonic.includes("albumId:") && subsonic.includes("artistId:"));

console.log(failures === 0 ? "\nUI 闭环钩子检查通过 ✅\n" : "\n有 " + failures + " 项缺失 ❌\n");
process.exit(failures === 0 ? 0 : 1);
