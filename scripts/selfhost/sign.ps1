param([string]$Apk,[string]$Tools,[string]$Root)
$ErrorActionPreference = 'Stop'
$dir = New-Item -ItemType Directory -Force "$HOME\.readest-signing"
$key = "$dir\readest.p12"
$secret = "$dir\password.dpapi"
$out = New-Item -ItemType Directory -Force "$Root\dist-selfhost"
$version = (Get-Content "$Root\apps\readest-app\package.json" -Raw | ConvertFrom-Json).version
$dest = "$out\Readest-SelfHosted-$version-arm64.apk"
$temp = "$Root\.selfhost\signed.apk"
if ((Test-Path $key) -ne (Test-Path $secret)) { throw 'Incomplete signing credentials. Restore the original pair.' }
try {
    if (!(Test-Path $key)) {
        if (Get-ChildItem $out -Filter '*.apk') { throw 'Restore the original signing key first.' }
        $bytes = New-Object byte[] 32
        [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
        $env:READEST_KS_PASS = [Convert]::ToBase64String($bytes)
        ConvertTo-SecureString $env:READEST_KS_PASS -AsPlainText -Force | ConvertFrom-SecureString | Set-Content $secret
        & keytool.exe -genkeypair -keystore $key -storetype PKCS12 -storepass:env READEST_KS_PASS -alias readest -keyalg RSA -keysize 3072 -validity 12000 -dname 'CN=Readest Self Hosted'
        if ($LASTEXITCODE) { throw 'keytool failed' }
    } else {
        $secure = Get-Content $secret | ConvertTo-SecureString
        $env:READEST_KS_PASS = [Net.NetworkCredential]::new('', $secure).Password
    }
    & "$Tools\apksigner.bat" sign --ks $key --ks-key-alias readest --ks-pass env:READEST_KS_PASS --out $temp $Apk
    if ($LASTEXITCODE) { throw 'Signing failed' }
} finally { $env:READEST_KS_PASS = $null }
& "$Tools\apksigner.bat" verify --verbose --print-certs $temp
if ($LASTEXITCODE) { throw 'Invalid signature' }
& "$Tools\zipalign.exe" -c 4 $temp
if ($LASTEXITCODE) { throw 'Alignment check failed' }
Copy-Item -LiteralPath $temp -Destination $dest -Force
Get-FileHash $dest | Format-List
