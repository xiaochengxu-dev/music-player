# 音匣 XPlayer

本地音乐播放器的**高保真界面原型 + PWA + XShell 宿主适配层**。纯静态（HTML/CSS/JS），无构建步骤。

- 界面：曲库 / 专辑 / 艺术家 / 歌单 / 正在播放 / 设置，虚拟滚动、播放条、队列抽屉、桌面歌词预览；
- PWA：可安装到桌面、断网可用（manifest + Service Worker + 图标 + 离线页）；
- XShell 接入：同一份 manifest 声明壳权限，`js/host.js` 做能力探测，`host-check.html` 可逐项自检。

> 当前曲库数据来自 `web/js/mock.js`（静态演示数据），播放引擎尚未接入；
> 完整产品规划见 `docs/音乐播放器-可行性与架构建议.md`。

**线上地址：<https://music-player.xiaochengxu.dev/>**（mf01 静态托管，Cloudflare → 香港泛域入口）。

## 快速开始

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File tools/serve.ps1              # 默认 http://127.0.0.1:8787/
python tools/serve.py --port 8788 # 端口被占用时换一个
```

打开 <http://127.0.0.1:8787/>。需要 Python 3（脚本会把 `.webmanifest` 映射为正确 MIME）。

## 部署（生产）

生产站跑在 mf01 的 `~/zhai-demo/nginx/html/music-player/`，vhost 是 `90-music-player.conf`（源文件在本仓库 `deploy/xiaozhai/`）。

**正常发布 = 直接 push**，没有别的步骤：

```
git push origin main
  → GitHub webhook（https://webhook.xiaochengxu.dev/hooks/github）
  → mf01 上的 webhook 服务：HMAC 校验 → 入队 → 串行执行本仓库的发布流水线
  → fetch 这个 commit → 校验 → 注入 build-id → rsync → nginx reload（改了 vhost 才 reload）
  → 线上自校验（build.json / sw.js VERSION / 首页 / manifest）
```

- 流水线定义在 **`xiaochengxu-dev/webhook`** 仓库的 `projects/music-player.sh`，改发布步骤去那边改；
- 发布失败的作业不会动线上，日志在 mf01 `~/webhook/logs/jobs/`（`bash ~/webhook/bin/ctl.sh status` 看队列）；
- 校验门禁：`node --check` 全部 JS、manifest 必须是合法 JSON、`sw.js` 预缓存清单里的文件必须都存在。任一条不过就**不发布**。

手动兜底（webhook 服务挂了 / 本地调试）：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File tools/deploy-xiaozhai.ps1            # 注入 build-id → scp → 解压 → nginx -t/reload → 线上核对
powershell -NoProfile -ExecutionPolicy Bypass -File tools/deploy-xiaozhai.ps1 -SkipConf # 只更新静态文件（仍注入 build-id）
powershell -NoProfile -ExecutionPolicy Bypass -File tools/deploy-xiaozhai.ps1 -DryRun   # 只在本地产出注入后的产物，不发布
```

> 2026-12-01 修：兜底脚本以前**不注入 build-id**。手工发一次会把线上打回
> `content="__BUILD_ID__"` + `sw.js VERSION = "v14"`，`pwa.js` 看到占位符直接跳过轮询，
> 「发布后自动刷新」整段失效，缓存名也不再随发布轮换。现在脚本按 webhook 的口径注入
> `build.json` / `sw.js VERSION` / 每个页面的 `<meta name="build-id">`，并在发布后核对线上值，
> 对不上直接失败。

链路：Cloudflare DNS → 香港 `190.92.241.251:443` → frps `20072` → mf01 `zhai-frpc` → `zhai-demo-router:8088` 按 Host 分发。
**新增一级子域不用改 DNS / 香港 / frp，只改 mf01 的 router 配置**（见 `D:\xiaozhai.dev\qcloud\xiaozhai-dev`）。

缓存口径：`css/js/图标` 不带内容哈希，服务器统一 `no-cache`；SW 与 manifest 同样 `no-cache`；离线缓存由站内 `sw.js` 负责。

