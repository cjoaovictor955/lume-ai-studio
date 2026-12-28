#define NOMINMAX
#include <winsock2.h>
#include <windows.h>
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

namespace {
constexpr auto root = L"https://lume.invalid/"sv;
constexpr auto home = L"https://lume.invalid/index.html";
ComPtr<ICoreWebView2Controller> controller;
ComPtr<ICoreWebView2> web;
HWND window;
bool testing;
bool generating=false,closeAfterSave=false;
int result = 1;

constexpr UINT oauthMessage=WM_APP+1;
constexpr UINT switchMessage=WM_APP+2;
constexpr auto teamPrefix=L"team:progress:"sv;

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
    case switchMessage: {
        if(web && !switchRequest.empty()){
            const auto value=l>=0 && l<20000 ? std::to_wstring(l) : l==-1 ? L"cancel"s : L"failed"s;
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
        if(generating){
            closeAfterSave=true;
            if(!testing)ShowWindow(h,SW_MINIMIZE);
            SetWindowTextW(h,L"Lume · Concluindo resposta…");
            return 0;
        }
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
        if(testing){generating=false;PostMessageW(h,WM_CLOSE,0,0);}
        if(w==2 && generating){
            KillTimer(h,2);
            generating=false;
            if(closeAfterSave) ShowWindow(h,SW_RESTORE);
        }
        return 0;
    case WM_DESTROY:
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
    if(SUCCEEDED(controller.As(&c2))) c2->put_DefaultBackgroundColor({255,11,11,13});
    ComPtr<ICoreWebView2_22> modern;
    CHECK(web.As(&modern));
    CHECK(modern->AddWebResourceRequestedFilterWithRequestSourceKinds(L"https://lume.invalid/*",
        COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL,COREWEBVIEW2_WEB_RESOURCE_REQUEST_SOURCE_KINDS_ALL));
    EventRegistrationToken token{};
    CHECK(web->add_WebResourceRequested(Callback<ICoreWebView2WebResourceRequestedEventHandler>(
        [env](auto*,auto* e){return serve(env.Get(),e);}).Get(),&token));
    CHECK(web->add_NavigationStarting(Callback<ICoreWebView2NavigationStartingEventHandler>(
        [](auto*,auto* e){
            const bool allowed=uri(e)==home;
            if(allowed)teamProgress.update(0,0);
            return e->put_Cancel(!allowed);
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
                std::wstring msg(raw);
                CoTaskMemFree(raw);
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
            CHECK(env->CreateCoreWebView2Controller(window,
                Callback<ICoreWebView2CreateCoreWebView2ControllerCompletedHandler>(
                  [env](HRESULT code,ICoreWebView2Controller* c) {
                    return FAILED(code)||!c?fail(code):setup(env,c);
                  }).Get()));
            return S_OK;
          }).Get());
    if(FAILED(hr)) { fail(hr); return 1; }
    MSG msg{};
    while(GetMessageW(&msg,nullptr,0,0)>0) {
        TranslateMessage(&msg); DispatchMessageW(&msg);
    }
    return result;
}
