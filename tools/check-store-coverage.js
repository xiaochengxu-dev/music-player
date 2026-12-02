#!/usr/bin/env node
/* 状态契约门禁（node tools/check-store-coverage.js）
 *
 * 把关三件事：
 *   1) 覆盖：源码里每个状态标识都必须在方案文档里登记（文档即契约）。
 *   2) 锚点：附录 A 的行号必须仍然指向该标识（防行号漂移）。
 *   3) 安全/离线：store 层不得出现插件凭据；index.html 引用的脚本必须都在 SW 的 CORE 里。
 *
 *   node tools/check-store-coverage.js                # 检查
 *   node tools/check-store-coverage.js --list         # 顺便打印全部标识
 *   node tools/check-store-coverage.js --fix-anchors  # 自动修正附录 A 的行号
 *   node tools/check-store-coverage.js --require-store# store 目录缺失即失败（Phase 1a 起用）
 *
 * 退出码：0 = 通过；1 = 有缺口；2 = 文档缺失
 */
"use strict";

const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");
const WEB = path.join(ROOT, "web");
const DOC = path.join(ROOT, "docs", "状态管理与-Pinia-Store-方案.md");
const ARGS = process.argv.slice(2);
const SHOW_LIST = ARGS.includes("--list");
const FIX_ANCHORS = ARGS.includes("--fix-anchors");
const REQUIRE_STORE = ARGS.includes("--require-store");

if (!fs.existsSync(DOC)) {
  console.error("✗ 找不到方案文档：" + path.relative(ROOT, DOC));
  process.exit(2);
}
const docText = fs.readFileSync(DOC, "utf8");

/* ---------- 1. 收集源码标识 ---------- */
const found = new Map(); // token -> { kind, hits[] }
function add(token, file, line, kind) {
  if (!token) return;
  if (!found.has(token)) found.set(token, { kind, hits: [] });
  const rec = found.get(token);
  if (rec.hits.length < 3) rec.hits.push(file + ":" + line);
}

function walkJs(dir, out) {
  for (const name of fs.readdirSync(dir)) {
    const p = path.join(dir, name);
    const st = fs.statSync(p);
    if (st.isDirectory()) {
      if (name === "vendor") continue; // 第三方构建产物不参与状态契约
      walkJs(p, out);
    } else if (name.endsWith(".js")) {
      out.push(p);
    }
  }
  return out;
}

const jsFiles = walkJs(path.join(WEB, "js"), []).sort();
const htmlFiles = [path.join(WEB, "index.html"), path.join(WEB, "overlay.html")];
const extraFiles = [...htmlFiles, path.join(WEB, "sw.js")];
const rel = (p) => path.relative(ROOT, p);

/* 模块作用域声明：运行时代码在 IIFE 里（2 空格）；mini.js 的状态在 start() 内（4 空格）；
 * sw.js 是顶层脚本（0 空格）；overlay.html 的 IIFE 是 4 空格；index.html 引导脚本是 6 空格。 */
function declRe(file) {
  const base = path.basename(file);
  if (base === "sw.js") return /^(?:var|let|const)\s+([A-Za-z_$][\w$]*)/;
  if (base === "mini.js") return /^ {2,4}(?:var|let|const)\s+([A-Za-z_$][\w$]*)/;
  if (base === "overlay.html") return /^ {4}(?:var|let|const)\s+([A-Za-z_$][\w$]*)/;
  if (base === "index.html") return /^ {6}(?:var|let|const)\s+([A-Za-z_$][\w$]*)/;
  return /^ {2}(?:var|let|const)\s+([A-Za-z_$][\w$]*)/;
}

