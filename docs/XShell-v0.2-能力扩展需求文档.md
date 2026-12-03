# XShell v0.2 能力扩展需求文档

> 读者：负责扩展 `D:\xiaochengxu-dev\xshell`（XShell）的 session。
> 目标：为「Rust + WASM 音乐播放器」补齐四类底座能力，并保持 v0 的安全模型不被绕过。
> 本文是**需求与契约**，不是实现说明；实现方式可自行决定，但 §4 的接口签名、错误码、验收用例是对外契约。
> 状态：待评审 ｜ 版本：v0.2-draft ｜ 依赖：无（P1/P2 需按顺序落地）

---

## 0. 怎么用这份文档

1. 先读 §1（现状速查）和 §3（五条原则）——不需要读全部旧代码也能上手。
2. §4 的 R1–R9 是需求条目，每条含：动机 / 接口 / 错误码 / 安全约束 / 审计 / 验收用例。
3. §6 是落点清单（改哪个文件哪个函数），§7 是分阶段，§8 是验收清单。
4. **P1 是播放器 M1 的阻塞项，P2 是 M2 的阻塞项**，优先级不能颠倒。

---

## 1. 现状速查（一页看懂能力桥）

```
页面主世界                          WebView2                    壳进程
┌────────────────────────┐                              ┌──────────────────────────┐
│ window.__XSHELL__      │  postMessage(JSON) ────────► │ on_app_ipc (main.rs:1531)│
│ .call(cap, args)       │                               │  ① token 有效?            │
│  → Promise             │                               │  ② 窗口 == token 绑定?    │
│                        │                               │  ③ origin == 注册 origin? │
└────────────────────────┘                               └──────────┬───────────────┘
         ▲                                                          │
         │ evaluate_script 拼 JS 源码回调 _resolve                  ▼
         └────────────────────────── core.app_call (core.rs:424) ──┐
                                        ④ 权限 ∈ 授权表（现查）    │
                                        ⑤ 路径 ∈ grant 作用域      │
                                                                   ▼
                                                      capability::execute (capability.rs:64)
```

**现有能力（共 8 个，全部经 `capability::execute`）**：
`sys.info` / `fs.dirs` / `fs.list` / `fs.read` / `fs.write` / `fs.mkdir` / `fs.remove` / `fs.stat`

**另有两个特例**：`fs.dir.request`（走 `core.dir_request`，壳创建目录）、`notify` / `clipboard`（主 world 注入，不在 execute 里）。

**四个关键约束（决定了本文为什么这么设计）**：

| 约束 | 位置 | 后果 |
|---|---|---|
| 单次 IO ≤ 32MB | `capability.rs:17` | 整轨 FLAC 读不了 |
| 结果走 `evaluate_script` 拼 JS 字符串 | `main.rs:1598` | 大二进制（base64）会卡死页面 |
| 只有请求-响应，无壳→App 推送 | `bridge.rs` | 歌词窗口同步没有通道 |
| 一 App 一窗口一 webview | `main.rs:1676-1731` | 桌面歌词做不出来 |

---

## 2. 目标与非目标

**目标**
- 让 App 能**长期直读用户指定的任意音乐目录**（`D:\Music` 这类），一次整体批准，重启不重选。
- 让 App 能**流式读取大文件**（>32MB）并**任意 seek**，不经过 base64。
- 让 App 能**开第二个窗口**：透明、置顶、不抢焦点、可点击穿透（桌面歌词）。
- 让 App 能把自己**所有窗口当成一个应用的多个视图片道**来通信。

**非目标（明确不做）**
- ❌ 不做 `net.proxy`（继续占位）。在线音源的 CORS 问题由 App 侧或外部服务解决。
- ❌ 不做本地包托管（仍只认 URL 安装的远程 PWA）。
- ❌ 不做音频解码 / 播放 / 音效 —— 壳只搬字节，播放由 App 用 `<audio>` 完成。
- ❌ 不改 v0 已有的 8 个能力的语义（`fs.read` 保持现状，新增 `fs.readRange` 与之并存）。

---

## 3. 五条设计原则（评审时按这五条对齐）

