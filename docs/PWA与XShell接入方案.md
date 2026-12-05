# 音匣 XPlayer：PWA 化与 XShell 接入方案

> 本文回答两件事：① 参考 `D:\work\marktext` 的 PWA 实现，把音匣做成可安装、可离线的 PWA；
> ② 说清楚「让音匣成为 XShell（`D:\xiaochengxu-dev\xshell`）里的一个应用」需要什么、现在到哪一步。
>
> 状态：PWA 与宿主适配层已落地并在浏览器里验证（含断网回退）；壳侧 v0.2 能力尚未实现，
> 安装步骤、能力契约与验收清单见 §3 / §4。

---

## 0. 一句话结论

- 音匣现在是**标准远程 PWA**：`manifest.webmanifest` + `sw.js` + 图标 + 离线页，浏览器可安装到桌面、断网可用。
  **线上地址：<https://music-player.xiaochengxu.dev/>**（2026-12-01 发布）。
- 它同时就是 **XShell 的应用描述**：壳只认「URL 安装 + manifest」，同一份 manifest 里的 `x_shell` 块就是权限声明，不需要第二个打包格式。
- 应用侧的桥接层已写好（`web/js/host.js` + `web/host-check.html`），按能力清单自动降级；
  真正直读 `D:\Music`、播 50MB FLAC、开桌面歌词，还差**壳侧 v0.2 的 R1–R5**（见 `docs/XShell-v0.2-能力扩展需求文档.md`）。

---

## 1. 本次落地清单

| 文件 | 作用 |
|---|---|
| `web/manifest.webmanifest` | PWA 清单 + `x_shell` 权限声明（壳安装时读的就是它） |
| `web/sw.js` | Service Worker：应用壳预缓存 + 导航缓存优先（4s 后台更新）+ 静态资源 SWR |
| `web/js/pwa.js` | 注册 SW、build-id 轮询、安装提示、更新提示、离线角标（只有 `index.html` 一个文档；迷你视图同属它） |
| `web/js/sw-register.js` | 只注册 SW（幂等、不轮询、不刷新）：给 `overlay.html` / `host-check.html` 这类伴生窗口用，谁先打开谁把 SW 装上 |
| `web/js/host.js` | 宿主适配层：XShell 能力桥 / 浏览器 File System Access 双实现 |
| `web/host-check.html` | XShell 接入自检页：环境、能力、目录、播放、通知、事件、错误码 |
| `web/offline.html` | 离线兜底页（网络恢复自动重载） |
| `web/icons/*` + `tools/gen_icons.py` | 192/512/maskable/apple-touch 图标，由同一份几何生成 |
| `tools/serve.py` + `tools/serve.ps1` | 本地静态服务（正确 MIME、SW 不缓存） |
| `web/index.html` / `overlay.html` / `host-check.html` | 补 manifest / theme-color / apple 元信息；主文档（含迷你视图）接 `host.js` + `pwa.js`；浮层与自检页只接 `sw-register.js`（SW 按 origin 注册一次，所有同源页面共用） |
| `web/js/app.js` · `web/css/app.css` | 设置页新增「运行环境」卡片（宿主 / 能力 / 安装 / 自检入口） |

---

## 2. PWA 实现要点

### 2.1 manifest

- `start_url` / `scope` / `id` 都写成相对路径（`./index.html`、`./`、`./`）：
  既能部署在站点根，也能部署在任意子路径；XShell 按 manifest URL 解析 `start_url`，同源校验同样通过。
- `display: standalone` + `theme_color/background_color = #0B0C0E`：安装后启动不白闪，和深色 UI 一致。
- `shortcuts`：全部歌曲 / 迷你播放器 / 桌面歌词，长按图标可直达（对应 `index.html#/songs`、`index.html?view=mini`、`overlay.html`）。
- `icons`：192 PNG、512 PNG、512 maskable、SVG。PNG 由 `tools/gen_icons.py` 用 Pillow 从同一份 24 格几何生成，
  与 `index.html` 里的 favicon 完全同源——改设计只改脚本，不手修像素。