压缩口径：文本资源在 `deploy/xiaozhai/90-music-player.conf` 的 server 块开 `gzip`（`text/html` 默认、其余显式列，
`gzip_vary on` + `gzip_static on`）。实测站内文本约 400 KB → gzip 后约 110 KB（`app.js` 121 KB → 30 KB，
`app.css` 61 KB → 10 KB）。`/build.json` 只有 200 B，低于 `gzip_min_length`，仍然明文。

传输层现状（2026-12-01 实测）：

| 项 | 现状 | 说明 |
|---|---|---|
| HTTP/2 | ✅ | 香港入口 vhost `listen 443 ssl http2`，ALPN 协商 `h2`；curl（无 nghttp2 的 Windows 版）会退回 1.1，浏览器走 h2 |
| HTTP/3 | ✅ | 香港入口 `xiaochengxu.dev.conf` 已 `listen 443 quic` + `Alt-Svc: h3=":443"; ma=3600`（443/udp 与 `00-sites.conf` 的 quic 监听共用套接字）。2026-12-01 用 aioquic 客户端实测：QUIC 握手 + ALPN `h3` + `GET /build.json` 返回 200，端到端可用。DNS 仍是 DNS-only，不经 CDN |
| gzip / brotli | gzip ✅ / brotli ❌ | 站点 vhost 开 gzip；nginx 镜像没编 brotli 模块，要 brotli 得换镜像或走 CDN |

> 同步状态（2026-12-01 实测）：香港入口 `hk/xiaochengxu.dev.conf` 与 mf01 的 `mf01/nginx/conf.d/90-music-player.conf`
> 都已和线上逐行核对一致（`listen 443 quic` / `Alt-Svc` / gzip 都在），回滚可以照仓库副本走。



### build-id：发布后浏览器自己换到新版

每次发布会注入一个 build-id（`20261201T031858Z-16d9e0c` 形式，时间 + commit 短 sha），落在三处：

| 位置 | 作用 |
|---|---|
| `build.json` | 线上当前构建（`Cache-Control: no-store`，SW **不拦截**） |
| `sw.js` 的 `const VERSION` | 缓存名随 build-id 变，旧缓存在新 SW activate 时清掉 |
| 各页面 `<meta name="build-id">` | 页面自证版本（本地开发是 `__BUILD_ID__`，前端跳过轮询） |

`js/pwa.js` 每 60 秒（以及标签页重新获得焦点时）比对一次 `build.json` 与页面 meta：
**后台标签页直接刷新；前台弹「新版本已发布，3 秒后自动刷新」（可点「稍后」）**。
刷新前会先让新 SW 接管，避免导航命中旧壳白刷一轮；用 `sessionStorage` 记尝试次数，防止「旧页面 ↔ 新 build」来回刷。

两个补充（2026-12-01）：

- **迷你视图也装配 PWA**：壳里默认启动就是 `index.html`（head 脚本只写 `data-view`，不再换页），
  `pwa.js` 一定跑；`mini.css` 里还有提示条/离线角标样式。
- **播放中不自动刷新**：自动刷新会销毁 `<audio>`（用户自己文件夹里的曲目要重扫），所以检测到正在播放时
  只弹提示、等 `pause` / `ended` 再刷；点「稍后」连这个等待也取消。


## 空曲库就是空态

没选过音乐目录时，应用**不会**塞给你任何示例/演示曲目：歌曲、专辑、艺术家都是空的，
显示「还没有音乐 → 选择文件夹」。示例曲库只保留给开发调试（`XPlayerLibrary.loadDemo()`、
`web/demo/` 里的 4 首公有领域录音，来源见 [web/demo/ATTRIBUTION.md](web/demo/ATTRIBUTION.md)）。

## 放你自己的音乐（XShell grant / 浏览器 File API）

