<#
.SYNOPSIS
  发布音匣 XPlayer 到 https://music-player.xiaochengxu.dev（webhook 挂掉时的兜底通道）

.DESCRIPTION
  链路：Cloudflare DNS → 香港 nginx(190.92.241.251) → frps :20072 → mf01 zhai-frpc
        → zhai-demo-router :8088（按 Host 分发）→ 静态目录。

  只做五件事：复制 web/ 到临时目录并注入 build-id → scp → 解压 + 放 vhost
  → nginx -t/reload → 线上自校验。

  **build-id 注入（2026-12-01 补）**：
  正常发布走 webhook 的 projects/music-player.sh（inject-build-id.sh 注入三处）。
  本脚本是兜底通道，以前**不注入**——2026-12-01 04:58 那次手工发布后，线上
  `<meta name="build-id">` 又是 `__BUILD_ID__`、`sw.js` 的 VERSION 又回到手写的
  `v14`：pwa.js 看到占位符直接 return，build-id 轮询整段失效，而且缓存名不再随
  发布轮换。现在这里按同一口径注入，并在发布后核对线上值，注不进/对不上就直接失败。

  注入三处（与 webhook 流水线一致）：
    build.json                         本次构建探针（no-store，前端轮询）
    sw.js   const VERSION = "<id>"     缓存名随发布轮换，旧缓存 activate 时清掉
    *.html  <meta name="build-id">     页面自证版本

.PARAMETER SshHost
  ~/.ssh/config 里的主机别名，默认 mf01（10.13.13.4 + mf01.pem）。

.PARAMETER RemoteRoot
  mf01 上的站点目录，默认 /home/boyce/zhai-demo/nginx/html/music-player。

.PARAMETER BuildId
  可选：显式指定 build-id。默认 `yyyyMMddTHHmmssZ-<shortsha>`，工作区有未提交改动时
  追加 `-dirty`（提醒这次发布的字节不是那个 commit）。

.PARAMETER SkipConf
  只更新静态文件，不动 vhost（仍会 reload）。

.EXAMPLE
  pwsh tools/deploy-xiaozhai.ps1
  pwsh tools/deploy-xiaozhai.ps1 -SkipConf

.NOTES
  本脚本绕过 webhook 的发布门禁（node --check / manifest JSON / sw.js 预缓存清单），
  这里只做一份轻量自检；能 push 就别用它。
#>
param(
  [string]$SshHost = "mf01",
  [string]$RemoteRoot = "/home/boyce/zhai-demo/nginx/html/music-player",
  [string]$ConfDir = "/home/boyce/zhai-demo/nginx/conf.d",
  [string]$Domain = "music-player.xiaochengxu.dev",
  [string]$BuildId = "",
  [switch]$SkipConf,
  [switch]$DryRun
)

$ErrorActionPreference = "Stop"

$repo = Split-Path -Parent $PSScriptRoot
$web = Join-Path $repo "web"
$utf8NoBom = New-Object System.Text.UTF8Encoding($false)

function Invoke-Native([string]$exe, [string[]]$arguments) {
  & $exe @arguments
  if ($LASTEXITCODE -ne 0) { throw "$exe 失败（exit $LASTEXITCODE）" }
}

# 站内文件是 UTF-8（含中文）；PS 5.1 的 Get-Content/Set-Content 默认走 ANSI，会写坏中文
function Read-Utf8([string]$path) {
  return [System.IO.File]::ReadAllText($path, [System.Text.Encoding]::UTF8)
}

function Write-Utf8([string]$path, [string]$text) {
  [System.IO.File]::WriteAllText($path, $text, $utf8NoBom)
}

function Get-RepoInfo {
  $sha = ""
  $dirty = $false
  if (Get-Command git -ErrorAction SilentlyContinue) {
    $out = & git -C $repo rev-parse HEAD 2>$null
    if ($LASTEXITCODE -eq 0 -and $out) {
      $sha = ([string]($out | Select-Object -First 1)).Trim()
      $status = & git -C $repo status --porcelain 2>$null
      if ($status) { $dirty = $true }
    }
  }
  return [pscustomobject]@{ Sha = $sha; Dirty = $dirty }
}