1. **二进制不走桥，走协议。** 桥只传 JSON 元数据，单次 ≤ 64KB。任何字节（音频、封面、字体）都走自定义协议。
2. **一切路径经 grant。** 外部目录也是 grant，只是根不同。App 永远拿不到绝对路径，只拿 `grant_id`。
3. **无旁路。** 新增能力必须复用 §1 的五道校验，不得为多窗口 / 协议另开信任通道。
4. **能力可探测。** 每个新能力在 `sys.info.caps` 里出现，App 据此降级（v0 设计文档 §2.1 的既定原则）。
5. **撤销实时生效。** 授权表每次都现查；协议 handler 也要在每次请求时复查，不能只在 open 时查一次。

---

## 4. 需求条目

### R1｜外部目录授权（`fs.dir.pick`）

**动机**：音乐库在 `D:\Music`，不可能搬进 Data Root；现有 grant 全部收敛在 `<DataRoot>/shared/<slug>/`（v0 已知限制 §15-1）。

**接口**

```text
call("fs.dir.pick", { label?: string, mode?: "ro" | "rw" }) → {
  grant_id: string,      // 高熵 id，App 只认这个
  label: string,         // 人类可读，默认取目录名
  mode: "ro" | "rw",
  display_path: string   // 仅供 UI 显示（如 "D:\Music"），App 不得据此拼路径
}
```

- `mode` 默认 `"ro"`。音乐播放器只需要 `ro`；刮削写回才要 `rw`。
- 壳弹 `rfd` 目录选择框（**壳自己的窗口，不在 WebView 里**）。用户取消 → `{"cancelled": true}`，不建 grant。
- 权限：新增申请型权限 **`fs.dir.external`**（描述："读写你在壳里亲自选择的任意文件夹"）。
- 幂等：同一 `(app_id, host_root)` 重复 pick 返回既有 grant。

**数据模型**

```sql
ALTER TABLE dir_grants ADD COLUMN root_kind TEXT NOT NULL DEFAULT 'data_root'; -- 'data_root' | 'external'
ALTER TABLE dir_grants ADD COLUMN host_root TEXT;                              -- 绝对路径，仅壳内可见
```

迁移方式：`PRAGMA user_version`（当前 v0 没有版本机制，本次引入）。0 → 1 执行上面两条 ALTER。

**安全约束**
- `host_root` **绝不**通过桥回传；`sys.info` / `fs.dirs` 只回 `grant_id / label / mode / source / root_kind`。
- 解析路径时：外部 grant 用 `Dir::open_ambient_dir(host_root)` 拿句柄，之后所有操作都是相对路径 —— `cap-std` 保证越界即失败，不需要自写前缀比对。
- 仍禁止 UNC（`\\?\`）、盘符跳出（`..`）、保留设备名、ADS、结尾点/空格（复用 `util::normalize_rel_path`）。
- 目录被删/改名/换盘 → 返回 `ENOENT` 并在回包带 `grant_stale: true`，App 据此提示"重新选择目录"。

**审计**：`dir.pick`（记录 grant_id、root_kind、host_root 前 120 字符）、`dir.revoke`。

**验收**
- ✅ App 未获批 `fs.dir.external` 就调 `fs.dir.pick` → `EPERM`，且不弹框。
- ✅ 批准后 pick 得到 `D:\Music` 的 grant，`fs.list` 能列出子目录。
- ✅ App 伪造 `grant_id` → `EPERM`；传 `rel: "../../shell.db"` → `EINVAL`。
- ✅ 面板上用户撤销该目录 → App 下一次 `fs.list` 立刻 `EPERM`（不重启）。
- ✅ 重启壳后 grant 仍有效，不重新弹框。

---

### R2｜定点读（`fs.readRange`）

**动机**：扫 5000 首曲库的 tag 需要读每个文件的头部 256KB，不能整读（有的一首 50MB）。这是 M1「建索引」的直接依赖。

**接口**

```text
call("fs.readRange", { dir, rel, offset: u64, len: u64 }) → {
  offset: u64, len: u64, size: u64,
  encoding: "base64",
  data: string          // 实际读到的字节（文件尾可能不足 len）
}
```

- `len` 上限 **4MB**（`ETOOLARGE`），`offset + len > size` 时**截断而非报错**（返回实际读到的部分，配合 `size` 让调用方自适应）。
- 文件不存在 → `ENOENT`；offset 超 size → 返回空 `data` + `len: 0`。
- 权限：复用 `fs.own`。

**验收**
- ✅ 读 40MB FLAC 的 `offset=0,len=262144` → 返回 256KB，不报 ETOOLARGE。
- ✅ `len=8MB` → `ETOOLARGE`。
- ✅ `offset` 超出文件尾 → `len: 0`，不报错。

---

### R3｜媒体流协议（`media.open` + `music://`）★ 最关键

