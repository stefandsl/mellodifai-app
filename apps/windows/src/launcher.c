// MellodifAI for Windows: GUI-subsystem launcher for start, stop and logon shortcuts.
// Starts the bundled node.exe + run.mjs with CREATE_NO_WINDOW so Windows never creates
// or flashes a console window, shows an Italian status window for interactive actions,
// rotates launcher.log, keeps exit codes, and shows errors in Italian.
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#include <windows.h>
#include <aclapi.h>
#include <bcrypt.h>
#include <shellapi.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <wchar.h>

#define PATH_CAP 4096
#define CMD_CAP 32768
#define ERR_CAP 65536
#define LAUNCHER_LOG_MAX_BYTES (2ULL * 1024ULL * 1024ULL)
#define STOP_CONFIRM_MS 2500ULL

#define STATUS_WINDOW_CLASS L"MellodifAIStatusWindow"
#define IDC_STATUS_ICON 100
#define IDC_STATUS_TITLE 101
#define IDC_STATUS_SUBTITLE 102
#define READY_PIPE_ENV L"MELLODIFAI_LAUNCHER_READY_PIPE"
#define READY_SIGNAL_LINE "ready"

typedef enum {
  CMD_OTHER = 0,
  CMD_START_OR_OPEN = 1,
  CMD_BACKUP = 3,
  CMD_STOP = 2
} LauncherCommand;

typedef enum {
  READY_PIPE_NONE = 0,
  READY_PIPE_CONNECTING = 1,
  READY_PIPE_READING = 2
} ReadyPipeState;

typedef struct {
  HANDLE pipe;
  HANDLE event;
  OVERLAPPED ov;
  ReadyPipeState state;
  char buf[64];
  DWORD len;
  char readChunk[64];
} ReadyPipe;

typedef struct {
  HWND hwnd;
  HWND titleLabel;
  HWND subtitleLabel;
  HFONT titleFont;
  HFONT bodyFont;
  HICON icon;
  BOOL allowDismiss;
  BOOL dismissed;
} StatusWindow;

static void append_bytes(const wchar_t *path, const char *data, DWORD len) {
  if (len == 0) return;
  HANDLE h = CreateFileW(
      path,
      FILE_APPEND_DATA,
      FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
      NULL,
      OPEN_ALWAYS,
      FILE_ATTRIBUTE_NORMAL,
      NULL);
  if (h == INVALID_HANDLE_VALUE) return;
  DWORD written = 0;
  WriteFile(h, data, len, &written, NULL);
  CloseHandle(h);
}

static void rotate_log_if_needed(const wchar_t *logPath) {
  WIN32_FILE_ATTRIBUTE_DATA fad;
  if (!GetFileAttributesExW(logPath, GetFileExInfoStandard, &fad)) return;
  ULONGLONG size =
      ((ULONGLONG)fad.nFileSizeHigh << 32) | (ULONGLONG)fad.nFileSizeLow;
  if (size < LAUNCHER_LOG_MAX_BYTES) return;

  wchar_t rotatedPath[PATH_CAP];
  if (_snwprintf_s(
          rotatedPath,
          _countof(rotatedPath),
          _TRUNCATE,
          L"%ls.1",
          logPath) > 0) {
    if (MoveFileExW(logPath, rotatedPath, MOVEFILE_REPLACE_EXISTING)) {
      return;
    }
  }
  HANDLE hTrunc = CreateFileW(
      logPath,
      GENERIC_WRITE,
      FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
      NULL,
      TRUNCATE_EXISTING,
      FILE_ATTRIBUTE_NORMAL,
      NULL);
  if (hTrunc != INVALID_HANDLE_VALUE) CloseHandle(hTrunc);
}

static void show_error(BOOL silent, const wchar_t *message) {
  if (!silent) {
    MessageBoxW(NULL, message, L"MellodifAI", MB_OK | MB_ICONERROR);
  }
}

static BOOL is_ws_ascii(char ch) {
  return ch == ' ' || ch == '\t' || ch == '\r' || ch == '\n';
}

static void show_utf8_error(
    BOOL silent,
    const char *raw,
    DWORD rawLen,
    DWORD exitCode,
    const wchar_t *logPath) {
  if (silent) return;
  DWORD start = 0;
  while (start < rawLen && is_ws_ascii(raw[start])) start++;
  DWORD end = rawLen;
  while (end > start && is_ws_ascii(raw[end - 1])) end--;

  if (end > start) {
    int srcLen = (int)(end - start);
    if (srcLen > 4000) srcLen = 4000;
    int needed = MultiByteToWideChar(CP_UTF8, 0, raw + start, srcLen, NULL, 0);
    if (needed > 0) {
      wchar_t *wide = (wchar_t *)calloc((size_t)needed + 1, sizeof(wchar_t));
      if (wide) {
        MultiByteToWideChar(CP_UTF8, 0, raw + start, srcLen, wide, needed);
        wide[needed] = L'\0';
        MessageBoxW(NULL, wide, L"MellodifAI", MB_OK | MB_ICONERROR);
        free(wide);
        return;
      }
    }
  }

  wchar_t fallback[PATH_CAP + 256];
  _snwprintf_s(
      fallback,
      _countof(fallback),
      _TRUNCATE,
      L"MellodifAI si è chiuso con un errore (codice %lu).\r\nDettagli: %ls",
      (unsigned long)exitCode,
      logPath);
  MessageBoxW(NULL, fallback, L"MellodifAI", MB_OK | MB_ICONERROR);
}

