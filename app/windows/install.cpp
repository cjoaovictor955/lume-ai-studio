#define NOMINMAX
#include <windows.h>
#include <shlobj.h>
#include <wrl.h>
#include <string>
#include <vector>

using Microsoft::WRL::ComPtr;
void lumeDarkFrame(HWND hwnd) noexcept;

namespace {
constexpr COLORREF surface = RGB(22,22,24);
struct Setup {
    const wchar_t* path;
    bool update;
    int test;
    HFONT heading{};
    HBRUSH background{};
};

INT_PTR CALLBACK dialog(HWND hwnd, UINT msg, WPARAM w, LPARAM l) {
    if (msg == WM_INITDIALOG) {
        auto* setup = reinterpret_cast<Setup*>(l);
        SetWindowLongPtrW(hwnd, DWLP_USER, l);
        lumeDarkFrame(hwnd);
        SetDlgItemTextW(hwnd, 111, setup->path);
        if (setup->update) {
            SetDlgItemTextW(hwnd, 110, L"Atualizar ou reparar o Lume");
            SetDlgItemTextW(hwnd, IDOK, L"Aplicar e abrir");
        }
        for (auto id : {112,113}) CheckDlgButton(hwnd, id, BST_CHECKED);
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
            if (setup->test == 2) CheckDlgButton(hwnd,112,BST_UNCHECKED);
            const int button = setup->test==3 ? 114 : setup->test==4 ? IDCANCEL : IDOK;
            SendMessageW(hwnd, WM_COMMAND, button, 0);
        }
        return TRUE;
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
        SetTextColor(dc, id==111 ? RGB(170,193,255) : id==115 ? RGB(193,193,202) : RGB(250,250,250));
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
    Setup setup{path,update!=0,test};
    setup.background = CreateSolidBrush(surface);
    const auto choice = DialogBoxParamW(GetModuleHandleW(nullptr), MAKEINTRESOURCEW(102),
        nullptr, dialog, reinterpret_cast<LPARAM>(&setup));
    if (setup.heading) DeleteObject(setup.heading);
    if (setup.background) DeleteObject(setup.background);
    return static_cast<int>(choice);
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
