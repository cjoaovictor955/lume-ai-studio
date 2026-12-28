#define NOMINMAX
#include <winsock2.h>
#include <windows.h>
#include <dwmapi.h>
#include <algorithm>
#include "download.hpp"
#include <chrono>
#include <future>
#include <memory>
#include <thread>
#include <mutex>
#include <atomic>
#include <shlobj.h>
#include <shlwapi.h>
#include <wrl.h>
#include <WebView2.h>
#include <string>
#include <string_view>
using namespace Microsoft::WRL;
using namespace std::literals;
extern "C" const unsigned char* lume_asset(const unsigned char*,size_t,size_t*) noexcept;
extern "C" int lume_switch(const wchar_t*,size_t,int) noexcept;
// Rust borrows both UTF-8 C strings and the owner HWND for this worker call.
// The returned JSON is owned by Rust and must be released on all paths.
extern "C" char* lume_project_action(const char*,const char*,void*) noexcept;
extern "C" void lume_project_free(char*) noexcept;

void lumeDarkFrame(HWND h) noexcept {
    HIGHCONTRASTW mode{sizeof(HIGHCONTRASTW)};
    if(!SystemParametersInfoW(SPI_GETHIGHCONTRAST,sizeof(mode),&mode,0))return;
    const BOOL dark=!(mode.dwFlags&HCF_HIGHCONTRASTON);
    const COLORREF caption=dark?RGB(22,22,24):DWMWA_COLOR_DEFAULT;
    const COLORREF text=dark?RGB(250,250,250):DWMWA_COLOR_DEFAULT;
    // Older DWM versions can reject individual attributes. Keep the native
    // system frame, hit testing and caption buttons in every case.
    DwmSetWindowAttribute(h,DWMWA_USE_IMMERSIVE_DARK_MODE,&dark,sizeof(dark));
    DwmSetWindowAttribute(h,DWMWA_CAPTION_COLOR,&caption,sizeof(caption));
    DwmSetWindowAttribute(h,DWMWA_TEXT_COLOR,&text,sizeof(text));
}

namespace {
constexpr auto root = L"https://lume.invalid/"sv;
constexpr auto home = L"https://lume.invalid/index.html";
constexpr COREWEBVIEW2_COLOR background{255,11,11,13};
ComPtr<ICoreWebView2Controller> controller;
ComPtr<ICoreWebView2> web;
HWND window;
bool testing;
bool generating=false,closeAfterSave=false;
bool normalClose=false;
int result = 1;

extern "C" int lume_upgrade(const char*,size_t,HWND,int) noexcept;
extern "C" void lume_cancel_upgrade() noexcept;
extern "C" void lume_upgrade_on_close() noexcept;
std::future<int> upgradeTask;
std::wstring updateId;
void updateState(const std::wstring& state){
    if(web&&!updateId.empty())web->PostWebMessageAsString((updateId+state).c_str());
}

constexpr UINT oauthMessage=WM_APP+1;
constexpr UINT switchMessage=WM_APP+2;
constexpr UINT folderMessage=WM_APP+3;
constexpr UINT_PTR projectTimer=3;
constexpr auto teamPrefix=L"team:progress:"sv;

using ShellString=std::unique_ptr<wchar_t,decltype(&CoTaskMemFree)>;
constexpr auto unavailable=LR"({"ok":false,"error":"unavailable"})";
constexpr auto invalidFolder=LR"({"ok":false,"error":"invalid_folder"})";
constexpr auto oversized=LR"({"ok":false,"error":"too_large"})";
constexpr auto projectOk=LR"({"ok":true})";
constexpr size_t actionLimit=32*1024;

std::string utf8(std::wstring_view value) {
    if(value.empty() || value.size()>32768)return {};
    const int n=static_cast<int>(value.size());
    const int size=WideCharToMultiByte(CP_UTF8,WC_ERR_INVALID_CHARS,value.data(),n,nullptr,0,nullptr,nullptr);
    if(!size)return {};
    std::string bytes(size,'\0');
    if(WideCharToMultiByte(CP_UTF8,WC_ERR_INVALID_CHARS,value.data(),n,bytes.data(),size,nullptr,nullptr)!=size)return {};
    return bytes;
}

std::wstring runAction(std::string folder,std::string json,HWND owner) {
    std::unique_ptr<char,decltype(&lume_project_free)> response(
        lume_project_action(folder.c_str(),json.c_str(),owner),lume_project_free);
    if(!response)return unavailable;
    const size_t n=strnlen_s(response.get(),256*1024+1);
    if(n>256*1024)return oversized;
    const int bytes=static_cast<int>(n);
    const int size=MultiByteToWideChar(CP_UTF8,MB_ERR_INVALID_CHARS,response.get(),bytes,nullptr,0);
    if(!size)return unavailable;
    std::wstring out(size,L'\0');
    if(MultiByteToWideChar(CP_UTF8,MB_ERR_INVALID_CHARS,response.get(),bytes,out.data(),size)!=size)return unavailable;
    return out;
}

std::wstring chooseFolder(std::string& folder) {
    ComPtr<IFileOpenDialog> dialog;
    FILEOPENDIALOGOPTIONS flags{};
    if(FAILED(CoCreateInstance(__uuidof(FileOpenDialog),nullptr,CLSCTX_INPROC_SERVER,IID_PPV_ARGS(&dialog))) ||
       FAILED(dialog->GetOptions(&flags)) ||
       FAILED(dialog->SetOptions(flags|FOS_PICKFOLDERS|FOS_FORCEFILESYSTEM|FOS_PATHMUSTEXIST|
                                 FOS_DONTADDTORECENT|FOS_NOCHANGEDIR)) ||
       FAILED(dialog->SetTitle(L"Lume · Escolha uma pasta de projeto local de confiança")))return unavailable;
    const auto hr=dialog->Show(window);
    if(hr==HRESULT_FROM_WIN32(ERROR_CANCELLED))return LR"({"ok":false,"error":"cancelled"})";
    ComPtr<IShellItem> item;
    PWSTR raw=nullptr;
    if(FAILED(hr) || FAILED(dialog->GetResult(&item)) ||
       FAILED(item->GetDisplayName(SIGDN_FILESYSPATH,&raw)) || !raw)return unavailable;
    ShellString path(raw,CoTaskMemFree);
    const std::wstring_view full(path.get());
    if(full.size()<=3 || full.size()>480 || full.substr(1,2)!=L":\\" ||
       GetDriveTypeW(std::wstring(full.substr(0,3)).c_str())!=DRIVE_FIXED)return invalidFolder;
    const auto attrs=GetFileAttributesW(path.get());
    if(attrs==INVALID_FILE_ATTRIBUTES || !(attrs&FILE_ATTRIBUTE_DIRECTORY) ||
       (attrs&FILE_ATTRIBUTE_REPARSE_POINT))return invalidFolder;
    // The page sees only the final component. Reject JSON delimiters and
    // control characters even on file systems allowing unusual names.
    const auto name=full.substr(full.rfind(L'\\')+1);
    if(name.empty())return invalidFolder;
    for(const auto c:name)if(c<32 || c==L'"' || c==L'\\')return invalidFolder;
    folder=utf8(full);
    if(folder.empty())return invalidFolder;
    return LR"({"ok":true,"folder":")"+std::wstring(name)+L"\"}";
}