static int scale_px(int px, int dpi) {
  return MulDiv(px, dpi, 96);
}

static LRESULT CALLBACK status_wnd_proc(
    HWND hwnd,
    UINT msg,
    WPARAM wParam,
    LPARAM lParam) {
  StatusWindow *st = (StatusWindow *)GetWindowLongPtrW(hwnd, GWLP_USERDATA);
  switch (msg) {
    case WM_CTLCOLORSTATIC: {
      HDC hdc = (HDC)wParam;
      SetBkMode(hdc, TRANSPARENT);
      SetTextColor(hdc, GetSysColor(COLOR_WINDOWTEXT));
      return (LRESULT)GetSysColorBrush(COLOR_WINDOW);
    }
    case WM_CLOSE:
      if (st) {
        if (st->allowDismiss) {
          st->dismissed = TRUE;
        } else {
          ShowWindow(hwnd, SW_HIDE);
        }
      }
      return 0;
    case WM_LBUTTONUP:
      if (st && st->allowDismiss) {
        st->dismissed = TRUE;
        return 0;
      }
      break;
    case WM_KEYDOWN:
      if (st && st->allowDismiss &&
          (wParam == VK_ESCAPE || wParam == VK_RETURN || wParam == VK_SPACE)) {
        st->dismissed = TRUE;
        return 0;
      }
      break;
    default:
      break;
  }
  return DefWindowProcW(hwnd, msg, wParam, lParam);
}

static void pump_messages(void) {
  MSG msg;
  while (PeekMessageW(&msg, NULL, 0, 0, PM_REMOVE)) {
    TranslateMessage(&msg);
    DispatchMessageW(&msg);
  }
}