- `x_shell`：`min_shell_version` + `permissions`（见 §3.2）。

### 2.2 Service Worker 缓存矩阵（对照 marktext 的取舍）

| 请求 | 策略 | 理由 |
|---|---|---|
| 导航 HTML | **缓存优先** + 后台更新（网络超时 4s，仅作更新用途）→ 本页缓存 → 应用壳 → `offline.html` | XShell 每次开窗都是冷启动，network-first 会把香港入口 RTT 加在「打开」上；缓存优先才能秒开 |
| css / js / 图标 / manifest | stale-while-revalidate（发布构建内 10 分钟内不重复回源） | 没有构建号可依，先给缓存后台更新，下次打开即新版；同一 build-id 内资源不会变，不重复打回源 |
| `/sw.js` | 不拦截 | 更新交给浏览器自己的 SW 更新检查 |
| 媒体字节 | 不经过 SW | 浏览器版走 Blob URL，XShell 版走壳的自定义协议 |

marktext 的版本识别依赖 Next 构建号（Vercel 注释 / Cloudflare 资源指纹）。
音匣是**无构建步骤的多页面静态站点**，所以刻意换了一种更朴素的策略：
`VERSION` 只用于「强制清空全部缓存」，日常发布靠 SWR 自然生效——
代价是部署后的**第一次打开仍是上一版壳**（缓存优先），第二次打开即最新。
需要「这次发布立刻生效」时，把 `web/sw.js` 的 `VERSION` +1 并重新发布。

### 2.3 更新流程

新 worker 不自动 `skipWaiting`：页面提示「新版本已就绪」，用户点「重新载入」→ `SKIP_WAITING` →
`controllerchange` → `location.reload()`。这样不会出现「旧页面跑新缓存」的错配。
另外页面回到前台时会主动 `registration.update()`，长时间挂着的 PWA 也能发现新版本。

### 2.4 安装与离线

- `beforeinstallprompt` → 左下角提示条「安装 / 不再提示」（拒绝后写入 `localStorage`，不再骚扰）；
- `appinstalled` → 提示已安装，`documentElement[data-display-mode=standalone]` 供样式区分；
- **XShell 内不显示「装到桌面」**：壳就是安装入口；但 Service Worker 照常注册，因为壳明确不落地资源，离线完全靠站点自己；
- `file://` 下没有 SW：`host.js` 会把运行环境标为 `file`，设置页如实显示；
- `offline.html` 是最后一道回退；页面底部/顶部还有「离线：显示的是本地缓存」角标。

### 2.5 已验证的事实（本机，Chrome headless + 本地服务）

- 注册日志可见 `GET /sw.js`，随后应用壳 21 个资源全部预缓存成功；
- 杀掉本地服务后 `reload`：2.1s 内由 SW 返回完整界面（截图 `docs/images/pwa-offline.png`）；
- `host-check.html` 显示「Service Worker 已接管（离线可用）」；
- `overlay.html` 原样渲染（只加了 head 元信息）；
- manifest 是合法 JSON、4 个图标齐全（见 §4）。

### 2.6 真实播放：`js/library.js`（File API 版）

目标：先能听歌，不等壳。

- 入口：`<input type=file webkitdirectory>`（浏览器与 WebView2 都支持，不需要特殊权限）；
- 建库：文件名 = 标题，上一层目录 = 专辑，再上一层 = 艺术家；`track.src` 指向 `URL.createObjectURL(file)`；
- 数据层：**覆盖** `window.XPlayerRepo` 的 `getTracks / getTrack / getAlbums / getArtists / search / getDirectories …`，UI 一行不用改；
- 播放层：`mock.js` 的播放器按 `track.src` 分流——有 src 就驱动真实 `<audio>`（timeupdate / loadedmetadata / ended / error），没有 src 仍用假时钟（demo 曲目）；
- 自检：合成 2.5s WAV → `XPlayerLibrary.load([file])` → `audio.src=blob:`、`readyState=4`、`duration=2.50`、`state.durationMs=2500`，拖动/暂停/切歌都走真实音频。

