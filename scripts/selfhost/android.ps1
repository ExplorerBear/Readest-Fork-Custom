$ErrorActionPreference = 'Stop'
$root = (Resolve-Path "$PSScriptRoot\..\..").Path
Set-Location $root
function Invoke-AndroidStep {
    param([string]$Program, [Parameter(ValueFromRemainingArguments)] [string[]]$Arguments)
    & $Program @Arguments
    if ($LASTEXITCODE -ne 0) { throw "$Program exited with $LASTEXITCODE" }
}
$tools = "$root\.selfhost\tools"
$env:ANDROID_HOME = "$HOME\AppData\Local\Android\Sdk"
$env:ANDROID_SDK_ROOT = $env:ANDROID_HOME
$env:NDK_HOME = "$env:ANDROID_HOME\ndk\30.0.16248370"
$env:JAVA_HOME = [Environment]::GetEnvironmentVariable('JAVA_HOME','Machine').TrimEnd('\')
$bt = "$env:ANDROID_HOME\build-tools\36.0.0"
$env:Path = "$tools\node_modules\.bin;$HOME\.cargo\bin;$env:JAVA_HOME\bin;$env:ANDROID_HOME\platform-tools;$env:Path"
$env:NEXT_PUBLIC_SELF_HOSTED = 'true'
$env:NEXT_PUBLIC_DISABLE_UPDATER = 'true'
$env:NEXT_TELEMETRY_DISABLED = '1'
$env:CARGO_NET_GIT_FETCH_WITH_CLI = 'true'
$env:CARGO_TARGET_DIR = "$root\target"
foreach ($file in "$env:JAVA_HOME\bin\javac.exe","$env:NDK_HOME\toolchains\llvm\prebuilt\windows-x86_64\bin\clang.exe","$env:ANDROID_HOME\platforms\android-36\android.jar","$bt\apksigner.bat") {
    if (!(Test-Path $file)) { throw "Missing $file" }
}
$version = (Get-Content package.json -Raw | ConvertFrom-Json).packageManager
if (!(Test-Path "$tools\node_modules\.bin\pnpm.cmd") -or "pnpm@$(pnpm.cmd -v)" -ne $version) {
    Invoke-AndroidStep npm.cmd install --prefix $tools $version
}
Invoke-AndroidStep git.exe submodule update --init --recursive -- packages apps/readest-app/src-tauri/plugins
Invoke-AndroidStep pnpm.cmd install --frozen-lockfile
Set-Location apps/readest-app
Invoke-AndroidStep pnpm.cmd setup-vendors
$android = "$pwd\src-tauri\gen\android"
if (!(Test-Path "$android\gradlew.bat")) {
    $backup = "$root\.selfhost\android-original"
    if (Test-Path $backup) { throw "Check previous backup at $backup" }
    Move-Item -LiteralPath $android -Destination $backup
    try {
        Invoke-AndroidStep pnpm.cmd tauri android init --ci --skip-targets-install
        Invoke-AndroidStep pnpm.cmd tauri icon ../../data/icons/readest-book.png -o "$root\.selfhost\icons"
        Copy-Item "$root\.selfhost\icons\android\*" "$android\app\src\main\res" -Recurse -Force
    } finally {
        if (!(Test-Path $android)) { New-Item -ItemType Directory $android | Out-Null }
        Copy-Item "$backup\*" $android -Recurse -Force
    }
}
if (Test-Path "$android\keystore.properties") { throw 'Existing Gradle signing config found. Refusing to mix identities.' }
$apk = "$android\app\build\outputs\apk\universal\release\app-universal-release-unsigned.apk"
if (Test-Path $apk) {
    Move-Item -LiteralPath $apk -Destination "$root\.selfhost\previous-unsigned.apk" -Force
}
$log = "$root\.selfhost\android-tauri.log"
$ErrorActionPreference = 'Continue'
& pnpm.cmd tauri android build --ci --apk -t aarch64 --config "$PSScriptRoot\android.json" 2>&1 |
    ForEach-Object { $_.ToString() } | Tee-Object -FilePath $log
$code = $LASTEXITCODE
$ErrorActionPreference = 'Stop'
if ($code -ne 0) {
    if (!(Select-String -Path $log -Pattern 'Failed to create a symbolic link.*libreadestlib\.so.*jniLibs.*arm64-v8a')) {
        throw "Tauri failed. See $log"
    }
    & "$PSScriptRoot\assemble.ps1" -Android $android -Root $root
}
if (!(Test-Path $apk)) { throw 'No new APK' }
& "$PSScriptRoot\sign.ps1" -Apk $apk -Tools $bt -Root $root