static void create_status_window(
    StatusWindow *st,
    HINSTANCE hInstance,
    const wchar_t *titleText,
    const wchar_t *subtitleText) {
  ZeroMemory(st, sizeof(*st));

  WNDCLASSEXW wc;
  ZeroMemory(&wc, sizeof(wc));
  wc.cbSize = sizeof(wc);
  wc.lpfnWndProc = status_wnd_proc;
  wc.hInstance = hInstance;
  wc.hCursor = LoadCursorW(NULL, IDC_APPSTARTING);
  wc.hbrBackground = (HBRUSH)(COLOR_WINDOW + 1);
  wc.lpszClassName = STATUS_WINDOW_CLASS;
  wc.hIcon = LoadIconW(hInstance, MAKEINTRESOURCEW(1));
  wc.hIconSm = wc.hIcon;
  RegisterClassExW(&wc);

  HDC screenDc = GetDC(NULL);
  int dpi = screenDc ? GetDeviceCaps(screenDc, LOGPIXELSX) : 96;
  if (screenDc) ReleaseDC(NULL, screenDc);
  if (dpi <= 0) dpi = 96;

  int clientW = scale_px(380, dpi);
  int clientH = scale_px(96, dpi);
  DWORD style = WS_OVERLAPPED | WS_CAPTION | WS_SYSMENU;
  DWORD exStyle = WS_EX_APPWINDOW;
  RECT rc = {0, 0, clientW, clientH};
  AdjustWindowRectEx(&rc, style, FALSE, exStyle);
  int winW = rc.right - rc.left;
  int winH = rc.bottom - rc.top;

  RECT workArea;
  if (!SystemParametersInfoW(SPI_GETWORKAREA, 0, &workArea, 0)) {
    workArea.left = 0;
    workArea.top = 0;
    workArea.right = GetSystemMetrics(SM_CXSCREEN);
    workArea.bottom = GetSystemMetrics(SM_CYSCREEN);
  }
  int x = workArea.left + ((workArea.right - workArea.left) - winW) / 2;
  int y = workArea.top + ((workArea.bottom - workArea.top) - winH) / 2;

  st->hwnd = CreateWindowExW(
      exStyle,
      STATUS_WINDOW_CLASS,
      L"MellodifAI",
      style,
      x,
      y,
      winW,
      winH,
      NULL,
      NULL,
      hInstance,
      NULL);
  if (!st->hwnd) return;
  SetWindowLongPtrW(st->hwnd, GWLP_USERDATA, (LONG_PTR)st);

  NONCLIENTMETRICSW ncm;
  ZeroMemory(&ncm, sizeof(ncm));
  ncm.cbSize = sizeof(ncm);
  if (SystemParametersInfoW(SPI_GETNONCLIENTMETRICS, sizeof(ncm), &ncm, 0)) {
    LOGFONTW bodyLf = ncm.lfMessageFont;
    st->bodyFont = CreateFontIndirectW(&bodyLf);
    LOGFONTW titleLf = ncm.lfMessageFont;
    titleLf.lfWeight = FW_SEMIBOLD;
    titleLf.lfHeight = (titleLf.lfHeight < 0)
                           ? (titleLf.lfHeight - scale_px(2, dpi))
                           : (titleLf.lfHeight + scale_px(2, dpi));
    st->titleFont = CreateFontIndirectW(&titleLf);
  }

  int pad = scale_px(18, dpi);
  int iconSize = scale_px(40, dpi);
  int textX = pad;
  st->icon = (HICON)LoadImageW(
      hInstance,
      MAKEINTRESOURCEW(1),
      IMAGE_ICON,
      iconSize,
      iconSize,
      LR_DEFAULTCOLOR);
  if (st->icon) {
    HWND iconCtrl = CreateWindowExW(
        0,
        L"STATIC",
        NULL,
        WS_CHILD | WS_VISIBLE | SS_ICON | SS_REALSIZEIMAGE,
        pad,
        (clientH - iconSize) / 2,
        iconSize,
        iconSize,
        st->hwnd,
        (HMENU)(INT_PTR)IDC_STATUS_ICON,
        hInstance,
        NULL);
    if (iconCtrl) {
      SendMessageW(iconCtrl, STM_SETIMAGE, IMAGE_ICON, (LPARAM)st->icon);
    }
    textX = pad + iconSize + scale_px(14, dpi);
  }

  int textW = clientW - textX - pad;
  st->titleLabel = CreateWindowExW(
      0,
      L"STATIC",
      titleText,
      WS_CHILD | WS_VISIBLE | SS_LEFT | SS_NOPREFIX,
      textX,
      scale_px(20, dpi),
      textW,
      scale_px(26, dpi),
      st->hwnd,
      (HMENU)(INT_PTR)IDC_STATUS_TITLE,
      hInstance,
      NULL);
  st->subtitleLabel = CreateWindowExW(
      0,
      L"STATIC",
      subtitleText,
      WS_CHILD | WS_VISIBLE | SS_LEFT | SS_NOPREFIX,
      textX,
      scale_px(50, dpi),
      textW,
      scale_px(28, dpi),
      st->hwnd,
      (HMENU)(INT_PTR)IDC_STATUS_SUBTITLE,
      hInstance,
      NULL);

  if (st->titleFont && st->titleLabel) {
    SendMessageW(st->titleLabel, WM_SETFONT, (WPARAM)st->titleFont, TRUE);
  }
  if (st->bodyFont && st->subtitleLabel) {
    SendMessageW(st->subtitleLabel, WM_SETFONT, (WPARAM)st->bodyFont, TRUE);
  }

  ShowWindow(st->hwnd, SW_SHOW);
  UpdateWindow(st->hwnd);
  pump_messages();
}

static void update_status_window(
    StatusWindow *st,
    const wchar_t *titleText,
    const wchar_t *subtitleText) {
  if (!st->hwnd) return;
  if (st->titleLabel) SetWindowTextW(st->titleLabel, titleText);
  if (st->subtitleLabel) SetWindowTextW(st->subtitleLabel, subtitleText);
  ShowWindow(st->hwnd, SW_SHOW);
  InvalidateRect(st->hwnd, NULL, TRUE);
  UpdateWindow(st->hwnd);
  pump_messages();
}

static void destroy_status_window(StatusWindow *st);

static BOOL ready_buffer_has_signal(const char *buf, DWORD len, BOOL eof) {
  DWORD start = 0;
  while (start < len) {
    DWORD end = start;
    while (end < len && buf[end] != '\n' && buf[end] != '\r') end++;
    BOOL hasLineEnd = (end < len);
    if (hasLineEnd || eof) {
      DWORD lineLen = end - start;
      if (lineLen == sizeof(READY_SIGNAL_LINE) - 1 &&
          memcmp(buf + start, READY_SIGNAL_LINE, lineLen) == 0) {
        return TRUE;
      }
    }
    if (!hasLineEnd) break;
    start = end + 1;
  }
  return FALSE;
}

static void ready_pipe_close(ReadyPipe *rp) {
  if (!rp) return;
  if (rp->pipe != INVALID_HANDLE_VALUE) {
    if (rp->state != READY_PIPE_NONE && CancelIoEx(rp->pipe, &rp->ov)) {
      DWORD dummy = 0;
      GetOverlappedResult(rp->pipe, &rp->ov, &dummy, TRUE);
    }
    CloseHandle(rp->pipe);
    rp->pipe = INVALID_HANDLE_VALUE;
  }
  if (rp->event) {
    CloseHandle(rp->event);
    rp->event = NULL;
  }
  rp->state = READY_PIPE_NONE;
}