1. 打开应用 → 设置 → **曲库目录 → 选择音乐文件夹**；
2. 选 `D:\Music` 这类目录，曲目按「上一层 = 艺术家、本层 = 专辑、文件名 = 标题」建索引，双击即播（FLAC / MP3 / M4A / OGG / WAV…）；
3. 播放走真实 `<audio>`（拖动进度、音量、上一首/下一首、循环、随机都生效）；`?mock=1` 的压测数据用假时钟，方便看界面。

- **在 XShell v0.2 里**：点「选择音乐文件夹」会弹壳的系统目录框，选完把 `grant_id` 记在本地，**重启自动恢复**（目录被移走 / 授权被撤销时自动清掉）；
- **在浏览器里**：走 `<input webkitdirectory>`，File 句柄不跨会话，每次启动要重选一次。

播放层按 `track.src`（Blob）或 `track.grant + track.rel`（壳 `media.open`）分流，两条来源的 UI 完全一致。
已装旧版应用需要先：托盘面板 → 音匣 → **检查更新** → 批准 `fs.dir.external` 等新增权限。

## 歌单 / 入库曲目怎么存（重启、重装、换机）

三级落盘，**不需要你操作**：

| 级 | 位置 | 覆盖 |
|---|---|---|
| localStorage | 浏览器存储 | 关窗重开 |
| `library.json` | `<DataRoot>/apps/<app_id>/data/`（壳；写前留 `library.json.bak`） | 崩溃、重启、壳升级 |
| 导出文件 | 设置 → 数据与备份 → 导出 `.json` | 卸载重装、换机器 |

- **壳 v0.5.10 起，卸载默认保留配置与应用数据**：重装同一个应用后歌单/入库曲目直接回来；
  壳也没装新版时，卸载会删数据目录，那就靠导出的 `.json` 导入回来（合并式，不覆盖现有歌单）。
- **音乐目录授权属于权限，卸载即失效**，重装后要点一次「选择音乐文件夹」。曲目 id 是
  「相对路径的哈希」，所以**重选同一个目录**歌单能逐首对上；把文件挪到别的目录结构下，
  对应曲目会显示「不可用」而不是错播。
- 保存失败不再静默：设置页「数据与备份」会显示原因（浏览器存储满 / 数据目录写不进去）。
- 导出文件里只有歌名、来源 id、歌单结构，**不含账号密码或插件凭据**。

## 安装为 PWA

1. 用 Chrome / Edge 打开上面的地址（HTTPS 或 localhost）；
2. 点地址栏的安装图标，或左下角提示条里的「安装」；
3. 之后断网也能从开始菜单打开（应用壳已被 Service Worker 缓存）。

## 启动时打开哪个界面

设置 → 播放 → **启动时打开**：

- **记住上次**（默认）：上次停在完整界面 / 迷你播放器，下次开哪个；
- **完整界面** / **迷你播放器**：固定一个（迷你界面里点「完整界面」可切回来，不会来回跳）。

## 迷你播放器（单文档多视图）

- 迷你播放器**不是一个单独页面**，而是同一个文档里的第二个视图（`html[data-view="mini"]`）：
  顶栏小窗图标 / 设置 → 播放 → **迷你播放器窗 → 打开** 会把窗口缩到迷你档位（360×560）并切视图，
  **不换页、不销毁 `<audio>`** ⇒ 切档播放不中断、进度接着走；
- 迷你界面点「列表」= 整窗加宽到 800×560，再点收起缩回 360×560；
  「完整界面」（或标题栏的齿轮图标=直达设置）就切回主视图，窗口恢复上次大小；
- 迷你队列支持行内 **上移 / 下移 / 移出**，表头垃圾桶 = 清空（保留当前曲）；
- 拖拽 / 边缘改尺寸 / 最小化走 `win.chrome`（`start_drag` / `start_resize` / `hide_to_tray`），和完整界面同一套原生手感；
  老壳不认尺寸时列表退化成覆盖式抽屉，仍然可用；