**动机**：音频必须能被 `<audio>` 直接以 URL 播放，并支持任意 seek。这是播放器能不能做的分水岭。

**接口**

```text
call("media.open", { dir, rel }) → {
  media_id: string,                  // 32 字节随机（base64url），不可猜
  url: string,                       // "https://music.localhost/m/<media_id>"
  mime: string,                      // 依扩展名推断：audio/mpeg / audio/flac / audio/mp4 / audio/ogg / audio/wav
  size: u64,
  expires_at: i64                    // 毫秒时间戳
}

call("media.close", { media_id })    // 主动释放（可省略，靠 TTL/窗口关闭回收）
```

App 侧用法：

```html
<audio src="https://music.localhost/m/AbCd..."></audio>
```

> Windows 上 wry 会把自定义协议 `music://x` 改写成 `https://music.x`（见 `wry/src/custom_protocol_workaround.rs`），
> 所以**页面里的真实地址是 `https://music.localhost/...`**，不是 `music://`。

**壳侧实现要点**
- `WebViewBuilder::with_asynchronous_custom_protocol("music", handler)`（wry 0.57.4 `lib.rs:1140`）。
- handler 必须实现：
  - `Range: bytes=a-b` → `206` + `Content-Range: bytes a-b/total` + `Content-Length: b-a+1`
  - `Range: bytes=a-` → 同上，至文件尾
  - `Range: bytes=-n`（后缀）→ 最后 n 字节
  - 无 Range → `200` + 全量（仍要支持，部分客户端不带头）
  - `HEAD` → `200`，只回头部
  - 始终带 `Accept-Ranges: bytes`、`Cache-Control: no-store`
- 多段 Range（`bytes=0-1,5-9`）：**允许不支持**，直接返回 `200` 全量即可（Chromium 媒体元素不会用多段）。
- **每次请求都复查**：`media_id` 存在 → 未过期 → 所属 app 的 grant 仍有效 → 文件仍存在。任一失败 → `404` + 审计 `media.deny`。
- 读文件在**独立线程**里做（不要阻塞事件循环），小文件直接 `fs::read`，大文件 `seek + take(len).read_to_end`。
- 建议（非必需）：加一个 128KB 的 LRU 预读，能显著改善连续播放的 seek 手感。

**句柄表**

```sql
CREATE TABLE media_handles (
  media_id  TEXT PRIMARY KEY,
  app_id    TEXT NOT NULL,
  grant_id  TEXT NOT NULL,
  rel_path  TEXT NOT NULL,
  size      INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  FOREIGN KEY (app_id) REFERENCES apps(app_id) ON DELETE CASCADE
);
```

也可以放内存（`HashMap`）+ 进程退出即失效；用 DB 的好处是卸载 App 时能级联清掉。

**安全约束**
- `media_id` 必须高熵（≥32 字节）、**按 app 隔离**：A App 的 id 即使泄露给 B App 也 OOM 无效（handler 校验 app_id 与请求来源窗口所属 app 一致）。
- TTL 默认 **12 小时**，播放中每次请求续期（滑动过期）。
- 单 App 同时有效句柄上限 **64**，超出淘汰最旧（`ETOOLARGE` 或静默淘汰，建议后者）。
- 窗口关闭 / App 卸载 → 该 app 全部句柄立即失效。

**审计**：`media.open`（media_id、mime、size）、`media.deny`（reason）。

**验收**
- ✅ 50MB FLAC 用 `<audio>` 播放成功，`duration` 正确。
- ✅ 拖动进度条到 80% 位置，首字节返回 < 300ms（本地 SSD）。
- ✅ `<audio>` 播完自动切下一首（连续 `media.open` 不同文件）不泄漏句柄。
- ✅ 把 `media_id` 改一个字符 → 404，且写入 `media.deny` 审计。
- ✅ 播放中在面板撤销该目录授权 → 下一次 Range 请求 404，音频停止。
- ✅ 超过 12h 未播放后重新 fetch → 404（应重新 `media.open`）。
- ✅ `HEAD` 请求返回正确 `Content-Length`，页面拿到 `duration`。