static BOOL ready_pipe_start_read(ReadyPipe *rp) {
  for (;;) {
    if (rp->len >= sizeof(rp->buf) - 1) {
      rp->state = READY_PIPE_NONE;
      ready_pipe_close(rp);
      return FALSE;
    }
    ResetEvent(rp->event);
    ZeroMemory(&rp->ov, sizeof(rp->ov));
    rp->ov.hEvent = rp->event;
    DWORD nRead = 0;
    BOOL ok = ReadFile(
        rp->pipe,
        rp->readChunk,
        (DWORD)(sizeof(rp->buf) - 1 - rp->len),
        &nRead,
        &rp->ov);
    if (ok) {
      if (nRead == 0) {
        BOOL signaled = ready_buffer_has_signal(rp->buf, rp->len, TRUE);
        rp->state = READY_PIPE_NONE;
        ready_pipe_close(rp);
        return signaled;
      }
      memcpy(rp->buf + rp->len, rp->readChunk, nRead);
      rp->len += nRead;
      if (ready_buffer_has_signal(rp->buf, rp->len, FALSE)) {
        rp->state = READY_PIPE_NONE;
        ready_pipe_close(rp);
        return TRUE;
      }
      continue;
    }
    DWORD err = GetLastError();
    if (err == ERROR_IO_PENDING) {
      rp->state = READY_PIPE_READING;
      return FALSE;
    }
    BOOL signaled = ready_buffer_has_signal(rp->buf, rp->len, TRUE);
    rp->state = READY_PIPE_NONE;
    ready_pipe_close(rp);
    return signaled;
  }
}

// Returns the current token user (free with free()), or NULL.
static TOKEN_USER *current_token_user(void) {
  HANDLE hToken = NULL;
  if (!OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &hToken)) {
    return NULL;
  }
  DWORD needed = 0;
  GetTokenInformation(hToken, TokenUser, NULL, 0, &needed);
  if (GetLastError() != ERROR_INSUFFICIENT_BUFFER || needed == 0) {
    CloseHandle(hToken);
    return NULL;
  }
  TOKEN_USER *user = (TOKEN_USER *)malloc(needed);
  if (!user) {
    CloseHandle(hToken);
    return NULL;
  }
  BOOL ok = GetTokenInformation(hToken, TokenUser, user, needed, &needed);
  CloseHandle(hToken);
  if (!ok || !IsValidSid(user->User.Sid)) {
    free(user);
    return NULL;
  }
  return user;
}

// Protected DACL with exactly one allow ACE (GENERIC_ALL) for the given SID,
// built from the binary SID so no SDDL text or alias is involved.
// Free *aclOut with free() once the security descriptor is no longer used.
static BOOL create_single_user_sd(
    PSID sid, SECURITY_DESCRIPTOR *sd, PACL *aclOut) {
  *aclOut = NULL;
  DWORD aclSize = (DWORD)sizeof(ACL) + (DWORD)sizeof(ACCESS_ALLOWED_ACE) -
                  (DWORD)sizeof(DWORD) + GetLengthSid(sid);
  aclSize = (aclSize + 3) & ~3u;
  PACL acl = (PACL)malloc(aclSize);
  if (!acl) return FALSE;
  if (!InitializeAcl(acl, aclSize, ACL_REVISION) ||
      !AddAccessAllowedAce(acl, ACL_REVISION, GENERIC_ALL, sid) ||
      !InitializeSecurityDescriptor(sd, SECURITY_DESCRIPTOR_REVISION) ||
      !SetSecurityDescriptorDacl(sd, TRUE, acl, FALSE) ||
      !SetSecurityDescriptorControl(
          sd, SE_DACL_PROTECTED, SE_DACL_PROTECTED)) {
    free(acl);
    return FALSE;
  }
  *aclOut = acl;
  return TRUE;
}

// Reads the DACL back from the kernel object and requires that it is present,
// protected, and holds exactly one ACE: an allow ACE for the given SID.
static BOOL handle_dacl_is_single_user(HANDLE h, PSID sid) {
  PACL dacl = NULL;
  PSECURITY_DESCRIPTOR sd = NULL;
  if (GetSecurityInfo(
          h,
          SE_KERNEL_OBJECT,
          DACL_SECURITY_INFORMATION,
          NULL,
          NULL,
          &dacl,
          NULL,
          &sd) != ERROR_SUCCESS) {
    return FALSE;
  }
  BOOL ok = FALSE;
  SECURITY_DESCRIPTOR_CONTROL control = 0;
  DWORD revision = 0;
  ACL_SIZE_INFORMATION info;
  void *ace = NULL;
  if (dacl && GetSecurityDescriptorControl(sd, &control, &revision) &&
      (control & SE_DACL_PROTECTED) &&
      GetAclInformation(dacl, &info, sizeof(info), AclSizeInformation) &&
      info.AceCount == 1 && GetAce(dacl, 0, &ace)) {
    ACE_HEADER *hdr = (ACE_HEADER *)ace;
    if (hdr->AceType == ACCESS_ALLOWED_ACE_TYPE) {
      ACCESS_ALLOWED_ACE *allow = (ACCESS_ALLOWED_ACE *)ace;
      ok = EqualSid((PSID)&allow->SidStart, sid);
    }
  }
  LocalFree(sd);
  return ok;
}

