# 音乐从哪来：实测记录 + Songloft 插件的做法 + 我们的落点

> 实测日期：2026-12-01（本机 Go 1.25.11 / WebView2 158 / 线上站已复检）
> **结论先行：播放器已经做完了。"没音乐听"不是播放器的问题，是音源的问题。**
> 本文前半是实测证据，中间拆插件实现，后半给出三步落点与优先级。

---

## 1. 现状核查（我实测过的）

| 项 | 状态 | 证据 |
|---|---|---|
| 线上站 | ✅ 正常 | `https://music-player.xiaochengxu.dev/` 200，列表/侧栏/播放条渲染正常（已截图） |
| 内置 demo | ✅ 4 首可列 | 萨蒂《裸体舞曲》1–3 + 德彪西《月光》，`web/demo/ATTRIBUTION.md` 记公有领域 |
| 本地曲库 | ✅ 通道已通 | `fs.dir.pick` → `fs.list` → `media.open` → `<audio>` |
| 播放层 | ✅ 两路分流 | `track.src`（Blob/URL）与 `track.grant + track.rel`（壳 `media.open`） |
| 数据层 | ✅ `repo` 抽象就位 | `app.js` 全走 `repo.getTracks()` 等，换数据源不动 UI |
| 壳 v0.2 | ✅ 已落地 | `media.rs`（206/416/HEAD/OPTIONS 全套 Range）、`overlay.rs`、`hotkey.rs` |
| **在线音源** | ❌ **完全空缺** | `track.source` 已预留 `"subsonic"` 字样，但没有实现 |

**精确定位**：播放器现在只会回答"给我一个 URL 我就能播"。缺的是**谁来给这个 URL**。

---

## 2. 实测：音源链路已经是通的（这是本轮最重要的发现）

本机 **Go 1.25.11 已装**，直接 `go install github.com/guohuiyuan/go-music-dl/cmd/music-dl@latest`
→ 产出 `C:\Users\boyce\go\bin\music-dl.exe`（45.4 MB）→ `music-dl.exe web` → `http://localhost:8080/music`

### 2.1 解析：一条命令拿到可播直链

```http
GET http://127.0.0.1:8080/music/inspect?id=1958384591&source=netease
```

```json
{ "status": "valid", "valid": true, "preview_only": false, "size": "8.4 MB",
  "url": "http://m801.music.126.net/20261201162833/.../x.mp3?vuutv=..." }
```

- 返回的是**带签名、带时效的 CDN 直链**（路径里的 `20261201162833` 是签发时间）；
- `preview_only:false` 表示是整曲，不是 30s 试听。

### 2.2 关键实测：把 `http` 换成 `https` 就能被浏览器直接播

| 测试 | 结果 |
|---|---|
| CDN 直链 HEAD（**不带 Referer**） | `200`，`Content-Type: audio/mpeg`，8.7 MB |
| CDN 直链 Range 请求 | **`206 Partial Content`** + `Content-Range: bytes 1000000-1001023/8786591` |
| **同一 URL 换 `https://`** | **`206` 正常，`ssl_verify=0`**（证书有效）→ **无混合内容问题** |
| 浏览器里直接打开该 https URL | **真的在放**：原生播放器显示 `0:00 / 3:39`（截图见 `docs/images/check-cdn-audio-2026-12-01.png`） |

👉 **这条链路意味着：只要拿到 https 直链，我们的 `<audio>` 一句代码都不用改就能出声。**

### 2.3 引擎自己的流端点也可用（带 Range + CORS）

```http
GET http://127.0.0.1:8080/music/download?id=..&source=..&name=..&artist=..&stream=1
→ 206 Partial Content
   Accept-Ranges: bytes
   Content-Range: bytes 0-2047/8786591
   Access-Control-Allow-Headers: Origin, X-Requested-With, Content-Type, Accept, Authorization
```

### 2.4 但是：**搜索没有 JSON 路由**

- `/music/search?q=&type=song` → `text/html`，且**服务端不渲染结果**（`song-item` 命中数 = 0）；
  结果由页面里的客户端脚本二次拉取。
- `/music/api/search` → 404；`/music/search/json` → 404；带 `Accept: application/json` 无效。
- 引擎官方的 AI 索引也明说：*"Existing aggregated search … Returns the regular rendered page."*

> **这是接直连引擎最主要的摩擦点**：能解析、能播，但**列表要自己抓**。
> 而这个摩擦点，恰好被下一条绕过去了。

---