---

### R4｜多窗口与悬浮层（`win.create` / `win.set` / `win.close`）

**动机**：桌面歌词必须是**第二个窗口**：透明、置顶、不抢焦点、点击穿透、不进任务栏。v0 一 App 一窗口，没有这个原语。

**接口**

```text
call("win.create", {
  name: string,                  // App 内唯一，如 "lyric"
  path: string,                  // 拼到 start_url 后的路由片段，如 "#/overlay"
  opts?: {
    width?, height?, x?, y?,
    transparent?: bool,          // 默认 false
    topmost?: bool,              // 默认 false
    frameless?: bool,            // 默认 false
    skip_taskbar?: bool,         // 默认 true（浮层默认不占任务栏）
    click_through?: bool,        // 默认开窗后立即穿透（可由 App 切换）
    resizable?: bool
  }
}) → { window_id: string, token_hint?: never }   // 不返回 token，见下

call("win.set", { window_id, opts })    // 运行期改：topmost / click_through / bounds（x/y 物理像素，width/height 逻辑像素）
call("win.close", { window_id })
call("win.list", {}) → [{ window_id, name, visible }]
```

**token 处理（重要）**：新窗口由壳注入**自己的** `session_token`（同 app_id，绑定新 window_id），App 页面上同样看到 `window.__XSHELL__`，**不需要**跨窗口传 token。App 只需 `win.sync` 指定目标。

**安全约束**
- 新窗口加载的 URL 必须仍在注册 origin 内（复用导航守卫）；`path` 只允许 `#...` 或 `/...` 片段，不允许绝对 URL、不允许改变 origin。
- 同一 app 最多 **2 个**浮层窗口（`win.create` 第 3 个 → `EPERM`）。
- 权限：新增申请型 **`win.overlay`**（描述："创建一个始终置顶、可点击穿透的悬浮窗（用于桌面歌词）"）。
- 主窗口关闭 / App 卸载 → 该 app 全部浮层随之关闭。

**Windows 实现要点**
- tao：`WindowBuilder::with_transparent(true)`、`with_always_on_top(true)`、`with_decorations(false)`、`with_skip_taskbar(true)`。
- 扩展样式（`windows-sys`，已有依赖）：`WS_EX_TOOLWINDOW`（不进 Alt+Tab）、`WS_EX_NOACTIVATE`（不抢焦点）、`WS_EX_LAYERED`。
- 点击穿透：`WS_EX_TRANSPARENT` 或 `SetWindowRgn` / `WM_NCHITTEST` 返回 `HTTRANSPARENT`；建议做成可运行时切换（穿透态下要能靠托盘/主窗口菜单把它切回来）。
- WebView2 透明背景：wry 的 `with_transparent` + `with_background_color(RGBA(0,0,0,0))`；若出现黑底，需要在 WebView2 controller 上设 `DefaultBackgroundColor = transparent`。**这是 P2 第一件要实测的事**。

**验收**
- ✅ 浮层盖在其它应用窗口之上；点它，点击**穿透到下层窗口**（浮层不抢事件）。
- ✅ 任务栏只有主窗口一个图标；Alt+Tab 里看不到浮层。
- ✅ 主窗口获得焦点时，浮层保持显示（不被遮挡、不闪烁）。
- ✅ 关闭主窗口，浮层跟着消失；托盘菜单不再有残留。
- ✅ 退出壳再启动，浮层位置按上次记忆恢复（存 `overlay_prefs` 或复用 `window_prefs`）。
- ✅ App 尝试 `win.create` 指向 `https://evil.com` → `EPERM` + 审计。

---

### R5｜事件通道（壳 → App 推送）

**动机**：主窗口播放进度要传给歌词窗口。目前桥只有请求-响应，两个 webview 之间没有共享上下文（独立 WebView2 实例，`BroadcastChannel` 不可靠）。

**接口**

```text
call("ev.publish", { topic: string, data: any }) → { delivered: number }
```

