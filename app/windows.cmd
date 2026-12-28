@echo off
setlocal
call "%VS_INSTALL%\Common7\Tools\VsDevCmd.bat" -arch=x64 -host_arch=x64 -no_logo || exit /b 1
"%RUSTC%" --edition 2024 --test app\assets.rs -o .cache\app\test.exe || exit /b 1
.cache\app\test.exe || exit /b 1
"%RUSTC%" --edition 2024 --crate-type lib --target x86_64-pc-windows-msvc -C opt-level=3 -C panic=abort --emit=obj -o .cache\app\assets.obj app\assets.rs || exit /b 1
cl /nologo /c /std:c++20 /MT /O2 /EHsc /utf-8 /W4 /guard:cf /DUNICODE /D_UNICODE /Fo.cache\app\install.obj app\windows\install.cpp || exit /b 1
cl /nologo /c /std:c++20 /MT /O2 /EHsc /utf-8 /W4 /guard:cf /DUNICODE /D_UNICODE /I"%WEBVIEW2%\build\native\include" /Fo.cache\app\windows.obj app\windows\windows.cpp || exit /b 1
if not defined CARGO_TARGET_DIR set "CARGO_TARGET_DIR=%CD%\.cache\app\cargo"
node app/windows/link.mjs || exit /b 1
dumpbin /dependents output\Lume.exe
