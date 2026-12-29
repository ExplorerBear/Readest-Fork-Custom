param([switch]$PreparedBear)
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path "$PSScriptRoot\..\..").Path
Set-Location $root
function Invoke-BuildStep {
    param([string]$Program, [Parameter(ValueFromRemainingArguments)] [string[]]$Arguments)
    & $Program @Arguments
    if ($LASTEXITCODE -ne 0) { throw "$Program $Arguments exited with $LASTEXITCODE" }
}
$tools = "$root\.selfhost\tools"
$env:Path = "$tools\node_modules\.bin;$HOME\.cargo\bin;$env:Path"
$env:NEXT_PUBLIC_SELF_HOSTED = 'true'
$env:NEXT_PUBLIC_DISABLE_UPDATER = 'true'
$env:CARGO_TARGET_DIR = "$root\target"
$env:NEXT_TELEMETRY_DISABLED = '1'
$env:GIT_CONFIG_COUNT = '1'
$env:GIT_CONFIG_KEY_0 = 'core.longpaths'
$env:GIT_CONFIG_VALUE_0 = 'true'
$env:CARGO_NET_GIT_FETCH_WITH_CLI = 'true'
$version = (Get-Content package.json -Raw | ConvertFrom-Json).packageManager
if (!(Test-Path "$tools\node_modules\.bin\pnpm.cmd") -or "pnpm@$(pnpm.cmd -v)" -ne $version) {
    Invoke-BuildStep npm.cmd install --prefix $tools $version
}
Invoke-BuildStep cargo.exe --version
if (!$PreparedBear) { Invoke-BuildStep git.exe submodule update --init --recursive -- packages apps/readest-app/src-tauri/plugins }
Invoke-BuildStep pnpm.cmd install --frozen-lockfile
Set-Location apps/readest-app
Invoke-BuildStep pnpm.cmd setup-vendors
if ($PreparedBear) {
    Invoke-BuildStep pnpm.cmd tauri icon ../../scripts/bear/icon.png --output src-tauri/icons
    Copy-Item src-tauri/icons/icon.ico public/favicon.ico -Force
}
$target = 'x86_64-pc-windows-msvc'
$started = Get-Date
Invoke-BuildStep pnpm.cmd tauri build --target $target --bundles nsis --config "$PSScriptRoot\windows.json"
$files = @(Get-ChildItem "$env:CARGO_TARGET_DIR\$target\release\bundle\nsis\*.exe" | Where-Object LastWriteTime -ge $started)
if ($files.Count -ne 1) { throw 'Expected one newly built NSIS installer' }
$out = New-Item -ItemType Directory -Force "$root\dist-selfhost"
$dest = Join-Path $out.FullName ("Readest-SelfHosted-" + (Get-Content package.json -Raw | ConvertFrom-Json).version + "-x64-setup.exe")
Copy-Item -LiteralPath $files[0].FullName -Destination $dest -Force
Get-FileHash -LiteralPath $dest | Format-List
