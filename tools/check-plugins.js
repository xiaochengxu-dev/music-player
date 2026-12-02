#!/usr/bin/env node
/* L1 内置插件门禁（node tools/check-plugins.js）
 *
 * 目的不是"检查代码质量"，而是守住三条**发布红线**：
 *   1. L1 里不允许出现 unofficial 插件（未授权取流不得随应用分发）；
 *   2. L1 插件源码里不允许出现盗版平台的域名；
 *   3. plugins/index.json 与实际目录必须完全一致（否则"装了但看不见"）。
 *
 * 建议接进发布流水线（projects/music-player.sh）：
 *   node tools/check-plugins.js || exit 1
 * 任何一条不过就不发布。
 */
"use strict";

const fs = require("fs");
const path = require("path");

const WEB = path.join(__dirname, "..", "web");
const PLUGINS = path.join(WEB, "plugins");
const API_VERSION = 1;
const ID_RE = /^[a-z][a-z0-9_-]{1,31}$/;
const HOST_RE = /^(\*\.)?[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/;
const KNOWN_CAPS = ["search", "resolve", "lyric", "cover", "albums", "artists", "playlists"];

/** 未授权平台的域名特征：L1 里出现即判定为盗版音源 */
const FORBIDDEN = [
  "music.163.com",
  "music.126.net",
  "y.qq.com",
  "qq.com/music",
  "kugou.com",
  "kuwo.cn",
  "migu.cn",
  "music.taihe.com",
  "soda.com",
  "music.163.cn"
];

const CONFIG_TYPES = ["url", "text", "password", "number", "checkbox", "select"];
const MAX_MAIN_BYTES = 256 * 1024;

let fails = 0;
let warns = 0;

function ok(msg) { console.log("  \u2713 " + msg); }
function bad(msg) { console.log("  \u2717 " + msg); fails++; }
function warn(msg) { console.log("  ! " + msg); warns++; }

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

/* ---------- 1. 清单 ---------- */
console.log("\n[1/4] plugins/index.json");

let index = [];
const indexPath = path.join(PLUGINS, "index.json");
if (!fs.existsSync(indexPath)) {
  bad("缺少 web/plugins/index.json");
} else {
  try {
    index = readJson(indexPath);
    if (!Array.isArray(index)) {
      bad("index.json 必须是数组");
      index = [];
    } else if (index.some((x) => typeof x !== "string")) {
      bad("index.json 只能包含字符串 id");
      index = index.filter((x) => typeof x === "string");
    } else {
      ok("index.json 合法，共 " + index.length + " 项：" + (index.join(", ") || "（空）"));
    }
  } catch (e) {
    bad("index.json 不是合法 JSON：" + e.message);
  }
}

/* ---------- 2. 目录与清单一致性 ---------- */
console.log("\n[2/4] 目录 ↔ 清单一致性");

let dirs = [];
try {
  dirs = fs.readdirSync(PLUGINS, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name);
} catch (e) {
  bad("读不了 web/plugins：" + e.message);
}

const missingDir = index.filter((id) => dirs.indexOf(id) === -1);
const missingIndex = dirs.filter((id) => index.indexOf(id) === -1);

if (missingDir.length) bad("清单里有、目录不存在：" + missingDir.join(", "));
if (missingIndex.length) bad("目录存在、清单没列（装了但看不见）：" + missingIndex.join(", "));
if (!missingDir.length && !missingIndex.length) ok("一致（" + dirs.length + " 个目录）");

/* ---------- 3. 逐个插件 ---------- */
console.log("\n[3/4] 逐个插件校验");

if (!dirs.length) ok("没有内置插件（合法状态）");

dirs.forEach((dir) => {
  const base = path.join(PLUGINS, dir);
  const metaPath = path.join(base, "plugin.json");
  console.log("\n  ▸ " + dir);

  if (!fs.existsSync(metaPath)) {
    bad("缺少 plugin.json");
    return;
  }
  let meta;
  try {
    meta = readJson(metaPath);
  } catch (e) {
    bad("plugin.json 不是合法 JSON：" + e.message);
    return;
  }

  if (!ID_RE.test(String(meta.id || ""))) bad("id 非法：" + meta.id);
  else if (meta.id !== dir) bad("id 与目录名不一致：" + meta.id + " ≠ " + dir);
  else ok("id = " + meta.id);

  if (!meta.name) bad("缺少 name");
  if (!meta.version) bad("缺少 version");
  if (Number(meta.api) !== API_VERSION) bad("api 必须为 " + API_VERSION + "，实际 " + meta.api);

  if (meta.unofficial === true) {
    bad("⛔ L1 禁止 unofficial 插件（未授权音源不得随应用发布）");
  }

  (meta.capabilities || []).forEach((c) => {
    if (KNOWN_CAPS.indexOf(c) === -1) bad("未知能力：" + c);
  });

  (meta.hosts || []).forEach((h) => {
    if (!HOST_RE.test(String(h))) bad("host 非法：" + h);
  });

  const cfg = meta.config || [];
  if (!Array.isArray(cfg)) {
    bad("config 必须是数组");
  } else {
    const seen = {};
    cfg.forEach((f, i) => {
      if (!f || !f.key) return bad("config[" + i + "] 缺少 key");
      if (seen[f.key]) bad("config key 重复：" + f.key);
      seen[f.key] = 1;
      if (f.type && CONFIG_TYPES.indexOf(f.type) === -1) bad("config[" + f.key + "] type 非法：" + f.type);
      if (f.type === "select" && !Array.isArray(f.options)) bad("config[" + f.key + "] type=select 需要 options");
    });
    if (cfg.length) ok("config " + cfg.length + " 项");
  }

  const mainName = meta.main || "main.js";
  const mainPath = path.join(base, mainName);
  if (/[\\/]/.test(mainName) || mainName.indexOf("..") !== -1) {
    bad("main 只能是同目录文件名：" + mainName);
    return;
  }
  if (!fs.existsSync(mainPath)) {
    bad("缺少入口文件 " + mainName);
    return;
  }
  const size = fs.statSync(mainPath).size;
  if (size > MAX_MAIN_BYTES) bad(mainName + " 过大：" + size + "B > " + MAX_MAIN_BYTES + "B");
  else ok(mainName + " " + size + "B");

  const code = fs.readFileSync(mainPath, "utf8");
  if (code.indexOf("XPlayerPlugins.define") === -1) bad(mainName + " 没有调用 XPlayerPlugins.define()");
  if (!/\bcreate\s*[:(]/.test(code)) bad(mainName + " 缺少 create(ctx)");

  /* ---------- 4. 红线扫描 ---------- */
  const haystack = (JSON.stringify(meta) + "\n" + code).toLowerCase();
  const hit = FORBIDDEN.filter((d) => haystack.indexOf(d) !== -1);
  if (hit.length) {
    bad("⛔ 源码里出现未授权平台域名：" + hit.join(", ") + "（这类源只能放私有目录）");
  } else {
    ok("无未授权平台域名");
  }
});

/* ---------- 汇总 ---------- */
console.log("\n" + "-".repeat(52));
if (fails === 0) {
  console.log("  L1 门禁通过 ✅" + (warns ? "（" + warns + " 条提醒）" : ""));
  console.log("-".repeat(52) + "\n");
  process.exit(0);
} else {
  console.log("  L1 门禁失败 ❌ " + fails + " 项");
  console.log("-".repeat(52) + "\n");
  process.exit(1);
}
