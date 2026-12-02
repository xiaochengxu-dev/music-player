#!/usr/bin/env node
/* 发布状态自检（node tools/check-deploy.js）
 *
 * 回答一个问题：**我刚才 push 的东西，真的上去了吗？**
 * 比较本地 HEAD 的短 sha 与线上 /build.json 的 commitShort，默认最多等 120s。
 *
 *   node tools/check-deploy.js            # 等待（默认 120s）
 *   node tools/check-deploy.js --once     # 只看一次，不等
 *   node tools/check-deploy.js --wait 300 # 自定义等待秒数
 *
 * 退出码：0 = 已发布；1 = 超时未发布（webhook 可能挂了）；2 = 用法错误
 */
"use strict";

const { execSync } = require("child_process");

const SITE = process.env.XPLAYER_SITE || "https://music-player.xiaochengxu.dev";
const args = process.argv.slice(2);
const once = args.indexOf("--once") !== -1;
let waitSec = 120;
const wi = args.indexOf("--wait");
if (wi !== -1) waitSec = Number(args[wi + 1]) || 120;

function localHead() {
  try {
    return execSync("git rev-parse --short=7 HEAD", { encoding: "utf8" }).trim();
  } catch (e) {
    console.error("读不到 git HEAD：" + e.message);
    process.exit(2);
  }
}

function fetchBuild() {
  return fetch(SITE + "/build.json?t=" + Date.now(), { headers: { "cache-control": "no-cache" } })
    .then((r) => {
      if (!r.ok) throw new Error("HTTP " + r.status);
      return r.json();
    });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const want = localHead();
  console.log("本地 HEAD: " + want);
  console.log("站点:      " + SITE);

  const t0 = Date.now();
  let last = null;
  while (true) {
    try {
      const b = await fetchBuild();
      last = b;
      if (b.commitShort === want) {
        const sec = Math.round((Date.now() - t0) / 1000);
        console.log("\n✓ 已发布（等了 " + sec + "s）");
        console.log("  build-id: " + b.buildId);
        console.log("  commit:   " + b.commit);
        console.log("  builtAt:  " + b.builtAt);
        process.exit(0);
      }
      console.log("  线上还是 " + b.commitShort + "（" + b.buildId + "），继续等…");
    } catch (e) {
      console.log("  取 build.json 失败：" + e.message);
    }

    if (once) break;
    if (Date.now() - t0 >= waitSec * 1000) break;
    await sleep(5000);
  }

  console.log("\n✗ 未在 " + waitSec + "s 内看到本次提交上线");
  if (last) {
    console.log("  线上最后: " + last.commitShort + " / " + last.buildId + " / " + last.builtAt);
  }
  console.log("\n可能原因：");
  console.log("  1. webhook 没收到（查 GitHub 仓库 Settings → Webhooks 的 Recent Deliveries）");
  console.log("  2. 流水线失败（mf01: bash ~/webhook/bin/ctl.sh status；日志 ~/webhook/logs/jobs/）");
  console.log("  3. 只有 docs/ 或 tools/ 变更 → 流水线按 web/ 判断，不重建（属正常）");
  console.log("\n兜底：powershell tools\\deploy-xiaozhai.ps1");
  process.exit(1);
})();
