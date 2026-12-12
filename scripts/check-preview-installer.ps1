param([Parameter(Mandatory)][string]$Installer,[Parameter(Mandatory)][string]$PgBin)
$ErrorActionPreference = 'Stop'
foreach ($hive in 'HKCU:', 'HKLM:') {
    foreach ($sub in 'Software\Microsoft\Windows\CurrentVersion\Uninstall\Orbit Preview','Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\Orbit Preview') {
        if (Test-Path (Join-Path $hive $sub)) { throw "A preview is already registered. Run this check under a fresh Windows account." }
    }
    $previous = Get-Item -LiteralPath (Join-Path $hive 'Software\orbit\Orbit Preview') -ErrorAction SilentlyContinue
    if ($previous -and $previous.GetValue('') -and (Test-Path -LiteralPath (Join-Path $previous.GetValue('') 'orbit-desktop.exe'))) {
        throw "An existing preview executable was found."
    }
}
$setup = (Resolve-Path -LiteralPath $Installer).Path
$scratch = Join-Path ([System.IO.Path]::GetTempPath()) ('orbit-install-' + [guid]::NewGuid())
$preview = Join-Path $scratch 'preview'
$env:PG_BIN = (Resolve-Path -LiteralPath $PgBin).Path
$env:ORBIT_NATIVE_EXE = Join-Path $preview 'orbit-desktop.exe'
try {
    $result = Start-Process -FilePath $setup -ArgumentList "/S /NS /D=$preview" -Wait -PassThru -WindowStyle Hidden
    if ($result.ExitCode -ne 0 -or !(Test-Path -LiteralPath $env:ORBIT_NATIVE_EXE)) { throw "Installer failed (exit $($result.ExitCode))." }
    node scripts/verify-rust.mjs
    if ($LASTEXITCODE -ne 0) { throw "Installed application check failed." }
} finally {
    $uninstaller = Join-Path $preview 'uninstall.exe'
    if (Test-Path -LiteralPath $uninstaller) {
        $removed = Start-Process -FilePath $uninstaller -ArgumentList "/S _?=$preview" -Wait -PassThru -WindowStyle Hidden
        if ($removed.ExitCode -ne 0) { throw "Preview uninstall failed." }
    }
}

