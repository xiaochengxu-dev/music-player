# web/vendor — 第三方运行时（vendored）

本目录是**第三方库的固定副本**，不是本仓库的源代码。公开仓库 `git push` 即发布，
所以这里每一个文件都必须：版本钉死、来源可查、哈希可校验、许可证随分发保留。

## 清单

| 文件 | 版本 | 来源 | 大小 | sha256 |
|---|---|---|---|---|
| `vue-3.5.13.global.prod.js` | Vue 3.5.13（**完整构建，含模板编译器**） | `https://unpkg.com/vue@3.5.13/dist/vue.global.prod.js` | 157,924 B | `C459BA7CC8DB65C982589FA5D64C7FF478877E8E5B0FD75683207CEC6A4E89E8` |
| `vue-3.5.13.runtime.global.prod.js` | Vue 3.5.13（runtime-only，**兼容保留**：旧缓存页可能仍引用） | `https://unpkg.com/vue@3.5.13/dist/vue.runtime.global.prod.js` | 100,041 B | `C30803C46B41D8BBD0FF02E4A790A06A5E3D7A39F72DF3CF380389926044CBD4` |
| `pinia-3.0.3.iife.prod.js` | Pinia 3.0.3（IIFE prod，全局名 `Pinia`） | `https://cdn.jsdelivr.net/npm/pinia@3.0.3/dist/pinia.iife.prod.js` | 5,307 B | `87917FBFFD9E6E8C590ACAA4240103FC3D59497A51B92925A6DC0D0BBC2854DA` |
| `LICENSE.vue` | Vue MIT | 同上包 | 1,091 B | — |
| `LICENSE.pinia` | Pinia MIT | 同上包 | 1,100 B | — |

## 规则

1. **禁止运行时 CDN**：离线优先（PWA）与发布产物可控性都要求本地文件。
2. **文件名带版本**：SW 的静态资源是 stale-while-revalidate，同 URL 的旧缓存会和新代码错配
   （见 [docs/状态管理与-Pinia-Store-方案.md](../../docs/状态管理与-Pinia-Store-方案.md) §6.11 / R9）。
3. **升级 = 一次提交**：版本号 + sha256 + LICENSE + `web/sw.js` 的 `CORE`/`VERSION` + 本文档表格同改，
   然后跑 `node tools/check-vendor.js`。
4. 不要在 `web/js/` 里直接 `import` 或引用 CDN 路径；只允许 `<script src="vendor/…">`。

## 校验

```powershell
node tools/check-vendor.js
```

校验内容：文件存在、sha256 与上表一致、LICENSE 存在、`index.html` 引用的 vendor 文件都在
`web/sw.js` 的 `CORE` 里。