- 启动时打开 = **记住上次**（默认，壳与浏览器同一口径）：上次停在迷你，下次同一个窗口首帧就是迷你视图
  （`index.html` 的 head 脚本只写 `data-view`，不再 `location.replace`）；深链用 `index.html?view=mini` / `?view=main`；
- 两视图共用同一套运行时与同一个播放引擎：在线试听、入库/试听缓存、插件、歌词、快捷键表都只有一份；
  `tools/check-ui-hooks.js` 守着「只有一个播放引擎 / 运行时装配顺序 / 视图契约 / 样式作用域」。

## 桌面歌词（XShell v0.2）

- 设置 → 歌词 → **启用桌面歌词窗**：壳里调用 `win.create` 开一个透明、置顶、不进任务栏/Alt+Tab 的浮层（`overlay.html`）；
- 首次打开进入编辑态 8 秒（拖动 / 调字号 / 关闭），之后自动锁定并**点击穿透**；
- 全局快捷键 **`Ctrl+Alt+O`** 随时切换编辑 / 穿透（焦点在别的应用里也能按）；壳另外保留 `Ctrl+Alt+L` 作为穿透总开关（逃生舱）；
- 同步：主窗口用 `ev.publish`（topic `xplayer.sync`）推播放状态 + 歌词，浮层按钮反向发 `overlay-cmd`；
- 位置按壳的 `overlay_prefs` 持久化（物理像素），重启恢复；
- 需要权限：`win.overlay` + `hotkey.global`。

## 窗口外观（XShell v0.2）

- 批准 `window.frameless` 后，系统标题栏换成应用内 32px 自绘栏：品牌图标 + 「音匣 XPlayer」+ 最小化 / 最大化 / 关闭；
- 拖拽标题栏走壳的 `drag_window()`（网页里 `window.moveTo` 在 WebView2 不可靠）；
- 窗口四边/四角有 8 个透明热区，拖拽改尺寸走 `start_resize` → tao `drag_resize_window`；
- 壳会用 manifest 里缓存的 192/512 PNG 设置窗口图标，Alt+Tab / 任务栏不再是默认图标；
- 新桥能力 `win.chrome`（权限 `window.frameless`）：`minimize` / `toggle_maximize` / `close` / `start_drag`；
- 迷你播放器同样支持无边框：标题栏拖拽、最小化、关闭都走壳。

## 秒开

**SW 是按 origin 注册一次、`scope=./`，之后同源所有页面共用**——不需要每个窗口各写一套。
需要「页面自己装配」的只有两类脚本：

| 页面 | 脚本 | 做什么 |
|---|---|---|
| `index.html` | `js/pwa.js` | 注册 SW + build-id 轮询 + 安装/更新提示 + 离线角标（长期驻留的主界面；迷你视图同属这个文档） |
| `overlay.html` / `host-check.html` | `js/sw-register.js` | 只注册 SW（幂等、不轮询、不刷新自己）：它们是伴生窗口，**谁先打开谁把 SW 装上**；不弹更新提示，避免把歌词浮层/自检页刷掉 |
| `offline.html` | 内联脚本 | 纯兜底页，不注册 |

- Service Worker 把**导航**改成「缓存优先 + 后台更新」：本机有应用壳时立刻返回，不再等香港入口的 RTT（弱网下原来还要等 4s 超时）；
- 静态资源仍走 stale-while-revalidate，发布后后台自动更新，下次打开即最新；
  但**同一 build-id 内 10 分钟不重复回源**（缓存条目带 `x-sw-cached-at`；同一版本资源不会变，
  每页每个资源都打一跳香港→frp→mf01 是白烧。本地开发 `VERSION` 是手写值，不节流，改文件立刻生效）；
- 需要「这次发布立刻生效」时，把 `web/sw.js` 的 `VERSION` +1（会清掉旧缓存）；正常发布由流水线注入
  build-id，缓存名每次自动轮换；
- 预缓存给每个资源单独 15 s 超时：香港链路/系统代理抽风时，单个请求卡住不会让新 SW 永远停在
  `installing`（那会导致「没有 controller、每次打开都回源、离线失效」）；失败的资源下次访问再补。
