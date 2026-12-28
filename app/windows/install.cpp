#define NOMINMAX
#include <windows.h>
#include <shlobj.h>
#include <tlhelp32.h>
#include <wrl.h>
#include <string>
#include <vector>

using Microsoft::WRL::ComPtr;
void lumeDarkFrame(HWND hwnd) noexcept;

#include <commctrl.h>
#include <array>
#include <algorithm>

namespace {
constexpr COLORREF surface=RGB(22,22,24), ink=RGB(245,245,250), blue=RGB(169,196,255);
struct Setup {
    const wchar_t* path;
    int mode, test;
    HFONT heading{};
    HBRUSH background{};
    SIZE minimum{};
    std::array<RECT,10> boxes{};
    HICON icon{};
    UINT dpi{};
};
constexpr int ids[]={119,110,115,116,111,112,113,114,IDCANCEL,IDOK};

bool custom(){
    HIGHCONTRASTW hc{sizeof(HIGHCONTRASTW)};
    return SystemParametersInfoW(SPI_GETHIGHCONTRAST,sizeof(hc),&hc,0) && !(hc.dwFlags&HCF_HIGHCONTRASTON);
}
void roundBox(HDC dc,RECT r,int radius,COLORREF color){
    auto pen=SelectObject(dc,GetStockObject(NULL_PEN));
    auto brush=SelectObject(dc,GetStockObject(DC_BRUSH));
    SetDCBrushColor(dc,color);
    RoundRect(dc,r.left,r.top,r.right,r.bottom,radius,radius);
    SelectObject(dc,brush); SelectObject(dc,pen);
}
// Subclass only the painting. Windows retains checkbox semantics, tab order,
// default-button handling, keyboard activation and high-contrast rendering.
LRESULT CALLBACK paintButton(HWND h,UINT msg,WPARAM w,LPARAM l,UINT_PTR id,DWORD_PTR){
    if(msg==WM_NCDESTROY)RemoveWindowSubclass(h,paintButton,id);
    if(msg!=WM_PAINT && msg!=WM_PRINTCLIENT){
        auto result=DefSubclassProc(h,msg,w,l);
        if(msg==BM_SETCHECK||msg==BM_SETSTATE||msg==WM_SETFOCUS||msg==WM_KILLFOCUS||
           msg==WM_MOUSELEAVE||msg==WM_UPDATEUISTATE)InvalidateRect(h,nullptr,FALSE);
        return result;
    }
    if(!custom())return DefSubclassProc(h,msg,w,l);
    PAINTSTRUCT ps{};
    const auto dc=msg==WM_PAINT?BeginPaint(h,&ps):reinterpret_cast<HDC>(w);
    if(!dc)return 0;
    const int saved=SaveDC(dc);
    RECT r{};GetClientRect(h,&r);
    const auto unit=[h](int n){return MulDiv(n,GetDpiForWindow(h),96);};
    SetDCBrushColor(dc,surface);
    FillRect(dc,&r,static_cast<HBRUSH>(GetStockObject(DC_BRUSH)));
    auto state=SendMessageW(h,BM_GETSTATE,0,0);
    const bool check=id==112||id==113, down=state&BST_PUSHED,hot=state&BST_HOT;
    const int radius=unit(19);
    const auto accent=down?RGB(132,165,232):hot?RGB(195,215,255):blue;
    if(!check){
        roundBox(dc,r,radius,id==IDOK?accent:down?RGB(54,54,61):hot?RGB(47,47,53):id==114?surface:RGB(36,36,41));
    }else{
        int n=unit(17),y=(r.bottom-n)/2;
        RECT box{unit(2),y,unit(2)+n,y+n};
        const bool on=state&BST_CHECKED;
        roundBox(dc,box,unit(8),on?accent:hot?ink:RGB(132,134,148));
        if(on){
            auto pen=CreatePen(PS_SOLID,unit(2),surface);
            auto prev=SelectObject(dc,pen);
            MoveToEx(dc,unit(6),y+unit(8),nullptr);
            LineTo(dc,unit(9),y+unit(11));LineTo(dc,unit(15),y+unit(5));
            SelectObject(dc,prev);DeleteObject(pen);
        }else{
            InflateRect(&box,-unit(1),-unit(1));roundBox(dc,box,unit(6),surface);
        }
    }
    wchar_t label[96]{};GetWindowTextW(h,label,96);
    SelectObject(dc,reinterpret_cast<HFONT>(SendMessageW(h,WM_GETFONT,0,0)));
    SetBkMode(dc,TRANSPARENT);SetTextColor(dc,id==IDOK?RGB(13,24,45):id==114?blue:ink);
    RECT text=r;
    if(check)text.left+=unit(29);
    DrawTextW(dc,label,-1,&text,DT_VCENTER|DT_SINGLELINE|DT_NOPREFIX|(check?DT_LEFT:DT_CENTER));
    if(GetFocus()==h && !(SendMessageW(h,WM_QUERYUISTATE,0,0)&UISF_HIDEFOCUS)){
        if(check){
            SIZE size{};
            if(GetTextExtentPoint32W(dc,label,static_cast<int>(wcslen(label)),&size))
                r.right=std::min(r.right,text.left+size.cx+unit(6));
        }
        InflateRect(&r,-unit(2),-unit(2));
        auto oldPen=SelectObject(dc,GetStockObject(DC_PEN));
        auto oldBrush=SelectObject(dc,GetStockObject(NULL_BRUSH));
        SetDCPenColor(dc,id==IDOK?RGB(44,70,123):blue);
        RoundRect(dc,r.left,r.top,r.right,r.bottom,unit(15),unit(15));
        SelectObject(dc,oldBrush);SelectObject(dc,oldPen);
    }
    RestoreDC(dc,saved);
    if(msg==WM_PAINT)EndPaint(h,&ps);
    return 0;
}

void layout(HWND h,Setup& setup){
    RECT rect{};GetWindowRect(h,&rect);
    const int dx=rect.right-rect.left-setup.minimum.cx,dy=rect.bottom-rect.top-setup.minimum.cy;
    for(size_t i=0;i<setup.boxes.size();++i){
        auto r=setup.boxes[i];
        if(i>=7)OffsetRect(&r,i==7?0:dx,dy);
        else if(i>0)r.right+=dx;
        MoveWindow(GetDlgItem(h,ids[i]),r.left,r.top,r.right-r.left,r.bottom-r.top,TRUE);
    }
    InvalidateRect(h,nullptr,TRUE);
}

INT_PTR CALLBACK dialog(HWND hwnd, UINT msg, WPARAM w, LPARAM l) {
    if (msg == WM_INITDIALOG) {
        auto* setup = reinterpret_cast<Setup*>(l);
        SetWindowLongPtrW(hwnd, DWLP_USER, l);
        setup->dpi=GetDpiForWindow(hwnd);
        lumeDarkFrame(hwnd);
        SetDlgItemTextW(hwnd,111,setup->path);
        const bool waiting=setup->mode==3;
        const bool upgrade=waiting||setup->mode==1;
        if(upgrade){
            SetDlgItemTextW(hwnd,110,L"Atualizar o Lume");
            SetDlgItemTextW(hwnd,116,L"Suas conversas, ajustes e atalhos serão mantidos.");
            SetDlgItemTextW(hwnd,111,waiting?L"Continue usando o Lume. A atualização será feita ao sair.":L"A nova versão estará pronta em instantes.");
            SetDlgItemTextW(hwnd,IDOK,waiting?L"Atualizar ao sair":L"Atualizar e abrir");
            SetDlgItemTextW(hwnd,IDCANCEL,L"Depois");
        }else if(setup->mode==2){
            SetDlgItemTextW(hwnd,110,L"Reparar o Lume");
            SetDlgItemTextW(hwnd,116,L"Confira a pasta e os atalhos desejados");
            SetDlgItemTextW(hwnd,IDOK,L"Reparar e abrir");
        }
        for(auto id:{112,113}){
            if(upgrade)ShowWindow(GetDlgItem(hwnd,id),SW_HIDE);
            else CheckDlgButton(hwnd,id,BST_CHECKED);
        }
        RECT frame{};GetWindowRect(hwnd,&frame);
        RECT reduce{0,0,0,upgrade?42:0};MapDialogRect(hwnd,&reduce);
        const auto iconSize=MulDiv(42,GetDpiForWindow(hwnd),96);
        setup->icon=static_cast<HICON>(LoadImageW(GetModuleHandleW(nullptr),MAKEINTRESOURCEW(101),IMAGE_ICON,iconSize,iconSize,0));
        if(setup->icon)SendDlgItemMessageW(hwnd,119,STM_SETICON,reinterpret_cast<WPARAM>(setup->icon),0);
        for(size_t i=0;i<setup->boxes.size();++i){
            HWND child=GetDlgItem(hwnd,ids[i]);
            auto& r=setup->boxes[i];
            GetWindowRect(child,&r);
            MapWindowPoints(nullptr,hwnd,reinterpret_cast<POINT*>(&r),2);
            if(i>=7)OffsetRect(&r,0,-reduce.bottom);
            if(i>=5)SetWindowSubclass(child,paintButton,ids[i],0);
        }
        setup->minimum={frame.right-frame.left,frame.bottom-frame.top-reduce.bottom};
        if(upgrade)SetWindowPos(hwnd,nullptr,frame.left,frame.top+reduce.bottom/2,setup->minimum.cx,setup->minimum.cy,SWP_NOZORDER);
        layout(hwnd,*setup);
        LOGFONTW font{};
        const auto base = reinterpret_cast<HFONT>(SendMessageW(hwnd, WM_GETFONT, 0, 0));
        if (GetObjectW(base, sizeof(font), &font)) {
            font.lfHeight = MulDiv(font.lfHeight, 3, 2);
            font.lfWeight = FW_SEMIBOLD;
            setup->heading = CreateFontIndirectW(&font);
            if (setup->heading)
                SendDlgItemMessageW(hwnd, 110, WM_SETFONT, reinterpret_cast<WPARAM>(setup->heading), TRUE);
        }
        // Exercise the actual resource and command handler without showing a
        // window, creating links or starting a WebView during --test-install.
        if (setup->test) {
            if (!GetDlgItem(hwnd, 114) || !GetWindowTextLengthW(GetDlgItem(hwnd,111)) ||
                !GetDlgItem(hwnd,IDOK) || !GetDlgItem(hwnd,IDCANCEL)) {
                EndDialog(hwnd, -1);
                return TRUE;
            }
            if (setup->test == 6) {
                wchar_t caption[64]{};
                GetDlgItemTextW(hwnd,IDOK,caption,64);
                if (wcscmp(caption,L"Atualizar ao sair") != 0) {
                    EndDialog(hwnd,-1);
                    return TRUE;
                }
            }
            if (setup->test == 2) CheckDlgButton(hwnd,112,BST_UNCHECKED);
            if (setup->test == 5){
                RECT before{},after{};
                GetWindowRect(GetDlgItem(hwnd,IDOK),&before);
                SetWindowPos(hwnd,nullptr,0,0,setup->minimum.cx+120,setup->minimum.cy+50,SWP_NOMOVE|SWP_NOZORDER);
                GetWindowRect(GetDlgItem(hwnd,IDOK),&after);
                if(after.left-before.left!=120 || after.top-before.top!=50 ||
                   (GetWindowLongPtrW(GetDlgItem(hwnd,112),GWL_STYLE)&WS_VISIBLE)){
                    EndDialog(hwnd,-1);
                    return TRUE;
                }
            }
            const int button = setup->test==3 ? 114 : setup->test==4 ? IDCANCEL : IDOK;
            SendMessageW(hwnd, WM_COMMAND, button, 0);
            return TRUE;
        }
        SetFocus(GetDlgItem(hwnd,IDOK));
        return FALSE;
    }
    auto* active=reinterpret_cast<Setup*>(GetWindowLongPtrW(hwnd,DWLP_USER));
    if(active&&active->minimum.cx){
        if(msg==WM_GETMINMAXINFO){
            reinterpret_cast<MINMAXINFO*>(l)->ptMinTrackSize={active->minimum.cx,active->minimum.cy};
            return TRUE;
        }
        if(msg==WM_DPICHANGED && active->dpi && LOWORD(w)){
            const auto scaled=[&](LONG n){return MulDiv(n,LOWORD(w),active->dpi);};
            for(auto& r:active->boxes)r={scaled(r.left),scaled(r.top),scaled(r.right),scaled(r.bottom)};
            active->minimum={scaled(active->minimum.cx),scaled(active->minimum.cy)};
            active->dpi=LOWORD(w);
        }
        if(msg==WM_SIZE && w!=SIZE_MINIMIZED)layout(hwnd,*active);
        const int grip=MulDiv(19,active->dpi,96);
        if(msg==WM_NCHITTEST){
            RECT client{};GetClientRect(hwnd,&client);
            POINT p{static_cast<short>(LOWORD(l)),static_cast<short>(HIWORD(l))};
            ScreenToClient(hwnd,&p);
            if(PtInRect(&client,p)&&p.x>=client.right-grip && p.y>=client.bottom-grip){
                SetWindowLongPtrW(hwnd,DWLP_MSGRESULT,HTBOTTOMRIGHT);
                return TRUE;
            }
        }
        if(msg==WM_ERASEBKGND && active->background && custom()){
            auto dc=reinterpret_cast<HDC>(w);
            RECT client{};GetClientRect(hwnd,&client);
            FillRect(dc,&client,active->background);
            const int pad=active->boxes[4].left;
            RECT line{pad,active->boxes[3].top-grip,client.right-pad,active->boxes[3].top-grip+1};
            auto prior=SetDCBrushColor(dc,RGB(50,50,56));
            FillRect(dc,&line,static_cast<HBRUSH>(GetStockObject(DC_BRUSH)));
            SetDCBrushColor(dc,prior);
            auto pen=CreatePen(PS_SOLID,1,RGB(135,135,145));
            auto old=SelectObject(dc,pen);
            for(int i=1;i<=3;i++){
                MoveToEx(dc,client.right-4-i*grip/4,client.bottom-4,nullptr);
                LineTo(dc,client.right-4,client.bottom-4-i*grip/4);
            }
            SelectObject(dc,old);DeleteObject(pen);
            SetWindowLongPtrW(hwnd,DWLP_MSGRESULT,1);
            return TRUE;
        }
    }
    if (msg == WM_SETTINGCHANGE) {
        lumeDarkFrame(hwnd);
        RedrawWindow(hwnd, nullptr, nullptr, RDW_INVALIDATE | RDW_ERASE | RDW_ALLCHILDREN);
    }
    if (msg == WM_CTLCOLORDLG || msg == WM_CTLCOLORSTATIC) {
        const auto* setup = reinterpret_cast<const Setup*>(GetWindowLongPtrW(hwnd, DWLP_USER));
        HIGHCONTRASTW contrast{sizeof(HIGHCONTRASTW), 0, nullptr};
        if (!setup || !setup->background ||
            !SystemParametersInfoW(SPI_GETHIGHCONTRAST, sizeof(contrast), &contrast, 0) ||
            (contrast.dwFlags & HCF_HIGHCONTRASTON)) return FALSE;
        const auto dc = reinterpret_cast<HDC>(w);
        const auto id = GetDlgCtrlID(reinterpret_cast<HWND>(l));
        SetBkColor(dc, surface);
        SetTextColor(dc, id==111 || id==115 ? RGB(184,186,199) : ink);
        return reinterpret_cast<INT_PTR>(setup->background);
    }
    if (msg == WM_CLOSE) { EndDialog(hwnd, 0); return TRUE; }
    if (msg != WM_COMMAND) return FALSE;
    switch (LOWORD(w)) {
        case IDCANCEL: EndDialog(hwnd, 0); break;
        case 114: EndDialog(hwnd, 1); break;
        case IDOK:
            EndDialog(hwnd, 4 | (IsDlgButtonChecked(hwnd,112)==BST_CHECKED ? 1 : 0)
                              | (IsDlgButtonChecked(hwnd,113)==BST_CHECKED ? 2 : 0));
            break;
        default: return FALSE;
    }
    return TRUE;
}
}

