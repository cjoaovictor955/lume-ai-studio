#pragma once
#include <memory>
#include <string>
#include <algorithm>
#include <winhttp.h>

// No URLs, file paths or credentials from the webview. Rust supplies only the
// canonical release path or the metadata endpoint. Validate each CDN hop.
extern "C" size_t lume_fetch(const wchar_t* path,unsigned char* buffer,size_t cap,HWND owner) noexcept try {
    using Http=std::unique_ptr<void,decltype(&WinHttpCloseHandle)>;
    Http session(WinHttpOpen(L"Lume-Updater",WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY,nullptr,nullptr,0),WinHttpCloseHandle);
    if(!session || !WinHttpSetTimeouts(session.get(),10000,10000,15000,18000))return 0;
    DWORD disable=WINHTTP_DISABLE_REDIRECTS | WINHTTP_DISABLE_COOKIES | WINHTTP_DISABLE_AUTHENTICATION;
    std::wstring address=(owner?L"https://github.com":L"https://api.github.com")+std::wstring(path);
    const auto until=GetTickCount64()+120000;
    for(int redirects=0;redirects<4;redirects++){
        URL_COMPONENTS url{sizeof(URL_COMPONENTS)};
        url.dwHostNameLength=url.dwUrlPathLength=url.dwUserNameLength=url.dwPasswordLength=static_cast<DWORD>(-1);
        if(!WinHttpCrackUrl(address.c_str(),0,0,&url)||url.nScheme!=INTERNET_SCHEME_HTTPS||
           url.nPort!=443||url.dwUserNameLength||url.dwPasswordLength||!url.dwUrlPathLength)return 0;
        std::wstring host(url.lpszHostName,url.dwHostNameLength),object(url.lpszUrlPath,url.dwUrlPathLength);
        if(redirects && (!owner || (host!=L"release-assets.githubusercontent.com" && host!=L"objects.githubusercontent.com")))return 0;
        Http con(WinHttpConnect(session.get(),host.c_str(),443,0),WinHttpCloseHandle);
        if(!con)return 0;
        Http req(WinHttpOpenRequest(con.get(),L"GET",object.c_str(),nullptr,nullptr,nullptr,WINHTTP_FLAG_SECURE|WINHTTP_FLAG_REFRESH),WinHttpCloseHandle);
        if(!req||!WinHttpSetOption(req.get(),WINHTTP_OPTION_DISABLE_FEATURE,&disable,sizeof(disable))||
           !WinHttpSendRequest(req.get(),nullptr,0,nullptr,0,0,0)||!WinHttpReceiveResponse(req.get(),nullptr))return 0;
        DWORD status=0,length=sizeof(status);
        if(!WinHttpQueryHeaders(req.get(),WINHTTP_QUERY_STATUS_CODE|WINHTTP_QUERY_FLAG_NUMBER,nullptr,&status,&length,nullptr))return 0;
        if(status==301||status==302||status==303||status==307||status==308){
            wchar_t location[8192]{};
            length=sizeof(location);
            if(!WinHttpQueryHeaders(req.get(),WINHTTP_QUERY_LOCATION,nullptr,location,&length,nullptr))return 0;
            address=location;
            continue;
        }
        if(status!=200)return 0;
        size_t used=0,last=0;
        while(GetTickCount64()<until && used<cap && (!owner || IsWindow(owner))){
            DWORD got=0;
            if(!WinHttpReadData(req.get(),buffer+used,static_cast<DWORD>(std::min<size_t>(65536,cap-used)),&got))return 0;
            if(!got)return used;
            used+=got;
            auto percent=used*100/(cap-1);
            if(owner&&percent>last&&percent<100){
                PostMessageW(owner,WM_APP+5,percent,0);
                last=percent;
            }
        }
        return 0;
    }
    return 0;
} catch (...) {return 0;}