- 文本资源走 gzip（约 400 KB → 约 110 KB），首次安装 / SW 更新的预缓存下载量随之下降；
- 冷启动链路实测：TCP 29 ms + TLS 61 ms + 首字节 113 ms（上海 → 香港 → frp → mf01），
  静态资源复用连接后每请求约 45 ms（frp 每连接一跳），所以「装完之后」的打开基本只花解析/渲染时间。


## 装进 XShell

1. 直接装线上地址（本地调试时再起 `powershell -NoProfile -ExecutionPolicy Bypass -File tools/serve.ps1`）；
2. XShell 面板 → 安装应用 → 填 `https://music-player.xiaochengxu.dev/`（本地调试用 `http://127.0.0.1:8787/`）。壳会自动发现 `<link rel="manifest">`；
3. 审批页批准 `fs.dir.external`（直读音乐目录）、`win.overlay`（歌词浮层）、`window.frameless`（自绘标题栏）、
   `hotkey.global`（歌词窗编辑/穿透快捷键），以及 `notify` / `clipboard`；
4. 打开设置页可看到「运行环境」卡片；点「接入自检」进入 `host-check.html` 验证能力与错误码。

> 直读本地曲库、音频流播放、桌面歌词浮层需要 XShell v0.2 的 R1–R5，
> 见 `docs/XShell-v0.2-能力扩展需求文档.md` 与 `docs/PWA与XShell接入方案.md`。

## 目录

```
web/
  index.html             唯一文档：完整界面 + 迷你视图（html[data-view] 切换，不换页）
  overlay.html           桌面歌词浮层
  host-check.html / source-check.html / plugin-check.html   自检与诊断页
  manifest.webmanifest   PWA 清单 + x_shell 权限声明
  sw.js                  Service Worker（应用壳预缓存 / 导航缓存优先+后台更新 / 静态 SWR）
  offline.html           离线兜底页
  js/  app.js  mini.js  mock.js  host.js  sources.js  cache.js  plugins.js  lyric.js  library.js  prefs.js  ui.js  pwa.js
  css/ tokens.css  ui.css  app.css  mini.css
  icons/                 icon.svg + 192/512/maskable/apple-touch PNG
test/
  view-switch-smoke.html 视图切换自检（同源 iframe 驱动 index.html，断言切视图不重建 audio）
  plugin-harness.html / fixtures/  插件加载器冒烟夹具
  lab-audio.html         听感对照实验台（开发用，不进发布面）
tools/
  serve.py  serve.ps1        本地静态服务
  gen_icons.py               生成 PWA 图标（需要 Pillow）
  deploy-xiaozhai.ps1        发布到 https://music-player.xiaochengxu.dev
deploy/xiaozhai/
  90-music-player.conf       mf01 上的 nginx vhost 源文件
docs/
  PWA与XShell接入方案.md      PWA 实现 + 壳接入步骤 / 验收清单
  XShell-v0.2-能力扩展需求文档.md  壳侧待实现能力（R1–R9）
  音乐播放器-可行性与架构建议.md
  播放器-UI设计文档.md
docs/images/           文档截图（被 README/docs 引用的那些）
```

## 文档

- [PWA 与 XShell 接入方案](docs/PWA与XShell接入方案.md)
- [XShell v0.2 能力扩展需求文档](docs/XShell-v0.2-能力扩展需求文档.md)
- [播放器可行性与架构建议](docs/音乐播放器-可行性与架构建议.md)
- [播放器 UI 设计文档](docs/播放器-UI设计文档.md)

## 验证记录

