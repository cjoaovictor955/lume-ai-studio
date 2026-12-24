@echo off
setlocal
call "%VS_INSTALL%\Common7\Tools\VsDevCmd.bat" -arch=x64 -host_arch=x64 -no_logo || exit /b 1
"%RUSTC%" --edition 2024 --test app\assets.rs -o .cache\app\test.exe || exit /b 1
.cache\app\test.exe || exit /b 1
"%RUSTC%" --edition 2024 --crate-type lib --target x86_64-pc-windows-msvc -C opt-level=3 -C panic=abort --emit=obj -o .cache\app\assets.obj app\assets.rs || exit /b 1
rc /nologo /fo .cache\app\icon.res app\windows\icon.rc || exit /b 1
cl /nologo /std:c++20 /MT /O2 /EHsc /utf-8 /W4 /guard:cf /DUNICODE /D_UNICODE /I"%WEBVIEW2%\build\native\include" /Fo.cache\app\windows.obj app\windows\windows.cpp .cache\app\assets.obj .cache\app\icon.res "%WEBVIEW2%\build\native\x64\WebView2LoaderStatic.lib" ws2_32.lib user32.lib ole32.lib shell32.lib gdi32.lib shlwapi.lib version.lib advapi32.lib oleaut32.lib /link /SUBSYSTEM:WINDOWS /DYNAMICBASE /NXCOMPAT /guard:cf /OUT:output\Lume.exe || exit /b 1
dumpbin /dependents output\Lume.exe