// The STA owns the entire session, including the only persistent copy of the
// root. The worker gets value copies and cannot access COM or the active page.
struct ProjectBridge {
    UINT64 navigation=0;
    bool loaded=false,pickPending=false,closePending=false;
    std::string folder;
    std::wstring request;
    std::future<std::wstring> worker;

    bool busy() const { return !request.empty(); }
    bool current() const {
        LPWSTR source=nullptr;
        if(!loaded || !web || FAILED(web->get_Source(&source)) || !source)return false;
        ShellString url(source,CoTaskMemFree);
        return wcscmp(url.get(),home)==0;
    }
    void send(const std::wstring& prefix,const std::wstring& json) const {
        if(current() && FAILED(web->PostWebMessageAsString((prefix+json).c_str())))
            OutputDebugStringW(L"Lume: falha ao entregar resposta local.\n");
    }
    void finish(const std::wstring& answer) {
        if(closePending){
            request.clear();
            closePending=false;
            PostMessageW(window,WM_CLOSE,0,0);
            return;
        }
        send(request,answer);
        request.clear();
    }
    void pick() {
        if(!pickPending)return;
        pickPending=false;
        if(!current() || closePending){finish(unavailable);return;}
        try { finish(chooseFolder(folder)); }
        catch(...) { folder.clear();finish(unavailable); }
    }
    void poll() {
        if(!worker.valid() || worker.wait_for(0ms)!=std::future_status::ready)return;
        KillTimer(window,projectTimer);
        try { finish(worker.get()); }
        catch(...) { finish(unavailable); }
    }
    void receive(std::wstring_view msg,ICoreWebView2WebMessageReceivedEventArgs* event) {
        const auto sep=msg.find(L':',3);
        if(sep==msg.npos || sep<=3 || sep>51 || !current())return;
        const auto id=msg.substr(3,sep-3);
        if(id.find_first_not_of(L"0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_-")!=id.npos)return;
        const std::wstring prefix(msg.substr(0,sep+1));
        const auto body=msg.substr(sep+1);
        if(body.size()>actionLimit)return send(prefix,oversized);
        // TryGetWebMessageAsString is NUL-terminated. Reject truncated input.
        LPWSTR raw=nullptr;
        if(FAILED(event->get_WebMessageAsJson(&raw)) || !raw)return send(prefix,unavailable);
        ShellString wire(raw,CoTaskMemFree);
        const std::wstring_view json(wire.get());
        for(size_t i=0;i<json.size();++i){
            if(json[i]!=L'\\')continue;
            if(json.substr(++i,5)==L"u0000")return send(prefix,unavailable);
        }
        if(body==L"ping")return send(prefix,projectOk);
        if(busy())return send(prefix,LR"({"ok":false,"error":"busy"})");
        if(body==L"clear"){folder.clear();return send(prefix,projectOk);}
        if(body==L"pick"){
            folder.clear();
            request=prefix;
            // Run the modal picker after returning from WebMessageReceived.
            pickPending=!testing && PostMessageW(window,folderMessage,0,0);
            if(!pickPending)finish(unavailable);
            return;
        }
        if(folder.empty())return send(prefix,LR"({"ok":false,"error":"no_folder"})");
        auto bytes=utf8(body);
        if(bytes.empty() || body.front()!=L'{')return send(prefix,unavailable);
        if(bytes.size()>actionLimit)return send(prefix,oversized);
        request=prefix;
        if(!SetTimer(window,projectTimer,75,nullptr))return finish(unavailable);
        try { worker=std::async(std::launch::async,runAction,folder,std::move(bytes),window); }
        catch(...) { KillTimer(window,projectTimer);finish(unavailable); }
    }
} project;

