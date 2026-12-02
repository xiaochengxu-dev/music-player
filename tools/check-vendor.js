#!/usr/bin/env node
/* vendored 依赖完整性门禁（node tools/check-vendor.js）
 *
 * 公开仓库 `git push` 即发布，vendor 是不可 review 的第三方产物，所以必须可校验：
 *   1) 文件存在，大小与 sha256 与 web/vendor/README.md 的清单一致；
 *   2) 每个 vendor 库都有对应的 LICENSE 文件（MIT 要求随分发保留）；
 *   3) index.html 里引用的每个 vendor 脚本都在 web/sw.js 的 CORE 里（否则离线首屏白屏）。
 *
 *   node tools/check-vendor.js
 *
 * 退出码：0 = 通过；1 = 有问题
 */
"use strict";

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const ROOT = path.join(__dirname, "..");
const VENDOR = path.join(ROOT, "web", "vendor");
const README = path.join(VENDOR, "README.md");
const INDEX = path.join(ROOT, "web", "index.html");
const SW = path.join(ROOT, "web", "sw.js");

let failures = 0;
function check(name, ok, extra) {
  console.log((ok ? "  ✓ " : "  ✗ ") + name + (extra ? "  → " + extra : ""));
  if (!ok) failures += 1;
}

if (!fs.existsSync(README)) {
  console.error("✗ 找不到 web/vendor/README.md（vendor 必须有版本/来源/哈希清单）");
  process.exit(1);
}

const readme = fs.readFileSync(README, "utf8");
const rows = [];
const rowRe = /^\|\s*`([^`]+)`\s*\|[^|]*\|[^|]*\|\s*([\d,]+)\s*B\s*\|\s*`([0-9A-Fa-f]{64})`\s*\|/gm;
let m;
while ((m = rowRe.exec(readme))) rows.push({ file: m[1], size: Number(m[2].replace(/,/g, "")), sha256: m[3].toUpperCase() });

check("README 清单可解析", rows.length >= 2, rows.length + " 行");

const vendorFiles = fs.existsSync(VENDOR) ? fs.readdirSync(VENDOR).filter((f) => f.endsWith(".js")) : [];
for (const row of rows) {
  const abs = path.join(VENDOR, row.file);
  if (!fs.existsSync(abs)) {
    check(row.file + " 存在", false);
    continue;
  }
  const buf = fs.readFileSync(abs);
  const sha = crypto.createHash("sha256").update(buf).digest("hex").toUpperCase();
  check(row.file + " 大小", buf.length === row.size, buf.length + " / 期望 " + row.size);
  check(row.file + " sha256", sha === row.sha256, sha.slice(0, 12) + "…");
}

check("清单覆盖目录内全部 vendor .js", vendorFiles.length === rows.length,
  vendorFiles.join(", ") || "（空）");

for (const lib of ["vue", "pinia"]) {
  const lic = fs.readdirSync(VENDOR).filter((f) => /^LICENSE/i.test(f) && f.toLowerCase().includes(lib));
  check("LICENSE." + lib + " 存在", lic.length > 0, lic.join(","));
}

const indexHtml = fs.readFileSync(INDEX, "utf8");
const swSrc = fs.readFileSync(SW, "utf8");
const refs = [...indexHtml.matchAll(/<script src="(vendor\/[^"]+)"/g)].map((x) => x[1]);
check("index.html 引用了 vendor", refs.length > 0, refs.length + " 个");
for (const ref of refs) {
  check("CORE 含 " + ref, swSrc.includes('"./' + ref + '"') || swSrc.includes("'./" + ref + "'"));
}

console.log(failures === 0 ? "\nvendor 完整性通过 ✅\n" : "\nvendor 完整性有 " + failures + " 处问题 ❌\n");
process.exit(failures === 0 ? 0 : 1);