- 壳把 `(topic, data)` 广播到**该 app 的所有窗口**（含发起方自己，App 自己决定是否忽略）。
- 送达方式：`evaluate_script("window.__XSHELL_EV__ && window.__XSHELL_EV__(<topic>, <json>)")`。
- `bridge.rs` 的注入脚本里新增 `__XSHELL_EV__` 挂钩子：App 先 `window.__XSHELL_EV__ = fn` 再订阅。
- 限额：`data` 序列化后 ≤ 64KB（超出 `ETOOLARGE`）、≤ 30 次/秒（超出合并为最后一次，不报错）。
- 权限：复用基线（`window.render` 覆盖即可），无需新权限 —— 但没有 `win.overlay` 时也只有一个窗口，广播等于自打。

**验收**
- ✅ 主窗口 `ev.publish{ topic:"play", data:{t:12.5} }` → 浮层窗口的 `__XSHELL_EV__` 在 16ms 内被调用。
- ✅ 1 秒内发 200 次 → 不报错，实际送达 ≤ 30 次（合并）。
- ✅ 发 100KB payload → `ETOOLARGE`。

---

### R6｜能力探测与版本

- `sys.info` 增加：

```json
{
  "bridge_version": "0.2",
  "caps": [
    { "name": "fs.dir.pick",   "since": "0.2" },
    { "name": "fs.readRange",  "since": "0.2" },
    { "name": "media.open",    "since": "0.2" },
    { "name": "win.create",    "since": "0.2" },
    { "name": "win.set",       "since": "0.2" },
    { "name": "ev.publish",    "since": "0.2" }
  ]
}
```

- App 判据：`caps.some(c => c.name === 'win.create')`，**不要**用版本号比较。
- `manifest.x_shell.min_shell_version` 已有，保持。

**验收**：v0.1 的 test-pwa 在 v0.2 壳里全部行为不变（回归）。

---

### R7｜审计与配额

**新增审计事件**（`<DataRoot>/audit/shell-YYYYMMDD.jsonl`）

| event | 关键字段 |
|---|---|
| `dir.pick` | grant_id, root_kind, host_root[:120], mode |
| `dir.revoke` | grant_id |
| `media.open` | media_id[:8], mime, size |
| `media.deny` | media_id[:8], reason(expired/revoked/orphan) |
| `win.create` / `win.close` | window_id, name, opts |
| `ev.publish` | topic, bytes（**不记 data 内容**） |

**配额**：单 app 有效 media 句柄 ≤ 64；浮层窗口 ≤ 2；`ev.publish` ≤ 30/s。

---

### R8｜面板 UI（壳本地页）

必须在 `panel.rs` 补三处，否则用户没法管新权限：

1. **权限详情页**：新增 `fs.dir.external` / `win.overlay` 两项（名称 + 说明 + 已批准状态 + 撤销按钮）。
2. **目录管理区**：列出该 app 所有 grant，`root_kind=external` 的显示**绝对路径**（壳页是受信页面，可以显示），提供「重新检查」与「撤销」。
3. **浮层窗口**：托盘菜单或面板里能「关闭歌词窗 / 锁定穿透」，避免用户开了穿透窗之后点不到、关不掉。

**验收**：`dir.pick` 授予的目录能在面板看到并撤销；撤销后播放器下一次请求即失败并提示。

---

### R9｜本版本不做的（防止范围蔓延）

- `net.proxy` / `sys.*` 依旧占位。
- 不做本地资源托管、不做 `.xapp` 包。
- 不做音频解码/DSP。
- 不改 `WindowsPref` 语义，浮层配置另存。

---

## 5. manifest 增补

```json
{
  "x_shell": {
    "min_shell_version": "0.2",
    "permissions": ["fs.dir.external", "win.overlay"],
    "dir_requests": [{ "slug": "music", "mode": "ro" }]
  }
}
```

`manifest.rs` 的权限白名单需要同步加入两个新名字，否则安装时会被过滤掉。

---

## 6. 落点清单（改哪里）

