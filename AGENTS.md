# AGENTS.md · 音匣 XPlayer

> 打开本仓先读这一页。本仓是**公开仓库**，线上站直接由本仓发布（`git push` → webhook → mf01），
> 任何提交都等于公开发布。发布/部署细节见 [README.md](README.md)。

## 0. 一句话红线

**默认包里只有合法源；未授权源放私有目录、默认关、你自己开、只自用。**

## 1. 音源合规（改音源 / 插件前必读）

音源分三层，**只有 L1 会随应用发出去**：

| 层 | 位置 | 能否进仓库 | 说明 |
|---|---|---|---|
| **L1 内置** | `web/plugins/<id>/`，清单 `web/plugins/index.json` | ✅ 只允许合法源 | 随应用发布，开箱可用；目前只有 `subsonic`（连用户自己的服务器）、`itunes`（试听） |
| **L2 私有** | `<DataRoot>/apps/<app_id>/data/plugins/<id>/` | ❌ | 未授权取流、自有引擎适配器：**只在本机**，不入库、不上线、不进发布产物 |
| **L3 远程** | 任意 `https://` URL | ❌ | 默认关闭，用户自己填 |

四条落地的意思：

1. **默认包里只有合法源**：`web/plugins/` 里只放公有领域 / 官方开放 API / 用户自有服务的源。
   `unofficial: true` 的插件**禁止**出现在 L1（`plugin.json` 里写了也会被评审挡下）。
2. **未授权源放私有目录**：只能落 L2（本机私有目录）。仓库里**不出现实现**，也不出现真实域名。
3. **默认关**：新扫到的插件一律 `disabled`，要用户显式确认才启用；插件文件指纹一变回到 `need-confirm`。
   （代码口径：`web/js/plugins.js` 的 `scan` / `confirm` / `enable`，别改成自动启用。）
4. **你自己开**：启用、授权主机、填私有实例地址与凭据，**都由用户本人在侧栏「音源」页里操作**。
   Agent 不替用户启用/确认/导入未授权源，也不写脚本自动 `enable`、不预填凭据。
5. **只自用**：未授权源相关内容（地址、截图、测试数据、Issue、文档示例）一律不出现。
   文档里写 `<你的私有实例>`，mock 数据用 `example.com`。

改完自检（提交前跑一遍，红即停）：

```powershell
node tools/check-plugins.js      # L1 门禁：unofficial 禁止 / 未授权域名 / 清单一致
```

`tools/check-plugins.js` 就是这条红线的**可执行版本**（`FORBIDDEN` 域名表 + `unofficial: true` 判定
+ `index.json` ↔ 目录一致），改了 `web/plugins/` 而它不过，就不许提交、不许发布。

凭据没有门禁，靠人守：`plugin.json` 只允许**配置项声明**（`"key": "password"` + `"type": "password"`），
**不允许出现任何明文值或私有实例地址**——整个 `web/` 都会公开发布，写进去就等于公开。

- `web/plugins/subsonic/plugin.json` 里出现 `"key": "password"` 是正常的，它只是声明有个密码输入框。
- **浏览器模式下没有 L2**（没有壳的私有目录）：本机临时试用的未授权插件放 `web/plugins/unofficial/`，
  已被 `.gitignore` 排除、也不进 `index.json`；用完删掉。
- 界面上 `unofficial` 插件必须打「自用·未授权」红标，与合法源物理分组，不能混进「已启用」分组。

设计依据：[docs/插件系统设计方案.md](docs/插件系统设计方案.md) §合规红线；
私有实例与凭据口径：[docs/音源插件方案与界面落点.md](docs/音源插件方案与界面落点.md)；
**写/改插件先看**：[docs/插件开发指南.md](docs/插件开发指南.md)（运行时 API、状态机、UI 规则、调试）。

## 2. 项目形态与门禁

纯静态（HTML/CSS/JS），**没有构建、没有 npm**，不要自创 `npm install` / `npm run build`。