static BOOL ready_pipe_format_name(wchar_t *nameOut, size_t nameCap) {
  unsigned char rnd[16];
  if (!BCRYPT_SUCCESS(BCryptGenRandom(
          NULL, rnd, (ULONG)sizeof(rnd), BCRYPT_USE_SYSTEM_PREFERRED_RNG))) {
    return FALSE;
  }
  static const wchar_t hexDigits[] = L"0123456789abcdef";
  wchar_t suffix[sizeof(rnd) * 2 + 1];
  for (size_t i = 0; i < sizeof(rnd); i++) {
    suffix[i * 2] = hexDigits[(rnd[i] >> 4) & 0x0f];
    suffix[i * 2 + 1] = hexDigits[rnd[i] & 0x0f];
  }
  suffix[sizeof(rnd) * 2] = L'\0';
  return _snwprintf_s(
             nameOut,
             nameCap,
             _TRUNCATE,
             L"\\\\.\\pipe\\mellodifai-ready-%ls",
             suffix) > 0;
}

static BOOL ready_pipe_init(ReadyPipe *rp, wchar_t *nameOut, size_t nameCap) {
  ZeroMemory(rp, sizeof(*rp));
  rp->pipe = INVALID_HANDLE_VALUE;
  if (!ready_pipe_format_name(nameOut, nameCap)) {
    return FALSE;
  }
  TOKEN_USER *user = current_token_user();
  if (!user) return FALSE;
  SECURITY_DESCRIPTOR sd;
  PACL acl = NULL;
  if (!create_single_user_sd(user->User.Sid, &sd, &acl)) {
    free(user);
    return FALSE;
  }
  SECURITY_ATTRIBUTES sa;
  ZeroMemory(&sa, sizeof(sa));
  sa.nLength = sizeof(sa);
  sa.lpSecurityDescriptor = &sd;
  sa.bInheritHandle = FALSE;

  rp->pipe = CreateNamedPipeW(
      nameOut,
      PIPE_ACCESS_INBOUND | FILE_FLAG_OVERLAPPED |
          FILE_FLAG_FIRST_PIPE_INSTANCE,
      PIPE_TYPE_BYTE | PIPE_READMODE_BYTE | PIPE_WAIT |
          PIPE_REJECT_REMOTE_CLIENTS,
      1,
      0,
      256,
      0,
      &sa);
  free(acl);
  if (rp->pipe == INVALID_HANDLE_VALUE) {
    free(user);
    return FALSE;
  }
  // Never hand out a pipe whose DACL lets anyone but the current user in.
  BOOL daclOk = handle_dacl_is_single_user(rp->pipe, user->User.Sid);
  free(user);
  if (!daclOk) {
    CloseHandle(rp->pipe);
    rp->pipe = INVALID_HANDLE_VALUE;
    return FALSE;
  }

  rp->event = CreateEventW(NULL, TRUE, FALSE, NULL);
  if (!rp->event) {
    CloseHandle(rp->pipe);
    rp->pipe = INVALID_HANDLE_VALUE;
    return FALSE;
  }
  rp->ov.hEvent = rp->event;
  BOOL connected = ConnectNamedPipe(rp->pipe, &rp->ov);
  if (connected) {
    ready_pipe_start_read(rp);
    return TRUE;
  }
  DWORD err = GetLastError();
  if (err == ERROR_IO_PENDING) {
    rp->state = READY_PIPE_CONNECTING;
    return TRUE;
  }
  if (err == ERROR_PIPE_CONNECTED) {
    ready_pipe_start_read(rp);
    return TRUE;
  }
  ready_pipe_close(rp);
  return FALSE;
}

static BOOL ready_pipe_on_event(ReadyPipe *rp) {
  if (rp->state == READY_PIPE_CONNECTING) {
    DWORD dummy = 0;
    if (!GetOverlappedResult(rp->pipe, &rp->ov, &dummy, FALSE)) {
      rp->state = READY_PIPE_NONE;
      ready_pipe_close(rp);
      return FALSE;
    }
    rp->state = READY_PIPE_NONE;
    return ready_pipe_start_read(rp);
  }
  if (rp->state == READY_PIPE_READING) {
    DWORD nRead = 0;
    BOOL ok = GetOverlappedResult(rp->pipe, &rp->ov, &nRead, FALSE);
    rp->state = READY_PIPE_NONE;
    if (!ok) {
      BOOL signaled = ready_buffer_has_signal(rp->buf, rp->len, TRUE);
      ready_pipe_close(rp);
      return signaled;
    }
    if (nRead > 0 && rp->len + nRead < sizeof(rp->buf)) {
      memcpy(rp->buf + rp->len, rp->readChunk, nRead);
      rp->len += nRead;
    }
    if (ready_buffer_has_signal(rp->buf, rp->len, FALSE)) {
      ready_pipe_close(rp);
      return TRUE;
    }
    if (nRead == 0) {
      BOOL signaled = ready_buffer_has_signal(rp->buf, rp->len, TRUE);
      ready_pipe_close(rp);
      return signaled;
    }
    return ready_pipe_start_read(rp);
  }
  return FALSE;
}