| 文件 | 改动 |
|---|---|
| `model.rs` | `REQUESTABLE_PERMS` 加 2 项；`DirGrant` 加 `root_kind` / `host_root`；新增 `OverlayPref` |
| `db.rs` | 引入 `PRAGMA user_version` 迁移；`dir_grants` 加 2 列；新增 `media_handles` / `overlay_prefs` 表与 CRUD |
| `core.rs` | `perm_for_cap()` 加映射（`fs.dir.external`、`win.overlay`）；`app_call` 加 `fs.dir.pick` / `media.*` / `win.*` / `ev.publish` 专用分支；配额检查 |
| `capability.rs` | `execute` 加 `fs.readRange` 分支；`resolve()` 支持 `root_kind=external` 的根句柄 |
| `bridge.rs` | 注入脚本加 `__XSHELL_EV__` 钩子；新增 `event_js(topic, data)` 生成函数 |
| `main.rs` | 注册 `music` 自定义协议；多窗口表（`window_id → AppWindow`）改造；`win.*` 的窗口创建/销毁/样式；浮层位置持久化 |
| `panel.rs` | 权限详情增项；目录管理区；浮层控制入口 |
| `manifest.rs` | 权限白名单；`x_shell` 字段校验 |
| `docs/verification.md` | 新增 R1–R5 的验收条目 |

---

## 7. 分阶段

| 阶段 | 内容 | 阻塞谁 |
|---|---|---|
| **P1** | R1 外部目录 + R2 定点读 + R3 媒体协议 + R6 能力探测 | 播放器 **M1**（直读曲库 + 播放 50MB FLAC） |
| **P2** | R4 多窗口/浮层 + R5 事件通道 + R8 浮层控制入口 | 播放器 **M2**（桌面歌词） |
| **P3** | R7 审计配额收口 + R8 面板完整化 + 回归 + `docs/verification.md` 更新 | 发布 |

**P1 第一天就先做一个 spike**：在 `test-pwa/` 里加一个 `<audio src="https://music.localhost/m/test">`，
用 20 行最简 handler 验证 WebView2 对媒体元素的 Range 行为是否如预期。
**这个 spike 不通过，R3 的方案就要改**（退路：`file://` + 每 App 一个临时目录，但会失去授权粒度，不建议）。

---

## 8. 验收清单（发布前逐条勾）

**安全（必须全绿）**
- [ ] 任一能力缺 token / 错 origin / 错窗口 → 拒绝 + 审计
- [ ] 伪造 `grant_id`、`../`、UNC、保留设备名、ADS → 全拒
- [ ] `host_root` 不出现在任何桥回包里
- [ ] `media_id` 跨 app 无效；TTL 过期无效；撤销授权后立即无效
- [ ] 浮层窗口 URL 不能跳出注册 origin
- [ ] 浮层窗口数上限、media 句柄上限、`ev.publish` 频率上限生效

**功能**
- [ ] 50MB FLAC 播放 + 任意 seek < 300ms
- [ ] 透明置顶穿透浮层：盖住其它窗口、点击穿透、不进任务栏/Alt+Tab、不抢焦点
- [ ] 主窗口 → 浮层 16ms 内收到事件
- [ ] 重启后外部目录 grant 与浮层位置都还在

**回归**
- [ ] v0 全部单测通过（`cargo test`，含 `capability.rs` 的 610 行测试）
- [ ] `test-pwa/` 正向 + 反例流程与 `docs/verification.md` 完全一致
- [ ] `cargo fmt --check` / `clippy --all-targets` / release 构建 / `tools/check-exe.ps1` 全绿

---

## 9. 风险

| 风险 | 影响 | 缓解 |
|---|---|---|
| wry 自定义协议在 WebView2 上对 `<audio>` 的 Range 支持不如预期 | R3 方案失效 | **P1 第一天 spike**；退路见 §7 |
| WebView2 透明背景在 Win10 出现黑底 | 桌面歌词不可用 | 显式设 `DefaultBackgroundColor`；实在不行退到「不透明圆角小窗 + 置顶」 |
| 点击穿透后用户关不掉浮层 | 可用性事故 | 托盘菜单 + 主窗口「关闭歌词窗」+ 快捷键，三处保底 |
| 多显示器 / DPI 缩放导致浮层位置漂移 | 体验问题 | 位置按物理像素存，用 `monitor_from_point` 校正 |
| 外部目录被移动/重命名 | 曲库整体失效 | `grant_stale` 标志 + 面板「重新检查」+ App 提示重新选择 |
| 审计日志被 `media.open` 刷爆 | 磁盘 | 只记 media_id 前 8 字符，且仅 open 不记每次 Range |
