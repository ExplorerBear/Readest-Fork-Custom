param([string]$Android, [string]$Root)
$ErrorActionPreference = 'Stop'
$lib = "$Root\target\aarch64-linux-android\release\libreadestlib.so"
$jni = New-Item -ItemType Directory -Force "$Android\app\src\main\jniLibs\arm64-v8a"
Copy-Item -LiteralPath $lib -Destination $jni.FullName -Force
Push-Location $Android
try {
    $net = Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Internet Settings'
    if ($net.ProxyEnable -and $net.ProxyServer -match '^127\.0\.0\.1:(\d+)$') {
        $port = $Matches[1]
        $env:GRADLE_OPTS += " -Dhttps.proxyHost=127.0.0.1 -Dhttps.proxyPort=$port -Dhttp.proxyHost=127.0.0.1 -Dhttp.proxyPort=$port"
    }
    # Cargo plugins can live on a different volume from the Gradle project.
    & .\gradlew.bat :app:assembleUniversalRelease '-Pkotlin.incremental=false' -PabiList=arm64-v8a -ParchList=arm64 -PtargetList=aarch64 -x :app:rustBuildUniversalRelease --max-workers=6
    if ($LASTEXITCODE) { throw 'Gradle assembly failed' }
} finally { Pop-Location }