**限制**：File 句柄不跨会话，每次启动需重新选目录。壳 v0.2 的 `fs.dir.pick` 落地后，
把 `pickDir` 换成 grant + `media.open`（`track.src` 换成壳返回的 URL），播放层不变。

### 2.7 示例曲库（仅调试，不再自动载入）

- `web/demo/` 放 4 首公有领域录音（Wikimedia Commons，ffmpeg 转码 128k MP3）+ `manifest.json` + `ATTRIBUTION.md`；
- `library.js` **启动即接管数据层**，顺序：壳 grant 恢复 → （失败就是空曲库）。UI 先显示「正在载入曲库…」，之后是「还没有音乐 + 选择文件夹」；
  **不自动载入示例曲库**：demo 曲目会混进用户的歌曲/专辑/艺术家，空曲库就该是空的。需要时由开发显式调 `XPlayerLibrary.loadDemo()`（`web/test/store-smoke.html` 在用）；
  播放器初始是**空队列**，曲库就绪时 `library.js` 广播 `xplayer:library`，迷你播放器据此补种队列并选中第一首（只选不放，按播放键才发字节）；
- `mock.js` 里那 5000 首原型数据**默认不再冒充用户曲库**，只在 `?mock=1` 时启用（虚拟滚动压测）；默认连这 5000 首都不生成（实测省约 30ms 主线程 / 1.8MB 堆），移除目录后也是空曲库而不是假数据；
- 曲目直接带 `track.src`（同源 URL），播放层不区分 demo / 本地文件 / 壳 grant；
- 示例音频**不进 SW 预缓存**（避免安装时下 20MB+），首次播放走网络，之后浏览器缓存。

### 2.8 启动界面记忆

- `localStorage["xplayer.startupMode"]`：`last`（**默认**，壳与浏览器同一口径：上次停在哪个界面就开哪个）/ `mini` / `main`；
- `localStorage["xplayer.lastMode"]`：由两个页面各自写入；
- `index.html` 的 head 里有一小段内联脚本：命中「mini」就只写 `html[data-view="mini"]`（不换页，`<audio>` 不会销毁）。
  **壳里也是同一个窗口换页面**（迷你播放器 = 应用窗口本身），不再另开小窗 + 最小化主窗；
- 迷你界面里的「完整界面」按钮带 `?view=main`，防止被启动偏好再次弹回迷你。

---

## 3. XShell 接入

### 3.1 壳的模型：为什么「做成应用」= 一个 URL + 一份 manifest

- **安装 = 注册一条记录**：origin + start_url + manifest 快照 + 声明权限（`manifest.rs` / `core.rs`）；
- **会话 = 每次开窗重签 token**，token 只回答「你是谁」，不携带权限；
- **权限 = manifest 声明上限 ∩ 白名单**，用户批准后才进授权表，且每次调用现查（撤销实时生效）；
- **每个 App 独立 WebView2 分区**，卸载时整个分区随目录删掉；
- **壳不落地资源**：离线能力取决于站点自己的 Service Worker——这也是本方案先把 PWA 做扎实的原因。

### 3.2 manifest 契约（v0.1 现状 vs v0.2 需求）

| 字段 | 音匣的取值 | 说明 |
|---|---|---|
| `name` / `short_name` | 音匣 XPlayer / 音匣 | 壳面板与安装审批页展示 |
| `start_url` / `scope` | `./index.html` / `./` | 必须与 manifest 同源（壳会校验） |
| `icons` | 192 / 512 / maskable / SVG | 壳取尺寸最大的 PNG 作为面板图标 |
| `x_shell.min_shell_version` | `"0.2"` | 用到了 v0.2 的 `fs.dir.pick` / `media.open` / `win.chrome`，v0.1 壳会被拒绝安装 |
| `x_shell.permissions` | `fs.dir.external` / `win.overlay` / `window.frameless` / `hotkey.global` / `notify` / `clipboard` | 新增权限需在壳面板「检查更新」时重新审批 |