// Only the window's STA touches these values. Explorer may recreate its button
// while a team is running, so retain the counters, not a stale COM interface.
struct TeamProgress {
    UINT created=0;
    bool ready=false;
    unsigned completed=0,total=0;

    void paint(HWND h) const {
        if(!ready || testing)return;
        ComPtr<ITaskbarList3> taskbar;
        if(FAILED(CoCreateInstance(__uuidof(TaskbarList),nullptr,CLSCTX_INPROC_SERVER,
                                   IID_PPV_ARGS(&taskbar))) || FAILED(taskbar->HrInit()))return;
        // The first agent may run for a while before any step finishes.
        const auto hr=completed==total ? taskbar->SetProgressState(h,TBPF_NOPROGRESS) :
            !completed ? taskbar->SetProgressState(h,TBPF_INDETERMINATE) :
            taskbar->SetProgressValue(h,completed,total);
        if(FAILED(hr))OutputDebugStringW(L"Lume: taskbar progress unavailable.\n");
    }

    void receive(std::wstring_view payload) {
        if(payload.size()>13)return;
        const auto sep=payload.find(L':');
        if(sep==payload.npos)return;
        auto parse=[](std::wstring_view field,unsigned& value){
            if(field.empty() || field.size()>6 || (field.size()>1 && field.front()==L'0'))return false;
            value=0;
            for(auto c:field) {
                if(c<L'0' || c>L'9')return false;
                value=value*10+static_cast<unsigned>(c-L'0');
            }
            return true;
        };
        unsigned done=0,count=0;
        if(!parse(payload.substr(0,sep),done) || !parse(payload.substr(sep+1),count) || done>count)return;
        update(done,count);
    }

    void update(unsigned done,unsigned count) {
        if(done==completed && count==total)return;
        completed=done;
        total=count;
        paint(window);
        if(count && done==count && !testing && GetForegroundWindow()!=window){
            FLASHWINFO flash{sizeof(FLASHWINFO),window,FLASHW_TRAY,3,0};
            FlashWindowEx(&flash);
        }
    }
} teamProgress;

// Only the COM thread touches the active request or posts into WebView2.
std::wstring switchRequest;