## 3. 换个角度：用户已经装了的 Songloft，本身就是一个音源 API

用户在 Songloft 里装的插件不是摆设，它们串起来是一条完整的供应链：

```
GoMusicDL 插件 ──► 外部 go-music-dl 引擎（网易云/QQ/酷狗/… 12 个平台）
                        │
Subsonic 插件（服务端模式）◄──┘ 把整个 Songloft 曲库按 Subsonic 协议吐出来
                        │
                        ▼
            /api/v1/jsplugin/subsonic/rest/<子命令>
```

| Subsonic 接口 | 我们得到什么 |
|---|---|
| `search3` | **搜索（JSON，不用解析 HTML）** — 歌曲/专辑/艺术家一次给全 |
| `getAlbum` / `getArtist` | 专辑、艺术家详情（正好喂我们的专辑墙） |
| `getPlaylists` / `getPlaylist` | 歌单 |
| `stream` | **音频流（支持 Range）** → 直接喂 `<audio>` |
| `getCoverArt` | 封面（不用自己代理防盗链） |
| `getLyrics` / `getLyricsBySongId` | 歌词（含 OpenSubsonic 扩展） |

**Songloft 的接入参数**（来自插件 README）：Base URL = Songloft 主机，Server Path = `/api/v1/jsplugin/subsonic`，
客户端自动追加 `/rest`，认证支持 token/salt 或 Legacy Auth。

👉 **一个 Subsonic 客户端 = 搜索 + 专辑 + 歌单 + 流播放 + 封面 + 歌词，全齐。**
而且我们**完全不碰 AGPL 引擎**，也不用解析 HTML。

---

## 4. 插件的实现教了我们 8 条（保留，按价值排序）

**L1 302，不代理 —— 除非你不得不代理。**
Songloft 的 `/stream/:token` 命中后 **302 到真实直链**，注释原话：
*"由音箱直连原生 Go 服务器拉流（支持 Range / 大文件，**不经 QuickJS 缓冲避免 504**）"*。
音频字节绝不穿过运行时。我们实测也证明：https 直链 + `<audio>` 就是最优路径。

**L2 URL 即鉴权。**
`<audio>` 带不了 header，鉴权只能进 URL：签名 token + TTL（Songloft：`sha256(secret+body)` + 24h）。
我们壳里的 `media_id`（32 字节随机 + 滑动 12h）是同一个设计 —— **两个项目独立收敛，说明路是对的**。

**L3 引擎外置、地址可配。**
插件**不带引擎**，只有一个"填实例地址"的输入框。一举解决许可、版权、反爬维护三件事。

**L4 每个源都要有超时 + 快源白名单。**
多源聚合对单源无超时，冷门源最坏拖 2 分钟；插件只在口令场景扇出 8 个快源。

**L5 链接一定会过期，必须有回退链。**
名字相似度 → 时长差 → 可播放探测（`/music/inspect`、`/music/switch_source` 就是干这个的）。
播放器侧：`<audio>` 报 `error` 且 `source==="online"` → 自动 re-resolve 一次。

**L6 播放即缓存 —— "没歌听"的正解。**
播过就落盘 → 下次本地直出（`media.serve` 本来就只认本地文件，零改动）+ 断网可听 + 顺手进"最近播放"。

**L7 粘贴链接即入库。** 分享链接 → 引擎解析 → 入库，成本极低，体验极好。

**L8 别对"全曲"撒谎。** Apple/Spotify 只有 30s 预览，QQ 无损要 Cookie，汽水会员曲要本机签名器。
UI 必须标来源能力（`预览`/`标准`/`无损`/`需登录`），否则用户以为坏了。

---

## 5. 落点：一个 adapter + 三条路

```
XPlayer (PWA, https)
└── repo.library  ← 已有，不动
     ├── source: demo      ✅ 内置 4 首
     ├── source: local     ✅ fs.dir.pick + media.open
     ├── source: subsonic  ← 新增（首选）：fetch Songloft /rest/*
     └── source: engine    ← 可选：直连 go-music-dl（要自己抓列表）
```

播放层**完全不动**：拿到 URL 就 `el.src = url`。区别只在"URL 从哪来"。

### 路线对比

