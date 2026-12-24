# Run with PowerShell 7 on Windows, JDK 21, SDK 35 and Build Tools 35.0.0.
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
$env:Path = "$env:JAVA_HOME\bin;$env:Path"
$env:LUME_ASSET_INDEX = (Resolve-Path .cache/app/index.rs).Path
$build = Join-Path $env:ANDROID_HOME 'build-tools/35.0.0'
$cache = Get-Item -LiteralPath (Join-Path $PSScriptRoot '../.cache/app')
if ($cache.LinkType -or $cache.Parent.LinkType -or $cache.Parent.Parent.FullName -ne (Split-Path $PSScriptRoot -Parent)) {
    throw 'Invalid build directory'
}
$dir = Join-Path $cache.FullName ('android-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $dir | Out-Null
try {
    New-Item -ItemType Directory -Force "$dir/res/drawable","$dir/res/xml","$dir/src","$dir/apk","output" | Out-Null
    Copy-Item app/android/Updater.java "$dir/src/Updater.java"
    Copy-Item app/android/network_security.xml "$dir/res/xml/network_security.xml"
    Copy-Item app/android/update_paths.xml "$dir/res/xml/update_paths.xml"
    Copy-Item app/android/Main.java "$dir/src/Main.java"
    Copy-Item app/android/lume.png "$dir/res/drawable/lume.png"
    foreach ($target in @(
        @{abi='arm64-v8a'; rust='aarch64-linux-android'; zig='aarch64-linux-musl'},
        @{abi='armeabi-v7a'; rust='armv7-linux-androideabi'; zig='arm-linux-musleabi'},
        @{abi='x86_64'; rust='x86_64-linux-android'; zig='x86_64-linux-musl'}
    )) {
        $dest = "$dir/apk/lib/"+$target.abi
        New-Item -ItemType Directory -Force $dest | Out-Null
        & $env:RUSTC --edition 2024 --target $target.rust --crate-type lib --emit=obj -C relocation-model=pic -C opt-level=3 -C panic=abort -o "$dir/assets.o" app/assets.rs
        & $env:ZIG c++ -std=c++20 -target $target.zig -fno-exceptions -fno-rtti -fPIC -fno-stack-protector -ffreestanding -fno-builtin -Iapp/android "-I$env:JAVA_HOME/include" -O2 -c app/android/android.cpp -o "$dir/jni.o"
        & $env:ZIG ld.lld -shared -soname liblume.so --no-undefined --strip-all -z noexecstack -z relro -z now -z max-page-size=16384 "$dir/assets.o" "$dir/jni.o" -o "$dest/liblume.so"
    }
    & $env:GRADLE --no-daemon -p app "-PlumeBuild=$dir" --console=plain assembleRelease
    & "$build/zipalign.exe" -f -P 16 4 "$dir/gradle/outputs/apk/release/Lume-release-unsigned.apk" "$dir/aligned.apk"
    # User-scoped local signing identity. Keep the certificate stable between versions.
    $vault=Join-Path $env:LOCALAPPDATA 'LumeBuild'
    New-Item -ItemType Directory -Path $vault -Force | Out-Null
    $store="$vault/lume.p12"
    $secret="$vault/signing.dpapi"
    if (!(Test-Path $secret)) {
        if (Test-Path $store) { throw 'Missing signing password for existing key' }
        $random=[Convert]::ToBase64String([Security.Cryptography.RandomNumberGenerator]::GetBytes(36))
        ConvertTo-SecureString $random -AsPlainText -Force | ConvertFrom-SecureString | Set-Content $secret -NoNewline
    }
    $env:LUME_SIGN = [Net.NetworkCredential]::new('',((Get-Content $secret -Raw)|ConvertTo-SecureString)).Password
    try {
        if (!(Test-Path $store)) {
            keytool -genkeypair -keystore $store -storetype PKCS12 -alias lume -keyalg RSA -keysize 3072 -validity 10000 -dname 'CN=Lume Studio' -storepass:env LUME_SIGN -keypass:env LUME_SIGN
        }
        java -jar "$build/lib/apksigner.jar" sign --ks $store --ks-pass env:LUME_SIGN --out output/Lume.apk "$dir/aligned.apk"
    } finally { $env:LUME_SIGN=$null }
    java -jar "$build/lib/apksigner.jar" verify --verbose output/Lume.apk
    & "$build/zipalign.exe" -c -P 16 4 output/Lume.apk
    & "$build/aapt2.exe" dump badging output/Lume.apk | Select-String 'package:|sdkVersion|targetSdkVersion|native-code|launchable-activity'
} finally {
    # Remove only the private scratch folder allocated for this invocation.
    try {
        $created = Get-Item -LiteralPath $dir -ErrorAction Stop
        if ($created.Parent.FullName -ne $cache.FullName -or $created.LinkType -or
            $created.Name -cnotmatch '^android-[0-9a-f]{32}$' -or
            (Get-Item -LiteralPath $cache.FullName).LinkType -or
            (Get-Item -LiteralPath $cache.Parent.FullName).LinkType) {
            throw 'Unexpected build directory'
        }
        Remove-Item -LiteralPath $created.FullName -Recurse -Force -ErrorAction Stop
    } catch {
        Write-Warning "Build folder retained at $dir. $($_.Exception.Message)"
    }
}