两个要点：

1. **`min_shell_version` 是硬门槛**：当前取 `"0.2"`（壳 v0.2.0 已发布）。v0.1 壳会直接拒绝安装；
   如果你还留着 v0.1 的旧壳，把这里改回 `"0.1"` 可以装上并降级到 File API / 系统标题栏。
2. **不认识的权限不会阻断安装**：`manifest.rs` 把它们放进 `unknown_perms`，安装审批页显示
   「以下权限本版壳不识别，已忽略」，安装继续。这是有意的前向兼容，不是 bug。

### 3.3 安装步骤（现在就能做）

1. 直接用线上地址 `https://music-player.xiaochengxu.dev/`；本地调试可 `powershell -NoProfile -ExecutionPolicy Bypass -File tools/serve.ps1` 起 `http://127.0.0.1:8787/`（端口被 XShell 的 test-pwa 占用时用 `--Port 8788`）。
2. 托盘 → 面板 → 安装应用 → 填上面的 URL。壳会先请求页面，自动发现 `<link rel="manifest">`。
3. 审批页批准 `fs.dir.external`（直读音乐目录）、`win.overlay`（歌词浮层）、`window.frameless`（自绘标题栏），以及 `notify` / `clipboard`。
   **已装过旧版**：托盘面板 → 音匣 → 检查更新 → 批准新增权限 → 重新打开应用。
4. 打开应用：`window.__XSHELL__` 已注入；设置页「运行环境」显示 `XShell 0.1.0 · 桌面宿主`，五项能力全缺失并给出版本提示。
5. 点「接入自检」进入 `host-check.html` 逐项验证：缺能力时应看到 `EUNSUPPORTED`，
   未获授权时应看到 `EPERM`（而不是静默失败）。

### 3.4 能力探测与降级矩阵

| 能力 | 浏览器（Chrome/Edge） | XShell v0.1 | v0.2-P1 | v0.2-P2 |
|---|---|---|---|---|
| 目录直读 `fs.dir.pick` | File System Access（每次手选，重启需重选） | 无 | ✅ grant 持久化 | ✅ |
| 定点读 `fs.readRange` | `File.slice`（等效） | 无（`fs.read` ≤32MB 且 base64） | ✅ 4MB/次 | ✅ |
| 音频流 `media.open` | Blob URL | 无 | ✅ 自定义协议 + 206 | ✅ |
| 歌词浮层 `win.create` | 降级：Document PiP / 新窗口 | 无 | 无 | ✅ 透明置顶穿透 |
| 事件通道 `ev.publish` | 降级：`BroadcastChannel`（同源） | 无 | 无 | ✅ 壳广播 |
| 窗口控制 `win.chrome` | 无（靠浏览器标题栏） | 无 | ✅ 最小化/最大化/关闭/拖拽/8 方向 resize | ✅ |
| 全局快捷键 `hotkey.bind` | 无 | 无 | ✅ 投递 `hotkey` 事件 | ✅ |
| 系统通知 `notify` | Notification API（需授权） | ✅ WebView2 权限处理器 | ✅ | ✅ |

`host.js` 的规则：一切以 `has(name)` 判断（**不比较版本号**）；能力缺失时抛 `code=EUNSUPPORTED`，
UI 显示原因而不是假装成功。v0.1 的 `sys.info` 没有 `caps` 字段，因此一律按「不可用」处理（保守优先）。

### 3.5 应用侧 API（`web/js/host.js`）

