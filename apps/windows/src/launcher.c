// MellodifAI for Windows: GUI-subsystem launcher for start, stop and logon shortcuts.
// Starts the bundled node.exe + run.mjs with CREATE_NO_WINDOW so Windows never creates
// or flashes a console window, shows an Italian status window for interactive actions,
// rotates launcher.log, keeps exit codes, and shows errors in Italian.
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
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

typedef enum {
  CMD_OTHER = 0,
  CMD_START_OR_OPEN = 1,
  CMD_BACKUP = 3,
  CMD_STOP = 2
} LauncherCommand;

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

static void wait_for_process_with_ui(HANDLE hProcess, StatusWindow *st) {
  if (!st->hwnd) {
    WaitForSingleObject(hProcess, INFINITE);
    return;
  }
  for (;;) {
    DWORD wait = MsgWaitForMultipleObjects(1, &hProcess, FALSE, 250, QS_ALLINPUT);
    if (wait == WAIT_OBJECT_0 || wait == WAIT_FAILED) break;
    pump_messages();
  }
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
      backup ? L"Lo trovi nella cartella data\\\\backups." : L"Puoi riaprirlo dall'icona quando vuoi.");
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
    HANDLE backupLock = CreateMutexW(NULL, FALSE, L"Local\\\\MellodifAI-DesktopBackup");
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

  free(cmdLine);
  if (hIn != INVALID_HANDLE_VALUE) CloseHandle(hIn);
  if (ownErrHandle) CloseHandle(hErr);
  if (hOut != INVALID_HANDLE_VALUE) CloseHandle(hOut);

  if (!started) {
    DWORD winErr = GetLastError();
    char msg[256];
    int n = _snprintf_s(
        msg,
        sizeof(msg),
        _TRUNCATE,
        "CreateProcessW failed (%lu)\r\n",
        (unsigned long)winErr);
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

  wait_for_process_with_ui(pi.hProcess, &status);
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
