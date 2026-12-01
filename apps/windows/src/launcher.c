// MellodifAI for Windows: GUI-subsystem launcher for start, stop and logon shortcuts.
// Starts the bundled node.exe + run.mjs with CREATE_NO_WINDOW so Windows never creates
// or flashes a console window, keeps logs and exit codes, and shows errors in Italian.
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

int WINAPI wWinMain(
    HINSTANCE hInstance,
    HINSTANCE hPrevInstance,
    PWSTR lpCmdLine,
    int nCmdShow) {
  (void)hInstance;
  (void)hPrevInstance;
  (void)nCmdShow;

  BOOL silent = FALSE;
  int argc = 0;
  LPWSTR *argv = CommandLineToArgvW(GetCommandLineW(), &argc);
  if (argv) {
    if (argc > 1 && _wcsicmp(argv[1], L"autostart") == 0) silent = TRUE;
    for (int i = 1; i < argc; i++) {
      if (_wcsicmp(argv[i], L"--unattended") == 0) silent = TRUE;
    }
    LocalFree(argv);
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

  WaitForSingleObject(pi.hProcess, INFINITE);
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

  if (exitCode != 0) {
    show_utf8_error(silent, errBuf ? errBuf : "", errRead, exitCode, logPath);
  }
  free(errBuf);
  return (int)exitCode;
}