| 方法 | 说明 | 依赖能力 |
|---|---|---|
| `ready` / `state` | 启动时探测 `sys.info`，失败也不抛，记录在 `state.error` | — |
| `has(name)` / `capabilities()` | 能力探测 | — |
| `pickDir(label, mode)` | 选目录拿 `grant_id`；浏览器下降级 `showDirectoryPicker` | `fs.dir.pick` |
| `listDir(grant, rel?)` | 列目录（壳里走 `fs.list`） | 基线 `fs.own` |
| `readRange(grant, rel, offset, len)` | 定点读，返回 `Uint8Array` + 实际长度/总大小 | `fs.readRange` |
| `openMedia(grant, rel)` | 拿可直接喂给 `<audio>` 的 URL | `media.open` |
| `publish(topic, data)` / `onEvent(fn)` | 多窗口事件通道（挂 `window.__XSHELL_EV__`） | `ev.publish` |
| `notify(title, body)` | 系统通知（标准 Notification API） | 权限 `notify` |
| `call(cap, args)` | 原始桥调用，错误已归一化成 `{code, message}` | — |

浏览器降级不是摆设：`pickDir` 用 File System Access 句柄实现了 `listDir` / `readRange` / `openMedia`，
所以 `host-check.html` 在普通 Chrome 里也能完整走一遍「选目录 → 列目录 → 播放」。

### 3.6 自检页（`host-check.html`）预期结果

| 区块 | 浏览器里的预期 | XShell v0.1 里的预期 |
|---|---|---|
| 运行环境 | 浏览器 / 无能力桥 / SW 已接管 | XShell 0.2.0 / `window.__XSHELL__.call` |
| 能力探测 | 6 项全「缺失」 | 6 项全「可用」（v0.2 有 caps） |
| 选择音乐目录 | 弹浏览器目录选择框 | `EUNSUPPORTED`（或未授权时 `EPERM`） |
| 广播事件 / 通知 | `EUNSUPPORTED` / 需网页授权 | `EUNSUPPORTED` / 按壳批准结果放行 |
| 调用日志 | 每次调用带时间戳与错误码 | 同上，可用错误码验证安全边界 |

### 3.7 壳侧现状（2026-12-01，v0.2.0 已构建）

XShell `v0.2.0` 已经实现并自测通过（`cargo test --all-targets` 94 项、`fmt`/`clippy` 0 warning、`check-exe` 7 项 PASS）：

| 能力 | 状态 | 播放器用法 |
|---|---|---|
| `fs.dir.pick` + `fs.list` | ✅ 外部目录 grant，`PRAGMA user_version` 迁移 | 设置里选一次 `D:\Music`，重启自动恢复 |
| `fs.readRange` | ✅ ≤4MB/次 | 预留给标签/封面扫描 |
| `media.open` + `music://` 协议 | ✅ Range/206/HEAD，TTL + 句柄上限 | 播放器按 `track.grant + rel` 异步换 URL |
| `sys.info.caps` + `bridge_version` | ✅ | `host.js` 只按 caps 判断 |
| `win.create/set/close/list` + `ev.publish` | ✅ | 桌面歌词浮层的下一块拼图 |
| `hotkey.*` | ✅ | 可选：全局快捷键 |

本仓库这轮又给壳补了两项（都在 `window.frameless` 权限下）：

- **`win.chrome`**：`minimize` / `toggle_maximize` / `close` / `start_drag` / `state`（只读查询是否最大化），
  主窗口原生控制，无边框时由网页自绘标题栏调用。`toggle_maximize` 与 `state` 都返回
  `{ ok, maximized }`；最大化状态被系统改掉（Win+↑ / 拖到屏幕边缘 / 双击原生标题栏）时壳会推
  `win.state { maximized }`，页面订阅 `window.__XSHELL_EV__` 即可切换「最大化 / 还原」图标（壳 0.5.7+）；
- **窗口图标**：`open_app` 用安装时缓存的 manifest PNG 设置窗口图标（`png` crate 解码 → `tao::window::Icon`），失败回退 exe 图标。

仍然没做的：桌面歌词浮层与主窗口的联动（`win.create` + `ev.publish` 已就位，但播放器还没写歌词窗逻辑）；
以及「应用窗口图标在壳面板里也显示」这类细节。


### 3.8 先做的 spike（决定 R3 成败）