static void wait_for_process_with_ui(
    HANDLE hProcess,
    StatusWindow *st,
    ReadyPipe *rp) {
  for (;;) {
    if (!st->hwnd) {
      ready_pipe_close(rp);
      WaitForSingleObject(hProcess, INFINITE);
      return;
    }
    HANDLE handles[2];
    handles[0] = hProcess;
    DWORD count = 1;
    if (rp && rp->state != READY_PIPE_NONE && rp->event) {
      handles[1] = rp->event;
      count = 2;
    }
    DWORD wait =
        MsgWaitForMultipleObjects(count, handles, FALSE, 250, QS_ALLINPUT);
    if (wait == WAIT_OBJECT_0 || wait == WAIT_FAILED) break;
    if (count == 2 && wait == WAIT_OBJECT_0 + 1) {
      if (ready_pipe_on_event(rp)) {
        destroy_status_window(st);
        continue;
      }
    }
    pump_messages();
  }
  ready_pipe_close(rp);
}

static void show_confirmation(StatusWindow *st, BOOL backup) {
  if (!st->hwnd) return;
  st->allowDismiss = TRUE;
  st->dismissed = FALSE;
  SetClassLongPtrW(
      st->hwnd, GCLP_HCURSOR, (LONG_PTR)LoadCursorW(NULL, IDC_ARROW));
  update_status_window(
      st,
      backup ? L"Backup salvato." : L"MellodifAI è spento.",
      backup ? L"Lo trovi nella cartella data\\backups." : L"Puoi riaprirlo dall'icona quando vuoi.");
  ULONGLONG startTick = GetTickCount64();
  while (!st->dismissed) {
    ULONGLONG elapsed = GetTickCount64() - startTick;
    if (elapsed >= STOP_CONFIRM_MS) break;
    DWORD remaining = (DWORD)(STOP_CONFIRM_MS - elapsed);
    MsgWaitForMultipleObjects(0, NULL, FALSE, remaining, QS_ALLINPUT);
    pump_messages();
  }
}

static void destroy_status_window(StatusWindow *st) {
  if (st->hwnd) {
    DestroyWindow(st->hwnd);
    st->hwnd = NULL;
  }
  if (st->titleFont) {
    DeleteObject(st->titleFont);
    st->titleFont = NULL;
  }
  if (st->bodyFont) {
    DeleteObject(st->bodyFont);
    st->bodyFont = NULL;
  }
  if (st->icon) {
    DestroyIcon(st->icon);
    st->icon = NULL;
  }
  pump_messages();
}

// Called before the launcher opts into physical pixels. Edge accepts logical bounds.
static BOOL CALLBACK write_work_area(HMONITOR monitor, HDC dc, LPRECT rect, LPARAM data) {
  MONITORINFO info = { sizeof(info) };
  (void)dc;
  (void)rect;
  if (!GetMonitorInfoW(monitor, &info)) return FALSE;
  RECT r = info.rcWork;
  char line[128];
  int length = snprintf(line, sizeof(line), "%d %ld %ld %ld %ld\n",
      (info.dwFlags & MONITORINFOF_PRIMARY) != 0, r.left, r.top,
      r.right - r.left, r.bottom - r.top);
  DWORD written = 0;
  return length > 0 && WriteFile((HANDLE)data, line, (DWORD)length, &written, NULL)
      && written == (DWORD)length;
}