| 动作 | 命令 |
|---|---|
| 本地起服务 | `powershell -NoProfile -ExecutionPolicy Bypass -File tools/serve.ps1`（默认 <http://127.0.0.1:8787/>） |
| 语法门 | `Get-ChildItem web/js -Recurse -Filter *.js \| ForEach-Object { node --check $_.FullName }; node --check web/sw.js`（**必须递归**：Phase 1a 起新增 `web/js/store/*.js`；发布流水线也跑这条；`node --check web/js/*.js` 不展开通配符，会报 MODULE_NOT_FOUND） |
| 插件 L1 门禁 | `node tools/check-plugins.js` |
| 曲库持久化自检 | `node tools/library-store.test.js`（假宿主 + 真文件系统：稳定 id / 旧序号迁移 / `library.json` 与 `.bak` / 导出导入） |
| UI 契约/结构门禁 | `node tools/check-ui-hooks.js`（组件唯一实现、单文档多视图契约、只有一个播放引擎、运行时装配顺序、样式作用域、歌词数据源） |
| 视图切换自检 | 仓库根 `python -m http.server 8790` → 打开 `/test/view-switch-smoke.html` → 「开始自检」，标题变 `done-PASS` 即通过（断言切视图不重建 `<audio>`、currentTime 连续、快捷键分流、歌词 provider） |
| 插件冒烟 | `node tools/plugin-smoke.js`（假宿主跑加载器 → 搜索 → resolve，末行 `全部通过`） |
| Subsonic 冒烟 | `node tools/subsonic-smoke.js`（本地假服务器，全部通过） |
| 壳托管密钥冒烟 | `node tools/shell-secrets-smoke.js`（mock `credential.*` + `media.openUrl`：迁移、token、代理请求/封面/播放） |
| 发布 | `git push` 即发布；手动兜底 `powershell -NoProfile -ExecutionPolicy Bypass -File tools/deploy-xiaozhai.ps1` |

## 3. 最容易踩的坑

- **离线壳会缓存旧版**：改了前端要先确认 `web/sw.js` 的 `VERSION` 是否随发布轮换（正常发布由流水线注入 build-id，手工发布走 `deploy-xiaozhai.ps1`，它会注入）。
- **手工发一次可能把线上打回**：以前兜底脚本不注入 build-id，导致自动刷新失效；现在脚本按 webhook 口径注入并线上核对，`-SkipConf` 只跳 nginx reload。
- **manifest 不声明未授权域名**：`web/manifest.webmanifest` 里出现未授权平台 host 等于公开发布该域名，历史上有过一次修正。
- **私有源只存壳私有配置**：不进前端包、不进 localStorage 明文、不进日志/截图。
- **插件密钥的新壳路径**：`secret:true` / `type:"password"` 字段迁到壳凭据，插件配置里只有
  token；挂接点在 `plugins.js` 的 `loadShellSecrets/saveSecretValues` 与 `sources.js` 的
  `credentialRequestArgs` / `P.mediaUrl`。不要退回把明文写进 `secrets.json`。
- **手工发布是「整份 `web/` 工作区」**：`deploy-xiaozhai.ps1` 用 `Copy-Item web/*` 打包、只跑
  `node --check`，**不跑 `check-plugins.js`**。所以发布前自己跑一遍门禁，并确认
  `web/plugins/unofficial/` 不存在——否则本机自用插件会被一起传上线（`git push` 的 webhook 链路走 commit，没有这个问题）。
- **本地验证会被 SW 缓存骗**：改完前端在旧端口打开，看到的可能还是上一版（2026-12-05 连中两次：
  改完的 `library.js` 没生效、线上设置页要刷两次）。换一个新端口（= 换 origin）或连刷两次再看，
  否则会去查一个不存在的 bug。
- **`lib.active` 不是「有曲库」**：它从启动就是 true（表示数据层归库管）。判断"有没有真实曲库"
  用 `lib.mode !== "none"`（`hasLibrary()`）；用错会显示一个不存在的示例目录。
- **空态有两套**：歌曲视图是 Vue（`web/index.html` 的 `#tpl-songs-view`），不经过 `app.js`
  的 `renderSongsView`；改「曲库为空」的表现要同时改模板 + `UI.emptyState`，别只改一边。

## 4. 本机私有补充

若存在 `AGENTS.local.md`（`.gitignore` 已排除）则先读它：里面是本机的私有实例入口、调试路径与坑。
**不存在就正常按本文件走，不要自己翻找或猜测凭据。**