void switchHistory(std::wstring msg) {
    constexpr size_t prefix=9+36+1;
    if(msg.size()<=prefix || msg[prefix-1]!=L':')return;
    for(size_t i=0;i<36;++i){
        const wchar_t c=msg[i+9];
        if(i==8 || i==13 || i==18 || i==23){ if(c!=L'-')return; }
        else if(!(c>=L'0' && c<=L'9') && !(c>=L'a' && c<=L'f'))return;
    }
    const auto request=msg.substr(0,prefix);
    if(!switchRequest.empty() || msg.size()>12*1024*1024+prefix){
        web->PostWebMessageAsString((request+L"failed").c_str());
        return;
    }
    switchRequest=request;
    try {
        std::thread([payload=std::move(msg),hwnd=window,smoke=testing]{
            const int index=lume_switch(payload.data()+prefix,payload.size()-prefix,smoke?1:0);
            PostMessageW(hwnd,switchMessage,0,static_cast<LPARAM>(index));
        }).detach();
    } catch(const std::system_error&) {
        switchRequest.clear();
        web->PostWebMessageAsString((request+L"failed").c_str());
    }
}
std::mutex replyLock;
std::wstring reply;
std::atomic_bool authorizing=false;
struct Socket {
    SOCKET value;
    ~Socket(){ if(value!=INVALID_SOCKET) closesocket(value); }
};
std::wstring authorize(const std::wstring& msg) {
    // Only allow a fixed Google endpoint and a short-lived IPv4 loopback callback.
    const auto sep=msg.find(L':',7);
    if(!msg.starts_with(L"google:") || sep==msg.npos || sep>200 || msg.size()!=sep+88 || msg[sep+44]!=L':') return {};
    const auto id=msg.substr(7,sep-7),state=msg.substr(sep+1,43),challenge=msg.substr(sep+45);
    const auto allowed=L"abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-_"s;
    if(!id.ends_with(L".apps.googleusercontent.com") || id.find_first_not_of(allowed+L".")!=id.npos ||
       state.find_first_not_of(allowed)!=state.npos || challenge.find_first_not_of(allowed)!=challenge.npos) return {};
    WSADATA data{};
    if(WSAStartup(MAKEWORD(2,2),&data)) return {};
    struct WSA { ~WSA(){WSACleanup();} } session;
    Socket listener{socket(AF_INET,SOCK_STREAM,IPPROTO_TCP)};
    auto s=listener.value;
    sockaddr_in address{};
    address.sin_family=AF_INET;
    address.sin_addr.s_addr=htonl(INADDR_LOOPBACK);
    auto ptr=reinterpret_cast<sockaddr*>(&address);
    int size=sizeof(address);
    BOOL exclusive=TRUE;
    if(s==INVALID_SOCKET || setsockopt(s,SOL_SOCKET,SO_EXCLUSIVEADDRUSE,reinterpret_cast<char*>(&exclusive),sizeof(exclusive))
       || bind(s,ptr,size) || listen(s,4) || getsockname(s,ptr,&size)) return {};
    const auto port=std::to_wstring(ntohs(address.sin_port));
    const auto url=L"https://accounts.google.com/o/oauth2/v2/auth?client_id="+id+
        L"&redirect_uri=http%3A%2F%2F127.0.0.1%3A"+port+L"%2F&response_type=code&access_type=offline"
        L"&prompt=consent%20select_account&scope=https%3A%2F%2Fwww.googleapis.com%2Fauth%2Fdrive.appdata%20https%3A%2F%2Fwww.googleapis.com%2Fauth%2Fdrive.file"
        L"&code_challenge_method=S256&code_challenge="+challenge+L"&state="+state;
    if(reinterpret_cast<INT_PTR>(ShellExecuteW(nullptr,L"open",url.c_str(),nullptr,nullptr,SW_SHOWNORMAL))<=32) return {};
    const auto deadline=GetTickCount64()+180000;
    while(GetTickCount64()<deadline) {
        fd_set sockets{};
        FD_SET(s,&sockets);
        timeval wait{1,0};
        const int ready=select(0,&sockets,nullptr,nullptr,&wait);
        if(ready<0) return {};
        if(!ready) continue;
        Socket request{accept(s,nullptr,nullptr)};
        DWORD timeout=2000;
        if(request.value==INVALID_SOCKET || setsockopt(request.value,SOL_SOCKET,SO_RCVTIMEO,reinterpret_cast<char*>(&timeout),sizeof(timeout))) continue;
        std::string line;
        while(line.size()<8192 && line.find("\r\n")==line.npos && GetTickCount64()<deadline) {
            char buf[2048];
            int n=recv(request.value,buf,sizeof(buf),0);
            if(n<1) break;
            line.append(buf,n);
        }
        const auto end=line.find(" HTTP/");
        if(!line.starts_with("GET /?") || end==line.npos || end>8192) continue;
        const std::wstring path(line.begin()+4,line.begin()+end);
        if(path.find(L"state="+state)==path.npos) continue;
        constexpr auto ok="HTTP/1.1 200 OK\r\nConnection: close\r\nCache-Control: no-store\r\nReferrer-Policy: no-referrer\r\nContent-Type: text/plain; charset=utf-8\r\n\r\nVolte ao Lume para conferir o login. Pode fechar esta aba."sv;
        send(request.value,ok.data(),static_cast<int>(ok.size()),0);
        return L"http://127.0.0.1:"+port+path;
    }
    return {};
}