// Return 0 for cancel, 1 for portable, 4 + the shortcut mask for install.
extern "C" int lume_setup(const wchar_t* path, int update, int test) noexcept {
    SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
    Setup setup{path,update,test};
    setup.background = CreateSolidBrush(surface);
    const auto choice = DialogBoxParamW(GetModuleHandleW(nullptr), MAKEINTRESOURCEW(102),
        nullptr, dialog, reinterpret_cast<LPARAM>(&setup));
    if (setup.icon) DestroyIcon(setup.icon);
    if (setup.heading) DeleteObject(setup.heading);
    if (setup.background) DeleteObject(setup.background);
    return static_cast<int>(choice);
}

// Match the installed image, not a window title or another user's Lume.
// Wait on a real handle so PID reuse cannot redirect the wait.
extern "C" int lume_wait_active(const wchar_t* installed,int wait) noexcept {
    HANDLE snapshot=CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS,0);
    if(snapshot==INVALID_HANDLE_VALUE)return -1;
    PROCESSENTRY32W entry{sizeof(PROCESSENTRY32W)};
    int found=0;
    for(BOOL more=Process32FirstW(snapshot,&entry);more;more=Process32NextW(snapshot,&entry)){
        if(entry.th32ProcessID==GetCurrentProcessId()||_wcsicmp(entry.szExeFile,L"Lume.exe"))continue;
        HANDLE proc=OpenProcess(SYNCHRONIZE|PROCESS_QUERY_LIMITED_INFORMATION,FALSE,entry.th32ProcessID);
        if(!proc)continue;
        wchar_t path[32768];
        DWORD length=_countof(path);
        if(QueryFullProcessImageNameW(proc,0,path,&length)&&
           CompareStringOrdinal(path,-1,installed,-1,TRUE)==CSTR_EQUAL){
            auto state=WaitForSingleObject(proc,wait?INFINITE:0);
            if(state==WAIT_FAILED)found=-1;
            else if(state==WAIT_TIMEOUT)found=1;
        }
        CloseHandle(proc);
        if(found)break;
    }
    CloseHandle(snapshot);
    return found;
}