在壳的 `test-pwa/` 里加一个 20 行的自定义协议 handler，页面放
`<audio src="https://music.localhost/m/test">`，验证 WebView2 对媒体元素的 Range 行为：
`206` + `Content-Range`、`bytes=a-`、后缀 `bytes=-n`、`HEAD`、拖动 seek。
**这个 spike 不通过，R3 的方案就要改**（退路是 `file://` + 每 App 临时目录，但会失去授权粒度）。

### 3.9 部署（已上线）

**https://music-player.xiaochengxu.dev/** 已经跑在既有演示入口上，没有新增任何基础设施：

| 层 | 位置 | 说明 |
|---|---|---|
| DNS | Cloudflare `*.xiaochengxu.dev → 190.92.241.251`（DNS-only） | 泛域记录早已存在，**新增子域不改 DNS** |
| 香港入口 | `190.92.241.251:443`，vhost `xiaochengxu.dev.conf` | 泛域证书 + 反代 `frps 20072`，**本次未动** |
| 隧道 | mf01 容器 `zhai-frpc`（tcp 8088 → 20072） | **本次未动** |
| 分发 | mf01 `zhai-demo-router:8088`，按 Host 分发 | 新增 vhost `90-music-player.conf` |
| 站点目录 | mf01 `~/zhai-demo/nginx/html/music-player/` | 由 `tools/deploy-xiaozhai.ps1` 发布 |

发布脚本（音乐播放器仓库）：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File tools/deploy-xiaozhai.ps1            # 打包 web/ → scp → 解压 → nginx -t/reload → 公网校验
powershell -NoProfile -ExecutionPolicy Bypass -File tools/deploy-xiaozhai.ps1 -SkipConf # 只更新静态文件（不动 vhost）
```

vhost 源文件：[deploy/xiaozhai/90-music-player.conf](../deploy/xiaozhai/90-music-player.conf)，要点：

- `location / { try_files $uri $uri/ =404; }`：多页面静态站**不做 SPA 兜底**，避免相对资源路径错位；
- `Cache-Control: no-cache` 统一：css/js/图标不带内容哈希，发布即覆盖；SW 与 manifest 更不能缓存；
- `/manifest.webmanifest` 显式 `application/manifest+json`（nginx 自带 mime.types 不含该扩展名）；
- 不重复加 `X-Robots-Tag`：香港入口已统一加 `noindex`。

浏览器安装仍要求 HTTPS（localhost 例外）；离线能力由站内 SW 承担——壳不落地资源（XShell 已知限制）。

### 3.10 迷你播放器（单文档多视图，不是第二个页面）

- **迷你 = 同一个文档里的第二个视图**：`<html data-view="main|mini">` + `#mini-view`（DOM 常驻 `index.html`）。
  以前是 `location.replace("mini.html")` 换页，换页会销毁 `<audio>` ⇒ 切档必断播；现在切视图只切显示，
  同一个 `<audio>` 继续放，进度连续（`test/view-switch-smoke.html` 断言 `currentTime` 连续、元素同一性）；
- 启动界面默认「记住上次」（壳与浏览器同一口径）：head 内联脚本只写 `data-view` 与 `xplayer.lastMode`，
  **不发第二次导航**；深链用 `index.html?view=mini` / `?view=main`；
  迷你 DOM 由 `mini.js` 首次进入时 `XPlayerMiniView.init()`（幂等），隐藏时停可视化 rAF；
- 侧栏小窗图标 = `setView("mini")` + `win.chrome set_size(360×560)`；「完整界面」反向：
  `setMainSize(完整尺寸)` + `setView("main")`；迷你标题栏的齿轮 = 直接回完整界面并进 `#/settings`；
- **列表 = 整窗展开/收缩**：`win.chrome set_size { width, height, anchor:"east" }` 把窗口整体拉到
  800×560，再点收起回 360×560。宽高是逻辑像素；`anchor:"east"` 表示右边缘不动、窗口往左长——
  页面拿不到原生窗口边框宽度，自己算 x 会每切一次漂几个像素。壳改完还会把窗口夹进当前显示器，
  并把尺寸写回 `window_prefs`，下次开窗直接是上次的大小；
