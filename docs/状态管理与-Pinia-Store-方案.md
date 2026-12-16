# 状态管理与 Pinia Store 方案

> 状态：**v6·Phase 1/2/3（songs）已落地**（剩 #13 lyric 与 Phase 4-5 视图迁移） ｜ 快照提交：`ed01f1b`（行号以工作区为准；漂移用 `node tools/check-store-coverage.js --fix-anchors` 修） ｜ 关联：[单页化与多窗口同步方案](单页化与多窗口同步方案.md)、[插件系统设计方案](插件系统设计方案.md)、[AGENTS.md](../AGENTS.md) §1/§2
>
> 一句话：**不引构建、不动发布链路**，把当前散落在 10 个模块里的状态收成「1 层数据 + 12 个 Pinia store + 1 层实时通道」，并让「文档即契约」可以被脚本验证。

---

## 0. TL;DR（给评审的十行）

1. 现状不是"没有状态管理"，而是 **10 份状态、7 条通知、1 次伪造导航**（[library.js:522-526](../web/js/library.js#L522-L526) 用假 `hashchange` 逼整页重渲染）。
2. 根因三条：写路径不广播、刷新只有"局部 tick / 整页重挂"两档、同一真值多份副本。
3. 方案选 **无构建 Vue 3 + Pinia**（vendored，Classic `<script>`），已实测：无需 importmap、组件外可用 `useStore()`、`$subscribe` 可给旧代码用。
4. 引入顺序：**先把状态全部收进 Pinia（Phase 1a/1b/2，全程不动视图），再逐个视图换 Vue（Phase 3-5）**。
5. 状态分层五层：**L0 引擎运行时 / L1 数据层 / L2 Pinia Store / L3 实时通道 / L4 视图局部**。
6. 判定不是"全部塞 store"：**大数据不搬、20Hz 不搬、函数对象不搬、凭据不搬**（附录 D/E 给了逐条理由）。
7. 曲库 8000 首上限**必须用 `shallowRef` + 版本号**，否则深代理会让列表滚动掉帧。
8. 持久化收口为 1 个偏好键 + 分域键，并给旧键双读迁移表（附录 B，共 25 个键）。
9. 覆盖完整性不靠人眼：`tools/check-store-coverage.js` 把「文档必须覆盖源码里每个状态标识」变成红灯断言（§8）。
10. Phase 1a **已落地**：`?store=off` 一键回退；`test/store-smoke.html` 10 项自检全绿（含原 bug 回归）。

---

## 1. 问题陈述

### 1.1 现状盘点（代码事实）

| 域 | 持有者 | 持久化 | 变更时通知 |
|---|---|---|---|
| 曲库/歌单/入库 | [library.js:41](../web/js/library.js#L41) `lib` + `savedTracks`/`playlists` | `xplayer.library.*` | 仅扫描/清空时（[L509-527](../web/js/library.js#L509-L527)）；**歌单与入库增删静默** |
| 播放 | [mock.js:667](../web/js/mock.js#L667) `state` | `xplayer.playback.v1` | ✅ `player.on("state"/"track"/"error")` |
| 数据仓库 | [mock.js:514](../web/js/mock.js#L514) `repo` | 无 | 无（被 library.js 逐方法覆盖） |
| 音源注册表 | [sources.js:18](../web/js/sources.js#L18) `entries` | 插件自持 | 无 |
| 插件 | [plugins.js:25](../web/js/plugins.js#L25) `entries` | `xplayer.plugins.*` | ✅ `xplayer:plugins` |
| 缓存/下载文件 | [cache.js:18-22](../web/js/cache.js#L18-L22) | `xplayer.cache.index` 等 | ✅ `xplayer:cache` |
| 偏好 | [prefs.js:25](../web/js/prefs.js#L25)（仅 theme/skin） | `xplayer.prefs` | ✅ `onChange` + BroadcastChannel |
| 宿主/PWA | [host.js:32](../web/js/host.js#L32)、[pwa.js:14](../web/js/pwa.js#L14) | 无 | ✅ `xplayer:host` / `xplayer:pwa` |
| 界面态 | [app.js:280](../web/js/app.js#L280) `app` + `dlState` + 视图闭包 | 4 个散键 | **无，靠调用点手写重绘** |
| 迷你视图 | [mini.js:41](../web/js/mini.js#L41) `prefs` + 闭包 `view` | `xplayer.mini.prefs` | 部分（订阅 player/prefs） |

通知通道共 7 种写法：6 个 `CustomEvent`、`player.on`、`prefs.onChange`、2 个 `BroadcastChannel`，外加一次**伪造导航**。

### 1.2 已实测的故障（不是推测）

- 歌单详情页 → 行菜单 →「添加到歌单」→ 选**当前歌单**：侧栏徽标 1→2，详情页仍显示「1 首歌曲」，且同一首被重复 `push`（[library.js:731-738](../web/js/library.js#L731-L738) 无去重）。
- 搜索页收藏一首 → 整页重挂，本地列表 `resetScroll: true` 滚回顶部（[app.js:3254](../web/js/app.js#L3254)）。
- 下载管理页每 400ms 整页重挂（[app.js:2058-2070](../web/js/app.js#L2058-L2070) + [L2337](../web/js/app.js#L2337)），滚动与焦点被重建。
- 音源插件启停只刷设置页卡片（[app.js:4580-4586](../web/js/app.js#L4580-L4586)），搜索页「在线」区块保持旧快照。

### 1.3 根因归纳

1. **写路径不广播**：`saveTrack`/`removeSavedTrack`/`createPlaylist`/`addTrackToPlaylist`/`renamePlaylist`/`deletePlaylist`/`reorderPlaylist` 全部只有落盘（[library.js:704-765](../web/js/library.js#L704-L765)、[L832-842](../web/js/library.js#L832-L842)），刷新责任下放给每个调用点，于是长出 [refreshAfterLibraryChange()](../web/js/app.js#L2537-L2552) 的 route 白名单（`now`/`settings`/`downloads`/`welcome` 直接跳过）。
2. **粒度只有两档**：局部 tick（播放条）或整页 `innerHTML`（[app.js:1006](../web/js/app.js#L1006)），缺"只重绘某一区域"的中间层。
3. **同一真值多副本**：`theme`（`XPlayerPrefs` vs [app.js:299](../web/js/app.js#L299) 死字段）、`density`（[app.js:283](../web/js/app.js#L283) vs `app.preferences.density`）、mini 的 `view` 是 player 状态的 1:1 副本（[mini.js:253-284](../web/js/mini.js#L253-L284)）。

---

## 2. 目标与非目标

### 2.1 目标（可验收）

| 编号 | 目标 | 验收方式 |
|---|---|---|
| G1 | 任一领域状态的**写入口唯一**，且写后自动广播受影响的分片 | 覆盖检查脚本 + 代码评审 |
| G2 | 旧命令式视图**能订阅** store（过渡期必要），且同步刷新语义有明确取舍 | Phase 1a 用 `Vue.watch(version)` + rAF 合并；`store-smoke.html` S4/S7/S10 断言 |
| G3 | 不再依赖伪造 `hashchange` 与 route 白名单 | 两处代码被替换/删除，扫描/清库行为等价 |
| G4 | 高频数据不进入深响应式 | 列表滚动帧率与 profile 证据 |
| G5 | 凭据永不出现在可序列化状态与日志 | 评审 + `diagnostics()` 行为不变 |
| G6 | 覆盖清单可执行验证 | `node tools/check-store-coverage.js` 退出码 0 |

### 2.2 非目标

- 不引入构建步骤（不做 Vite/SFC/TS），不改 `git push → webhook` 发布链路。
- 不重写播放引擎（`<audio>` 仍是唯一引擎、仍由 mock.js 持有）。
- 不动音源合规边界（`web/plugins/`、L1/L2/L3 分层、未授权源默认关）。
- 不在此方案内实现"跨窗口实时播放同步"（已有 BroadcastChannel，只补契约）。
- 不迁移 `overlay.html`（独立文档，按附录 D 的通道契约工作）。

---

## 3. 硬约束与不变量

| 约束 | 来源 | 对方案的压力 |
|---|---|---|
| 无构建、无 npm | [AGENTS.md](../AGENTS.md) §2 | 只能用 vendored 全局构建；Phase 3 起改用**含编译器的完整构建**（157,924 B），模板走 `template: '#id'` |
| 公开仓库、`push` 即发布 | [AGENTS.md](../AGENTS.md) §0/§2 | vendored 文件必须**带版本号**并进 [sw.js](../web/sw.js#L37) 的 `CORE`；禁止运行时 CDN；sha256 + LICENSE + `check-vendor.js`（§6.11） |
| 现有门禁不递归 | [AGENTS.md:59](../AGENTS.md#L59)、[deploy-xiaozhai.ps1:164-169](../tools/deploy-xiaozhai.ps1#L164-L169) | `web/js/store/**` 默认不在语法门内 → Phase 1a 必须把语法门改递归 |
| 文本门禁 | [check-ui-hooks.js](../tools/check-ui-hooks.js#L37-L124) | 迁移期必须"双轨扫描"，不得删断言 |
| 单 `<audio>` / 单文档多视图 | [check-ui-hooks.js:140-150](../tools/check-ui-hooks.js#L140-L150) | 框架只能接管 `#view-host` 子树 |
| 离线可用 | [sw.js](../web/sw.js) | 首装多约 60KB（gzip），之后离线命中 |
| 合规红线：凭据只在壳/本地 | [AGENTS.md](../AGENTS.md) §1 | **Pinia state 会被 devtools 序列化 → 插件 `configValues` 禁止入 store** |
| WebView2（Chromium） | [host.js](../web/js/host.js) | 用 Classic `<script>`，不依赖 importmap 支持 |
| 现有门禁脚本顺序 | [check-ui-hooks.js:138](../tools/check-ui-hooks.js#L138) `RUNTIME_ORDER` | 新增 `vendor/*`、`js/store/*` 要同步更新 |

---

## 4. 分层模型

### 4.1 五层

| 层 | 职责 | 典型内容 | 是否响应式 | 是否可序列化 |
|---|---|---|---|---|
| **L0 引擎运行时** | IO、`<audio>`、定时器、Promise、回调 | `player` 内部、`preload.el`、`tickTimer`、`dlBatches.onDone` | ❌ 否 | ❌ 否 |
| **L1 数据层** | 数据所有权与持久化 | `repo`、`XPlayerLibrary`(lib)、`XPlayerSources` entries、`XPlayerPlugins` entries、`XPlayerCache` 索引、`XPlayerHost`、`lyric` 缓存 | ❌ 非响应式 | 部分 |
| **L2 Pinia Store** | 跨视图共享、低频、需要失效广播 | 12 个 store（§5） | ✅ 响应式 | ✅ 是 |
| **L3 实时通道** | 高频（>10Hz）只读镜像 | `positionMs`、`buffered`、`normGain`、预载状态 | ✅（普通 `ref`，非 Pinia） | 否 |
| **L4 视图局部** | 输入值、展开、滚动、拖拽、选中 | `selectedTrackIds`、`menuState`、`dialogOnClose`、滚动位置 | 局部 | 否 |

### 4.2 判定决策树（新增状态时用）

```
这个状态需要跨视图/跨窗口共享吗？
├─ 否 → L4 视图局部（除非它是高频 → L3）
└─ 是 → 它可序列化吗？
        ├─ 否（函数/元素/回调/Promise） → L0 或 L1，store 只存它的"摘要/版本"
        └─ 是 → 写入频率 > 10Hz 吗？
                ├─ 是 → L3 实时通道（例：positionMs）
                └─ 否 → L2 Pinia Store
```

### 4.3 数据流

```
插件/壳/网络 ──► L1 数据层（唯一写入口 + 持久化）
                    │  action 末尾 bump(version) + emit(slice)
                    ▼
              L2 Pinia Store（12 个，浅/深响应式按 §6.2）
                    │                          ▲
        ┌───────────┴───────────┐              │ $subscribe（旧命令式视图）
        ▼                       ▼              │
   Vue 组件（Phase 3+）    旧命令式视图（Phase 1-2）
        │
        └── 高频读取 ──► L3 实时通道（player.on("state") → ref）
```

---

## 5. Store 清单

### 5.1 总览

| # | Store | 文件 | 域 | Phase | 持久化 |
|---|---|---|---|---|---|
| 1 | `useLibraryStore` | `web/js/store/library.js` | 曲库/歌单/入库/目录 | **1a** | 经 L1 |
| 2 | `usePlayerStore` | `web/js/store/player.js` | 播放（低频） | 1b | 经 L0 |
| 3 | `useLiveProgress` | `web/js/store/live.js` | 进度/增益/预载（L3） | 1b | ❌ |
| 4 | `usePreferencesStore` | `web/js/store/preferences.js` | 主题/密度/歌词窗/下载偏好 | 2 | `xplayer.prefs` v2 |
| 5 | `useDownloadsStore` | `web/js/store/downloads.js` | 下载队列 | 2 | `xplayer.downloads.v1` |
| 6 | `useToastStore` | `web/js/store/toast.js` | 提示栈 | 1b | ❌ |
| 7 | `useUiStore` | `web/js/store/ui.js` | 路由/排序/搜索词/抽屉 | 1b | 部分 |
| 8 | `useSourcesStore` | `web/js/store/sources.js` | 音源+插件摘要 | 2 | 经 L1 |
| 9 | `useOnlineStore` | `web/js/store/online.js` | 在线搜索结果缓存 | 2 | ❌ |
| 10 | `useCacheStore` | `web/js/store/cache.js` | 缓存统计 | 2 | 经 L1 |
| 11 | `useHostStore` | `web/js/store/host.js` | 宿主能力 | 2 | ❌ |
| 12 | `usePwaStore` | `web/js/store/pwa.js` | SW/安装/更新 | 2 | 经 L1 |
| 13 | `useLyricStore` | `web/js/store/lyric.js` | 当前曲目歌词 | 5 | 经 L1 |

> 表里共 **13 个状态入口 = 12 个 Pinia store + 1 个实时通道**（#3 不是 Pinia，见 §5.4）。Phase 1a 只落 #1，Phase 1b 落 #2/#3/#6/#7；其余在对应 store/视图迁移时同步，避免"建了没人用"的悬空 store。

### 5.2 `useLibraryStore`（Phase 1a，最重要）

| state 字段 | 类型 | 来源 | 响应式策略 | 备注 |
|---|---|---|---|---|
| `version` | number | 自增 | 深 | **所有 getter 必须先读它**（§6.1） |
| `mode` | `"none"\|"shell"\|"file"\|"demo"` | `lib.mode` | 深 | |
| `active` / `pending` / `scanning` | boolean | `lib.*` | 深 | `pending` 驱动"正在载入曲库…"空态 |
| `rootName` / `displayPath` / `grantId` / `builtAt` | string/number | `lib.*` | 深 | |
| `tracks` | `shallowRef<Track[]>` | `lib.tracks + savedTracks` | **浅** | 8000 首上限，元素 `markRaw` |
| `albums` / `artists` | `shallowRef<T[]>` | `lib.albums/artists` | **浅** | 同上 |
| `savedTracks` | `shallowRef<Track[]>` | `savedTracks` | **浅** | |
| `playlists` | `ref<Playlist[]>` | `playlists` | 深 | 小数组，歌单卡片要逐字段响应 |
| `extraCount` | number | `extraById` 的键数 | 深 | 会话挂载曲目数，仅供诊断 |

- getters（**无参数**）：`counts`、`libraryPending`、`hasActive`、`directories`（由 L1 的 `dirEntry()` 派生，设置页用）、`trackCount`/`savedCount`。
- **带参数的一律做成 action**（computed 不能带参）：`isSaved(id)`、`getTrack(id)`、`getPlaylist(id)`、`search(q)`、`getAlbum(id)`、`getAlbumTracks(id)`、`getArtist(id)`、`getArtistTracks(id)`、`getArtistAlbums(id)`、`getDirectories()`、`getLyric(id)`、`savedTracks()`（读接口清单见 M13 的评审记录，源码在 [library.js:590-692](../web/js/library.js#L590-L692)）。
- actions：`bootstrap/choose/pick/loadFiles/restore/loadDemo/clear/rescan`、`saveTrack/removeSavedTrack/markSavedOffline/addTracks`、`createPlaylist/renamePlaylist/deletePlaylist/addTrackToPlaylist/removeTrackFromPlaylist/insertTrackInPlaylist/reorderPlaylist`、`addDirectory/recheckDirectory/removeDirectory`（真库模式下是"重扫/清库"语义，见 [library.js:641-659](../web/js/library.js#L641-L659)）。
- **写漏斗（Phase 1a 的核心决定）**：`XPlayerLibrary` 是 `Object.freeze` 的外部壳（[library.js:890](../web/js/library.js#L890)），store **无法**在外面包一层拦截 `L.saveTrack`。所以只有两条路：
  - **A（推荐，1a 采用）**：在 L1 的写方法末尾加一个变更钩子 —— `library.js` 内部 `touch(domain)` → 调用已注册的 `onChange(domain)`；store 在 `bootstrap` 时注册自己。改动集中在 L1（约 10 个方法各 1 行），**不动 29 处写调用点**。
  - B：把 app.js 里全部写调用点改成 store action（约 29 处，风险高，留到 Phase 3 视图迁移时顺带做）。
- 写后必须**替换引用**：`tracks.value = repo.getTracks()`（不能只 `version++`；只 bump 不换引用时 `computed` 重算结果 `===` 旧值，Vue 的 `hasChanged` 为 false，UI 不会更新）。`rebuildIndexes` 本身是重赋数组（[library.js:115-122](../web/js/library.js#L115-L122)），与这条一致。
- **不变量**：`lib.byId`、`lib.albumById`、`lib.artistById` 三张索引**不进 store**（非响应式 Map，进 store 会被深代理且无收益）。
- **去重修复**：`addTrackToPlaylist` 在 L1 加去重并返回 `"added"|"exists"|"error"`，菜单对当前歌单置灰。

**Phase 1a 落地说明（实现与本文档的差异，以代码为准）**：

| 项 | 文档原计划 | 实际实现 | 原因 |
|---|---|---|---|
| 视图桥位置 | 改 `app.js` 加订阅 | **新增 `web/js/store/bridge.js`**，通过已公开的 `XPlayerApp.go()` 触发同路由重渲染 | 落地时 `app.js` 正被并发开发（v0.4 本地扩展），避免撞车；Phase 3 视图迁移时再换成组件内订阅 |
| 订阅方式 | `store.$subscribe(...)` | **`Vue.watch(() => store.version)`** + rAF 合并 | `$subscribe` 默认 `deep:true`（每 tick 遍历 tracks），`deep:false` 又只在对象引用变化时触发——两种都不对（评审核实） |
| store 关闭兜底 | 未定义 | `?store=off` → `library.js` 退回旧的伪造 hashchange | 保证回退后扫描/清库仍能刷新 |
| 去重返回值 | `"added"|"exists"|"error"` | 保持 `true|false`（true=新增，false=已存在/失败） | 不改调用方对 truthy 的既有假设；重复项由 L1 拒绝 |

### 5.3 `usePlayerStore`（Phase 1b ✅ 已落地）

> 实现：`web/js/store/player.js`。**差分落地**：每次 `player.on("state")` 只比较字段，没变化就一次都不写——播放中每 50ms 的 tick 只改 `positionMs`，本 store 零写入（`store-smoke` S12 断言 `player.version` 不动）。
> 队列用 `length|首|尾` 签名比较后整体替换（引擎每次 `getState()` 都返回浅拷贝，直接赋值会让队列每 tick 重建）。

| state 字段 | 来源 | 备注 |
|---|---|---|
| `version` | 自增 | 与 library 同模式 |
| `trackId` / `status` / `durationMs` | `state.*` | 低频 |
| `volume` / `repeat` / `shuffle` | `state.*` | 低频 |
| `queue` / `queueIndex` | `state.*` | 队列变化才 bump |
| **`positionMs`（不在此）** | → `useLiveProgress` | 20Hz，见 §6.6 |

- getters：`currentTrack`（经 library store）、`queueTracks`、`isPlaying`、`hasTrack`、`normalizeInfo`/`preloadInfo`（设置页诊断，读引擎的 `getNormalizeInfo`/`getPreloadInfo`）。
- actions：`play` / `pause` / `toggle`（即引擎的 `togglePlay`） / `next` / `prev` / `seek` / `seekRelative` / `playTrack` / `selectTrack` / `setVolume` / `toggleMute` / `cycleRepeat` / `toggleShuffle` / `appendQueue` / `playNextInQueue` / `moveQueueItem` / `removeQueueItem` / `clearQueue` / `clearPlayback` / `setNormalize` / `setPreload`。
- **`setLyricProvider` 不是 store action**：它注入的是函数（L0 行为），由 app.js 初始化时注册，store 只负责在曲目变化时通知。
- 事件桥（§6.5）：`player.on("state")` 做**差分 patch**，只写变化的键。
- 持久化**不由 store 做**：`xplayer.playback.v1` 仍由引擎单写（避免双写者）。

### 5.4 `useLiveProgress`（Phase 1b ✅ 已落地，**不是 Pinia**）

> 实现：`web/js/store/live.js`。只有一个 `snapshot`（`{positionMs,durationMs,status}`）+ `init/reset`；
> 引擎每 tick 写**同一个对象**（原子快照），boot 时 `init()` 对齐首帧。
> `store-smoke` S12 断言：`seek()` 后 `live.snapshot.positionMs` 立即跟随，且 `player.version` 不变。
> 注意：文档早期版本提到的 `bufferedMs` **源码里不存在**（reviewer S1 指出），已从设计里删掉，不凭空造字段。

| 字段 | 更新频率 | 消费者 |
|---|---|---|
| `snapshot`（`{ positionMs, durationMs, status }` **一次写**） | 20Hz（50ms tick） | 播放条、now 视图、桌面歌词预览 |
| `normGain` | 换曲/测量完成 | 设置页诊断 |
| `preloadState` | 换曲 | 设置页诊断 |

- **原子快照**：引擎一次 `notifyState()` 只产出**一份** `state`（[mock.js:1490-1498](../web/js/mock.js#L1490-L1498)）。若把 `status` 写进 player store、`positionMs` 写进 live，就是两次响应式提交；now 视图同时读 status+duration+position（[app.js:5685-5698](../web/js/app.js#L5685-L5698)）会读到"新 duration + 旧 position"，或一 tick 渲染两次。所以 **position/duration/status 三者必须写进同一个 `snapshot` ref**，player store 只存低频的 `trackId/volume/repeat/shuffle/queue/queueIndex`。
- **boot 初始化**：`restorePlayback` 恢复后只推一帧（[mock.js:760](../web/js/mock.js#L760)），live 必须在启动时 `live.init(player.getState())`，否则首次渲染播放条是 0。
- **不是"不持久化"**：`positionMs` 就在 `xplayer.playback.v1` 里（引擎每 0.8s 写，[mock.js:696-722](../web/js/mock.js#L696-L722)），准确说法是"**不由 store 持久化**"。
- **消费方就绪再建**：Phase 1b 若播放条仍走旧 `player.on("state")`，则先不建 live.js（避免"建了没人用"）；等播放条/now 改用 store 时同期引入。
- 渲染侧自行节流（播放条 50ms、歌词 100ms）。
- 理由：Pinia 的 `$subscribe` 是深监听，20Hz 写会被放大（`shallowRef` 只省代理，不省 watch 遍历）。

### 5.5 `usePreferencesStore`（Phase 2 ✅ 已落地）

> 实现：`web/js/prefs.js` 升级为 **v2**（`schema:2`，一个键装全部界面偏好），store 是镜像 + 命令入口。
> - 迁移：v1/旧散键 → v2 **一次性合并**；`persist()` 同时**双写旧键**（overlayFontSize/overlayStyle/
>   downloadPlaylist/searchSort/main.size/mini.prefs），保证 overlay.html、mini.js、app.js 这些
>   还没改的读取方看到同一份值（Phase 3-5 逐个切读 v2 后再停双写）。
> - `configure(patch)` 是唯一写入口：合并 → sanitize（枚举/范围白名单）→ 落盘 → 应用 DOM → notify → 广播。
> - URL `?theme=`/`?skin=` 覆盖现在**不会**被别的偏好提交顺带写进存储（T10 已修）。
> - 顺带修掉两个历史 bug：`density` 与 `desktopLyric` 之前不落盘，现在重启保留。

| state 字段 | 现值来源 | 现状问题 |
|---|---|---|
| `theme` / `skin` | [prefs.js](../web/js/prefs.js) | 已有单源 ✅ |
| `density` | `app.density` + `app.preferences.density` | **双份且两份都在被读**（[app.js:1057](../web/js/app.js#L1057) 行高 / [4235](../web/js/app.js#L4235) 下拉），都不落盘（T12） |
| `desktopLyric` | `app.preferences.desktopLyric` | **不落盘**，重启回默认 |
| `overlayFontSize` / `overlayStyle` | `xplayer.overlayFontSize` / `xplayer.overlayStyle` | 散键，overlay.html 直读 |
| `downloadPlaylist` | `xplayer.download.autoPlaylist.v1` | 散键 |
| `searchSort` | `xplayer.searchSort` | 散键 |
| `preloadNext` / `normalize` | 引擎 `xplayer.audio.*` | **引擎是真源**，store 只做镜像 |
| `miniMode` / `miniPin` / `miniViz` | `xplayer.mini.prefs` | mini.js 自持，Phase 5 并入 |
| `mainSize` | `xplayer.main.size` | 窗口几何，app.js 与 mini.js 双读 |

- **所有权（关键，否则会丢用户数据）**：`prefs.js` 仍是**唯一持久化 + DOM 应用者**（它在 `<head>` 里最先加载，[index.html:40](../web/index.html#L40)）。Pinia 的 prefs store 是**镜像 + 命令入口**：action 不自己写盘，而是调 `XPlayerPrefs.configure(patch)`（内部 `sanitize → persist → apply → notify → broadcast`，见 [prefs.js](../web/js/prefs.js)）。原因：v2 的 `sanitize` 只认白名单字段，若 store 自己整份写 `xplayer.prefs`，会绕过白名单并在下次提交时把非法/缺失字段写成默认值。
- actions：`setTheme/setSkin/setDensity/setDesktopLyric/setOverlayFontSize/setOverlayStyle/setDownloadPlaylist/setSearchSort`，全部转调 `XPlayerPrefs.configure`。
- **Phase 2 实际范围（已落地）**：`xplayer.overlayFontSize` / `overlayStyle` / `main.size` / `mini.prefs` 已**纳管进 v2**，`persist()` 同时双写旧键；`overlay.html` 与 `mini.js` 仍读旧键（Phase 4-5 改成读 v2 之后再停双写）。这样既只有一个写入口，又不会让还没改的读取方看到第二份值。
- **写入者清单**：`overlayFontSize`/`overlayStyle` → app.js 设置滑杆（[app.js](../web/js/app.js) 的 `writePrefs`）+ overlay.html 自写（[428-429](../web/overlay.html#L428-L429)，由 prefs.js 双写保持一致）；`lastMode` → app.js/mini.js/index.html 三处写（引导期键，不进 v2）。
- `lastMode` / `startupMode` **不进 store**：它们在 [index.html:27-31](../web/index.html#L27-L31) 的内联脚本里被 `prefs.js` 加载之前读取，属"引导期状态"。

### 5.6 `useDownloadsStore`（Phase 2 ✅ 已落地）

> 实现：`web/js/store/downloads.js`。队列本体与执行仍在 app.js（搬走等于重写 300 行）；
> app.js 在 `dlSave()`/`dlLoad()` 后 `dlPublish()` 推送**稳定字段**快照，boot 时通过
> `bindActions()` 把 enqueue/cancel/retry/remove/deleteFile/togglePause/export 注入 store，
> 避免 store → app.js 的反向 import。`progress` 仍不进 store（§6.6）。

| state 字段 | 持久化 | 备注 |
|---|---|---|
| `version` | — | 自增 |
| `items` | `xplayer.downloads.v1`（≤300 条） | item 实际字段：`id/track/batch/label/status/error/size/at/retries/cancel/updatedAt`（[app.js:2099-2102](../web/js/app.js#L2099-L2102)） |
| `paused` | `xplayer.downloads.paused.v1` | |
| `running` / `seq` | ❌ 会话态 | `running` 是单通道下载锁 |
| `progress` | ❌**高频** | `{bytes,total,pct,speed}`：现状写在 `item.progress` 且**随 `dlSave` 整份落盘**（[app.js:2047](../web/js/app.js#L2047)、[2146](../web/js/app.js#L2146)）；迁移后放 L3，持久化前剥掉 |
| `batches` | ❌ | `batch → {remaining,done,fail,onDone,label}` 含回调 → 模块级 `markRaw` Map，不持久化、不进 store |

- actions：`enqueue/start/settle/cancel/retry`（含 `retryFailed`）/`remove/clearDone/togglePause/export/deleteFile`（`deleteFile` 同时动 library+cache，[app.js:2317](../web/js/app.js#L2317)）。
- 单写者：`dlState` 的所有写操作都收敛到 store action，`app.js` 不再直接改 `dlState`（现状 `dlState.` 引用 34 处）。
- 副作用：`deleteFile` / `addToDownloadPlaylist` 会跨域写 library —— 这类 action 一律"先调 L1，再各自 touch 域"，不要在一个 store 里直接改另一个 store 的 state。

### 5.7 `useToastStore`（Phase 2 ✅ 已落地，状态进 store、DOM 仍由 app.js 渲染）

> 实现：`web/js/store/toast.js`。`toast()` 把条目 push 进 store（DOM 渲染逻辑不变，仍是唯一渲染方），
> `onAction` 回调放进模块级 `handlers`（markRaw，不进可序列化 state），弹层消失时 `dismiss(id)` 同步移除。

> 偏离说明：本轮原计划做 toast store，实际**延后**。原因：toast 有 `actionLabel`/`onAction` 回调与两套实现（主界面 + mini），且处在高频错误路径上；在没有视图组件化的前提下，"状态进 store + DOM 仍由 app.js 渲染"会引入两处真值。等 Phase 2 与 settings 一起改。

- state：`stack: [{ id, message, type, actionLabel, duration }]`。
- **`onAction` 回调不能进 state**（不可序列化，且会被快照/日志带出闭包）：用 `id → Map<id, fn>` 的模块级 `markRaw` 表存放，与 `dlBatches` 同思路。
- 现状有两套 toast（[app.js:56-77](../web/js/app.js#L56-L77) 与 [mini.js:241-248](../web/js/mini.js#L241-L248)）：Phase 1b 只收主界面这一套，mini 的留到 Phase 5。
- 迁移动机：toast 是唯一"任何 store 都可能触发"的 UI 反馈，放 store 可避免 store → app.js 的反向依赖。

### 5.8 `useUiStore`（Phase 1b ✅ 已落地）

> 实现：`web/js/store/ui.js`。本轮落 `viewMode`（`app.setView()` 里一行钩子写入，DOM 只做投影）、`sidebarCollapsed`、`queueOpen`、`miniOverlayOpen`；
> `sorting`/`searchQuery` 与 `route` 仍留在 `app.js`（半搬会产生两份真值，等对应视图迁移时一次搬完）。
> 故意**不搬**：`route` / `navHistory` / `navPointer`（Phase 1 不动路由）、`menuState` / `dialogOnClose` / `selectedTrackIds`（视图局部）。

| 字段 | 说明 | Phase 3 去向 |
|---|---|---|
| `viewMode` | `"main" \| "mini"`；现在只活在 `html[data-view]` 上，却被 app/mini 跨模块读（[app.js:4901](../web/js/app.js#L4901)、[mini.js:51](../web/js/mini.js#L51)） | 保留为唯一真值 |
| `sorting` | `{key, dir}`，歌曲列表排序 | 保留 |
| `searchQuery` | 顶部搜索框同步值 | 保留 |
| `sidebarCollapsed` | 侧栏折叠（当前只活在 `#sidebar.is-collapsed` 上，不持久） | 保留（可顺手持久化） |
| `queueOpen` / `miniOverlayOpen` | 抽屉/预览开关 | 保留 |

- **`route` / `navHistory` / `navPointer` 本轮不迁**：`app.route` 被 34 处引用（[app.js:774-807](../web/js/app.js#L774-L807)、[5651-5668](../web/js/app.js#L5651-L5668)），Phase 1-2 不动视图，迁了只会产生两份真值。等 Phase 3 交给 vue-router 时一次性替换。
- **不迁**：`menuState`、`dialogOnClose`、`toastStack` 的 DOM 节点引用（瞬时 UI，Phase 3 组件化时自然消失）；`selectedTrackIds`/`anchorIndex`（视图局部）。

### 5.9 `useSourcesStore`（Phase 2 ✅ 已落地）

- state：`version`、`sources: SourceSummary[]`、`plugins: PluginSummary[]`、`available`、`browseCaps`、`hasDownload`、`defined`（音源注册表摘要）。
- `SourceSummary` = `sources.list()` 投影：`id/name/icon/capabilities/hosts/ready`（[sources.js:162](../web/js/sources.js#L162)）。
- `PluginSummary` = `plugins.list()` 投影**剔除 `configValues`**（含密码，见 §6.7；[plugins.js:476-504](../web/js/plugins.js#L476-L504)）。
- 注册表本体（含 `spec`/`adapter` 函数）留 L1，store 只持 `markRaw` 引用做诊断。
- actions（覆盖两个模块的**写入口**）：
  - 插件：`init/rescan/test/confirm/enable/disable/remove/configure`（`configure` 是现在的保存入口，**不是** `setConfig`；[plugins.js:617](../web/js/plugins.js#L617)），`diagnostics`（只读，返回脱敏快照）、`onChange`（订阅，Phase 2 后转 store）。
  - 音源：`define`/`remove` 由插件加载期内部调用，store 只 `refresh`，**不允许**在 store 里直接 `define`。
- 设置页回填仍走"单插件配置拉取"（`plugins.configOf(id)`），**不经 store**：否则凭据会进 state。

### 5.10 `useOnlineStore`（Phase 2 ✅ 已落地）

- state：`lastQuery`、`lastResult: shallowRef<Result|null>`、`expand: ref<Record<string,boolean>>`、`tab`、
  `browseCache: shallowRef<Record<string,{q,list}>>`（Phase 4 起：各 tab 的关键词+结果，含「在线 → 歌单」）。
- 来源：[app.js:2595-2598](../web/js/app.js#L2595-L2598) 的 `app.online`。
- `lastResult` / `browseCache` 可能含大量曲目 → **必须 `shallowRef`**。
- **Phase 4 归属**：`tab` 与 `browseCache` 以 store 为主，`app.online` 保留镜像给 `?store=off` 兜底
  （`onlineTabState / setOnlineTabState / onlineKeywordState / setOnlineKeywordState`）。
- `app.online` 仍在本地、不进 store 的两个字段：`group`（当前展开的派生专辑/艺术家组，重渲染后回到这一组）、
  `inflight`（按 `kind|id` 共享首屏 `getPlaylist` 请求，防库变更重渲染打两次源）。

### 5.11 `useCacheStore` / `useHostStore` / `usePwaStore`（Phase 2 ✅ 已落地，三个）

- `useCacheStore`：`available`、`stats{count,bytes,maxBytes}`、`pinnedStats`；**索引本体留 L1**。写 action 覆盖 cache 的 7 个写 API：`store/storePinned/removePinned/forget/forgetPinned/clear/enforceLimit`（[cache.js:345-360](../web/js/cache.js#L345-L360)）。
- `useHostStore`：`kind/shellVersion/bridgeVersion/caps/granted/info/error/chrome` 的只读投影；**`picker`（浏览器降级目录句柄）留 L1 且不进 store**（[host.js:41](../web/js/host.js#L41)）；`host.ready` Promise 留 L1。
- `usePwaStore`：`swSupported/registered/standalone/canInstall/updateReady/buildId` + 会话判据 `countdownId`/`hadController`/`reloading`（[pwa.js:226](../web/js/pwa.js#L226)、[286-287](../web/js/pwa.js#L286-L287)）；`installPrompt`、banner 元素、`idleReload` 留 L1。

### 5.12 `useLyricStore`（Phase 5）

- state：`version`、`currentTrackId`、`lines: shallowRef<Line[]>`、`synced`、`offsetMs`。
- actions：`loadFor(track)`、`clear()`、**`forget(trackId)`**（清 `lyric.miss` 负缓存，让人工重试能生效 —— 对 [lyric.js:133](../web/js/lyric.js#L133) 的 `forget`）。
- 缓存（`cache`/`inflight`/`miss`，[lyric.js:12-14](../web/js/lyric.js#L12-L14)）留 L1，store 只持"当前曲目"这一份视图数据。

---

## 6. 关键机制（这部分最容易做错）

### 6.1 版本号依赖模式（可运行版）

数据层（L1）是非响应式的：`repo.getTracks()` 返回普通数组（而且每次新建，[library.js:581](../web/js/library.js#L581)）。直接读它，Vue 永远不知道何时失效。

**正确写法（setup store + Classic 全局，文档里唯一认可的形态）**：

```js
var useLibraryStore = Pinia.defineStore("library", function () {
  var version = Vue.ref(0);
  var tracks = Vue.shallowRef([]);        // 元素来自 L1，markRaw

  function refresh() {                    // 唯一写后同步点
    tracks.value = repo.getTracks();      // 必须换引用
    version.value += 1;
  }
  var count = Vue.computed(function () {  // computed 里先读 version 建立依赖
    version.value;
    return tracks.value.length;
  });
  return { version: version, tracks: tracks, count: count, refresh: refresh };
});
```

**三种必踩的失败写法**（评审确认过）：
1. 不读 `version`：computed 只算一次，永不过期。
2. 读了 `version` 但**返回同一引用**：computed 重算结果 `===` 旧值，`hasChanged` 为 false，**UI 不更新**（`$subscribe` 却会响，容易误判成"已修好"）。
3. 参数化 getter：`getters: { isSaved: (s) => (id) => … }` 在 options API 里不合法（Pinia getter 无参）。`isSaved/getTrack/getPlaylist/search` 这类一律做成 **action**（或返回函数的 getter，但那等于放弃缓存）。

**订阅生命周期**：`$subscribe` 返回 `stop()`，必须存起来并在视图销毁/重新 init 时调用（mini 视图重复 `init()` 会叠订阅，[app.js:4895-4921](../web/js/app.js#L4895-L4921)）。默认 `flush:"pre"` 是**微任务**，`saveTrack()` 返回后立刻读 DOM 仍是旧值；若历史代码依赖同步刷新，用 `flush:"sync"` + 自己 rAF 合并，否则所有断言要改成 `await nextTick()`。

### 6.2 大数据策略

| 数据 | 规模 | 策略 |
|---|---|---|
| 曲目数组 | demo 4 首；壳上限 8000（[library.js:38](../web/js/library.js#L38)） | `shallowRef` + 元素 `markRaw`；整体替换而非逐项改 |
| 专辑/艺术家 | 与曲目同阶 | 同上 |
| 歌单 | 通常 <100 | 普通 `ref`（深响应式） |
| 在线搜索结果 | 200 × 源数 | `shallowRef` |
| 缓存/插件索引 | 小 | 留 L1，store 只存统计 |

**浅响应式的代价（必须知道）**：引擎会**就地改写曲目对象**——播放时把 `audio.duration` 回写进 `track.durationMs`（[mock.js:1092](../web/js/mock.js#L1092)），预载时把解析地址写进 `track.src`（[mock.js:1261](../web/js/mock.js#L1261)）。`shallowRef` 不感知对象内部变化，所以这些字段不会触发重渲染。
处理方式（二选一，Phase 1a 采用 a）：
- **a）store 不镜像这些字段**：`durationMs` 由 `usePlayerStore` 提供（播放中才准），曲目行显示用 `track.durationMs || player.durationMs`；`track.src` 纯引擎内部，不进任何视图。
- **b）引擎写完后用 `markRaw` 替换该条对象**并 `version++`（改动面更大，Phase 4 再评估）。

### 6.3 变更契约（替代 6 个 CustomEvent）

- 新增单一事件：`xplayer:change`，`detail = { slices: string[], revision }`。
- **每个分片只能有一个 emitter**：同一 slice 不允许"旧事件 + 新总线"双发，否则一次操作渲染两次。
- **累积而非覆盖**：同一微任务内的多次写必须把 slice 收进 `Set`，`queueMicrotask` 后一次派发（只发"最后一次 slice"会丢通知）。
**Phase 1a 落地后的实现约定**（替代上面"兼容期"第 4 条的做法）：
- 订阅一律用 `Vue.watch(() => store.version)`，**不要**用 `store.$subscribe`：默认 `deep:true` 会在每次 tick 深遍历 tracks（8000 首），`deep:false` 又只在对象引用变化时触发（不响应 `version` 自增）。
- 视图重绘用 `requestAnimationFrame` 合并：一次操作里 L1 可能连发多个 domain，但一帧最多重绘一次（防"一次操作多次整页重挂"）。

- **兼容期必须二选一**：旧监听者（[app.js:4580-4584](../web/js/app.js#L4580-L4584)、[5922](../web/js/app.js#L5922)、[5957](../web/js/app.js#L5957)）要么改成转发到 store，要么保留到删除阶段；**不能两边都订阅**。
- 现状还有 13 处同步调用 `refreshAfterLibraryChange()` / `renderSidebar()`（例：[app.js:2534](../web/js/app.js#L2534)、[2576](../web/js/app.js#L2576)），它们会与 store 的微任务通知叠加成"同步整页重挂 + 微任务再挂一次"。Phase 1a 的做法：保留同步调用但**让 store 桥只做 no-op 防抖**（同一帧内已渲染则跳过），Phase 3 再删调用点。

### 6.4 跨窗口契约（现网，本轮**不**新增）

| topic/通道 | 方向 | payload | owner |
|---|---|---|---|
| `xplayer-sync` / `prefs` | 双向 | `{theme, skin}` | prefs.js（Phase 2 后 store 代理） |
| `xplayer.sync`（壳 ev.publish） | 主窗→歌词窗 | 轻量 tick：`{type:"player-state", state:{status,positionMs,durationMs}, trackId}`；换歌/歌词/`request-sync` 时追加 `track` + `lyric`（UTF-8 ≤56KB） | mock.js `broadcastState` |
| `player-state`（BroadcastChannel） | 同上 | 同上 | 同上 |
| `overlay-cmd` | 歌词窗→主窗 | `toggle/next/prev/close/request-sync` | [mock.js:1858-1872](../web/js/mock.js#L1858-L1872) |
| `SKIP_WAITING` | page→SW | 无 | [pwa.js:160](../web/js/pwa.js#L160) → [sw.js:97-101](../web/sw.js#L97-L101) |
| MediaSession 镜像 | 主窗→系统 | `metadata` + `playbackState` + `setPositionState`（1s 节流） | [app.js:5716-5767](../web/js/app.js#L5716-L5767) |
| build-id | 页面→诊断 | `<meta name="build-id">` + `pwa.buildId` | [index.html:6](../web/index.html#L6)、[pwa.js:289](../web/js/pwa.js#L289) |

**本轮明确不做 `store-patch` 跨窗广播**，原因（评审阻断项 B4）：
1. 歌词窗只加载 `host/lyric/sw-register`（[overlay.html:359-363](../web/overlay.html#L359-L363)），不加载 store，没有订阅者；
2. L1 是**每窗内存各一份**，"各窗重读 L1"读不到另一个窗口改的内存态（只在启动时读一次持久化，[library.js:913-914](../web/js/library.js#L913-L914)）；
3. 壳内走 `ev.publish`/`__XSHELL_EV__` 而不是 BroadcastChannel（[mock.js:774-798](../web/js/mock.js#L774-L798)、[overlay.html:404-424](../web/overlay.html#L404-L424)），新通道在桌面壳里根本到不了 overlay。
若将来要做，前置条件是「新增壳 transport shim + 每个域提供 `rehydrate(domain)`」，不是加一行 postMessage。

### 6.5 播放器事件桥

```js
// boot 时先对齐一次，否则首帧是 0
live.init(player.getState());

player.on("state", function (st) {
  // 低频：只有真正变化的键才写（queue 先比引用）
  if (st.trackId !== player.store.trackId) player.store.trackId = st.trackId;
  if (st.volume !== player.store.volume) player.store.volume = st.volume;
  if (st.repeat !== player.store.repeat) player.store.repeat = st.repeat;
  if (st.shuffle !== player.store.shuffle) player.store.shuffle = st.shuffle;
  if (st.queue !== player.store.queue) player.store.queue = st.queue;
  if (st.queueIndex !== player.store.queueIndex) player.store.queueIndex = st.queueIndex;
  // 高频三件套：一个 tick 一次写同一个对象（原子快照）
  live.snapshot.value = { positionMs: st.positionMs, durationMs: st.durationMs, status: st.status };
});
```

规则：
- **一个 tick 只写一次 `live.snapshot`**，不要拆成 position/duration/status 三次写（会撕裂 + 双渲染）。
- `queue` 必须比引用；引擎每次 `getState()` 都 `Object.assign` 新对象（[mock.js:1544-1546](../web/js/mock.js#L1544-L1546)），直接赋值会让队列每 tick 重建。
- `track` 事件只用于"换曲"副作用（歌词/封面/MediaSession），进度不在这里。

### 6.6 高频边界

| 数据 | 频率 | 层 | 理由 |
|---|---|---|---|
| `positionMs` | 20Hz | L3 | 无需持久化；只有播放条/歌词要 |
| 下载进度 | 2.5Hz（400ms 节流） | L3 | 整页重挂的元凶，迁出 store 后下载页可局部刷新 |
| 波形/频谱 `Viz` | rAF | L4 | mini 视图内部，Phase 5 由组件自管 |
| 扫描进度 | 3Hz（演示） | L4 | 设置页/向导局部 |

### 6.7 安全：凭据不进 store

`plugins.list()` 的返回项含 `configValues`（[plugins.js:503-521](../web/js/plugins.js#L503-L521)），现在是**声明默认值 ⊕ 用户保存值**（新增 `defaultsOf`/`mergedConfig`，[plugins.js:67+](../web/js/plugins.js#L67)），可能含密码/私有实例地址。

**真实的泄漏面**（"devtools 序列化"不是主因：prod 构建不注册 devtools）：
1. `$subscribe` / `$onAction` 回调被 `console.log` 或诊断页打印；
2. 页面上下文（控制台/扩展）用 `Pinia.getActivePinia()` 拿到 store 再 `JSON.stringify`；
3. toast 文案带错误原文（含私有 URL），而 toast 若进 store 就成可序列化 state（[app.js:4573](../web/js/app.js#L4573) 这类 `"操作失败：" + e.message`）；
4. 通用迁移若整份读 `xplayer.plugins.config.*` 再写 store。

规则：
1. store 只存 `configKeys`/`missingConfig`，**永不存 `configValues`**。
2. 设置页回填**走单插件接口**（`plugins.configOf(id)`），不经 store —— 否则功能会回退成"只能看有没有配"。
3. toast/错误进 store 前**脱敏**：只留 `errorCode`，原文留 L1 日志。
4. 门禁断言查**别名**（`configValues|mergedConfig|defaultsOf`），不只查字面量 `configValues`。

### 6.8 已知陷阱（从源码审计里确认过的）

| # | 陷阱 | 位置 | 对策 |
|---|---|---|---|
| T1 | `app.online` **不在 `app` 对象字面量里**，靠懒挂载初始化；里面是整份在线搜索结果（评审核实：**3 处**，不是 4 处） | [app.js:2595](../web/js/app.js#L2595)、[2814](../web/js/app.js#L2814)、[3499](../web/js/app.js#L3499) | Phase 2 收进 `useOnlineStore`；`lastResult` 用 `shallowRef` |
| T2 | `<audio>` 的 `dataset` 承载播放生命周期真值：`trackId`/`resolving`/`retried`/`onlineRetried`/`pendingSeek` | [mock.js:1282-1340](../web/js/mock.js#L1282-L1340)、[1384-1417](../web/js/mock.js#L1384-L1417) | 留 L0；`retried` 是**重试计数器**（上限 1），不要当布尔用 |
| T3 | `repo.getPlaylists()` **条件性**返回深拷贝：真实模式返回新对象 + `trackIds.slice()`（[library.js:681-692](../web/js/library.js#L681-L692)），但 `?mock=1` 且未接管时返回 **live `PLAYLISTS`**（[mock.js:538](../web/js/mock.js#L538)），`getPlaylist` 同理 | library.js:681-692 / mock.js:538 | store 的 getter 必须统一成"只读副本"语义，不能依赖"反正拷贝了" |
| T4 | `repo.getTracks()` 每次调用 `lib.tracks.concat(savedTracks)` **新建数组** | [library.js:581](../web/js/library.js#L581) | getter 缓存 + `version` 依赖，避免每帧新数组 |
| T5 | `app.js` 绕过 library **裸读** `localStorage["xplayer.libGrant"]` | [app.js:4685](../web/js/app.js#L4685) | Phase 1a 改为读 `useLibraryStore.grantId` |
| T6 | 负缓存（"查过没有就不再试"）也是状态：`lyric.miss`、`norm.tried` | [lyric.js:14](../web/js/lyric.js#L14)、[mock.js:827](../web/js/mock.js#L827) | 留 L1；但 store 需要能"清空负缓存"以便用户手动重试 |
| T7 | `mini.js` 的 `view` 不仅是副本，还会**反向写回**播放器（`adoptIfNeeded`） | [mini.js:298-304](../web/js/mini.js#L298-L304) | Phase 5 删；此前禁止在任何新代码里引用 |
| T8 | `state.positionMs` 同时被 `startClock`（20Hz）与 `timeupdate`（~4Hz）写 | [mock.js:1503-1513](../web/js/mock.js#L1503-L1513)、[1072-1078](../web/js/mock.js#L1072-L1078) | L3 只读镜像，写者保持唯一（引擎） |
| T9 | 播放中每 0.8s 整份 JSON 重写 `xplayer.playback.v1` | [mock.js:696-722](../web/js/mock.js#L696-L722) | 不改（已有防抖）；但 L3 不再重复持久化 |
| T10 | `?theme=`/`?skin=` 深链覆盖只在启动时生效且不落盘，"看到的"与"存下的"可能不一致 | [prefs.js:48-54](../web/js/prefs.js#L48-L54)、[130-131](../web/js/prefs.js#L130-L131) | 保留为调试入口；store 需带 `source: "url"` 标记避免误落盘 |
| T11 | `host.state.fsAccess` **不是死代码**：`host-check.html` 会渲染它（评审核实） | host-check.html:199 | 保留在 `useHostStore` 投影里；从 §6.10 删除项里移除 |
| T12 | `app.density` 与 `app.preferences.density` **两份都在被读**：前者决定行高（[app.js:1057](../web/js/app.js#L1057)），后者决定下拉选中态（[app.js:4235](../web/js/app.js#L4235)），写侧双写 | app.js:283/298/1057/4235/5212-5213 | 单源改造必须同时改这两条读路径，否则下拉与行高会不一致 |
| T13 | `mutedVolumeBackup` **不能删**：它保存"静音前音量"，`volume === 0` 无法还原 | [mock.js:683](../web/js/mock.js#L683)、[1711](../web/js/mock.js#L1711)、[1768](../web/js/mock.js#L1768)、[1771](../web/js/mock.js#L1771) | 留 L0；从 §6.10 删除项里移除 |
| T14 | 插件配置新增 `defaultsOf`/`mergedConfig`（提交 ec7e238）：`configValues` 现在是"默认值 ⊕ 保存值"，凭据面扩大 | [plugins.js:67+](../web/js/plugins.js#L67)、[503-521](../web/js/plugins.js#L503-L521) | 门禁按别名匹配；store 只拿 `configKeys` |
| T15 | `html[data-view]` 是跨模块真值（app 写、mini 读、index.html 引导写），却只活在 DOM 属性上 | [app.js:4901](../web/js/app.js#L4901)、[mini.js:51](../web/js/mini.js#L51)、[index.html:17](../web/index.html#L17) | Phase 1b 收进 `useUiStore.viewMode`，DOM 只做投影 |
| T16 | 两个 `view-host` 容器：`mount()` 只能写 `#view-host`，Vue 只能挂 `#view-host-vue`；**禁止跨写**，否则两边互相清空 | [app.js](../web/js/app.js) `mount()`、[vue-app.js](../web/js/vue-app.js) | Phase 3 起把这条当硬规则；新增视图时必须先登记到 `OWNS` |

### 6.9 持久化归一与迁移

目标结构：

```
xplayer.prefs      → { schema: 2, theme, skin, density, desktopLyric, overlayFontSize,
                       overlayStyle, downloadPlaylist, searchSort, mainSize, mini: {mode,pin,viz} }
```

| 旧键 | 处置 | 读取者需同步改 |
|---|---|---|
| `xplayer.mini.prefs` | 只读迁移（theme/skin 丢弃，mode/pin/viz 并入） | [mini.js:40-92](../web/js/mini.js#L40-L92) |
| `xplayer.overlayFontSize` / `xplayer.overlayStyle` | **本轮不迁**（overlay.html 既读又写，单改一侧会分叉） | [overlay.html:398-401](../web/overlay.html#L398-L401)、[426-431](../web/overlay.html#L426-L431)、[app.js:5194](../web/js/app.js#L5194)、[5205](../web/js/app.js#L5205) |
| `xplayer.download.autoPlaylist.v1` | 迁移 | [app.js:5078](../web/js/app.js#L5078) |
| `xplayer.searchSort` | 迁移 | [app.js:3077](../web/js/app.js#L3077) |
| `xplayer.main.size` | 迁移 | [app.js:4836](../web/js/app.js#L4836)、[mini.js:184](../web/js/mini.js#L184) |
| `xplayer.lastMode` / `xplayer.startupMode` | **保留**（引导期键，index.html 内联脚本先读） | — |
| `xplayer.playback.v1` / `xplayer.audio.*` | **保留**（引擎单写） | — |
| `xplayer.library.*` / `xplayer.plugins.*` / `xplayer.cache.*` / `xplayer.libGrant` | **保留**（L1 域键）；`xplayer.library.*` 现在还会镜像到应用数据目录的 `library.json`，见下 | — |
| `xplayer.downloads.v1` / `.paused.v1` | **保留**（DownloadsStore 经 L1 写） | — |
| `xplayer.src.<id>.*` | **不动**（插件 ABI 私有命名空间） | — |
| `xplayer:pwa-install-dismissed` | **保留** | — |
| `xplayer:reload-for:<id>`（sessionStorage） | **保留**（防刷新死循环） | — |

#### 曲库数据三级落盘（2026-12-05 落地）

歌单与「入库」曲目原来只有 localStorage 一级：**关窗重开还在，卸载重装就没了**（壳卸载会删
`apps/<app_id>/` 与整个 WebView 分区，见 `xshell/src/main.rs` 的 `uninstall`）。现在的口径：

| 级 | 位置 | 谁写 | 覆盖的场景 | 卸载会不会丢 |
|---|---|---|---|---|
| L1 | `xplayer.library.savedTracks.v1` / `.playlists.v1` / `.meta.v1` | [library.js](../web/js/library.js) | 浏览器模式；壳里的同步兜底 | 丢 |
| L2 | `<DataRoot>/apps/<app_id>/data/library.json`（`fs.own`）+ `library.json.bak` | 同上（500ms 防抖、写前备份） | 关窗 / 崩溃 / 重启 | 丢（`core.uninstall` 删目录） |
| L3 | 用户导出的 `xplayer-library-<日期>.json` | 设置 →「数据与备份」 | 卸载重装 / 换机器 | 不丢（在用户手里） |

规则：

- **冲突取新**：两份载荷都带 `updatedAt`，启动时取更新的一份并回写另一边；文件缺失时把 localStorage 现状种进文件（首次升级）。
- **损坏回滚**：`library.json` 解析失败就读 `library.json.bak`，并用 `storageState.lastError` 在设置页明示；不再静默。
- **写失败要响**：`writeJSON` 的配额失败以前被吞掉，现在进 `storageState.lastError`（`errorKind` 区分 local/file）。
- **schema 2 = 曲目 id 用路径哈希**：`lib_t_<fnv64(相对路径)>`，替代原来的 `lib_t_<排序下标>`。
  旧序号 id 在**真实曲库扫描完成后**一次性迁移（歌单、`xplayer.playback.v1` 的 trackId 与 queue 一起改）；
  demo 模式不迁，等重新授权目录后再做。两条安全边界：扫描被 `MAX_FILES`（8000）截断时本轮不迁
  （`lib.scanComplete === false`，顺序不可信）；映射不上的旧 id **原样保留**（旧版也只是显示「不可用」，
  静默删掉等于替用户销毁引用）。
- **为什么不能只靠 localStorage**：5MB 配额、隐私模式、被清理工具清掉，都会在用户不知情时丢数据。
- **为什么 L3 不能自动化**：壳没给应用「写 DataRoot 其他位置」的能力；自动备份到用户选的云盘目录要另立需求（`fs.dir.external` 的 rw 授权）。

回归自检：`node tools/library-store.test.js`（假宿主 + 真文件系统，34 项断言）。

### 6.10 明确删除项

| 删除对象 | 位置 | 替代 |
|---|---|---|
| 伪造 `hashchange` | library.js（Phase 1a 已删） | ✅ 改为 `emitChange("library")`；store 关闭时保留旧兜底 |
| `refreshAfterLibraryChange()` 白名单 | [app.js:2537-2552](../web/js/app.js#L2537-L2552) | store 订阅 |
| `app.preferences.theme`（死字段） | [app.js:299](../web/js/app.js#L299) | `usePreferencesStore.theme` |
| `app.density`（第二份） | [app.js:283](../web/js/app.js#L283)、[L1057](../web/js/app.js#L1057) | `usePreferencesStore.density` |
| `LOCKED_TRACK_ID`（死代码） | [app.js:305](../web/js/app.js#L305) | 直接删（全仓仅声明） |
| `host.state.fsAccess` | ~~直接删~~ → **保留**（host-check.html:199 在读，见 T11） | 移入 `useHostStore` 投影 |
| `sources.js` 的 `notified`（死变量） | sources.js（Phase 1a 已删） | ✅ 已完成 |
| mini 的 `view` 副本 | [mini.js:253-284](../web/js/mini.js#L253-L284) | Phase 5 读 store |
| ~~`mutedVolumeBackup`~~ | 不能删（T13）：它保存静音前音量 | 留 L0 |

### 6.11 vendored 依赖管理（公开仓库的供应链红线）

| 项 | 规定 |
|---|---|
| 版本 | **Vue 3.5.13 + Pinia 3.0.3**（已实测配对；Pinia 4 需要额外 peer，本轮不用） |
| 构建 | **Phase 1-2 只需响应式运行时** → `vue.runtime.global.prod.js`（100,041 B，不含编译器）；等 Phase 3 真要写模板时再决定"换完整构建（157,924 B）"还是"预编译 render 函数"。不要一开始就带编译器（`new Function` 运行时编译还会撞未来的 CSP） |
| 文件名 | **带版本号**：`web/vendor/vue-3.5.13.runtime.global.prod.js`、`pinia-3.0.3.iife.prod.js`。理由见 R9（SWR 的旧静态缓存会和新 store 错配） |
| 完整性 | `web/vendor/README.md`（版本 / 来源 URL / sha256 / 用途）+ `LICENSE.vue` + `LICENSE.pinia`（MIT 要求随分发保留）+ `tools/check-vendor.js`（Node `crypto` 算 sha256，与清单比对） |
| 离线 | vendor 必须进 [sw.js:37](../web/sw.js#L37) `CORE`；且**不能靠"单文件失败静默跳过"**（[sw.js:135-147](../web/sw.js#L135-L147)）——vendor 失败要 fail-fast，否则离线打开时 `Vue`/`Pinia` 未定义直接白屏 |
| 启动断言 | 启动时校验 `Vue.version` 与期望一致；不一致提示"资源版本错配，需刷新"并硬刷一次 |
| 升级流程 | 版本号 + sha256 + LICENSE + `CORE` + `VERSION` **同一提交**，走评审；禁止运行时 CDN、禁止 dev 构建、禁止清单外的 vendor 文件 |
| 体积预算 | Phase 1-2 用 runtime-only（100,041 B）；Phase 3 起换完整构建（157,924 B，含模板编译器）→ 首装 +约 58 KB；进 `STATIC_MAX_ENTRIES=160` 余量充足 |

---

## 7. 分期与验收

> **分期原则（评审核定）**：每个阶段的 DoD 只承诺**该阶段真能交付的东西**。不迁视图的阶段不许承诺"滚动不丢/局部刷新/四个故障全修"——那些必须等视图阶段。

| Phase | 内容 | 交付物 | 验收（DoD） | 失败判据（任一成立即回滚） |
|---|---|---|---|---|
| **1a** 数据层基座 ✅ 已落地 | vendored（runtime-only）+ Pinia 启动 + `useLibraryStore` + **L1 写钩子**（§5.2 的 A 方案）；把伪造 `hashchange` 换成 `emitChange("library")`；歌单加入去重；新增 `store/bridge.js`（不动 app.js） | `web/vendor/vue-3.5.13.runtime.global.prod.js`、`pinia-3.0.3.iife.prod.js`、`web/vendor/README.md`+两份 LICENSE、`web/js/store/{index,library}.js`、[index.html](../web/index.html) +2 行、[sw.js](../web/sw.js) `CORE`+`VERSION`、[check-ui-hooks.js:138](../tools/check-ui-hooks.js#L138) `RUNTIME_ORDER`、[library.js](../web/js/library.js) 写钩子+去重、[app.js](../web/js/app.js) 订阅桥、`tools/check-vendor.js`、`test/store-smoke.html` ≈ **10-12 文件 / 250-450 行** | **无用户可见变化**（行为等价）；扫描/清库后视图仍刷新；`node tools/check-vendor.js` 与 `check-store-coverage.js --require-store` 绿；`check-ui-hooks`/`check-plugins`/`node --check`（递归含 store）/`view-switch-smoke` 全绿；新增 1 条 E2E：加到当前歌单后详情首数同步 | 一次用户操作触发 **>1 次**整页重挂；任一 L1 写操作**不经过**钩子（grep 可证）；`?store=off` 与开启态行为不一致；prefs 字段在主题切换后丢失 |
| **1b** 播放/UI ✅ 已落地 | `usePlayerStore`（含 `seekRelative`）、`live` 原子快照、`useUiStore`（`viewMode`/`sidebarCollapsed`/`queueOpen`/`miniOverlayOpen`，**不动 route**）；**toast 延后到 Phase 2**（理由见 §5.7） | 3 个 store + `live` ≈ 260 行 | 播放状态进 store 且 20Hz 零写入；`viewMode` 收敛到 store；`store-smoke` S11-S13 通过 | 一次 tick 两次渲染；live 首帧为 0；`player.version` 在播放中自增 |
| **2** 设置域 ✅ 已落地 | `usePreferencesStore`（prefs v2 + 双写兼容）+ `useDownloadsStore`（镜像 + 注入命令）+ `useSourcesStore` / `useCacheStore` / `useHostStore` / `usePwaStore`（事件驱动投影）+ `useOnlineStore` + `useToastStore` | 8 个 store + `prefs.js` v2 + app.js 写入收口 | 偏好单键且旧键同步；插件启停后 store 即时；`store-smoke` S14-S19 通过；**全仓 12 个 store 全部就位** | 迁移幂等/偏好丢失即回滚（`?store=off`） |
| **3** 视图 A ✅ 已落地（songs） | `#view-host` 与 Vue 容器**物理分离互斥**（`#view-host-vue`）；songs 视图迁 Vue（虚拟列表、排序、行交互复用 `XPlayerApp`）；**未引入 vue-router**（见下方偏离说明） | `web/js/vue-app.js` + `#tpl-songs-view` 模板 + app.js 路由拦截 + `XPlayerApp` 三个动作导出 | 命令式/Vue 容器互斥；行交互与排序不退化；`store-smoke` S20-S23 通过 | 两个渲染器同写一个容器；双击/右键失效；排序失效 |
| **4** 视图 B | settings / search+online / now / downloads 迁 Vue | 组件 4 个 | 下载页局部刷新（不再整页重挂）；搜索页收藏后不滚回顶部 | 局部刷新退化为整页重挂 |
| **5** 迷你视图 | mini.js 重写为组件，删 `view` 副本 + `applyState`；`xplayer.mini.prefs` 缩为 `{mode,pin,viz}` | `useLyricStore` + 组件 | 单 `<audio>`、切视图不断播；mini 与主窗状态一致 | mini 出现第二份 player 状态 |
| **6** 收尾 | 删旧 CustomEvent / 旧渲染器；可选引入 Vite 仅做打包 | — | 门禁恢复单轨 | — |

**Phase 4 进展（2026-12-05）**：`#/online`（浏览页 + 详情页）、`#/downloads`、`#/now`、`#/search`、`#/settings`、
`#/albums` / `#/artists` / `#/playlists`、`#/album` / `#/artist` / `#/playlist` 详情、`#/sources` / `#/welcome`
已迁 Vue（`OnlineView` / `OnlineDetailView` / `DownloadsView` / `NowView` / `SearchView` / `SettingsView` /
`GridView` / `DetailView` / `PlaylistView` / `SourcesView` / `WelcomeView`）；命令式页面保留为 `?store=off` 兜底。
浏览页现场（`tab` / `browseCache`）收进 `useOnlineStore`；下载进度与播放进度仍按 §6.6 不进 store；
搜索/设置页的 HTML 生成与绑定由 `searchPageOf`/`bindSearchDom`、`settingsPageHtml`/`bindSettingsDom` 共用，
动作重渲染分别走 `xplayer:search-rerender` / `xplayer:settings-rerender`；列表页由 `gridPageOf`/`bindGridPage` 共用，
详情页由 `detailPage`/`bindDetailList`、`playlistDetailPage`/`bindPlaylistDetail` 共用；音源/欢迎页外壳归 Vue，
内容由 `paintSources`/`paintWizard` 画笔填充。
**滚动恢复**：`renderCurrentView()` 的 `viewScroll` 同时记录 Vue 容器（`#view-host-vue`）的 `.page-scroll`，
`vue.show()` 后用 rAF 恢复（见用户故事文档 §10.32）。
**仍命令式**：迷你视图的**渲染区域**已全部迁 Vue（Phase 5：`MiniQueue` / `MiniControls` / `MiniLyric` /
`MiniBar` / `MiniHarness`）；**窗口尺寸与拖拽**属于 XShell 宿主集成（`win.chrome set_size` / `win.set` / 置顶），
拖拽仍绑在保留的 `header` 上，保留在 mini.js，不是视图。

**Phase 1a 落地证据（2026-12-02）**

- 新增：`web/vendor/`（Vue 3.5.13 runtime-only + Pinia 3.0.3 + LICENSE + README）、`web/js/store/{index,library,bridge}.js`、`tools/check-vendor.js`、`test/store-smoke.html`。
- 改动：`web/js/library.js`（写钩子 `emitChange`/`onChange`、写方法收口、歌单去重、`refreshUI` 去伪造 hashchange）、`web/index.html`（+5 行脚本）、`web/sw.js`（CORE + `VERSION v16`）、`tools/check-ui-hooks.js`（RUNTIME_ORDER 含 vendor/store）、`tools/check-store-coverage.js`（递归 + 锚点）、`AGENTS.md` / `deploy-xiaozhai.ps1`（语法门递归）、`web/js/sources.js`（删死变量）。
- 未改 `web/js/app.js`：落地时该文件正被并发开发（v0.4 本地扩展），桥改为独立文件 + `XPlayerApp.go()`。
- 自检：`test/store-smoke.html` **10/10 PASS**（vendored 运行时、store 启用、字段、写→刷新、去重、桥、store→DOM、`?store=off` 关闭、off 兜底渲染、**歌单详情自更新回归**）。

**Phase 1b 落地证据（2026-12-02）**

- 新增：`web/js/store/{player,live,ui}.js`（player 差分镜像 + live 原子快照 + ui 档位）。
- 改动：`web/js/app.js` 两处——`setView()` 写 `ui.setViewMode`、`store/bridge.js` 改读 `ui.viewMode`（不再读 DOM）；`web/index.html` +3 行；`web/sw.js` `CORE` + `VERSION v17`；`check-ui-hooks` `RUNTIME_ORDER` 同步。
- 自检：`test/store-smoke.html` **13/13 PASS**（新增 S11 player 镜像、S12 进度走 live 且 `player.version` 不动、S13 视图档位）。
- 未做：toast store（延后 Phase 2）；播放条/now 视图仍走旧渲染（Phase 3 迁移，避免在 20Hz 热路径上做无收益重写）。

**Phase 2 落地证据（2026-12-02）**

- 新增：`web/js/store/{preferences,sources,cache,host,pwa,downloads,online,toast}.js` 八个 store。
- `web/js/prefs.js` 升级 **v2**：单键 `xplayer.prefs`（schema:2）+ 旧键双读迁移 + 双写兼容 + `configure(patch)`；修掉 `density`/`desktopLyric` 不落盘的旧 bug，以及 URL 覆盖被顺带写盘的问题（T10）。
- app.js 写入收口：`writePrefs()`（searchSort / downloadPlaylist / overlayFontSize / overlayStyle / mainSize / density / desktopLyric 七处），`dlPublish()` + `bindActions()`（下载队列），`onlinePublish()`（在线搜索缓存），`toast()` push 进 store。
- `mini.js` 的 `savePrefs()` 改为写 `prefs.configure({mini:…})`（旧键仍由 prefs 双写）。
- 装配：`index.html` +8 行、`sw.js` `CORE` + `VERSION v18`、`check-ui-hooks` `RUNTIME_ORDER` 同步。
- 自检：`test/store-smoke.html` **19/19 PASS**（S14 prefs v2 落盘 + 旧键同步、S15 sources 摘要无凭据、S16 cache 统计、S17 host 投影、S18 pwa 投影、S19 downloads/online/toast 就位）。
- 至此 §5.1 的 **12 个状态入口已就位**（11 个 Pinia store + `live` 实时通道）；剩 #13 `useLyricStore`（Phase 5）与全部视图迁移（Phase 3-5）。

**Phase 3 落地证据（2026-12-02，songs 视图）**

- 容器归属：新增 `#view-host-vue`（与 `#view-host` 互斥，`display:none` 规则见 `app.css`），`renderCurrentView()` 在进入时问 `__XPLAYER_VUE__.owns(route.name)`：是则只渲染侧栏/导航并 `show()`，否则 `hide()` 后走原命令式分支。
- `web/js/vue-app.js`：Vue app + `SongsView`（虚拟列表数学与原实现一致：44/36px 行高、overscan 10、`translateY` 位移；行 HTML 复用 `UI.trackRow`）；交互复用 `XPlayerApp.playFromList / openTrackMenu / setSelection`，**没有复制业务逻辑**。
- 模板放 `index.html` 的 `<script type="text/x-template" id="tpl-songs-view">`，因此需要模板编译器 → vendor 换成完整构建（100,041 → 157,924 B）。
- 自检：`store-smoke` **23/23**（新增 S20 容器互斥、S21 双击播放、S22 路由切回互斥、S23 视图内排序）。

**偏离说明（为什么没有 vue-router）**：本轮只迁 1 个视图，`app.js` 已经拥有 hash 路由与返回栈；引入 vue-router 会产生两套 history 真值，还要再 vendored 一个 ~30KB 库。改为"路由归属查询 + 容器互斥"，等 Phase 4 迁多个视图时再一起评估 router（届时迁移面足够大，收益才成立）。

> 与 §5.1 的 Phase 标记对应：**1a**=#1；**1b**=#2/#3/#6/#7；**2**=#4/#5/#8-#12；**5**=#13。
>
> **运行时可关断**：Phase 1a 起提供 `?store=off`（不启动 Pinia 桥，退回旧路径），回滚与排障都靠它。

---

## 8. 覆盖检查（可执行）

### 8.1 为什么必须可执行

人工矩阵会过期。本方案把"文档覆盖所有状态"变成门禁：

```powershell
node tools/check-store-coverage.js                 # 覆盖 + 锚点 + CORE 完整性 + 凭据
node tools/check-store-coverage.js --fix-anchors   # 行号漂移自动修正
node tools/check-store-coverage.js --require-store # Phase 1a 起：store 目录缺失即失败
```

### 8.2 规则（已实现）

1. **扫描源码**：递归 `web/js/**/*.js`（跳过 `vendor/`）+ `index.html` + `overlay.html` + `sw.js`。
   声明缩进按文件类型取：IIFE 2 空格、`mini.js` 2/4 空格、`overlay.html` 4 空格、`index.html` 引导脚本 6 空格、`sw.js` 顶层 0 空格。
2. **标识种类**：模块声明、`xplayer.*`/`xplayer:*` 字面量、`CustomEvent`、`BroadcastChannel`、`window.XPlayer*`/`window.__*` 赋值。
3. **覆盖判定**：短标识（<5 字符，如 `q`/`api`/`local`）必须出现在**反引号代码段**里；长标识允许整词命中。子串蒙混（`local` 命中 `localStorage`）已被堵死。
4. **锚点校验**：附录 A 每行的行号必须是该标识在源码里的**声明行**；漂移 1 行即失败，`--fix-anchors` 可自动改。
5. **离线完整性**：`index.html` 里每个 `<script src>` 必须出现在 `sw.js` 的 `CORE` 里。
6. **凭据断言**：`web/js/store/**` 出现 `configValues|mergedConfig|defaultsOf` 或 `xplayer.plugins.config` 即失败。

### 8.3 门禁矩阵（B5：新代码不能是门禁盲区）

| 门 | 覆盖什么 | Phase 1a 必须补的 |
|---|---|---|
| `check-store-coverage.js` | 状态契约 + 锚点 + CORE + 凭据 | ✅ 已递归、已加 store 断言 |
| `check-ui-hooks.js` | testid/组件唯一实现/运行时顺序 | `RUNTIME_ORDER` 增加 `vendor/*`、`js/store/*`；`APP_HOOKS` 每条绑定目标文件（禁止改全目录 grep） |
| `node --check` | 语法 | **改递归**（现在只 `web/js/*.js`，[AGENTS.md:59](../AGENTS.md#L59)），否则 `store/` 不在语法门内 |
| `deploy-xiaozhai.ps1` | 手工发布 | 同样非递归（[deploy-xiaozhai.ps1:164-169](../tools/deploy-xiaozhai.ps1#L164-L169)），要一起改 |
| `tools/check-vendor.js`（新增） | vendored 文件 sha256 / 版本 / LICENSE | 1a 新增 |
| `test/store-smoke.html`（新增） | 写→version→订阅→渲染次数；prefs 迁移幂等；`?store=off` 等价 | 1a 新增（复用 `test/view-switch-smoke.html` 模式） |
| `check-plugins.js` | L1 音源合规 | 不动 |

### 8.4 维护方式

- 新增状态 → 补文档对应矩阵行 → 脚本才会绿。
- 行号变了 → `--fix-anchors`，不要手改。
- Phase 3 起，脚本还会校验 `defineStore` id 与 §5.1 总览一致。
- 脚本**不修改**任何文件（`--fix-anchors` 除外，且只改附录 A 的数字）。

### 8.5 运行记录（2026-12-02，两轮评审 + Phase 1a 落地后）

```
扫描文件：31 个（含 store 递归）
识别标识：359 个（模块声明 305 / 存储键·命令 32 / window 全局 21 / BroadcastChannel 1）
锚点校验：61 行；CORE 校验：29 个脚本
状态契约检查通过 ✅   exit=0
```

演进记录（说明它真的抓到过东西）：

| 阶段 | 标识数 | 抓到的缺口 |
|---|---|---|
| 初版脚本 | 210 | 16 个未登记（`XPlayerApp`/`XPlayerUI`/`TOTAL_TRACKS`/`XPLAYER_USE_MOCK`/`__XPLAYER_NO_PLUGIN_AUTOINIT__`/`ASSET_RE` …） |
| 加严后（mini 4 空格 + HTML + 短标识须代码段） | 306 | 53 个未登记（mini 的 50 个 DOM 引用 + `index.html` 引导变量 + overlay 的 `root`/`fontLabel`）；22 处行号漂移 |
| `--fix-anchors` + 补附录 A.11/A.13 | 306 | 0 |
| Phase 1a 落地（新增 vendor/store 层、删死变量、并发开发新增 `svcCache` 等） | **322** | `XPlayerStore`/`L`/`libState`/`unsubscribe`/`stopWatch`/`__XPLAYER_STORES__`/`changeListeners`/`svcCache` 等，全部补进 A.2/A.3/A.14/F；再次自动修正 8 处漂移 |
| Phase 1b 落地（player/live/ui 三 store） | **327** | `live`/`doc`/`usePlayerStore`/`useUiStore` 补进 A.14；CORE 脚本数 17 → 20 |
| Phase 2 落地（prefs v2 + 八个 store） | **354** | prefs.js 的 `SCHEMA`/`LEGACY_MAP`/枚举表/`storedBase` 等补进 A.7；八个 store 模块变量补进 A.14；CORE 20 → 28 |
| Phase 3 落地（songs → Vue） | **359** | `vue-app.js` 的 `hostVue`/`hostImp`/`OWNS`/`SongsView`/`__XPLAYER_VUE__` 补进 A.15；CORE 28 → 29 |

**适用范围声明（必须诚实）**：
- 脚本覆盖"可机械识别"的标识；**不覆盖** DOM 承载状态（`data-*`/class/`aria-*`）、异步在途标志、闭包内定时器、深层对象字段、函数值状态 —— 这几类由 **附录 D.2 + §6.8 陷阱表**兜底。
- 它只验"源码 → 文档"的**存在性**，不验语义（例如"这个 store 字段是否真的够用"）。语义由评审负责。
- 第一次评审（独立盘点，458 条状态项）抓到 14 项必修，其中 **3 条直接推翻了本文档的断言**（`fsAccess` 不是死代码、`density` 两份都在读、`mutedVolumeBackup` 不可删），已全部改正 —— 这就是为什么要独立评审，而不是只靠脚本绿灯。

---

## 9. 风险登记册

| # | 风险 | 影响 | 概率 | 缓解 | 回滚触发 |
|---|---|---|---|---|---|
| R1 | Vue 接管 `#view-host` 与 `mount()` 手动 DOM 冲突 | 视图错乱、内存泄漏 | 高（若不守边界） | 边界硬切：Phase 3 起 `mount()` 只允许写非 Vue 子树 | 单视图回退到命令式 |
| R2 | 8000 首深代理导致滚动卡顿 | 体验倒退 | 中 | §6.2 浅响应式 + profile 实测 | 改回 L1 读 |
| R3 | `$subscribe` 20Hz 放大 | CPU/日志噪声 | 中 | §5.4 L3 分层 | 进度移出 store |
| R4 | store 泄漏插件凭据 | 违反合规红线 | 低（一旦发生严重） | §6.7 + 脚本断言 + review checklist | 立即回滚该提交 |
| R5 | 文本门禁迁移期失效 | 重构裸奔 | 中 | 双轨扫描，门禁不删断言 | 恢复单轨 |
| R6 | 首装体积 +60KB gzip | 冷启动变慢 | 低 | 进 SW 预缓存，只付一次 | — |
| R7 | 旧键迁移写坏用户数据 | 偏好丢失 | 中 | 双读单写 + 迁移幂等 + 保留旧键一个版本 | 保留旧键读取 |
| R8 | 变更总线"双发"导致一次操作渲染两次 | 观感变差 | 中 | 每分片单一 emitter（§6.3），旧监听者二选一 | 关掉 `?store=off` 对照 |
| R9 | SWR 返回旧 vendor + 新 store → 新 store 跑在旧 Vue/Pinia 上 | 白屏 | 中 | vendor 文件名带版本（§6.11）+ `Vue.version` 启动断言 | 回滚 vendor 与 store 同一提交 |
| R10 | prefs v2 写盘后回滚：旧 `prefs.js` 的 `sanitize` 只留 theme/skin（[prefs.js:29-36](../web/js/prefs.js#L29-L36)），下次切主题会**整份清空** v2 字段 | 用户偏好丢失 | 中 | 回滚保留旧键双写一版 + 下迁移 + `?store=off` | 迁移幂等测试失败即停 |
| R11 | 1a 做了 store 却没有消费方（悬空） | 白干 | 中 | L1 写钩子（§5.2 A 方案）+ `store-smoke` 断言"写→version→订阅→渲染次数" | DoD 里"无用户可见变化"不成立即回滚 |
| R12 | 契约门禁假绿（只验存在性，不验语义） | 漏项逃逸 | 中 | 已修子串/漏扫；仍需独立评审 + 附录 D.2 人工矩阵 | 评审发现 3 条以上事实错误即重审 |

**性能预算（评审追问项，Phase 1a 起测量）**

| 指标 | 阈值 | 测量方式 |
|---|---|---|
| 首屏新增传输 | ≤ 70 KB gzip（完整构建） | DevTools Network |
| `?mock=1` 5000 首列表滚动 | 与当前相比帧率下降 ≤ 5% | Performance 面板 30s |
| 20Hz tick 主线程 | 单 tick ≤ 2ms | Performance 面板 |
| 一次用户操作的重挂次数 | ≤ 1 | 在 `mount()` 加计数（`?debug=1` 才输出） |

**Phase 1a 失败判据（任一成立即回滚）**：一次用户操作触发 >1 次整页重挂；任一 L1 写操作不经过钩子；`?store=off` 与开启态行为不一致；prefs 字段在主题切换后丢失；`check-store-coverage --require-store` 或 `check-vendor` 红。

---

## 附录 A：模块作用域状态覆盖矩阵

> 约定：`归属` 列只能是 **L0/L1/L2/L3/L4/常量/删除/引导期**；`→` 表示目标落点。

### A.1 `web/js/mock.js`

| 标识 | 行 | 归属 | 落点 / 说明 |
|---|---|---|---|
| `repo` | 520 | L1 | 数据仓库，保持 |
| `player` | 1637 | L0 | 播放引擎，保持 |
| `USE_MOCK` | 253 | L1 | 由 `?mock=1` 派生，决定是否装载原型数据 |
| `TOTAL_TRACKS` | 262 | L1 | mock 压测规模（5000 / 0） |
| `XPLAYER_USE_MOCK`（window 全局） | 257 | 引导期 | `?mock=1` 的跨模块传递，[library.js:60](../web/js/library.js#L60) 读取 |
| `state` | 667 | L2+L3 | `trackId/status/durationMs/volume/repeat/shuffle/queue/queueIndex` → `usePlayerStore`；`positionMs` → `useLiveProgress` |
| `mutedVolumeBackup` | 683 | L0 | 静音前音量，**保留**（T13：`volume===0` 无法还原） |
| `listeners` | 684 | L0 | 订阅表，保持 |
| `tickTimer` / `lastTickAt` | 685/686 | L0 | 定时器，保持 |
| `PLAYBACK_KEY` / `saveTimer` / `restoreDone` | 692/693/694 | L0 | 播放持久化，保持 |
| `channel` | 775 | L0 | 跨窗通道，保持 |
| `audioElCache` | 805 | L0 | `<audio>` 缓存，保持 |
| `NORM_SETTING_KEY` / `NORM_CACHE_KEY` / `NORM_TARGET` / `NORM_CEIL_DB` / `NORM_MAX_BYTES` / `NORM_MAX_SECONDS` / `NORM_CACHE_MAX` | 800-806 | 常量/L1 | 引擎内部 |
| `norm` / `normDecodeCtx` | 808/809 | L0 | `norm.gain` 只读镜像 → L3 |
| `PRELOAD_KEY` / `preload` | 1140/1141 | L0 | `preload.enabled` 镜像 → `usePreferencesStore`；`trackId/url/pending/el` 留 L0 |
| `lyricProvider` | 1447 | L1 | 注入点，保持 |
| `lastRemoteTrackId` / `lastRemoteLyricKey` / `fullRetry` | — | L0 | 浮层广播的「上次整包」记账：只在换歌 / 歌词变化时带 track+lyric（避免 64KB 超限）；整包被 ev.publish 节流合并时 `fullRetry` 负责补发 |
| `ARTISTS_SEED` / `ALBUMS_SEED` / `FEATURED_TRACKS` / `TITLE_PREFIX` / `TITLE_SUFFIX` / `FORMATS` / `TRACKS` / `trackById` / `artistById` / `albumById` / `baseAdded` / `ALBUMS` / `ARTISTS` / `PLAYLISTS` / `LYRICS` / `DIRECTORIES` | 37-479 | L1 | 仅 `?mock=1` 生效的原型数据 |

### A.2 `web/js/library.js`

| 标识 | 行 | 归属 | 落点 / 说明 |
|---|---|---|---|
| `repo` / `player` / `original` | 15/16/19 | L1 | 适配层，保持 |
| `AUDIO_EXT` / `FORMAT_LABEL` / `MAX_FILES` / `MAX_DEPTH` | 31-39 | 常量 | |
| `GRANT_KEY` | 37 | L1 | 授权键，保持 |
| `lib` | 41 | L1+L2 | 标量 → `useLibraryStore`；`tracks/albums/artists` → store `shallowRef`；`byId/albumById/artistById` 留 L1 |
| `USE_MOCK` | 61 | L1 | 启动标志 |
| `SAVED_KEY` / `PLAYLISTS_KEY` | 602/603 | L1 | 域键，保持（写时同步镜像到 `library.json`） |
| `FOLLOWS_KEY` | 608 | L1 | 关注域键（在线实体引用），同步进 `library.json.follows` |
| `META_KEY` / `DATA_FILE` / `DATA_BAK` | 604-606 | L1 | 三级落盘的键与文件名：`library.json` 主文件、写前备份 |
| `SCHEMA` / `dataSchema` | 607/622 | 常量+L1 | `SCHEMA=2` 表示曲目 id 用路径哈希；`dataSchema` 是「当前这份数据实际是哪个 schema」，迁移完成前必须保持 1 |
| `storageState` / `storageListeners` | 612/619 | L1 | 落盘状态（backend/lastSavedAt/lastError/errorKind）与订阅表；设置页只读投影 |
| `pendingFile` / `fileTimer` / `fileChain` | 740-742 | L1 | 文件写排队：500ms 防抖 + 串行链，两次写不会交错 |
| `LEGACY_TRACK_ID` | 994 | 常量 | 旧「序号 id」正则，只在一次性迁移里用 |
| `savedTracks` | 613 | L2 | → `useLibraryStore.savedTracks`（shallow） |
| `extraById` | 614 | L1 | 会话挂载，不进视图 |
| `playlists` | 615 | L2 | → `useLibraryStore.playlists`（深）；每条可选 `ref`（在线引用：只存 source+rawId，不复制曲目，打开时转在线详情） |
| `REF_KINDS` / `normalizeRef` | 726 | 常量 | 引用型歌单允许的 kind（playlist/album/artist）与 ref 规范化 |
| `follows` | 616 | L2 | 关注（在线实体引用，不复制曲目）；目前由 app.js 侧栏/详情直接读，Phase 4 收进 `useLibraryStore` |
| `changeListeners` | 72 | L1 | Phase 1a 新增：写后变更订阅表，`emitChange(domain)` 的唯一派发点（§5.2 写漏斗） |

### A.3 `web/js/app.js`

| 标识 | 行 | 归属 | 落点 / 说明 |
|---|---|---|---|
| `repo` / `player` | 7/8 | L1/L0 | 引用 |
| `UI` / `escapeHtml` / `svgIcon` / `coverBox` / `emptyState` / `formatDuration` / `trackDisplayDuration` / `trackSourceBadge` / `isLossless` | 11-19 | L4 | 渲染别名，Phase 3 随视图 |
| `toastStack` | 114 | L4 | DOM 节点 → `useToastStore` 渲染 |
| `menuEl` / `menuState` | 82/83 | L4 | 上下文菜单瞬时态，保持 |
| `dialogBackdrop` / `dialogBox` / `dialogOnClose` | 196-198 | L4 | 对话框瞬时态 |
| `app` | 392 | L2+L4 | 逐字段见下 |
| `LOCKED_TRACK_ID` | 417 | 死代码 | 全仓仅 1 次出现（无读取），Phase 1a 删除 |
| `activeRefresh` | 619 | L4 | 当前视图刷新钩子，Phase 3 删 |
| `navHistory` / `navPointer` | 771/772 | L2 | → `useUiStore` |
| `searchInput` / `searchBox` | 904/905 | L4 | DOM 引用 |
| `searchDebounce` | 1065 | L4 | 定时器（250ms） |
| `viewHost` | 1175 | L4 | Vue 挂载点（Phase 3） |
| `currentVirtualList` | 1176 | L4 | 虚拟列表实例 |
| `DL_KEY` / `DL_PAUSE_KEY` / `dlState` | 2023-2025 | L2 | → `useDownloadsStore` |
| `dlBatches` | 2453 | L0 | 含回调 → `markRaw` Map |
| `dlNotifyTimer` | 2526 | L4 | 400ms 节流定时器 |
| `SEARCH_SORT_KEY` / `searchSortValue` | 3077/3078 | L2 | → `usePreferencesStore.searchSort` |
| `lyricCacheKey` | 4891 | L4 | 渲染缓存 |
| `STARTUP_KEY` | 4985 | 引导期 | 保留（index.html 内联脚本同读） |
| `SKIN_LABELS` | 5005 | 常量 | |
| `PLUGIN_STATUS` | 5251 | 常量 | 状态文案表 |
| `MINI_MODE_SIZE` / `MAIN_SIZE_KEY` / `MAIN_SIZE_DEFAULT` | 4831-4836 | 常量+L2 | `mainSize` → `usePreferencesStore` |
| `LYRIC_HOTKEY` | 7108 | 常量 | `Ctrl+Alt+O` |
| `wizardStep` | 7464 | L4 | 向导步骤 |
| `playbarSig` / `queueSig` | 5323/5324 | L4 | 渲染签名缓存 |
| `mainSizeTimer` | 8194 | L4 | 500ms 防抖定时器 |
| `svcCache` | 5349 | L4 | **v0.4 本地扩展**（并发开发中）：`service.id → {installed,running}` 的会话缓存，Phase 2 评估是否进 `useSourcesStore` |
| `svcAutoTried` | 5629 | L4 | 同上：自动启动去重集合 |
| `svcList` | 5350 | L1 | manifest 声明的托管服务清单（`{loaded,items}`），首屏前拉一次 |
| `svcGuard` / `svcGuardTimer` / `SVC_RETRY_MAX` / `SVC_RETRY_DELAYS` | 4793-4796 | L0 | 引擎守护：崩溃退避重启（5s/20s/60s，最多 3 次），宿主侧调度，不进 store |
| `PKG_CATALOG_URL` | 6187 | 常量 | 插件目录地址（验签后使用） |
| `viewScroll` | 7905 | L4 | 各视图离开时的滚动位置（`name\|id\|q\|kind\|type` 为键）：详情「返回」/搜索 ⇄「查看全部」回到原处，页内重渲染不跳顶 |
| `xplayer.pkg.checked`（sessionStorage） | 5511/5512 | 引导期 | 每个会话只静默检查一次目录更新 |
| `playlists`（返回深拷贝） | 683-692 | L1 | `repo.getPlaylists()` 每次返回 `trackIds.slice()`，**UI 拿到的是快照**，改不动真值——store 化时必须让 action 走写接口而不是改返回值 |

`app` 字段分解：

| 字段 | 归属 | 落点 |
|---|---|---|
| `route` | L2 | `useUiStore.route`（Phase 1b 唯一真源；Phase 3 交 vue-router） |
| `sorting` | L2 | `useUiStore.sorting` |
| `viewMode`（DOM `html[data-view]`） | L2 | `useUiStore.viewMode`（写 [app.js:4901](../web/js/app.js#L4901)，读 [mini.js:51](../web/js/mini.js#L51)；DOM 只做投影） |
| `density` | L2 | `usePreferencesStore.density`（删除本副本） |
| `selectedTrackIds` / `anchorIndex` | L4 | 视图局部（批量操作上下文） |
| `scanActive` / `scanProgress` / `scanTimer` | L4 | 设置页/向导的演示扫描（与真实 `lib.scanning` 无关） |
| `miniOverlayOpen` / `queueOpen` | L2 | `useUiStore` |
| `preferences` | L2 | → `usePreferencesStore`（`theme` 字段删除） |
| `searchQuery` | L2 | `useUiStore.searchQuery` |
| `online`（`lastQuery`/`lastResult`/`expand`/`tab`） | L2 | `useOnlineStore` |
| `online.group` | L4 | 在线视图现场（展开的派生组）；重渲染/返回时恢复，不进 store |
| `online.tab` / `online.browseCache` | L2 | Phase 4 起收进 `useOnlineStore`（app.online 只留镜像供 `?store=off`） |
| `online.inflight` | L4 | 首屏请求共享表（`kind\|id` → Promise），防同一条目被重渲染打两次源 |
| `wizardTimer` | L4 | 向导定时器 |

### A.4 `web/js/sources.js`

| 标识 | 行 | 归属 | 落点 / 说明 |
|---|---|---|---|
| `host` | 17 | L1 | 宿主引用 |
| `entries` | 18 | L1 | 注册表（含插件函数）→ store 只持 `list()` 投影 |
| ~~`notified`~~ | — | **已删除** | Phase 1a 已移除的死变量（全仓原本仅 1 次出现） |
| `makeCtx` / `xplayer.src.<id>.*` | 44-68 | L1 | 插件私有存储命名空间，store 不读写 |

### A.5 `web/js/plugins.js`

| 标识 | 行 | 归属 | 落点 / 说明 |
|---|---|---|---|
| `API_VERSION` / `LOAD_TIMEOUT_MS` / `ID_RE` / `HOST_RE` / `KNOWN_CAPS` | 12-18 | 常量 | |
| `STATE_KEY` / `CONFIG_KEY` | 14/15 | L1 | 持久化键，保持 |
| `SCFG` / `pluginConfigs` / `pluginSecrets` / `pluginEntries` / `storePromise` | — | L1 | 壳内固定配置存储层（config.js）；`enabled`/非敏感配置进 `config.json`，密钥值由壳凭据管理，插件配置只拿 token；浏览器模式不启用 |
| `SECRET_TOKEN_PREFIX` | 22 | L1 | 壳托管密钥占位符前缀（`__XSHELL_CRED_`） |
| `configLoaded` / `secretsLoaded` | — | L1 | 壳内 `config.json` / `secrets.json`（或壳凭据元数据）读取成功标志；失败时拒绝保存，避免覆盖凭据 |
| `SECRET_TOKENS` | — | L1 | 字段名分词兜底，补 `secret:true` 之外的凭据字段判断 |
| `shellSecretMode` / `mediaCache` | 65/66 | L1 | 是否由壳保管密钥；媒体代理 URL 的内存缓存（只存无密 URL） |
| `host` | 27 | L1 | |
| `entries` / `defining` / `listeners` / `scanning` | 20-23 | L1 | 扫描瞬态 |
| `api` | 1174 | L1 | 对外 API |
| `list()` 投影 | 476-504 | L2 | `PluginSummary`（**剔除 `configValues`**） |

### A.6 `web/js/cache.js`

| 标识 | 行 | 归属 | 落点 / 说明 |
|---|---|---|---|
| `host` | 17 | L1 | |
| `DIR` / `INDEX_KEY` | 13/14 | L1 | 试听缓存 |
| `LIB_DIR` / `LIB_INDEX_KEY` | 16/17 | L1 | 入库下载 |
| `MAX_BYTES` | 23 | 常量 | 2GB |
| `stats` / `pinnedStats` 结果 | 316 | L2 | → `useCacheStore` 统计 |

### A.7 `web/js/prefs.js`

| 标识 | 行 | 归属 | 落点 / 说明 |
|---|---|---|---|
| `KEY` / `LEGACY_KEY` | 14/15 | L1 | `xplayer.prefs` 保留为 v2 键 |
| `THEMES` / `SKINS` / `DEFAULT` | 16-18 | 常量 | |
| `prefs` / `subscribers` / `channel` | 20-22 | L2 | → `usePreferencesStore` 内部；`apply()` 仍负责 DOM |
| `q`（URL 覆盖） | 130 | L4 | 调试深链 |
| `SCHEMA` / `LEGACY_MAP` | 29/32 | 常量 | v2 版本号 + 旧键迁移表（overlayFontSize/overlayStyle/downloadPlaylist/searchSort/mainSize） |
| `DENSITIES` / `OVERLAY_STYLES` / `SORTS` / `MINI_MODES` / `MINI_VIZ` | 42-46 | 常量 | sanitize 的枚举白名单 |
| `storedBase` / `urlOverride` / `userSet` | 63/64/65 | L1 | URL 临时覆盖不落盘（T10） |
| `configure` / `getAll` / `persist` | 205/186/169 | L2 | 唯一写入口 + v2 落盘 + 旧键双写 |
| `CFG` / `SHELL` | — | L1 | 固定配置层句柄 + 是否壳内模式；浏览器模式 `SHELL=false` |
| `STD_MODES` / `STD_SKINS` / `STD_DENSITIES` / `STD_MOTIONS` / `ACCENT_RE` | — | 常量 | 标准 `theme` 枚举校验（规范 §3） |
| `APP_FIELDS` | — | 常量 | 进 `config.app` 的 XPlayer 私有偏好字段表 |
| `legacyKeysFound` | — | L1 | 旧 localStorage 键是否存在（一次性迁移后清理） |

### A.8 `web/js/host.js`

| 标识 | 行 | 归属 | 落点 / 说明 |
|---|---|---|---|
| `CAPS` | 17 | 常量 | 能力清单 |
| `shell` / `capIndex` | 24/25 | L1 | 桥对象与能力索引 |
| `state` | 33 | L2 | → `useHostStore` 只读投影 |
| `picker`（`state.picker`） | 41 | L1 | 浏览器降级时的目录句柄，`listDir`/`openMedia` 依赖它，**不进 store** |
| `ready` | 440 | L1 | Promise，保持 |

### A.9 `web/js/pwa.js`

| 标识 | 行 | 归属 | 落点 / 说明 |
|---|---|---|---|
| `DISMISS_KEY` | 9 | L1 | 键保留 |
| `banner` / `installPrompt` | 7/8 | L4 | DOM/事件对象 |
| `reloading` | 12 | L4 | 会话标志 |
| `state` | 14 | L2 | → `usePwaStore` |
| `idleReload` | 195 | L0 | 定时回调对象 |
| `BUILD_POLL_MS` / `RELOAD_GRACE_MS` | 272/273 | 常量 | |
| `countdownTimer` / `countdownId` | 274/275 | L0 | 倒计时 |

### A.10 `web/js/lyric.js`

| 标识 | 行 | 归属 | 落点 / 说明 |
|---|---|---|---|
| `cache` / `inflight` / `miss` | 12-14 | L1 | 缓存本体 + 负缓存，保持 |
| `STAMP` / `CJK_RE` / `PUNCT_RE` | 16/39/40 | 常量 | |
| 当前曲目歌词 | — | L2 | → `useLyricStore` |

### A.11 `web/js/mini.js`（Phase 5 前为**例外**，见附录 D）

| 标识 | 行 | 归属 | 落点 / 说明 |
|---|---|---|---|
| `noopApi` / `api` | 7/8 | L4 | 注入句柄 |
| `LS_KEY` | 40 | L1 | `xplayer.mini.prefs` 迁移后缩为 `{mode,pin,viz}` |
| `prefs` | 41 | L2 | `mode/pin/viz` → `usePreferencesStore`；`theme/skin` 副本删除 |
| `params` / `IS_BARE` | 43/46 | L4 | 启动参数（`?win`/`?mode`/`?theme`/`?skin`） |
| `rootEl` / `mwin` / `body` / `coverEl` / `coverChar` / `stageEl` / `artEl` / `artChar` / `ambientEl` / `lyricEl` / `lyricTrackEl` / `stageAlbumEl` / `stageArtistEl` / `chipsEl` / `posEl` / `nextEl` | 98-113 | L4 | DOM 引用 |
| `titleEl` / `artistEl` / `curEl` / `durEl` / `seekEl` / `volEl` / `cPlay` / `cPrev` / `cNext` / `cShuffle` / `cRepeat` / `cMute` | 114-125 | L4 | DOM 引用 |
| `btnViz` / `btnTheme` / `btnSkin` / `btnPin` / `btnPop` / `btnSettings` / `btnClose` / `btnList` / `btnLyrics` / `btnLyricsWin` / `mbarNow` / `listBody` / `listCount` / `mlistClose` / `mlistClear` / `toastEl` / `segMode` / `segTheme` / `segSkin` / `btnPopup` / `btnMin` / `btnLib` / `btnFull` | 126-148 | L4 | DOM 引用 |
| `btnFullWin` | 199 | L4 | DOM 引用（重复 id 兜底） |
| `toastTimer` | 266 | L4 | |
| `view` | 279 | **删除** | player 状态副本 → 读 `usePlayerStore`/`useLiveProgress` |
| `currentTrackId` / `queueSig` | 265/266 | L4 | 渲染签名 |
| `applyState` | 303 | **删除** | 由 store 订阅取代 |
| `trackSig` / `lyricKey` / `lyricLines` / `lyricSynced` / `lyricCur` | 331-335 | L4 | 歌词渲染态 |
| `QUEUE_RENDER_CAP` | 591 | 常量 | 200 |
| `Viz` | 877 | L4 | 频谱可视化（内部 15 个变量见附录 D） |
| `sizeRequest` | 1306 | L4 | 窗口尺寸请求去重 |
| `vizStarted` | 1631 | L4 | |

### A.12 `web/js/ui.js` / `web/js/sw-register.js`

| 标识 | 行 | 归属 | 说明 |
|---|---|---|---|
| `TESTID` | ui:132 | 常量 | 组件契约表 |
| `host` / `local` / `timer` | sw-register:9/10/13 | L4 | SW 注册引导 |

---

### A.13 `web/index.html` / `web/overlay.html`（HTML 内联脚本）

| 标识 | 行 | 归属 | 说明 |
|---|---|---|---|
| `html` | index:13 | 引导期 | 启动视图判定；同作用域还有 `q` / `mode` / `last` / `wantMini`（[index.html:12-36](../web/index.html#L12-L36)） |
| `root` / `linePrev` / `lineCurrent` / `lineTr` / `toolbar` / `fontLabel` | overlay:373-378 | L4 | 歌词窗 DOM 引用；`showSkeleton` 会整体替换 `linePrev`/`lineCurrent`/`lineTr` |
| `savedFont` / `savedStyle` | overlay:398/400 | L4 | 旧偏好键的直读结果（迁移时同步改） |
| `cfgApp` | overlay:357 | L4 | 壳内注入 config 的 `app` 快照（`overlayFontSize`/`overlayStyle` 初值） |

---

### A.14 `web/js/store/*.js`（Phase 1a 新建）

| 标识 | 文件 | 归属 | 说明 |
|---|---|---|---|
| `api` | store/index.js:12 | L2 | 引导结果对象（enabled/off/reason/pinia/stores） |
| `XPlayerStore` | store/index.js:46 | L2 | 只读句柄（`isEnabled/isOff/reason/get/register`） |
| `useLibraryStore` | store/library.js:20 | L2 | `defineStore("library")` |
| `L` / `repo` | store/library.js:16-17 | L1 | 数据层引用（store 不持数据所有权） |
| `libState` | store/library.js:18 | L1 | 启动时的 `XPlayerLibrary.state` 快照引用 |
| `store` | store/library.js:159 | L2 | 单例实例，注册进 `api.stores.library` |
| `unsubscribe` | store/library.js:161 | L2 | L1 变更订阅的注销句柄（自检用） |
| `stores` | store/bridge.js:13 | L2 | 引导结果引用 |
| `App` / `store` | store/bridge.js:17-18 | L4 | `XPlayerApp.go` 与 library store |
| `scheduled` | store/bridge.js:20 | L4 | rAF 合并标志（防止一次操作多次重挂） |
| `stopWatch` | store/bridge.js:61 | L4 | `Vue.watch(version)` 的停止句柄（诊断用） |
| `usePlayerStore` | store/player.js:27 | L2 | `defineStore("player")`（Phase 1b） |
| `useUiStore` | store/ui.js:28 | L2 | `defineStore("ui")`（Phase 1b） |
| `live` | store/live.js:42 | L3 | 高频快照对象（`snapshot`/`init`/`reset`），**非 Pinia** |
| `doc` | store/ui.js:19 | L4 | `document` 引用（从 DOM 反向对齐用） |
| `P` | store/preferences.js:14、store/sources.js:15 | L1 | `XPlayerPrefs` / `XPlayerPlugins` 引用 |
| `S` | store/sources.js:14 | L1 | `XPlayerSources` 引用 |
| `C` / `H` / `W` | store/cache.js:13、store/host.js:13、store/pwa.js:13 | L1 | `XPlayerCache` / `XPlayerHost` / `XPlayerPWA` 引用 |
| `MAX_KEEP` / `handlers` | store/toast.js:16/18 | L2 | 提示栈保留上限 + `id→onAction` 回调表（不进 state） |
| `usePreferencesStore` / `useSourcesStore` / `useCacheStore` / `useHostStore` / `usePwaStore` / `useDownloadsStore` / `useOnlineStore` / `useToastStore` | store/*.js | L2 | Phase 2 八个 store（细节见 §5.5-§5.12） |

### A.15 `web/js/vue-app.js`（Phase 3 新增）

| 标识 | 行 | 归属 | 说明 |
|---|---|---|---|
| `hostVue` / `hostImp` | 21/22 | L4 | 两个互斥容器：Vue 的 `#view-host-vue` 与命令式的 `#view-host` |
| `OWNS` | 25 | L4 | Vue 接管的视图白名单（目前只有 `songs`；`online` 由 `ownsRoute()` 按有无 kind/id 判定） |
| `route` | 38 | L4 | 镜像 `app.route`（只读；真值仍在 app.js） |
| `SongsView` | 48 | L4 | 歌曲视图组件（虚拟列表 + 排序 + 行交互复用 `XPlayerApp`） |
| `OnlineView` | 228 | L4 | 在线浏览页组件（Phase 4 第一块：tab / 列表 / 关键词搜索；卡片与打开/播放复用 `XPlayerApp`） |
| `OnlineDetailView` | 340 | L4 | 在线详情组件（Phase 4 第二块：分页 / 关注 / 范围收藏 / 引用保存 / 下载 / 返回；动作全部转调 `XPlayerApp`） |
| `DownloadsView` | 649 | L4 | 下载管理组件（Phase 4 第三块：队列镜像读 store，进度 400ms 轮询 `XPlayerApp.dlProgressMap()`；动作走 store 绑定） |
| `NowView` | 741 | L4 | 现在播放组件（Phase 4 第四块：封面/信息/操作 + 歌词；20Hz 进度组件内 50ms ticker 调 `XPlayerApp.lyricTickNow()`） |
| `SearchView` | 819 | L4 | 搜索页组件（Phase 4 第五块：Vue 接管路由/DOM/滚动；结果 HTML 与交互复用 `searchPageOf/bindSearchDom`，含虚拟列表与在线分组） |
| `SettingsView` | 868 | L4 | 设置页组件（Phase 4 第六块：Vue 接管路由/DOM/滚动；HTML 与交互复用 `settingsPageHtml/bindSettingsDom`，动作重渲染走 `xplayer:settings-rerender`） |
| `GridView` | 901 | L4 | 曲库列表页组件（Phase 4 第七块：专辑/艺术家/歌单三个列表；HTML 与卡片绑定复用 `gridPageOf`/`bindGridPage`） |
| `DetailView` | 921 | L4 | 专辑/艺术家详情组件（Phase 4 第八块：HTML 用 `detailPage(kind,id)`，列表与动作复用 `bindDetailList` + `XPlayerApp`；根节点只绑一次委托） |
| `PlaylistView` | 967 | L4 | 歌单详情组件（Phase 4 第九块：静态歌单与在线引用共用；HTML 用 `playlistDetailPage`，列表/动作复用 `bindPlaylistDetail`） |
| `SourcesView` | 991 | L4 | 音源页组件（Phase 4 第十块：壳归 Vue，内容仍由 `renderPluginsCard` 画笔填充） |
| `WelcomeView` | 1001 | L4 | 欢迎向导组件（Phase 4 第十一块：壳归 Vue，步骤内容由 `paintWizard` 填充） |
| `MiniQueue` | 1012 | L4 | 迷你视图队列列表（Phase 5 第一块：第二个 app 挂在 `#mlist-body`，读 `usePlayerStore`，动作透传引擎） |
| `MiniControls` | 1062 | L4 | 迷你视图曲目/进度/控制区（Phase 5 第二块：接管 `#mp-controls`，50ms ticker 读引擎进度，动作透传 `usePlayerStore`/引擎） |
| `MiniLyric` | 1205 | L4 | 迷你视图歌词面板（Phase 5 第三块：接管 `#stage-lyric`，歌词同源 `repo.getLyric`，当前行跟随进度，点行 seek） |
| `MiniBar` | 1287 | L4 | 迷你视图标题栏（Phase 5 第四块：接管 `#mbar` 子元素；header 保留给 mini.js 的拖拽；按钮转调 `XPlayerMiniView`/`XPlayerPrefs`） |
| `MiniHarness` | 1327 | L4 | 迷你视图档位台（Phase 5 第五块：接管 `#harness`，仅 XShell 调试台可见；档位/主题/换皮 + 入口按钮） |
| app / show / hide | 190-205 | L4 | 挂载与显示切换；`__XPLAYER_VUE__` 供 app.js 反向调用 |

### A.16 `web/js/config.js`（M3 新增）

| 标识 | 行 | 归属 | 说明 |
|---|---|---|---|
| `CONFIG_FILE` / `SECRETS_FILE` / `SCHEMA_VERSION` | — | 常量 | 固定文件 `config.json` / `secrets.json` 与信封版本 |
| `queues` / `grantPromise` | — | 瞬态 | 按文件串行写队列（读最新→改→写）+ own 授权缓存 |
| `XPlayerConfig` | — | window 全局 | 固定配置读写 API（`isShell/initial/read/update/readJson/updateJson`） |

### A.17 `web/js/plugin-data.js`（M3 新增）

| 标识 | 行 | 归属 | 说明 |
|---|---|---|---|
| `PREFIX` / `STORAGE_FILE` / `DECL_FILE` | — | 常量 | `ctx.storage` 的 localStorage 前缀与 `plugin-data/<id>/` 下的文件名 |
| `XPlayerPluginData` | — | window 全局 | 插件数据镜像 API（`enabled/prepare/mirror`）；壳内把 localStorage 值镜像到文件 |

---

## 附录 B：持久化键表（全量 26 个）

| 键 | 写入者 | 读取者 | 归属 | 处置 |
|---|---|---|---|---|
| `xplayer.prefs` | prefs.js | prefs.js | L2 | 升级 v2（schema:2） |
| `xplayer.mini.prefs` | mini.js | prefs.js(legacy)/mini.js | L2 | 迁移后缩为 `{mode,pin,viz}` |
| `xplayer.playback.v1` | mock.js | mock.js | L0 | 保留 |
| `xplayer.audio.normalize` | mock.js | mock.js | L0 | 保留 |
| `xplayer.audio.normalize.cache` | mock.js | mock.js | L0 | 保留 |
| `xplayer.audio.preload` | mock.js | mock.js | L0 | 保留 |
| `xplayer.library.savedTracks.v1` | library.js | library.js | L1 | 保留（同步镜像到 `library.json`） |
| `xplayer.library.playlists.v1` | library.js | library.js | L1 | 保留（同步镜像到 `library.json`） |
| `xplayer.library.follows.v1` | library.js | library.js | L1 | 关注（在线实体引用）：同步镜像到 `library.json` 的 `follows`，导出/导入一并带上 |
| `xplayer.library.meta.v1` | library.js | library.js | L1 | 新增：`{schema, updatedAt}`，用于「文件 vs 本地」取新与迁移判定 |
| `xplayer.libGrant` | library.js | library.js、app.js | L1 | 保留 |
| `xplayer.cache.index` | cache.js | cache.js | L1 | 保留 |
| `xplayer.library.media.index` | cache.js | cache.js | L1 | 保留 |
| `xplayer.plugins.state` | plugins.js | plugins.js | L1 | 保留（壳内只剩 `fingerprint`/`lastError` 等派生状态；`enabled` 进 `config.json`，见插件系统设计方案 §6） |
| `xplayer.plugins.config.<id>` | plugins.js | plugins.js | L1 | 浏览器模式保留且禁止入 store（值是"默认 ⊕ 保存"，见 T14）；壳内一次性迁移到 `config.json` 的 `plugins.<id>.config`；新壳凭据进壳凭据管理（配置只留 token），旧壳仍进 `secrets.json` |
| `xplayer.downloads.v1` | app.js | app.js | L2 | 经 store 写 |
| `xplayer.downloads.paused.v1` | app.js | app.js | L2 | 经 store 写 |
| `xplayer.searchSort` | app.js | app.js | L2 | 并入 prefs v2 |
| `xplayer.startupMode` | app.js | app.js、index.html | 引导期 | 保留 |
| `xplayer.lastMode` | app.js、mini.js、**index.html** | index.html、mini.js | 引导期 | 保留 |
| `xplayer.main.size` | app.js | app.js、mini.js | L2 | 并入 prefs v2 |
| `xplayer.overlayFontSize` | app.js、**overlay.html** | app.js、overlay.html | L2 | **本轮不迁**（读写两端都在 overlay） |
| `xplayer.overlayStyle` | app.js、**overlay.html** | app.js、overlay.html | L2 | **本轮不迁** |
| `xplayer.download.autoPlaylist.v1` | app.js | app.js | L2 | 并入 prefs v2 |
| `xplayer:pwa-install-dismissed` | pwa.js | pwa.js | L1 | 保留 |
| `xplayer.src.<id>.*` | 插件 ctx | 插件 ctx | L1 | 插件 ABI，store 不碰 |
| `xplayer:reload-for:<id>`（sessionStorage） | pwa.js | pwa.js | L0 | 保留 |

> 另有 **CacheStorage** 两个名字（不是 localStorage）：`xplayer-shell-<VERSION>`、`xplayer-static-<VERSION>`（[sw.js:22-23](../web/sw.js#L22-L23)），归 SW 所有，store 不碰；引入 vendor 后 `CORE` 清单要同步扩。
>
> 壳内（XShell 注入 `window.__XSHELL__.config` 时）`XPlayerPrefs` 的真值是
> `<DataRoot>/apps/<app_id>/data/config.json`（主题进 `theme`，其余进 `app`，
> 见 xshell/docs/应用配置规范.md）；上表里的 `xplayer.prefs` / 旧散键只在浏览器模式继续使用，
> 壳内首次加载时一次性迁移并删除。`web/js/config.js` 是两者共同的固定文件读写层。
> 同源主窗/浮层共用 `config.json` 时，`config.js` 会在浏览器支持 Web Locks 时跨窗口串行
> “读最新 → 改 → 写回”；`secrets.json` 读失败/损坏时保留旧内存值并拒绝保存（不当成空覆盖）。

---

## 附录 C：事件 / 通道契约

| 名称 | 类型 | detail / payload | 派发者 | 订阅者 | 目标 |
|---|---|---|---|---|---|
| `xplayer:change`（新增） | CustomEvent | `{slices:string[]}` | 各 store action | 视图/跨模块 | 单一变更总线 |
| `xplayer:library` | CustomEvent | `{active,pending,mode,count,saved,total}` | library.js | mock.js、mini.js | Phase 6 删除 |
| `xplayer:plugins` | CustomEvent | `{plugins:PluginSummary[]}` | plugins.js | app.js | Phase 2 由 store 取代 |
| `xplayer:cache` | CustomEvent | `{count,bytes,maxBytes}` | cache.js | app.js | Phase 2 由 store 取代 |
| `xplayer:pwa` | CustomEvent | `{swSupported,registered,standalone,canInstall,updateReady}` | pwa.js | app.js | Phase 2 由 store 取代 |
| `xplayer:host` | CustomEvent | host `state` | host.js | app.js、mini.js | Phase 2 由 store 取代 |
| `xplayer:close-overlay` | CustomEvent | 无 | mock.js | app.js | 保留 |
| `xplayer:search-rerender` | CustomEvent | 无 | app.js（搜索排序变化） | Vue `SearchView` | Phase 4：排序偏好是命令式字段，通知 Vue 重算页面 |
| `xplayer:settings-rerender` | CustomEvent | 无 | app.js（`renderSettingsView` 在 Vue 接管时） | Vue `SettingsView` | Phase 4：设置页动作仍调 `renderSettingsView()`，转成事件让组件重算 |
| `xplayer-sync` | BroadcastChannel | `{type:"prefs",prefs}` | prefs.js（同名通道还有 mock.js:794、overlay.html:420 各建一份） | prefs.js | 保留 |
| ~~`xplayer-sync` / `store-patch`~~ | — | — | — | — | **本轮不做**（无消费者 + 壳内无此通道，见 §6.4） |
| `SKIP_WAITING` | postMessage | 无 | pwa.js:160 | sw.js:97-101 | 保留 |
| MediaSession 镜像 | 系统 API | `metadata`/`playbackState`/`setPositionState`（1s 节流） | app.js:5716-5767 | 系统 | 保留 |
| build-id | meta + 轮询 | `<meta name="build-id">` | index.html:6、pwa.js:289 | pwa.js | 保留 |
| `xplayer.sync` | 壳 `ev.publish` | `{type:"player-state",state,track,lyric}` | mock.js | overlay.html | 保留 |
| `player-state` | BroadcastChannel | 同上 | mock.js | overlay.html | 保留 |
| `overlay-cmd` | BroadcastChannel | `{type:"overlay-cmd",cmd}` | overlay.html | mock.js | 保留 |
| `__XSHELL_EV__` | 壳回调 | `(topic,data)` | host.js | 各模块 | 保留 |
| `__xplayerPushState` | window 全局 | 函数 | mock.js | app.js | 保留 |
| `__xplayerRemoteWindows` | window 全局 | boolean | app.js | mock.js | 保留 |
| `__XPLAYER_MINI_QUEUE__` | window 全局 | Vue app | vue-app.js | mini.js | Phase 5：迷你队列列表由 Vue 接管，mini.js 检测到后不再自己画列表 |
| `__XPLAYER_MINI_CONTROLS_MOUNT__` / `__XPLAYER_MINI_CONTROLS__` | window 全局 | 函数 / Vue app | vue-app.js | mini.js | Phase 5：迷你曲目/进度/控制区由 Vue 接管；mini.js 在 init 末尾调用挂载函数 |
| `__XPLAYER_MINI_LYRIC_MOUNT__` / `__XPLAYER_MINI_LYRIC__` | window 全局 | 函数 / Vue app | vue-app.js | mini.js | Phase 5：迷你歌词面板由 Vue 接管，同上 |
| `__XPLAYER_MINI_PREFS__` | window 全局 | Vue.reactive | mini.js | MiniBar | Phase 5：迷你偏好（档位/置顶/可视化）的响应式副本，供标题栏按钮回显 |
| `__XPLAYER_MINI_BAR_MOUNT__` / `__XPLAYER_MINI_BAR__` | window 全局 | 函数 / Vue app | vue-app.js | mini.js | Phase 5：迷你标题栏由 Vue 接管，同上 |
| `__XPLAYER_MINI_HARNESS_MOUNT__` / `__XPLAYER_MINI_HARNESS__` | window 全局 | 函数 / Vue app | vue-app.js | mini.js | Phase 5：迷你档位台由 Vue 接管，同上 |

---

## 附录 D：明确不纳入 store 的状态（含理由）

| 类别 | 具体项 | 位置 | 理由 |
|---|---|---|---|
| 引擎运行时 | `<audio>` 元素、`audioElCache`、`tickTimer`、`saveTimer`、`norm` 测量上下文、`preload.el/pending` | mock.js | 非数据、不可序列化、高频或单例资源 |
| 回调/句柄 | `dlBatches[batch].onDone`、`host.ready`、`plugins` 扫描 Promise、`audio` 事件监听 | app.js/host.js/plugins.js | 函数与 Promise 不属状态 |
| **函数值状态** | `lyricProvider`、`activeRefresh`、`mini.applyState`、`VizRefresh`、`repo`/`player` 两张函数表、`sources.entries[id].adapter` | mock.js/app.js/mini.js/sources.js | "状态的值是函数"最容易被当成纯逻辑跳过；store 只持 `markRaw` 引用或不持 |
| 插件注册表本体 | `entries`（含 `spec` 函数） | sources.js/plugins.js | 函数对象，`markRaw` 只读引用 |
| 插件凭据 | `configValues`（含密码/私有地址） | plugins.js:491 | **合规红线**：devtools 可见即泄漏 |
| 插件私有存储 | `xplayer.src.<id>.*` | sources.js:45 | 插件 ABI 命名空间 |
| 视图瞬时 | 菜单/对话框开关、滚动位置、拖拽中、输入框值、`selectedTrackIds` | app.js | 只影响单视图，进 store 反而污染 |
| 渲染缓存 | `playbarSig`/`queueSig`/`lyricCacheKey`/`trackSig`/`lyricKey` | app.js/mini.js | 纯优化，随时可丢 |
| 跨文档状态 | `overlay.html` 的 `state/playerState/currentTrack/lyric/activeIdx/winId/allowClickThrough` 等（附录 D.1） | overlay.html | 独立文档，按通道契约工作 |
| `<audio>` dataset | `trackId` / `resolving` / `retried` / `onlineRetried` / `pendingSeek` | [mock.js:1282-1417](../web/js/mock.js#L1282-L1417) | 播放生命周期真值，DOM 属性承载；L0 内部实现 |
| 负缓存 | `norm.tried`、`lyric.miss` | mock.js:827、lyric.js:14 | "失败过就别再试"的决策状态，属 L1 |
| 频谱可视化 | `Viz` 内部 15 个变量（`canvas`/`ctx`/`BARS`/`levels`/`colAccent`/`vizScale`/`w`/`h`/`seed`/`ana`/`anaCtx`/`anaBuf`/`anaTrack`/`anaDead`/`specTargets`） | mini.js:834-1133 | rAF 绘制状态，Phase 5 由组件 self-contained |
| 引导期状态 | `lastMode`、`startupMode`、`data-view` 属性 | index.html 内联脚本 | 必须在 prefs.js 之前可读 |
| SW 状态 | `VERSION`、`CORE`、缓存名 | sw.js | 构建/发布期工件 |
| mini 闭包 | `view`（**例外中的例外**，标注为待删除副本） | mini.js:253 | Phase 5 重写时删除；在此之前视为 L4 |

### D.1 `overlay.html`（独立文档，Phase 1-4 不改）

`state`（fontSize/mode/style）、`playerState`（status/positionMs）、`currentTrack`、`lyric`、`activeIdx`（死代码）、`channel`、`demoTimer`、`fadeTimer`、`host`、`hostReady`、`winId`、`autoLockTimer`（死代码）、`allowClickThrough`、`savedFont`、`savedStyle`、`idleTimer`、`lastSeenTrackId`、`dragState`（含 `raf`/`pending`）、`demoLines`、`demoIdx`、`demoWords`、`demoPos`，以及 DOM 承载的 `body[data-mode]`（点击穿透真值）、`#overlay-toolbar.is-idle`、`#overlay-root.is-fading`。

注意：`showSkeleton()` 的 900ms 定时器会**整体替换** `linePrev`/`lineCurrent`/`lineTr` 三个 DOM 引用（[overlay.html:539-552](../web/overlay.html#L539-L552)），任何缓存的引用都可能失效。

### D.2 DOM 承载状态登记表（脚本扫不到，人工兜底）

> 规则：本轮（Phase 1-3）**不把这些搬进 store**；Phase 3+ 组件化时由组件 state 接管，DOM 只做投影。

| 状态 | 写 | 读（真值处） | 处置 |
|---|---|---|---|
| 对话框开关 | [app.js:252-253](../web/js/app.js#L252-L253) | [app.js:5791](../web/js/app.js#L5791)（无 JS 布尔） | 组件化时内化 |
| 上下文菜单开关 | [app.js:135-136](../web/js/app.js#L135-L136) | [app.js:169](../web/js/app.js#L169) 等 | 同上 |
| 侧栏折叠 | [app.js:884](../web/js/app.js#L884)、[5885](../web/js/app.js#L5885) | CSS | 迁 `useUiStore.sidebarCollapsed`（1b，可顺手持久化） |
| 视图 `html[data-view]` | [app.js:4901](../web/js/app.js#L4901) | [mini.js:51](../web/js/mini.js#L51) | **1b 收进 `useUiStore.viewMode`**（T15） |
| 壳内铺满 `body.is-bare` | [app.js:4912](../web/js/app.js#L4912)、[mini.js:1568](../web/js/mini.js#L1568) | CSS | 保留（派生自 viewMode + 壳能力） |
| 一次性绑定幂等 `data-bound` / `data-ui-cards-bound` | [app.js:4438](../web/js/app.js#L4438)、[4756](../web/js/app.js#L4756)、[5039](../web/js/app.js#L5039)、[ui.js:214-215](../web/js/ui.js#L214-L215) | 自身 | 保留（防重复绑定，不能删） |
| 搜索框 `has-value` / `value` | [app.js:909](../web/js/app.js#L909) | 与 `app.searchQuery` 双份 | 1b 收进 `useUiStore.searchQuery`，DOM 只投影 |
| 在线搜索 loading（`btn.disabled` + 文案） | [app.js:2589-2590](../web/js/app.js#L2589-L2590) | 自身 | 2 收进 `useOnlineStore.loading` |
| PWA 横幅 / 离线 chip（`hidden`） | [pwa.js:52-60](../web/js/pwa.js#L52-L60)、[464-475](../web/js/pwa.js#L464-L475) | 自身 | 2 收进 `usePwaStore` |
| `data-frameless` / `data-display-mode` | [host.js:430](../web/js/host.js#L430)、[pwa.js:104](../web/js/pwa.js#L104) | CSS | 保留（派生投影） |
| 播放条 `is-idle` / 队列抽屉 / 浮层预览 | [app.js:5355](../web/js/app.js#L5355)、[5504-5505](../web/js/app.js#L5504-L5505)、[5598](../web/js/app.js#L5598) | 自身 | 1b 收进 `useUiStore.queueOpen`/`miniOverlayOpen` |
| 主题/皮肤 `data-theme` / `data-skin` | [prefs.js:64-67](../web/js/prefs.js#L64-L67) | CSS | 保留（prefs.js 是 owner） |
| 歌词滚动位置（transform） | [app.js:4084](../web/js/app.js#L4084)、[mini.js:470](../web/js/mini.js#L470) | 自身 | 组件化时由组件持有 |
| 封面加载失败 `is-fb` | [app.js:1601](../web/js/app.js#L1601) 内联 onerror | 自身 | 保留 |
| 拖拽中 `is-dragging`/`drop-before`/`drop-after` | [app.js:1485-1499](../web/js/app.js#L1485-L1499) | 自身 | 组件化时内化 |
| `<audio>` dataset | 见附录 D 表（`trackId`/`resolving`/`retried`/`onlineRetried`/`pendingSeek`） | 引擎 | L0 |

---

## 附录 E：常量与纯静态表（不进 store）

- **mock.js**：`ARTISTS_SEED`、`ALBUMS_SEED`、`FEATURED_TRACKS`、`TITLE_PREFIX`、`TITLE_SUFFIX`、`FORMATS`、`NORM_TARGET`、`NORM_CEIL_DB`、`NORM_MAX_BYTES`、`NORM_MAX_SECONDS`、`NORM_CACHE_MAX`
- **library.js**：`AUDIO_EXT`、`FORMAT_LABEL`、`MAX_FILES`、`MAX_DEPTH`
- **app.js**：`SKIN_LABELS`、`PLUGIN_STATUS`、`MINI_MODE_SIZE`、`MAIN_SIZE_DEFAULT`、`LYRIC_HOTKEY`、`LOCKED_TRACK_ID`
- **plugins.js**：`API_VERSION`、`LOAD_TIMEOUT_MS`、`ID_RE`、`HOST_RE`、`KNOWN_CAPS`
- **cache.js**：`MAX_BYTES`、`DIR`、`LIB_DIR`
- **prefs.js**：`THEMES`、`SKINS`、`DEFAULT`
- **host.js**：`CAPS`
- **pwa.js**：`BUILD_POLL_MS`、`RELOAD_GRACE_MS`
- **lyric.js**：`STAMP`、`CJK_RE`、`PUNCT_RE`
- **mini.js**：`MODES`、`MODE_BY_ID`、`THEMES`、`SKINS`、`QUEUE_RENDER_CAP`、`SVG_PLAY`、`SVG_PAUSE`、`SVG_REPEAT`、`SVG_REPEAT_ONE`、`SVG_VOLUME`、`SVG_MUTE`
- **ui.js**：`TESTID`
- **sw.js**：`VERSION`、`CACHE_PREFIX`、`SHELL_CACHE`、`STATIC_CACHE`、`NAV_TIMEOUT`、`PRECACHE_TIMEOUT`、`STATIC_MAX_ENTRIES`、`STAMP_HEADER`、`REVALIDATE_AFTER_MS`、`IS_RELEASE_BUILD`、`CORE`、`ASSET_RE`

---

## 附录 F：window 全局 API 表

| 全局 | 定义处 | 主要消费者 | 归属 |
|---|---|---|---|
| `XPlayerRepo` | [mock.js:1875](../web/js/mock.js#L1875) | app / library（覆写方法） | L1 |
| `XPlayerPlayer` | [mock.js:1876](../web/js/mock.js#L1876) | app / mini / library | L0 |
| `XPlayerUI` | [ui.js:341](../web/js/ui.js#L341) | app / mini | L4（纯函数表） |
| `XPlayerHost` | [host.js:465](../web/js/host.js#L465) | app / mini / sources / cache / plugins | L1 |
| `XPlayerSources` | [sources.js:585](../web/js/sources.js#L585) | app / mock / plugins | L1 |
| `XPlayerSources._entries` | [sources.js:611](../web/js/sources.js#L611) | app.js:1899/1936（live 注册表句柄） | L1（只读诊断） |
| `XPlayerSources.available` | [sources.js:616-622](../web/js/sources.js#L616-L622) | defineProperty getter，读时现算 | L1 |
| `Vue` / `Pinia`（新增 vendored 全局） | `web/vendor/*` | store / 视图 | L0（第三方运行时） |
| `XPlayerCache` | [cache.js:345](../web/js/cache.js#L345) | app / mock | L1 |
| `XPlayerPlugins` | [plugins.js:630](../web/js/plugins.js#L630) | app | L1 |
| `XPlayerLibrary` | [library.js:890](../web/js/library.js#L890) | app / mini | L1 |
| `XPlayerLyric` | [lyric.js:129](../web/js/lyric.js#L129) | app / overlay / mini | L1 |
| `XPlayerPrefs` | [prefs.js:134](../web/js/prefs.js#L134) | app / mini | L2（store 代理后仍保留 DOM 应用） |
| `XPlayerConfig` | [config.js](../web/js/config.js) | prefs / plugins / overlay | L1（固定配置固定文件读写层） |
| `XPlayerPluginData` | [plugin-data.js](../web/js/plugin-data.js) | plugins / sources | L1（插件数据镜像与 backup.data 声明） |
| `XPlayerPWA` | [pwa.js:494](../web/js/pwa.js#L494) | app | L2（store 代理） |
| `XPlayerApp` | [app.js:5018](../web/js/app.js#L5018) | mini.js（只转调） | L4（Phase 3 缩到 `setView` 等 6 个方法） |
| `XPlayerMiniView` | [mini.js:1602](../web/js/mini.js#L1602) | app.js | L4 |
| `VizRefresh` | [mini.js:1574](../web/js/mini.js#L1574) | mini 内部 | L4 |
| `XPLAYER_USE_MOCK` | [mock.js:257](../web/js/mock.js#L257) | [library.js:60](../web/js/library.js#L60) | 引导期 |
| `__XSHELL__` | 壳注入 | host / pwa / mini / mock / overlay / app（6 处探测） | L1 |
| `__XSHELL_EV__` | [host.js:270-283](../web/js/host.js#L270-L283) | 壳回调（host / mock / overlay 三处争用，各自保存 previous） | L1 |
| `__xplayerPushState` | [mock.js:1476](../web/js/mock.js#L1476) | app.js（强制推一帧歌词） | L0 |
| `__xplayerRemoteWindows` | app.js（4 处写） | [mock.js:1461](../web/js/mock.js#L1461)（唯一的 if 门控广播） | L0 |
| `__XPLAYER_NO_PLUGIN_AUTOINIT__` | [plugins.js:633](../web/js/plugins.js#L633) | 测试置位，关自动扫描 | 测试开关 |
| `__XPLAYER_STORES__` | [store/index.js:43](../web/js/store/index.js#L43) | 自检页 / 桥 / 诊断 | L2（只读句柄） |
| `__XPLAYER_VUE__` | [vue-app.js:205](../web/js/vue-app.js#L205) | app.js 的 `renderCurrentView` 反向查询"该路由归谁" | L4（视图归属） |

---

## 附录 G：术语

| 术语 | 含义 |
|---|---|
| 分片（slice） | store 的一个领域单元，广播与订阅的最小粒度 |
| 版本号依赖 | getter 先读 `version` 以建立对非响应式 L1 的依赖 |
| L0-L4 | 见 §4.1 五层模型 |
| 双读单写 | 迁移期读新旧两个键，只写新键 |
| 双轨门禁 | 旧文本断言 + 新组件扫描同时存在 |
