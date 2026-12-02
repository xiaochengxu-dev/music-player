# 生成 test/app-mock.html：让真 index.html 在普通浏览器里跑起来（注入 mock 宿主）
#
#   pwsh tools/gen-app-mock.ps1
#   -> 打开 http://127.0.0.1:8797/test/app-mock.html?view=main#/settings
#
# 只用于本地看 UI（设置页 / 音源卡片 / 在线视图），不改任何源码。
# 产物 test/app-mock.html 被 .gitignore 排除。

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$src = Join-Path $root "web/index.html"
$dst = Join-Path $root "test/app-mock.html"

$html = Get-Content $src -Raw -Encoding UTF8
$html = $html -replace 'href="css/', 'href="../web/css/'
$html = $html -replace 'src="js/', 'src="../web/js/'
$html = $html -replace 'href="icons/', 'href="../web/icons/'
$html = $html -replace 'src="icons/', 'src="../web/icons/'
$html = $html -replace '<link rel="manifest"[^>]*>', ''

$ts = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
$html = [regex]::Replace($html, '(src|href)="(\.\./web/(?:js|css)/[^"?]+)"', {
    param($m) $m.Groups[1].Value + '="' + $m.Groups[2].Value + '?cb=' + $ts + '"'
})

$mock = @"
<script>
/* 由 tools/gen-app-mock.ps1 生成 —— 本地调试专用，别提交 */
(function () {
  var CB = "?cb=$ts";
  var orig = window.fetch.bind(window);
  window.fetch = function (u, o) {
    var s = String(u);
    if (s.indexOf("plugins/") === 0) s = "../web/" + s;
    if (s.indexOf("?") < 0) s += CB;
    return orig(s, o);
  };
  var FIX = "../test/fixtures/private-plugins/";
  var CAPS = ["sys.info","fs.own","fs.list","fs.read","fs.write","fs.stat","fs.mkdir","fs.remove","media.open","net.fetch","net.download","net.hosts.request","fs.dir.pick","ev.publish","win.create"].map(function (n) { return { name: n, since: "0.3" }; });
  function berr(c, m) { var e = new Error(m || c); e.code = c; return e; }
  function rf(rel) { var p = String(rel || "").replace(/^plugins\//, ""); return orig(FIX + p, { cache: "no-store" }).then(function (r) { if (!r.ok) throw berr("ENOENT", "missing " + rel); return r.text(); }); }
  function jr(rel) { return orig(FIX + rel, { cache: "no-store" }).then(function (r) { return r.ok ? r.json() : []; }); }
  window.__XSHELL__ = {
    version: "0.3.0-mock",
    call: function (cap, args) {
      args = args || {};
      return Promise.resolve().then(function () {
        if (cap === "sys.info") return {
          shell_version: "0.3.0-mock", bridge_version: "0.3", app_id: "mock", origin: location.origin,
          granted_perms: ["fs.own", "net.fetch", "net.download"], baseline_perms: ["window.render", "fs.own", "kv"],
          dirs: [{ grant_id: "g-own", label: "mock", mode: "rw", source: "own" }], caps: CAPS, net_hosts: []
        };
        if (cap === "fs.list") return jr("index.json").then(function (ids) { return { items: ids.map(function (id) { return { name: id, is_dir: true, size: 0 }; }) }; });
        if (cap === "fs.read") return rf(args.rel).then(function (t) { return { encoding: "utf8", data: t, size: t.length }; });
        if (cap === "fs.stat") return { exists: false };
        if (cap === "fs.mkdir" || cap === "fs.remove") return { ok: true };
        if (cap === "net.hosts.request") return { approved: true };
        if (cap === "ev.publish") return { delivered: 0 };
        if (cap === "net.fetch") throw berr("EPERM", "mock 不支持出网");
        throw berr("EUNSUPPORTED", "mock 未实现 " + cap);
      });
    }
  };
})();
</script>
"@

$html = $html -replace '<head>', ('<head>' + "`n" + $mock)
[System.IO.File]::WriteAllText($dst, $html, (New-Object System.Text.UTF8Encoding($false)))
Write-Host "已生成 $dst"
Write-Host "打开：http://127.0.0.1:8797/test/app-mock.html?view=main#/settings"