| | A. Subsonic（Songloft） | B. 直连 go-music-dl | C. 壳代理 `net.proxy` |
|---|---|---|---|
| 搜索 | ✅ `search3` JSON | ❌ 只有 HTML，要抓 | ✅ 同 B，但绕过 CORS |
| 播放 | ✅ `stream`（Range） | ✅ `/inspect` → https 直链 | ✅ 壳流式转发 |
| 封面/歌词 | ✅ 现成 | ⚠️ 要逐个接 | ⚠️ 要逐个接 |
| 依赖 | 已有 Songloft | 要自己跑引擎 | 要写壳（一次） |
| 许可 | 只调 HTTP，干净 | AGPL，别打包 | 同 B |
| 前置条件 | **Songloft 要能 https 访问** | 引擎要 https 或壳代理 | 无 |

> **唯一的前置条件**：我们页面是 `https://`，而 Songloft 大概跑在 `http://<LAN>:<端口>`。
> https 页面 `fetch('http://...')` 会被**混合内容**拦掉。
> 解决办法按成本排序：①给 Songloft 挂 https 子域（用户已有 Cloudflare→香港→frp→mf01 全套链路，加个 vhost 即可）；
> ②壳做 `net.proxy`；③本地开发用 `http://127.0.0.1:8787` 起 PWA。

---

## 6. 优先级（从"今天能听"到"越用越好"）

### P0 · 今天就能听到（已完成一半）
- [x] 引擎装好并跑起来：`music-dl.exe web` → `http://localhost:8080/music`
- [x] 验证"解析 → https 直链 → 浏览器真的出声"（截图在册）
- [ ] 手动补最后一格：在 XPlayer 设置里贴一条 https 直链试播，确认 `<audio>` 在我们的播放器里也出声

### P1 · 本周（代码量最小的一步）
给 XPlayer 加 `source: subsonic`：
1. 设置页：`Base URL` + `Server Path` + 用户名/密码（token/salt 认证）；
2. `search3` → 映射成 `Track{id, title, artist, album, durationMs, coverId, source:"subsonic"}`；
3. `stream?id=` → `<audio src>`；
4. 曲库/专辑/艺术家页走 `getAlbums` / `getAlbum` / `getArtist`。
**验收**：搜"晴天"→ 出结果（多源）→ 双击出声 → 拖进度不卡 → 切下一首正常。

### P2 · 下周（把在线变本地）
- 播放即缓存（壳侧写 `apps/<app_id>/cache/media/`，命中直接本地 serve）；
- 直链/流失败 → 自动 re-resolve；
- 设置页显示缓存占用 + 清理 + "下载到曲库"。

### P3 · 可选（去掉中间层）
直连 go-music-dl：绕过 Songloft，但要自己抓列表并处理 AGPL 边界。
**只有在你想完全掌控链路的才做。**

---

## 7. 许可与合规（必须写清楚）

| 项目 | 许可 | 对我们意味着 |
|---|---|---|
| `go-music-dl` | **AGPL-3.0** | 不打包、不分发；用户自己装、自己跑 |
| `music-lib` | **AGPL-3.0** | 同上 |
| Songloft / 其插件 | Apache-2.0 | 只调 HTTP，干净 |
| XShell | MIT | 不能被 AGPL 传染 |

**做法**：只提供"音源地址 + 凭据"配置框；引擎在用户机器上。这与 Songloft 插件的做法完全一致。
**免责**：平台音频是版权内容，仅限个人本地试听，不商用、不二次分发。

---

## 8. 验收清单

**P0**
- [x] `music-dl.exe web` 起服务，`/music` 返回 200
- [x] `/music/inspect?id=&source=` 返回 `status:valid` + `https` 可用直链
- [x] 该 https 直链 `curl -r` → 206；浏览器里 → 真的播放
- [ ] XPlayer 播放器里贴 URL 能出声

**P1**
- [ ] Subsonic `search3` 返回 ≥1 个源的结果，映射成 Track 无缺字段
- [ ] `stream` 拖动进度首字节 < 500ms
- [ ] 封面/歌词正常显示（走 `getCoverArt` / `getLyrics`）
- [ ] 凭据错误 → 明确报错，不是静默空列表

**P2**
- [ ] 同一首歌第二次播放**不联网**也能出声
- [ ] 流失败自动 re-resolve 一次，用户无感
- [ ] 缓存目录可在设置里查看/清理

---

## 9. 一句话总结

**Songloft 插件教给我们的不是"怎么解析网易云"，而是"音源是可以外包的"。**
我们不用写平台解析、不用碰 AGPL、不用解析 HTML ——
**接一个 Subsonic 客户端，就把用户已经装好的整条音源供应链拿到了。**
播放器那一半已经做完了，剩下的一半是**一个 HTTP 客户端**。
