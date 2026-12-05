$ProjectRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$env:ELECTRON_CACHE = Join-Path $ProjectRoot '.cache\electron'
$env:electron_config_cache = $env:ELECTRON_CACHE
$env:ELECTRON_BUILDER_CACHE = Join-Path $ProjectRoot '.cache\builder'
$env:npm_config_cache = Join-Path $ProjectRoot '.npm-cache'
$env:LOCALAPPDATA = Join-Path $ProjectRoot '.cache\localappdata'
$env:APPDATA = Join-Path $ProjectRoot '.cache\roaming'
$env:npm_config_prefix = Join-Path $ProjectRoot '.cache\npm-prefix'
$env:USERPROFILE = Join-Path $ProjectRoot '.cache\profile'
$env:TEMP = Join-Path $ProjectRoot '.cache\temp'
$env:TMP = $env:TEMP
New-Item -ItemType Directory -Force -Path $env:LOCALAPPDATA, $env:APPDATA, $env:TEMP, $env:USERPROFILE | Out-Null

Push-Location $ProjectRoot
try {
    npm.cmd run dist:win -- --publish never
    $BuildExitCode = $LASTEXITCODE
}
finally {
    Pop-Location
}
exit $BuildExitCode