- 老壳不认尺寸时空：`mini.css` 用 `@media (max-width: 799px)` 把列表改成覆盖式抽屉，仍然可用，不会「挤一块」；
- 拖拽 / 边缘改尺寸 / 最小化直接走 `win.chrome`（`start_drag` / `start_resize` / `hide_to_tray`），
  和完整界面同一套原生手感（`#resize-frame` 两视图共用一份，绑定只有一处）；
- 桌面歌词浮层仍由主窗口创建（迷你视图就是主窗），`ev.publish` 的状态也由它推；
  播放器只在存在浮层时广播（用 `win.list` 维护计数），避免空转撞壳的 30 次/秒限流；
- **运行时/引擎/快捷键都只有一份**：`index.html` 是唯一装配 `mock.js` 的文档；`sources.js` / `cache.js` /
  `plugins.js` / `lyric.js` 天然同时服务两个视图，不再有「某页少装一个脚本就废一个功能」这类差异。
  `tools/check-ui-hooks.js` 守着：只有一个播放引擎、运行时装配顺序、视图契约、`mini.css` 全局选择器必须作用域化。

### 3.11 桌面歌词浮层（win.create + ev.publish）

壳侧 R4/R5 已就绪，播放器侧接线如下：

| 环节 | 实现 |
|---|---|
| 打开 | 设置 → 歌词 → 启用桌面歌词窗 → `host.openOverlay("lyric", "overlay.html", {...transparent/topmost/frameless/skip_taskbar})` |
| 位置/尺寸 | 壳 `overlay_prefs` 持久化；拖拽时用 `win.set {x,y}`（物理像素）节流更新 |
| 穿透 | 浮层锁定态调用 `win.set { click_through: true }`；编辑态 `false` |
| 编辑/穿透切换 | 主窗口 `hotkey.bind("Ctrl+Alt+O","toggle-lyric-edit")` → 壳向全部窗口投递 `hotkey` 事件 → 浮层切换 |
| 状态同步 | 主窗口 `ev.publish(topic:"xplayer.sync", data:{state,track,lyric}, target:"others")`；浮层按钮反向发 `overlay-cmd` |
| 关闭 | 浮层发 `overlay-cmd{cmd:"close"}` → 主窗 `win.close("overlay:lyric")` + 偏好置 false |
| 兜底 | 若 `hotkey.global` 未批/绑定失败，浮层不进入「锁定 + 穿透」，避免用户点不回来；壳的 `Ctrl+Alt+L` 仍是穿透总开关 |

浮层与主窗口是两个 WebView2 实例，**没有共享 JS 上下文**；`ev.publish` 是唯一可靠通道（BroadcastChannel 在壳里不可靠，浏览器里保留作为降级）。

---

## 4. 验收清单

**生产环境（2026-12-01，线上实测）**

- [x] `https://music-player.xiaochengxu.dev/` → 200（`Cache-Control: no-cache`，单条 `X-Robots-Tag`）；
- [x] `/manifest.webmanifest` → 200 + `application/manifest+json` + `no-cache`；`/sw.js` → 200 + `no-cache`；
- [x] `/overlay.html` / `/host-check.html` / 图标 / CSS 全部 200；未知路径 404；
- [x] 线上 SW 预缓存实证：router access log 中 `/sw.js` 之后跟随 20 个应用壳资源（referer 为该站 sw.js），随后 304 复用；
- [x] 真实浏览器打开线上站：`host-check.html` 显示「Service Worker 已接管（离线可用）」；
- [ ] 真实 Chrome/Edge 点「安装」→ 开始菜单出现音匣（headless 无法验证安装弹条，需手工点一次）。
- [ ] 桌面歌词：打开浮层 → 编辑态 8 秒后锁定穿透；`Ctrl+Alt+O` 切回编辑；拖动位置重启后恢复；
- [ ] 桌面歌词：浮层按钮（上一首/播放/下一首）能控制主窗口；关闭浮层后设置页开关同步为关。
- [x] 空曲库：不自动载入示例曲库，直接显示「还没有音乐 + 选择文件夹」（2026-12-05 调整；此前会自动出现 4 首 demo，混进用户曲库）；
- [ ] 迷你播放器：上次停在迷你时启动即迷你（同一窗口）；侧栏小窗图标 = 切回迷你档位、迷你「完整界面」= 撑大后换页；拖拽/边缘改尺寸/托盘隐藏走 `win.chrome`，与大播放器同手感；
- [ ] 点列表 → 整窗从 360×560 展开到 800×560（右边缘不动），再点收起 → 缩回 360×560；老壳不认尺寸时列表以抽屉形式覆盖播放器；

