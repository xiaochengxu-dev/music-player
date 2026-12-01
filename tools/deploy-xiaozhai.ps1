<#
.SYNOPSIS
  发布音匣 XPlayer 到 https://music-player.xiaozhai.dev

.DESCRIPTION
  链路：Cloudflare DNS → 香港 nginx(190.92.241.251) → frps :20072 → mf01 zhai-frpc
        → zhai-demo-router :8088（按 Host 分发）→ 静态目录。

  只做四件事：打包 web/ → scp 到 mf01 → 解压 + 放 vhost → nginx -t/reload。
  香港入口、frpc、证书都不动（新增一级子域无需改 DNS）。

.PARAMETER SshHost
  ~/.ssh/config 里的主机别名，默认 mf01（10.13.13.4 + mf01.pem）。

.PARAMETER RemoteRoot
  mf01 上的站点目录，默认 /home/boyce/zhai-demo/nginx/html/music-player。

.PARAMETER SkipConf
  只更新静态文件，不动 vhost（仍会 reload）。

.EXAMPLE
  pwsh tools/deploy-xiaozhai.ps1
  pwsh tools/deploy-xiaozhai.ps1 -SkipConf
#>
param(
  [string]$SshHost = "mf01",
  [string]$RemoteRoot = "/home/boyce/zhai-demo/nginx/html/music-player",
  [string]$ConfDir = "/home/boyce/zhai-demo/nginx/conf.d",
  [string]$Domain = "music-player.xiaozhai.dev",
  [switch]$SkipConf
)

$ErrorActionPreference = "Stop"

$repo = Split-Path -Parent $PSScriptRoot
$web = Join-Path $repo "web"

function Invoke-Native([string]$exe, [string[]]$arguments) {
  & $exe @arguments
  if ($LASTEXITCODE -ne 0) { throw "$exe 失败（exit $LASTEXITCODE）" }
}

if (-not (Test-Path (Join-Path $web "manifest.webmanifest"))) { throw "找不到 web/manifest.webmanifest" }

$stamp = Get-Date -Format "yyyyMMdd-HHmmss"
$tar = Join-Path $env:TEMP "music-player-$stamp.tar.gz"

Write-Host "1/5 打包 web/ ..." -ForegroundColor Cyan
Invoke-Native "tar.exe" @("-czf", $tar, "-C", $web, ".")
Write-Host ("    {0}（{1:N1} KB）" -f $tar, ((Get-Item $tar).Length / 1KB))

Write-Host "2/5 上传到 ${SshHost}:/tmp ..." -ForegroundColor Cyan
Invoke-Native "scp.exe" @($tar, "${SshHost}:/tmp/music-player-site.tar.gz")

Write-Host "3/5 解压到 $RemoteRoot ..." -ForegroundColor Cyan
$remote = "mkdir -p $RemoteRoot && tar -xzf /tmp/music-player-site.tar.gz -C $RemoteRoot && rm -f /tmp/music-player-site.tar.gz && find $RemoteRoot -type d -exec chmod 755 {} + && find $RemoteRoot -type f -exec chmod 644 {} + && du -sh $RemoteRoot"
Invoke-Native "ssh.exe" @($SshHost, $remote)

if ($SkipConf) {
  Write-Host "4/5 跳过 vhost（-SkipConf），只 reload ..." -ForegroundColor Yellow
  Invoke-Native "ssh.exe" @($SshHost, "docker exec zhai-demo-router nginx -t 2>&1 && docker exec zhai-demo-router nginx -s reload 2>&1")
} else {
  Write-Host "4/5 部署 vhost + reload ..." -ForegroundColor Cyan
  $conf = Join-Path $repo "deploy\xiaozhai\90-music-player.conf"
  if (-not (Test-Path $conf)) { throw "缺少 $conf" }
  Invoke-Native "ssh.exe" @($SshHost, "if [ -f $ConfDir/90-music-player.conf ]; then cp -a $ConfDir/90-music-player.conf $ConfDir/90-music-player.conf.bak-$stamp; fi")
  Invoke-Native "scp.exe" @($conf, "${SshHost}:$ConfDir/90-music-player.conf")
  Invoke-Native "ssh.exe" @($SshHost, "docker exec zhai-demo-router nginx -t 2>&1 && docker exec zhai-demo-router nginx -s reload 2>&1")
}

Write-Host "5/5 验证 ..." -ForegroundColor Cyan
$localCheck = "curl -sS -o /dev/null -w 'local / -> %{http_code}\n' -H 'Host: $Domain' http://127.0.0.1:8088/; curl -sS -o /dev/null -w 'local manifest -> %{http_code} %{content_type}\n' -H 'Host: $Domain' http://127.0.0.1:8088/manifest.webmanifest; curl -sS -o /dev/null -w 'local sw.js -> %{http_code}\n' -H 'Host: $Domain' http://127.0.0.1:8088/sw.js"
Invoke-Native "ssh.exe" @($SshHost, $localCheck)

$code = & curl.exe -sS -o NUL -w "%{http_code}" --max-time 20 "https://$Domain/"
Write-Host ("    public https://{0}/ -> {1}" -f $Domain, $code)
if ($code -ne "200") { throw "公网校验失败：HTTP $code" }

Remove-Item $tar -Force -ErrorAction SilentlyContinue
Write-Host "完成：https://$Domain/" -ForegroundColor Green