function New-BuildId([string]$sha, [bool]$dirty) {
  $short = "nogit"
  if ($sha) { $short = $sha.Substring(0, [Math]::Min(7, $sha.Length)) }
  $id = [DateTime]::UtcNow.ToString("yyyyMMddTHHmmssZ") + "-" + $short
  if ($dirty) { $id += "-dirty" }
  return $id
}

function Inject-BuildId([string]$dir, [string]$id, [string]$sha, [string]$repoLabel) {
  $short = "nogit"
  if ($sha) { $short = $sha.Substring(0, [Math]::Min(7, $sha.Length)) }

  # 1) build.json：与 webhook 的 inject-build-id.sh 保持同一份字段
  $builtAt = [DateTime]::UtcNow.ToString("yyyy-MM-ddTHH:mm:ssZ")
  $payload = [ordered]@{
    buildId    = $id
    commit     = $sha
    commitShort = $short
    builtAt    = $builtAt
    repo       = $repoLabel
  } | ConvertTo-Json
  Write-Utf8 (Join-Path $dir "build.json") ($payload + "`n")

  # 2) sw.js：缓存名随发布轮换（旧 activate 时清掉）
  $swPath = Join-Path $dir "sw.js"
  $swText = Read-Utf8 $swPath
  $swNext = [regex]::Replace($swText, '(?m)^const VERSION = "[^"]*";', ('const VERSION = "' + $id + '";'), 1)
  if ($swNext -eq $swText) { throw "sw.js 里没有单行的 VERSION 声明，无法注入缓存版本" }
  Write-Utf8 $swPath $swNext

  # 3) 每个页面：页面自证版本（缺占位符时插在 <head> 后）
  $patched = 0
  foreach ($html in Get-ChildItem -Path $dir -Filter *.html -File) {
    $text = Read-Utf8 $html.FullName
    if ($text -match 'name="build-id"') {
      $text = [regex]::Replace($text, 'name="build-id"\s+content="[^"]*"', ('name="build-id" content="' + $id + '"'), 1)
    } elseif ($text -match '<head[^>]*>') {
      $text = [regex]::Replace($text, '(<head[^>]*>)', ('$1' + "`r`n  <meta name=`"build-id`" content=`"$id`">"), 1)
    } else {
      Write-Host ("    WARN: {0} 没有 <head>，跳过 build-id" -f $html.Name) -ForegroundColor Yellow
      continue
    }
    Write-Utf8 $html.FullName $text
    $patched++
  }
  if ($patched -eq 0) { throw "没有任何页面注入到 build-id" }

  Write-Host ("    build-id = {0}（{1} 个页面 + sw.js VERSION + build.json）" -f $id, $patched) -ForegroundColor DarkGray
}

function Assert-Injected([string]$dir, [string]$id) {
  $needle = [regex]::Escape('const VERSION = "' + $id + '";')
  if ((Read-Utf8 (Join-Path $dir "sw.js")) -notmatch $needle) { throw "sw.js 的 VERSION 注入失败" }

  $info = Read-Utf8 (Join-Path $dir "build.json") | ConvertFrom-Json
  if ($info.buildId -ne $id) { throw "build.json 的 buildId 注入失败" }

  foreach ($html in Get-ChildItem -Path $dir -Filter *.html -File) {
    $text = Read-Utf8 $html.FullName
    if ($text -match 'content="__BUILD_ID__"') { throw ("{0} 的 build-id 还是占位符" -f $html.Name) }
    if ($text -notmatch [regex]::Escape('name="build-id" content="' + $id + '"')) {
      throw ("{0} 的 build-id 注入失败" -f $html.Name)
    }
  }
}

function Test-Static([string]$dir) {
  if (-not (Test-Path (Join-Path $dir "manifest.webmanifest"))) { throw "找不到 web/manifest.webmanifest" }
  $manifestText = Read-Utf8 (Join-Path $dir "manifest.webmanifest")
  try { $null = $manifestText | ConvertFrom-Json } catch { throw "manifest.webmanifest 不是合法 JSON" }

  if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    Write-Host "    WARN: 没有 node，跳过 node --check（webhook 流水线里才有这道门禁）" -ForegroundColor Yellow
    return
  }
  $scripts = @(Get-ChildItem -Path (Join-Path $dir "js") -Filter *.js -Recurse -File -ErrorAction SilentlyContinue | ForEach-Object { $_.FullName })
  $scripts += @(Join-Path $dir "sw.js")
  foreach ($script in $scripts) {
    & node --check $script > $null 2>&1
    if ($LASTEXITCODE -ne 0) { throw ("JS 语法错误：{0}" -f $script) }
  }
  Write-Host ("    node --check 通过（{0} 个 JS）" -f $scripts.Count) -ForegroundColor DarkGray
}

$info = Get-RepoInfo
if ($BuildId) {
  $buildId = $BuildId
} else {
  $buildId = New-BuildId $info.Sha $info.Dirty
}

$stamp = Get-Date -Format "yyyyMMdd-HHmmss"
$tar = Join-Path $env:TEMP "music-player-$stamp.tar.gz"
$stage = Join-Path $env:TEMP "music-player-stage-$stamp"

try {
  Write-Host "1/6 准备产物 + 注入 build-id ..." -ForegroundColor Cyan
  if (Test-Path $stage) { Remove-Item -Path $stage -Recurse -Force }
  New-Item -ItemType Directory -Path $stage | Out-Null
  Copy-Item -Path (Join-Path $web "*") -Destination $stage -Recurse -Force

  Test-Static $stage
  Inject-BuildId $stage $buildId $info.Sha "xiaochengxu-dev/music-player"
  Assert-Injected $stage $buildId
  if ($info.Dirty) {
    Write-Host "    注意：工作区有未提交改动，build-id 带 -dirty（线上字节 ≠ commit）" -ForegroundColor Yellow
  }

  if ($DryRun) {
    Write-Host ("dry-run：产物留在 {0}（逐页核对 build.json / sw.js VERSION / meta 后可自行删除）" -f $stage) -ForegroundColor Yellow
    return
  }

  Write-Host "2/6 打包 + 上传到 ${SshHost}:/tmp ..." -ForegroundColor Cyan
  Invoke-Native "tar.exe" @("-czf", $tar, "-C", $stage, ".")
  Write-Host ("    {0}（{1:N1} KB）" -f $tar, ((Get-Item $tar).Length / 1KB))
  Invoke-Native "scp.exe" @($tar, "${SshHost}:/tmp/music-player-site.tar.gz")

  Write-Host "3/6 解压到 $RemoteRoot ..." -ForegroundColor Cyan
  $remote = "mkdir -p $RemoteRoot && tar -xzf /tmp/music-player-site.tar.gz -C $RemoteRoot && rm -f /tmp/music-player-site.tar.gz && find $RemoteRoot -type d -exec chmod 755 {} + && find $RemoteRoot -type f -exec chmod 644 {} + && du -sh $RemoteRoot"
  Invoke-Native "ssh.exe" @($SshHost, $remote)

  if ($SkipConf) {
    Write-Host "4/6 跳过 vhost（-SkipConf），只 reload ..." -ForegroundColor Yellow
    Invoke-Native "ssh.exe" @($SshHost, "docker exec zhai-demo-router nginx -t 2>&1 && docker exec zhai-demo-router nginx -s reload 2>&1")
  } else {
    Write-Host "4/6 部署 vhost + reload ..." -ForegroundColor Cyan
    $conf = Join-Path $repo "deploy\xiaozhai\90-music-player.conf"
    if (-not (Test-Path $conf)) { throw "缺少 $conf" }
    Invoke-Native "ssh.exe" @($SshHost, "if [ -f $ConfDir/90-music-player.conf ]; then cp -a $ConfDir/90-music-player.conf $ConfDir/90-music-player.conf.bak-$stamp; fi")
    Invoke-Native "scp.exe" @($conf, "${SshHost}:$ConfDir/90-music-player.conf")
    Invoke-Native "ssh.exe" @($SshHost, "docker exec zhai-demo-router nginx -t 2>&1 && docker exec zhai-demo-router nginx -s reload 2>&1")
  }

  Write-Host "5/6 公网可达性 ..." -ForegroundColor Cyan
  $code = & curl.exe -sS -o NUL -w "%{http_code}" --max-time 20 "https://$Domain/"
  Write-Host ("    https://{0}/ -> {1}" -f $Domain, $code)
  if ($code -ne "200") { throw "公网校验失败：HTTP $code" }

  Write-Host "6/6 核对 build-id 与压缩 ..." -ForegroundColor Cyan
  $pubJson = & curl.exe -sS --max-time 25 "https://$Domain/build.json?nocache=$stamp" 2>$null
  $pubId = ""
  try { $pubId = ($pubJson | ConvertFrom-Json).buildId } catch { $pubId = "" }
  if ($pubId -ne $buildId) {
    throw ("线上 build.json 不是本次构建（期望 {0}，实际 {1}）——检查 vhost/缓存/回源" -f $buildId, $pubId)
  }
  # curl 输出是多行数组：先 join 再匹配，否则 -notmatch 对数组逐行返回，永远为真
  $pubSw = (& curl.exe -sS --max-time 25 "https://$Domain/sw.js?nocache=$stamp" 2>$null) -join "`n"
  if ($pubSw -notmatch [regex]::Escape('const VERSION = "' + $buildId + '";')) {
    throw "线上 sw.js 的 VERSION 不是本次 build-id"
  }
  $homeHtml = (& curl.exe -sS --max-time 25 "https://$Domain/?nocache=$stamp" 2>$null) -join "`n"
  # 只看 meta 的内容；页面注释里也写着 __BUILD_ID__，不能整页 -match
  if ($homeHtml -match 'name="build-id"\s+content="__BUILD_ID__"') { throw "线上首页还是 __BUILD_ID__ 占位符" }
  Write-Host "    build.json / sw.js VERSION / 首页 meta 一致" -ForegroundColor DarkGray

  $headers = (& curl.exe -sS -o NUL -D - -H "Accept-Encoding: gzip" --max-time 25 "https://$Domain/js/app.js" 2>&1 | Out-String)
  if ($headers -match '(?im)^content-encoding:\s*gzip') {
    Write-Host "    gzip 生效（/js/app.js）" -ForegroundColor DarkGray
  } else {
    Write-Host "    WARN: /js/app.js 没有返回 Content-Encoding: gzip（vhost 没更新时属预期）" -ForegroundColor Yellow
  }
  if ($headers -match '(?im)^alt-svc:.*h3=') {
    Write-Host "    HTTP/3 已广播（Alt-Svc h3）" -ForegroundColor DarkGray
  } else {
    Write-Host "    WARN: 响应没有 Alt-Svc h3（边缘 quic 未开，或回源把响应头吃掉）" -ForegroundColor Yellow
  }

  # 版本探针必须每次打到网络，任何一层缓存命中都会让「新版本」检测静默失效
  $probe = (& curl.exe -sS -o NUL -D - --max-time 25 "https://$Domain/build.json?nocache=$stamp" 2>&1 | Out-String)
  if ($probe -match '(?im)^cache-control:\s*.*no-store') {
    Write-Host "    /build.json 仍是 no-store" -ForegroundColor DarkGray
  } else {
    throw "/build.json 的 Cache-Control 不是 no-store（版本探针会失效）"
  }

  Write-Host "完成：https://$Domain/  (build $buildId)" -ForegroundColor Green
} finally {
  if (Test-Path $tar) { Remove-Item -Path $tar -Force -ErrorAction SilentlyContinue }
  if (-not $DryRun -and (Test-Path $stage)) { Remove-Item -Path $stage -Recurse -Force -ErrorAction SilentlyContinue }
}