HRESULT fail(HRESULT hr) {
    if (!testing) {
        wchar_t detail[240]{};
        swprintf_s(detail,L"Não foi possível abrir o Lume (0x%08lX). Verifique o Microsoft Edge WebView2 Runtime.",hr);
        MessageBoxW(window,detail,L"Lume",MB_ICONERROR);
    }
    PostMessageW(window,WM_CLOSE,0,0);
    return hr;
}
void resize() {
    RECT bounds{};
    if (controller && GetClientRect(window,&bounds)) controller->put_Bounds(bounds);
}
LRESULT CALLBACK dispatch(HWND h,UINT msg,WPARAM w,LPARAM l) {
    if(teamProgress.created && msg==teamProgress.created){
        teamProgress.ready=true;
        if(teamProgress.completed<teamProgress.total)teamProgress.paint(h);
        return 0;
    }
    switch(msg) {
    case WM_APP+5:
        if(upgradeTask.valid())updateState(L"progress:"+std::to_wstring(w));
        return 0;
    case WM_APP+6:
        if(upgradeTask.valid()){
            const int code=upgradeTask.get();
            updateState(code==1?L"ready":code==2?L"portable":L"failed");
            updateId.clear();
        }
        return 0;
    case folderMessage:
        project.pick();
        return 0;
    case WM_SETTINGCHANGE:
        lumeDarkFrame(h);
        break;
    case switchMessage: {
        if(web && !switchRequest.empty()){
            const auto value=l>=0 && l<20000 ? std::to_wstring(l) :
                l==-1 ? L"cancel"s : l==-3 ? L"search"s : L"failed"s;
            const auto message=switchRequest+value;
            switchRequest.clear();
            web->PostWebMessageAsString(message.c_str());
        }
        return 0;
    }
    case oauthMessage: {
        std::lock_guard guard(replyLock);
        if(web && !reply.empty()) web->PostWebMessageAsString(reply.c_str());
        reply.clear();
        authorizing=false;
        return 0;
    }
    case WM_CLOSE:
        if(project.busy()){
            // Keep the confirmation's owner alive and the STA pumping until
            // the worker has returned. A pending close discards its reply.
            project.closePending=true;
            return 0;
        }
        if(generating){
            closeAfterSave=true;
            if(!testing)ShowWindow(h,SW_MINIMIZE);
            SetWindowTextW(h,L"Lume · Concluindo resposta…");
            return 0;
        }
        normalClose=!testing;
        break;
    case WM_SIZE:
        if(w!=SIZE_MINIMIZED){
            if(closeAfterSave){closeAfterSave=false;SetWindowTextW(h,L"Lume · AI Studio");}
            resize();
        }
        return 0;
    case WM_SETFOCUS:
        if(controller) controller->MoveFocus(COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC);
        return 0;
    case WM_DPICHANGED: {
        auto r = reinterpret_cast<RECT*>(l);
        SetWindowPos(h,nullptr,r->left,r->top,r->right-r->left,r->bottom-r->top,SWP_NOZORDER|SWP_NOACTIVATE);
        return 0;
    }
    case WM_TIMER:
        if(w==projectTimer){project.poll();return 0;}
        if(testing){generating=false;PostMessageW(h,WM_CLOSE,0,0);}
        if(w==2 && generating){
            KillTimer(h,2);
            generating=false;
            if(closeAfterSave) ShowWindow(h,SW_RESTORE);
        }
        return 0;
    case WM_DESTROY:
        if(!normalClose)lume_cancel_upgrade();
        project.loaded=false;
        project.folder.clear();
        if (controller) controller->Close();
        web.Reset(); controller.Reset(); PostQuitMessage(result); return 0;
    }
    return DefWindowProcW(h,msg,w,l);
}

