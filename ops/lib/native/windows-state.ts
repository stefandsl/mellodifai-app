import { createRequire } from "node:module";
import { toNamespacedPath } from "node:path";

export function windowsStatePublisher() {
  const koffi: typeof import("koffi") = createRequire(import.meta.url)("koffi");

  const kernel = koffi.load("kernel32.dll");
  const open = kernel.func(
    "intptr_t __stdcall CreateFileW(str16, uint32_t, uint32_t, void *, uint32_t, uint32_t, void *)",
  );
  const setInfo = kernel.func(
    "int __stdcall SetFileInformationByHandle(intptr_t, int, void *, uint32_t)",
  );
  const close = kernel.func("int __stdcall CloseHandle(intptr_t)");
  const lastError = kernel.func("uint32_t __stdcall GetLastError()");
  const renameInfo = koffi.struct({
    Flags: "uint32_t",
    RootDirectory: "void *",
    FileNameLength: "uint32_t",
    FileName: "uint16_t",
  });

  /** Publish once, leaving existing delete-sharing readers on the old snapshot. */
  return function replaceStateFile(source: string, destination: string): void {
    const name = Buffer.from(toNamespacedPath(destination), "utf16le");
    const nameOffset = koffi.offsetof(renameInfo, "FileName");
    const info = Buffer.alloc(koffi.sizeof(renameInfo) + name.length);
    info.writeUInt32LE(1 | 2); // FILE_RENAME_REPLACE_IF_EXISTS | FILE_RENAME_POSIX_SEMANTICS
    info.writeUInt32LE(
      name.length,
      koffi.offsetof(renameInfo, "FileNameLength"),
    );
    name.copy(info, nameOffset);
    // DELETE access, share read/write/delete, OPEN_EXISTING.
    const handle = open(toNamespacedPath(source), 0x10000, 7, null, 3, 0, null);
    if (handle === -1 || handle === -1n)
      throw new Error(`Open state publication failed (Win32 ${lastError()})`);
    try {
      if (!setInfo(handle, 22 /* FileRenameInfoEx */, info, info.length))
        throw new Error(
          `Replace state publication failed (Win32 ${lastError()})`,
        );
    } finally {
      close(handle);
    }
  };
}