const RE_KEY = /["'](xplayer[.:][^"']*)["']/g;
const RE_EVENT = /new\s+(?:global\.|window\.)?CustomEvent\(\s*["']([^"']+)["']/g;
const RE_CHANNEL = /new\s+(?:global\.|window\.)?BroadcastChannel\(\s*["']([^"']+)["']/g;
const RE_GLOBAL = /(?:global|window)\.((?:XPlayer[A-Za-z]*)|(?:__[A-Za-z_]+)|(?:XPLAYER_[A-Z_]+))\s*=/g;

for (const abs of [...jsFiles, ...extraFiles]) {
  if (!fs.existsSync(abs)) continue;
  const src = fs.readFileSync(abs, "utf8");
  const lines = src.split(/\r?\n/);
  const re = declRe(abs);

  lines.forEach((text, i) => {
    const m = text.match(re);
    if (m) add(m[1], rel(abs), i + 1, "decl");
  });

  let m;
  for (const [regex, kind] of [[RE_KEY, "key"], [RE_EVENT, "event"], [RE_CHANNEL, "channel"], [RE_GLOBAL, "global"]]) {
    regex.lastIndex = 0;
    while ((m = regex.exec(src))) {
      const line = src.slice(0, m.index).split(/\r?\n/).length;
      add(m[1], rel(abs), line, kind);
    }
  }
}

/* ---------- 2. 文档覆盖判定 ----------
 * 判据升级：短标识必须出现在反引号代码段里；长标识允许整词命中（避免 local/q/api 这类
 * 名字靠 "localStorage"、"queue" 蒙混过关）。 */
const spans = new Set();
for (const m of docText.matchAll(/`([^`\n]+)`/g)) spans.add(m[1].trim());

function covered(token) {
  if (spans.has(token)) return true;
  if (token.length < 5) return false;
  const re = new RegExp("(?<![A-Za-z0-9_$])" + token.replace(/[$]/g, "\\$") + "(?![A-Za-z0-9_$])");
  return re.test(docText);
}

const KIND_LABEL = { decl: "模块声明", key: "存储键/命令", event: "CustomEvent", channel: "BroadcastChannel", global: "window 全局" };
const byKind = {};
let missing = 0;

for (const [token, rec] of found) {
  byKind[rec.kind] = (byKind[rec.kind] || 0) + 1;
  if (SHOW_LIST) console.log(`  · [${KIND_LABEL[rec.kind]}] ${token}  (${rec.hits[0]})`);
  if (!covered(token)) {
    missing += 1;
    console.log(`  ✗ MISSING [${KIND_LABEL[rec.kind]}] ${token}  → ${rec.hits.join(", ")}`);
  }
}

/* ---------- 3. 附录 A 锚点校验 ---------- */
const sectionFile = new Map(); // "A.1" -> 绝对路径
let currentSection = null;
let anchorsChecked = 0;
const drift = [];

for (const line of docText.split(/\r?\n/)) {
  const h = line.match(/^### (A\.\d+) `([^`]+)`/);
  if (h) {
    currentSection = h[1];
    sectionFile.set(h[1], path.join(ROOT, h[2].split(" ")[0]));
    continue;
  }
  if (/^### /.test(line)) currentSection = null;
  if (!currentSection) continue;
  const row = line.match(/^\| `([A-Za-z_$][\w$]*)` \| (\d+) \|/);
  if (!row) continue;
  const [, name, num] = row;
  const file = sectionFile.get(currentSection);
  if (!file || !fs.existsSync(file)) continue;
  anchorsChecked += 1;
  const fileLines = fs.readFileSync(file, "utf8").split(/\r?\n/);
  const at = Number(num);
  if (fileLines[at - 1] && fileLines[at - 1].includes(name)) continue;
  /* 只认「声明行」：var/let/const NAME。比"任意出现"稳得多，也让 --fix-anchors 可用。 */
  const declRe = new RegExp("\\b(?:var|let|const)\\s+" + name.replace(/[$]/g, "\\$") + "\\b");
  const hits = [];
  fileLines.forEach((t, i) => { if (declRe.test(t)) hits.push(i + 1); });
  if (hits.length === 1) {
    drift.push({ section: currentSection, name, was: at, now: hits[0], file: rel(file) });
  } else {
    console.log(`  ✗ 锚点无法自动修正：${currentSection} ${name}（文档 ${at}，声明行 ${hits.join("/") || "无"}）`);
    missing += 1;
  }
}

if (drift.length) {
  if (FIX_ANCHORS) {
    let out = docText;
    for (const d of drift) {
      out = out.replace(new RegExp("(\\| `" + d.name + "` \\| )" + d.was + "( \\|)"), "$1" + d.now + "$2");
    }
    fs.writeFileSync(DOC, out, "utf8");
    console.log(`  · 已自动修正 ${drift.length} 处行号漂移`);
  } else {
    missing += 1;
    console.log(`  ✗ 行号漂移 ${drift.length} 处（可跑 --fix-anchors）：`);
    for (const d of drift) console.log(`      ${d.file} ${d.name}: 文档 ${d.was} → 实际 ${d.now}`);
  }
}

/* ---------- 4. 安全 / 离线断言 ---------- */
let storeLeak = 0;
const storeDir = path.join(WEB, "js", "store");
if (!fs.existsSync(storeDir)) {
  console.log("  · web/js/store/ 尚未创建（Phase 1a 前允许；Phase 1a 起请加 --require-store）");
  if (REQUIRE_STORE) {
    console.log("  ✗ --require-store：store 目录不存在");
    missing += 1;
  }
} else {
  const storeFiles = walkJs(storeDir, []);
  const badPattern = /configValues|mergedConfig|defaultsOf/;
  const DOC_BANNED = /xplayer\.plugins\.config/;
  for (const abs of storeFiles) {
    const s = fs.readFileSync(abs, "utf8");
    if (badPattern.test(s) || DOC_BANNED.test(s)) {
      storeLeak += 1;
      console.log("  ✗ 安全断言失败：store 层出现插件配置/凭据路径 → " + rel(abs));
    }
  }
  /* defineStore id 必须与文档 §5.1 总览一致 */
  const declared = [];
  for (const abs of storeFiles) {
    const s = fs.readFileSync(abs, "utf8");
    for (const m of s.matchAll(/defineStore\(\s*["']([^"']+)["']/g)) declared.push(m[1]);
  }
  if (declared.length) {
    const missingIds = declared.filter((id) => {
      const camel = "use" + id.charAt(0).toUpperCase() + id.slice(1);
      if (docText.includes("`" + id + "`")) return false;
      if (docText.includes("`" + camel + "`") || docText.includes("`" + camel + "Store`")) return false;
      return !docText.includes("`use" + id + "`");
    });
    if (missingIds.length) {
      storeLeak += 1;
      console.log("  ✗ defineStore 未登记： " + missingIds.join(", "));
    }
  }
}

/* index.html 引用的脚本必须都在 sw.js 的 CORE 里（离线完整性） */
let coreMiss = 0;
const indexHtml = fs.readFileSync(path.join(WEB, "index.html"), "utf8");
const swSrc = fs.readFileSync(path.join(WEB, "sw.js"), "utf8");
for (const m of indexHtml.matchAll(/<script src="([^"]+)"/g)) {
  const src = m[1];
  if (!swSrc.includes('"./' + src + '"') && !swSrc.includes("'./" + src + "'")) {
    coreMiss += 1;
    console.log(`  ✗ 离线完整性：index.html 引用了 ${src}，但 sw.js 的 CORE 没有它`);
  }
}

/* ---------- 5. 汇总 ---------- */
console.log("");
console.log("扫描文件：" + [...jsFiles, ...extraFiles].filter((f) => fs.existsSync(f)).length + " 个（含 store 递归）");
console.log("识别标识：" + found.size + " 个（" +
  Object.keys(byKind).map((k) => KIND_LABEL[k] + " " + byKind[k]).join(" / ") + "）");
console.log("锚点校验：" + anchorsChecked + " 行；CORE 校验：" +
  (indexHtml.match(/<script src="/g) || []).length + " 个脚本");

if (missing === 0 && storeLeak === 0 && coreMiss === 0) {
  console.log("\n状态契约检查通过 ✅\n");
  process.exit(0);
}
console.log("\n契约缺口：" + missing + " 处未覆盖/漂移，" + storeLeak + " 处 store 违规，" + coreMiss + " 处离线缺口 ❌\n");
process.exit(1);
