param([ValidateSet('windows','android','both','source')][string]$Platform='both')
$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path "$PSScriptRoot\..\..").Path
Set-Location $repo
$prepared = (Get-Content "$repo\apps\readest-app\src-tauri\tauri.conf.json" -Raw | ConvertFrom-Json).identifier -eq 'io.github.explorerbear.bearreader'
if ($prepared) {
    if ($Platform -eq 'source') { throw 'This tree is already the prepared source archive.' }
    $stage = $repo
} else {
    $stage = "$repo\.selfhost\bear-$([guid]::NewGuid().ToString('N').Substring(0,8))"
    Write-Host "Isolated build: $stage"
    node "$PSScriptRoot\prepare.mjs" $stage
    if ($LASTEXITCODE) { throw 'Source preparation failed' }
}
node "$PSScriptRoot\verify.mjs" $stage
if ($LASTEXITCODE) { throw 'Identity checks failed' }
$env:HUSKY='0'
$env:SENTRY_DSN=''
$env:SENTRY_AUTH_TOKEN=''
$env:NEXT_PUBLIC_SENTRY_DSN=''
$env:NEXT_PUBLIC_POSTHOG_KEY=''
$out = (New-Item -ItemType Directory -Force "$repo\dist-selfhost\BearReader").FullName
$version = (Get-Content "$stage\apps\readest-app\package.json" -Raw | ConvertFrom-Json).version
if (!$prepared -and ($Platform -in 'source','both')) {
    $archive = "$out\BearReader-$version-source.tar.gz"
    tar.exe -czf $archive -C $stage .
    if ($LASTEXITCODE) { throw 'Source archive failed' }
    Copy-Item "$stage\LICENSE" "$out\LICENSE" -Force
    Copy-Item "$PSScriptRoot\README.md" "$out\BUILD.md" -Force
    Get-FileHash $archive | Format-List
    if ($Platform -eq 'source') { return }
}
$tools = "$repo\.selfhost\tools"
New-Item -ItemType Directory -Force "$stage\.selfhost" | Out-Null
if (!$prepared -and (Test-Path "$tools\node_modules\.bin\pnpm.cmd")) {
    New-Item -ItemType Junction -Path "$stage\.selfhost\tools" -Target $tools | Out-Null
}
$targets = if ($Platform -eq 'both') { 'windows','android' } else { $Platform }
foreach ($target in $targets) {
    $suffix = if ($target -eq 'windows') { 'x64-setup.exe' } else { 'arm64.apk' }
    $dest = "$out\BearReader-$version-$target-$suffix"
    if ($target -eq 'android' -and !(Test-Path "$HOME\.readest-signing\readest.p12") -and
        (Get-ChildItem "$repo\dist-selfhost" -Filter '*.apk' -Recurse)) { throw 'Restore the original Android signing key first.' }
    powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$stage\scripts\selfhost\$target.ps1" -PreparedBear
    if ($LASTEXITCODE) { throw "$target build failed" }
    Copy-Item -LiteralPath "$stage\dist-selfhost\Readest-SelfHosted-$version-$suffix" -Destination $dest -Force
    Get-FileHash $dest | Format-List
}