const wchar_t* mime(std::string_view name) {
    if(name.ends_with(".js")) return L"text/javascript";
    if(name.ends_with(".css")) return L"text/css";
    if(name.ends_with(".html")) return L"text/html; charset=utf-8";
    if(name.ends_with(".svg")) return L"image/svg+xml";
    if(name.ends_with(".woff2")) return L"font/woff2";
    if(name.ends_with(".wasm")) return L"application/wasm";
    return L"text/plain; charset=utf-8";
}
template<class Args> std::wstring uri(Args* item) {
    LPWSTR value = nullptr;
    if (FAILED(item->get_Uri(&value)) || !value) return {};
    std::wstring url(value);
    CoTaskMemFree(value);
    return url;
}
HRESULT serve(ICoreWebView2Environment* env,ICoreWebView2WebResourceRequestedEventArgs* event) {
    ComPtr<ICoreWebView2WebResourceRequest> request;
    if (FAILED(event->get_Request(&request))) return E_FAIL;
    auto url = uri(request.Get());
    char key[160];
    size_t used = 0;
    if (url.starts_with(root)) {
        for (auto c : std::wstring_view(url).substr(root.size())) {
            if(c==L'?' || c==L'#') break;
            if(!c || c>127 || used>=sizeof(key)) return E_INVALIDARG;
            key[used++] = static_cast<char>(c);
        }
    }
    size_t size = 0;
    const std::string_view path(key,used);
    auto bytes = lume_asset(reinterpret_cast<const unsigned char*>(path.data()),path.size(),&size);
    ComPtr<IStream> stream;
    if (bytes) {
        stream.Attach(SHCreateMemStream(bytes,static_cast<UINT>(size)));
        if (!stream) return E_OUTOFMEMORY;
    }
    ComPtr<ICoreWebView2WebResourceResponse> response;
    auto headers = L"Content-Type: "s + mime(path) + L"\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff";
    auto hr=env->CreateWebResourceResponse(stream.Get(),bytes?200:404,bytes?L"OK":L"Not Found",headers.c_str(),&response);
    return FAILED(hr)?hr:event->put_Response(response.Get());
}
#define CHECK(call) do { const HRESULT code=(call); if(FAILED(code)) return fail(code); } while(false)
HRESULT setup(ComPtr<ICoreWebView2Environment> env,ICoreWebView2Controller* c) {
    controller=c;
    CHECK(c->get_CoreWebView2(&web));
    CHECK(web->AddScriptToExecuteOnDocumentCreated(
        L"if(window===top && location.origin==='https://lume.invalid')window.lumeSwitcher=true;",nullptr));
    ComPtr<ICoreWebView2Settings> settings;
    CHECK(web->get_Settings(&settings));
    CHECK(settings->put_AreDevToolsEnabled(FALSE));
    CHECK(settings->put_AreHostObjectsAllowed(FALSE));
    CHECK(settings->put_IsStatusBarEnabled(FALSE));
    ComPtr<ICoreWebView2Controller2> c2;
    if(SUCCEEDED(controller.As(&c2))) c2->put_DefaultBackgroundColor(background);
    ComPtr<ICoreWebView2_22> modern;
    CHECK(web.As(&modern));
    CHECK(modern->AddWebResourceRequestedFilterWithRequestSourceKinds(L"https://lume.invalid/*",
        COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL,COREWEBVIEW2_WEB_RESOURCE_REQUEST_SOURCE_KINDS_ALL));
    EventRegistrationToken token{};
    CHECK(web->add_WebResourceRequested(Callback<ICoreWebView2WebResourceRequestedEventHandler>(
        [env](auto*,auto* e){return serve(env.Get(),e);}).Get(),&token));
    CHECK(web->add_NavigationStarting(Callback<ICoreWebView2NavigationStartingEventHandler>(
        [](auto*,auto* e){
            // An approved operation belongs to this document only. Never
            // deliver its output to a freshly loaded copy at the same URL.
            // Reloading would discard the in-flight reply and its save callback.
            const bool allowed=!project.busy() && !generating && uri(e)==home &&
                               SUCCEEDED(e->get_NavigationId(&project.navigation));
            if(allowed){
                project.loaded=false;
                project.folder.clear();
                teamProgress.update(0,0);
            }
            return e->put_Cancel(!allowed);
        }).Get(),&token));
    CHECK(web->add_ContentLoading(Callback<ICoreWebView2ContentLoadingEventHandler>(
        [](auto*,auto* e){
            UINT64 id=0;
            BOOL error=TRUE;
            project.loaded=SUCCEEDED(e->get_NavigationId(&id)) && id==project.navigation &&
                           SUCCEEDED(e->get_IsErrorPage(&error)) && !error;
            return S_OK;
        }).Get(),&token));
    CHECK(web->add_NewWindowRequested(Callback<ICoreWebView2NewWindowRequestedEventHandler>(
        [](auto*,auto* e){
            auto url=uri(e);
            BOOL gesture=FALSE;
            if (SUCCEEDED(e->get_IsUserInitiated(&gesture)) && gesture && (url.starts_with(L"https://") || url.starts_with(L"http://")))
                ShellExecuteW(window,L"open",url.c_str(),nullptr,nullptr,SW_SHOWNORMAL);
            return e->put_Handled(TRUE);
        }).Get(),&token));
    {
        CHECK(web->add_WebMessageReceived(Callback<ICoreWebView2WebMessageReceivedEventHandler>(
            [](auto*,auto* e){
                LPWSTR origin=nullptr,raw=nullptr;
                if(FAILED(e->get_Source(&origin)) || !origin) return S_OK;
                const bool trusted=wcscmp(origin,home)==0;
                CoTaskMemFree(origin);
                if(!trusted || FAILED(e->TryGetWebMessageAsString(&raw)) || !raw) return S_OK;
                ShellString value(raw,CoTaskMemFree);
                const std::wstring_view text(value.get());
                if(text.starts_with(L"upgrade:")){
                    if(testing||text.size()>154||text.size()<52||text[44]!=L':')return S_OK;
                    const auto prefix=std::wstring(text.substr(0,45));
                    const auto action=text.substr(45);
                    const bool apply=action.starts_with(L"install:");
                    if(!apply&&!action.starts_with(L"prepare:"))return S_OK;
                    auto payload=utf8(action.substr(8));
                    if(upgradeTask.valid() || (apply&&(project.busy()||generating||authorizing||closeAfterSave))){
                        web->PostWebMessageAsString((prefix+L"failed").c_str());
                        return S_OK;
                    }
                    updateId=prefix;
                    if(apply){
                        if(lume_upgrade(payload.data(),payload.size(),window,1)){
                            result=0;
                            PostMessageW(window,WM_CLOSE,0,0);
                        }else updateState(L"failed");
                        updateId.clear();
                    }else try{
                        upgradeTask=std::async(std::launch::async,[payload,h=window]{
                            auto code=lume_upgrade(payload.data(),payload.size(),h,0);
                            PostMessageW(h,WM_APP+6,0,0);
                            return code;
                        });
                    }catch(...){updateState(L"failed");updateId.clear();}
                    return S_OK;
                }
                if(text.starts_with(L"pc:")){
                    project.receive(text,e);
                    return S_OK;
                }
                std::wstring msg(text);
                if(msg.starts_with(L"switcher:")){switchHistory(std::move(msg));return S_OK;}
                if(msg.starts_with(teamPrefix)){
                    teamProgress.receive(std::wstring_view(msg).substr(teamPrefix.size()));
                    return S_OK;
                }
                if(msg==L"reply:start"){
                    generating=true;
                    SetTimer(window,2,20*60*1000,nullptr);
                    if(testing)SendMessageW(window,WM_CLOSE,0,0);
                }else if(msg==L"reply:saved" || msg==L"reply:failed"){
                    KillTimer(window,2);
                    generating=false;
                    if(closeAfterSave){
                        if(msg==L"reply:saved") {
                            if(testing)result=0;
                            PostMessageW(window,WM_CLOSE,0,0);
                        }
                        else ShowWindow(window,SW_RESTORE);
                    }
                }
                if(!testing && msg.starts_with(L"google:") && !authorizing.exchange(true)) {
                    std::thread([msg]{
                        const auto answer=authorize(msg);
                        std::lock_guard guard(replyLock);
                        reply=answer.empty()?L"cancel":answer;
                        PostMessageW(window,oauthMessage,0,0);
                    }).detach();
                }
                return S_OK;
            }).Get(),&token));
    }
    if (testing) {
        CHECK(web->add_NavigationCompleted(Callback<ICoreWebView2NavigationCompletedEventHandler>(
            [](auto* view, auto*) {
                return view->ExecuteScript(LR"JS(
                  (async()=>{
                    const wait=async ok=>{for(let i=0;i<150;i++){if(ok())return; await new Promise(r=>setTimeout(r,80))}throw Error()};
                    const box=()=>document.querySelector('textarea[aria-label="Mensagem"]');
                    await wait(box);
                    if(window.lumeSwitcher!==true)throw Error();
                    const prefix='switcher:'+crypto.randomUUID()+':';
                    let choice;
                    const bridge=window.chrome.webview;
                    const pc=async body=>{
                      const key='pc:'+crypto.randomUUID()+':';
                      let reply;
                      const accept=({data})=>{if(typeof data==='string'&&data.startsWith(key))reply=JSON.parse(data.slice(key.length))};
                      bridge.addEventListener('message',accept);
                      bridge.postMessage(key+body);
                      await wait(()=>reply);
                      bridge.removeEventListener('message',accept);
                      return reply;
                    };
                    if(!(await pc('ping')).ok || !(await pc('clear')).ok ||
                       (await pc('ping\0tail')).ok || (await pc('x'.repeat(32769))).error!=='too_large' ||
                       (await pc('{"op":"run","profile":"node-test","root":"C:/" }')).error!=='no_folder')throw Error();
                    const receive=({data})=>{if(typeof data==='string' && data.startsWith(prefix))choice=data.slice(prefix.length)};
                    bridge.addEventListener('message',receive);
                    const row={title:'Autoteste',active:false,draft:false,starred:false,branch:false};
                    bridge.postMessage(prefix+JSON.stringify({language:'pt',rows:[row,{...row,title:'Revisão 🚀',branch:true}]}));
                    await wait(()=>choice!==undefined);
                    bridge.removeEventListener('message',receive);
                    if(choice!=='1')throw Error();
                    const signIn=document.querySelector('header [aria-label="Entrar com Google"]');
                    if(!signIn || !signIn.getClientRects().length) throw Error();
                    signIn.click();
                    await wait(()=>document.querySelector('.account input[name="config"]'));
                    document.querySelector('.account [aria-label="Fechar"]').click();
                    await wait(()=>!document.querySelector('.account'));
                    const set=(el,v)=>{Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el),'value').set.call(el,v);el.dispatchEvent(new Event('input',{bubbles:true}))};
                    window.chrome.webview.postMessage('reply:start')
                    set(box(),'Autoteste de busca local');
                    await wait(()=>document.body.innerText.includes('Rascunho salvo'));
                    document.querySelector('[aria-label="Histórico (Ctrl + K)"]').click();
                    await wait(()=>document.querySelector('input[type=search]'));
                    set(document.querySelector('input[type=search]'),'busc autot');
                    await wait(()=>document.body.innerText.includes('Busca local · Tantivy') && document.querySelector('.hit'));
                    window.chrome.webview.postMessage('reply:saved')
                  })().catch(()=>window.chrome.webview.postMessage('failed'))
                )JS",nullptr);
            }).Get(),&token));
        CHECK(web->add_WebMessageReceived(Callback<ICoreWebView2WebMessageReceivedEventHandler>(
            [](auto*,auto* e){
                LPWSTR value=nullptr;
                if(SUCCEEDED(e->TryGetWebMessageAsString(&value)) && value) {
                    const bool error=wcscmp(value,L"failed")==0;
                    CoTaskMemFree(value);
                    if(error){result=2;generating=false;PostMessageW(window,WM_CLOSE,0,0);}
                }
                return S_OK;
            }).Get(),&token));
    } else result=0;
    resize();
    CHECK(c->put_IsVisible(TRUE));
    CHECK(web->Navigate(home));
    return S_OK;
}
}
extern "C" int lume_main(int selfTest) {
    const auto instance=GetModuleHandleW(nullptr);
    constexpr int show=SW_SHOWNORMAL;
    testing=selfTest!=0;
    SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
    if(FAILED(CoInitializeEx(nullptr,COINIT_APARTMENTTHREADED))) return 1;
    struct Apartment { ~Apartment(){CoUninitialize();} } apartment;
    WNDCLASSW wc{};
    wc.hInstance=instance; wc.lpfnWndProc=dispatch; wc.lpszClassName=L"LumeStudio";
    wc.hbrBackground=static_cast<HBRUSH>(GetStockObject(BLACK_BRUSH));
    wc.hCursor=LoadCursorW(nullptr,IDC_ARROW);
    wc.hIcon=LoadIconW(instance,MAKEINTRESOURCEW(101));
    if(!RegisterClassW(&wc)) return 1;
    teamProgress.created=RegisterWindowMessageW(L"TaskbarButtonCreated");
    window=CreateWindowW(wc.lpszClassName,L"Lume · AI Studio",WS_OVERLAPPEDWINDOW,
        CW_USEDEFAULT,CW_USEDEFAULT,1120,760,nullptr,nullptr,instance,nullptr);
    if(!window) return 1;
    lumeDarkFrame(window);
    PWSTR folder=nullptr;
    if(FAILED(SHGetKnownFolderPath(FOLDERID_LocalAppData,0,nullptr,&folder))) return 1;
    auto profile=std::wstring(folder)+(testing?L"\\Lume-Test":L"\\Lume-Studio");
    CoTaskMemFree(folder);
    if (testing) SetTimer(window,1,30000,nullptr);
    else ShowWindow(window,show);
    auto hr=CreateCoreWebView2EnvironmentWithOptions(nullptr,profile.c_str(),nullptr,
        Callback<ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler>(
          [](HRESULT status,ICoreWebView2Environment* environment) -> HRESULT {
            if(FAILED(status)||!environment) return fail(status);
            ComPtr<ICoreWebView2Environment> env=environment;
            auto ready=Callback<ICoreWebView2CreateCoreWebView2ControllerCompletedHandler>(
                [env](HRESULT code,ICoreWebView2Controller* c) {
                    return FAILED(code)||!c?fail(code):setup(env,c);
                });
            // Set the color before creation to cover the very first frame.
            ComPtr<ICoreWebView2Environment10> factory;
            ComPtr<ICoreWebView2ControllerOptions> options;
            ComPtr<ICoreWebView2ControllerOptions3> colors;
            if(SUCCEEDED(env.As(&factory)) &&
               SUCCEEDED(factory->CreateCoreWebView2ControllerOptions(&options)) &&
               SUCCEEDED(options.As(&colors)) && SUCCEEDED(colors->put_DefaultBackgroundColor(background))){
                CHECK(factory->CreateCoreWebView2ControllerWithOptions(window,options.Get(),ready.Get()));
            }else{
                CHECK(env->CreateCoreWebView2Controller(window,ready.Get()));
            }
            return S_OK;
          }).Get());
    if(FAILED(hr)) { fail(hr); return 1; }
    MSG msg{};
    while(GetMessageW(&msg,nullptr,0,0)>0) {
        TranslateMessage(&msg); DispatchMessageW(&msg);
    }
    // Release the WebView first. A download in progress can finish without
    // holding a visible window open, or interrupting an unfinished answer.
    if(normalClose){
        if(upgradeTask.valid())upgradeTask.wait();
        lume_upgrade_on_close();
        lume_cancel_upgrade();
    }
    return result;
}