int WINAPI wWinMain(
    HINSTANCE hInstance,
    HINSTANCE hPrevInstance,
    PWSTR lpCmdLine,
    int nCmdShow) {
  (void)hPrevInstance;
  (void)nCmdShow;

  BOOL silent = FALSE;
  LauncherCommand cmd = CMD_START_OR_OPEN;
  int argc = 0;
  LPWSTR *argv = CommandLineToArgvW(GetCommandLineW(), &argc);
  if (argv) {
    if (argc > 1) {
      if (_wcsicmp(argv[1], L"work-areas") == 0) {
        LocalFree(argv);
        return EnumDisplayMonitors(NULL, NULL, write_work_area,
            (LPARAM)GetStdHandle(STD_OUTPUT_HANDLE)) ? 0 : 1;
      }
      if (_wcsicmp(argv[1], L"autostart") == 0) {
        silent = TRUE;
        cmd = CMD_OTHER;
      } else if (_wcsicmp(argv[1], L"start") == 0 ||
                 _wcsicmp(argv[1], L"open") == 0) {
        cmd = CMD_START_OR_OPEN;
      } else if (_wcsicmp(argv[1], L"stop") == 0) {
        cmd = CMD_STOP;
      } else if (_wcsicmp(argv[1], L"backup") == 0) {
        cmd = CMD_BACKUP;
      } else {
        cmd = CMD_OTHER;
      }
    }
    for (int i = 1; i < argc; i++) {
      if (_wcsicmp(argv[i], L"--unattended") == 0) silent = TRUE;
    }
    LocalFree(argv);
  }

  if (!silent) {
    SetProcessDPIAware();
  }

  wchar_t installDir[PATH_CAP];
  DWORD exeLen = GetModuleFileNameW(NULL, installDir, _countof(installDir));
  if (exeLen == 0 || exeLen >= _countof(installDir)) {
    show_error(
        silent,
        L"Impossibile individuare la cartella di installazione di MellodifAI.");
    return 1;
  }
  wchar_t *slash = wcsrchr(installDir, L'\\');
  if (!slash) {
    show_error(
        silent,
        L"Impossibile individuare la cartella di installazione di MellodifAI.");
    return 1;
  }
  *slash = L'\0';

  if (cmd == CMD_BACKUP) {
    // The process owns the handle until it exits, including the confirmation dialog.
    HANDLE backupLock = CreateMutexW(NULL, FALSE, L"MellodifAI-DesktopBackup");
    if (!backupLock) { show_error(silent, L"Impossibile avviare il backup."); return 1; }
    if (GetLastError() == ERROR_ALREADY_EXISTS) { CloseHandle(backupLock); return 0; }
  }

  wchar_t nodeExe[PATH_CAP];
  wchar_t runScript[PATH_CAP];
  wchar_t dataDir[PATH_CAP];
  wchar_t logsDir[PATH_CAP];
  wchar_t tmpDir[PATH_CAP];
  wchar_t logPath[PATH_CAP];
  wchar_t errPath[PATH_CAP];

  _snwprintf_s(nodeExe, _countof(nodeExe), _TRUNCATE, L"%ls\\node\\node.exe", installDir);
  _snwprintf_s(
      runScript,
      _countof(runScript),
      _TRUNCATE,
      L"%ls\\app\\apps\\windows\\src\\run.mjs",
      installDir);
  _snwprintf_s(dataDir, _countof(dataDir), _TRUNCATE, L"%ls\\data", installDir);
  _snwprintf_s(logsDir, _countof(logsDir), _TRUNCATE, L"%ls\\data\\logs", installDir);
  _snwprintf_s(tmpDir, _countof(tmpDir), _TRUNCATE, L"%ls\\data\\tmp", installDir);
  _snwprintf_s(
      logPath, _countof(logPath), _TRUNCATE, L"%ls\\data\\logs\\launcher.log", installDir);
  _snwprintf_s(
      errPath,
      _countof(errPath),
      _TRUNCATE,
      L"%ls\\data\\tmp\\launcher-err-%lu.log",
      installDir,
      (unsigned long)GetCurrentProcessId());

  CreateDirectoryW(dataDir, NULL);
  CreateDirectoryW(logsDir, NULL);
  CreateDirectoryW(tmpDir, NULL);

  const wchar_t *args = lpCmdLine ? lpCmdLine : L"";
  while (*args == L' ' || *args == L'\t') args++;
  if (*args == L'\0') args = L"start";

  wchar_t *cmdLine = (wchar_t *)calloc(CMD_CAP, sizeof(wchar_t));
  if (!cmdLine) return 1;
  int cmdWritten = _snwprintf_s(
      cmdLine, CMD_CAP, _TRUNCATE, L"\"%ls\" \"%ls\" %ls", nodeExe, runScript, args);
  if (cmdWritten < 0) {
    free(cmdLine);
    show_error(silent, L"Argomenti di avvio troppo lunghi per MellodifAI.");
    return 1;
  }

  rotate_log_if_needed(logPath);

  SECURITY_ATTRIBUTES sa;
  ZeroMemory(&sa, sizeof(sa));
  sa.nLength = sizeof(sa);
  sa.bInheritHandle = TRUE;

  HANDLE hIn = CreateFileW(
      L"NUL",
      GENERIC_READ,
      FILE_SHARE_READ | FILE_SHARE_WRITE,
      &sa,
      OPEN_EXISTING,
      FILE_ATTRIBUTE_NORMAL,
      NULL);
  HANDLE hOut = CreateFileW(
      logPath,
      FILE_APPEND_DATA,
      FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
      &sa,
      OPEN_ALWAYS,
      FILE_ATTRIBUTE_NORMAL,
      NULL);
  if (hOut == INVALID_HANDLE_VALUE) {
    hOut = CreateFileW(
        L"NUL",
        GENERIC_WRITE,
        FILE_SHARE_READ | FILE_SHARE_WRITE,
        &sa,
        OPEN_EXISTING,
        FILE_ATTRIBUTE_NORMAL,
        NULL);
  }
  HANDLE hErr = CreateFileW(
      errPath,
      GENERIC_WRITE,
      FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
      &sa,
      CREATE_ALWAYS,
      FILE_ATTRIBUTE_NORMAL,
      NULL);
  BOOL ownErrHandle = (hErr != INVALID_HANDLE_VALUE);
  if (!ownErrHandle) hErr = hOut;

  STARTUPINFOW si;
  ZeroMemory(&si, sizeof(si));
  si.cb = sizeof(si);
  si.dwFlags = STARTF_USESTDHANDLES | STARTF_USESHOWWINDOW;
  si.wShowWindow = SW_HIDE;
  si.hStdInput = hIn;
  si.hStdOutput = hOut;
  si.hStdError = hErr;

  ReadyPipe readyPipe;
  ZeroMemory(&readyPipe, sizeof(readyPipe));
  readyPipe.pipe = INVALID_HANDLE_VALUE;
  wchar_t readyPipeName[128];
  if (!silent && cmd == CMD_START_OR_OPEN &&
      ready_pipe_init(&readyPipe, readyPipeName, _countof(readyPipeName))) {
    SetEnvironmentVariableW(READY_PIPE_ENV, readyPipeName);
  } else {
    SetEnvironmentVariableW(READY_PIPE_ENV, NULL);
  }

  PROCESS_INFORMATION pi;
  ZeroMemory(&pi, sizeof(pi));

  BOOL started = CreateProcessW(
      nodeExe,
      cmdLine,
      NULL,
      NULL,
      TRUE,
      CREATE_NO_WINDOW | CREATE_UNICODE_ENVIRONMENT,
      NULL,
      installDir,
      &si,
      &pi);
  DWORD createErr = started ? 0 : GetLastError();

  free(cmdLine);
  if (hIn != INVALID_HANDLE_VALUE) CloseHandle(hIn);
  if (ownErrHandle) CloseHandle(hErr);
  if (hOut != INVALID_HANDLE_VALUE) CloseHandle(hOut);

  if (!started) {
    ready_pipe_close(&readyPipe);
    char msg[256];
    int n = _snprintf_s(
        msg,
        sizeof(msg),
        _TRUNCATE,
        "CreateProcessW failed (%lu)\r\n",
        (unsigned long)createErr);
    if (n > 0) append_bytes(logPath, msg, (DWORD)n);
    DeleteFileW(errPath);
    show_error(
        silent,
        L"Impossibile avviare MellodifAI: file di programma mancanti o danneggiati. Esegui di nuovo il programma di installazione.");
    return 1;
  }

  StatusWindow status;
  ZeroMemory(&status, sizeof(status));
  if (!silent && cmd == CMD_START_OR_OPEN) {
    create_status_window(
        &status,
        hInstance,
        L"MellodifAI si sta avviando...",
        L"La finestra dell'app si aprirà da sola tra poco.");
  } else if (!silent && cmd == CMD_BACKUP) {
    create_status_window(&status, hInstance, L"Salvataggio del backup...", L"Attendi il completamento del backup.");
  } else if (!silent && cmd == CMD_STOP) {
    create_status_window(
        &status,
        hInstance,
        L"Spegnimento di MellodifAI...",
        L"Attendi qualche secondo...");
  }

  wait_for_process_with_ui(pi.hProcess, &status, &readyPipe);
  DWORD exitCode = 1;
  GetExitCodeProcess(pi.hProcess, &exitCode);
  CloseHandle(pi.hProcess);
  CloseHandle(pi.hThread);

  char *errBuf = (char *)malloc(ERR_CAP);
  DWORD errRead = 0;
  if (errBuf) {
    HANDLE hRead = CreateFileW(
        errPath,
        GENERIC_READ,
        FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
        NULL,
        OPEN_EXISTING,
        FILE_ATTRIBUTE_NORMAL,
        NULL);
    if (hRead != INVALID_HANDLE_VALUE) {
      ReadFile(hRead, errBuf, ERR_CAP - 1, &errRead, NULL);
      errBuf[errRead] = '\0';
      CloseHandle(hRead);
      if (errRead > 0) append_bytes(logPath, errBuf, errRead);
    }
  }
  DeleteFileW(errPath);

  if (exitCode == 0 && !silent && (cmd == CMD_STOP || cmd == CMD_BACKUP))
    show_confirmation(&status, cmd == CMD_BACKUP);
  destroy_status_window(&status);

  if (exitCode != 0) {
    show_utf8_error(silent, errBuf ? errBuf : "", errRead, exitCode, logPath);
  }
  free(errBuf);
  return (int)exitCode;
}
