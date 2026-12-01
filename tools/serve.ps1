param([int]$Port = 8787)
$here = Split-Path -Parent $MyInvocation.MyCommand.Path

$py = Get-Command python -ErrorAction SilentlyContinue
if (-not $py) { $py = Get-Command py -ErrorAction SilentlyContinue }
if (-not $py) {
  Write-Host "未找到 Python。安装 Python 3 后可运行本脚本；" -ForegroundColor Red
  Write-Host "也可以改用任意静态服务器，但请把 .webmanifest 映射为 application/manifest+json。" -ForegroundColor Yellow
  exit 1
}

& $py.Source (Join-Path $here "serve.py") --port $Port