- `node --check` 覆盖全部脚本（app / mock / mini / host / pwa / sw）通过；
- Service Worker 注册成功，应用壳 20 个资源预缓存；杀掉本地服务后 reload 仍完整渲染；
- 设置页「运行环境」在浏览器里正确显示 5 项壳能力缺失；自检页的错误码路径（`EUNSUPPORTED` / 通知权限）可复现；
- 线上（2026-12-01 发布）：`https://music-player.xiaochengxu.dev/` → 200；`/manifest.webmanifest` → `application/manifest+json` + `no-cache`；`/sw.js` → 200 + `no-cache`；未知路径 404；
- 线上 SW 预缓存有实证：router access log 里 `/sw.js` 之后跟着应用壳资源，请求 referer 均为 `https://music-player.xiaochengxu.dev/sw.js`；真实浏览器里 `host-check.html` 显示「Service Worker 已接管」；
- 2026-12-01 传输层复核（`curl -D` / `openssl s_client` / 香港 `nginx -V` / aioquic）：
  - 修复前：`Accept-Encoding: gzip` 下 `/js/app.js` 仍是 `Content-Length: 120896` 且无 `Content-Encoding` → 全链路无压缩；
  - 修复前：线上 `sw.js` 是 `VERSION = "v14"`、首页 meta 是 `__BUILD_ID__`，而 `build.json` 是 `20261201T042543Z-4453efa` → 那次是手工脚本发的，build-id 注入被绕过，自动刷新失效；
  - 现在：`/js/app.js` 121,030 B → 29,643 B、`/` 11,296 B → 3,382 B、`/css/app.css` 61,298 B → 9,750 B（`Content-Encoding: gzip` + `Vary: Accept-Encoding`）；
  - 现在：所有响应带 `Alt-Svc: h3=":443"; ma=3600`；aioquic 实测 QUIC 握手 + ALPN `h3` + `/build.json` 200（首次握手 188 ms，含版本协商）；
  - 现在：`build.json` = `sw.js VERSION` = 首页 meta（`20261201T060637Z-4453efa-dirty`），`build.json` 仍 `no-store`；
  - vhost 打开 gzip 前先用 `nginx:1.30-alpine` 容器验证过语法与压缩行为，发布后线上复测一致；
  - `tools/deploy-xiaozhai.ps1 -DryRun` 注入结果核对：5 个页面 meta + `sw.js VERSION` + `build.json` 都是同一个 build-id，中文未乱码（PS 5.1 读写显式走 UTF-8）。
- 本地曲库自检：合成 2.5s WAV → `XPlayerLibrary.load([file])` → `audio.src=blob:`、`readyState=4`、`duration=2.50`、`state.durationMs=2500`；
- 壳模式自检（模拟 XShell v0.2 宿主）：grant 扫描出 2 首 → 艺术家/专辑正确 → `media.open` 异步换 URL → `readyState=4`、播放状态与时长同步；
- XShell v0.2.0 已构建并重启：`win.chrome`（含 8 方向 `start_resize`）、窗口图标、持久 grant、`win.create`/`ev.publish` 可用；
- 桌面歌词接线：`win.create` 浮层 + `ev.publish(xplayer.sync)` 状态/歌词同步 + `Ctrl+Alt+O` 编辑/穿透 + 关闭命令回主窗；
- 迷你播放器窗：`win.create` 第二窗口 + 浮层拖拽/关闭 + 启动模式自动开小窗；播放器只在有浮层时广播（避免空转 ev.publish）；
- 空曲库：不再自动载入示例曲库（示例曲目会混进用户的歌曲/专辑/艺术家），改为「还没有音乐 + 选择文件夹」空态；
- 旧版应用需在面板「检查更新」批准新增权限（`fs.dir.external` / `win.overlay` / `window.frameless` / `hotkey.global`）。
- 截图见 `docs/images/`（`pwa-home` / `pwa-settings` / `pwa-offline` / `pwa-host-check` / `pwa-mini` / `pwa-overlay` / `live-home` / `live-settings` / `live-host-check`）。

## 截图

![曲库](docs/images/pwa-home.png)

![设置 · 运行环境](docs/images/pwa-settings.png)

![XShell 接入自检](docs/images/pwa-host-check.png)

![线上生产站](docs/images/live-home.png)

## 许可

仅用于原型演示；参考实现见各自仓库。