**本机浏览器（已执行）**

- [x] `sw.js` 注册成功，应用壳 20 个资源预缓存；
- [x] 断网 reload 仍完整渲染（2.1s 内，来自缓存）；
- [x] `overlay.html` / `host-check.html` 均正常打开与离线可用；迷你视图（`index.html?view=mini`）同样离线可用；
- [x] manifest 合法 JSON，192/512/maskable/SVG 四个图标可生成；
- [x] 设置页「运行环境」正确识别浏览器环境并显示 5 项能力缺失；
- [x] 本地曲库自检：合成 WAV → 载入 → 真实 `<audio>` 取得 duration 并驱动播放状态；
- [x] 设置页新增「选择音乐文件夹」与「启动时打开」；迷你界面新增「选择音乐文件夹 / 完整界面」；
- [ ] 真实 Chrome/Edge 里点「安装」→ 开始菜单出现音匣（headless 无法验证安装弹条，需手工确认一次）。

**XShell（v0.2 落地后逐条执行）**

- [ ] v0.1 安装本应用成功，审批页出现两条「不识别」提示（预期）；
- [ ] 设置页识别 `XShell` 环境，5 项能力全缺失；
- [ ] 自检页：未获批 `fs.dir.pick` 时返回 `EPERM`，`media.open` 返回 `EUNSUPPORTED`；
- [ ] v0.2-P1：选择 `D:\Music` 得到 grant，重启壳仍有效；50MB FLAC 播放 + seek 首字节 < 300ms；读文件头 256KB 不报 `ETOOLARGE`；
- [ ] v0.2-P2：桌面歌词窗透明/置顶/点击穿透、不进任务栏；主窗口 `ev.publish` 到浮层 < 16ms。

---

## 5. 已知限制与下一步

- 播放器数据层仍是 mock（`web/js/mock.js`），引擎（WASM / `<audio>`）尚未接入；
  `host.js` 只提供能力，不含曲库扫描、索引与播放队列改造——那是 M0/M1 的工作量。
- 浏览器里 File System Access 的目录句柄重启后失效（浏览器限制），这正是「为什么还要一个壳」的直接理由。
- SW 采用无构建号策略：部署后第一次访问可能仍是旧静态资源，第二次即最新；
  发布必须即时生效时，把 `web/sw.js` 的 `VERSION` +1（会清空旧缓存）。
- 应用窗口图标仍沿用 exe 图标（壳的已知限制），manifest 图标目前只用于壳面板。
- 下一步建议顺序：① 壳侧 R3 spike → ② P1（R1/R2/R3/R6）→ ③ 播放器接 host.js 做实曲库 → ④ P2 桌面歌词。

---

## 附：验证截图

- `docs/images/pwa-home.png` 曲库主界面
- `docs/images/pwa-settings.png` 设置页「运行环境」卡片
- `docs/images/pwa-host-check.png` 接入自检页
- `docs/images/pwa-offline.png` 断网后由 SW 返回的界面
- `docs/images/pwa-mini.png` / `docs/images/pwa-overlay.png` 迷你播放器与歌词窗
- `docs/images/live-home.png` / `live-settings.png` / `live-host-check.png` 线上生产站（https://music-player.xiaochengxu.dev）