extern "C" void lume_setup_notice(const wchar_t* text, int warning) noexcept {
    MessageBoxW(nullptr, text, L"Lume para Windows", warning ? MB_ICONWARNING : MB_ICONERROR);
}

extern "C" int lume_folder(unsigned id, wchar_t* path, unsigned capacity) noexcept {
    PWSTR value = nullptr;
    const auto& folder = id==0 ? FOLDERID_LocalAppData : id==1 ? FOLDERID_Desktop : FOLDERID_Programs;
    if (FAILED(SHGetKnownFolderPath(folder, 0, nullptr, &value))) return 0;
    const size_t count = wcslen(value);
    if (count < capacity) wmemcpy(path, value, count);
    CoTaskMemFree(value);
    return count < capacity ? static_cast<int>(count) : 0;
}

// Only a compatibility check for files in our install directory, not a signature check.
extern "C" unsigned long long lume_product_version(const wchar_t* path) noexcept try {
    DWORD unused = 0;
    const auto size = GetFileVersionInfoSizeW(path, &unused);
    if (!size || size > 1024*1024) return 0;
    std::vector<BYTE> data(size);
    if (!GetFileVersionInfoW(path, 0, size, data.data())) return 0;
    void* value = nullptr;
    UINT length = 0;
    constexpr wchar_t product[]=L"Lume AI Studio";
    if (!VerQueryValueW(data.data(), L"\\StringFileInfo\\040904b0\\ProductName", &value, &length)
        || length != _countof(product) || wmemcmp(static_cast<const wchar_t*>(value),product,length)!=0) return 0;
    if (!VerQueryValueW(data.data(), L"\\", &value, &length) || length < sizeof(VS_FIXEDFILEINFO)) return 0;
    const auto* v = static_cast<const VS_FIXEDFILEINFO*>(value);
    return (static_cast<unsigned long long>(v->dwFileVersionMS) << 32) | v->dwFileVersionLS;
} catch (...) { return 0; }

extern "C" int lume_publish_new(const wchar_t* staged, const wchar_t* target) noexcept {
    return MoveFileW(staged, target);
}

// Create only at a private staging path. Read the persisted target back
// without resolving it (no Shell search, network access or UI).
extern "C" int lume_link(const wchar_t* path, const wchar_t* target, const wchar_t* dir,
                         int create) noexcept {
    if (FAILED(CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED))) return 0;
    struct Apartment { ~Apartment(){ CoUninitialize(); } } apartment;
    ComPtr<IShellLinkW> link;
    ComPtr<IPersistFile> file;
    if (FAILED(CoCreateInstance(__uuidof(ShellLink), nullptr, CLSCTX_INPROC_SERVER,
                                IID_PPV_ARGS(&link))) || FAILED(link.As(&file))) return 0;
    if (create) {
        if (FAILED(link->SetPath(target)) || FAILED(link->SetWorkingDirectory(dir)) ||
            FAILED(link->SetDescription(L"Abrir Lume AI Studio")) ||
            FAILED(link->SetIconLocation(target,0)) || FAILED(file->Save(path,TRUE))) return 0;
    }
    if (FAILED(file->Load(path,STGM_READ))) return 0;
    wchar_t current[MAX_PATH]{}, args[MAX_PATH]{};
    return link->GetPath(current, MAX_PATH, nullptr, SLGP_RAWPATH)==S_OK &&
           SUCCEEDED(link->GetArguments(args, MAX_PATH)) && !args[0] &&
           CompareStringOrdinal(current,-1,target,-1,TRUE)==CSTR_EQUAL;
}
