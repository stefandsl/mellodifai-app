import { createRequire } from "node:module";
import { toNamespacedPath } from "node:path";

// Both NT calls return the status of the operation itself. A subsequent FFI
// call cannot overwrite it before it is translated to a Win32 error.
function nativeRename() {
  const koffi: typeof import("koffi") = createRequire(import.meta.url)("koffi");
  const nt = koffi.load("ntdll.dll");
  const unicode = koffi.struct({
    Length: "uint16_t",
    MaximumLength: "uint16_t",
    Buffer: "void *",
  });
  const attributes = koffi.struct({
    Length: "uint32_t",
    RootDirectory: "void *",
    ObjectName: koffi.pointer(unicode),
    Attributes: "uint32_t",
    SecurityDescriptor: "void *",
    SecurityQualityOfService: "void *",
  });
  const open = nt.func("__stdcall", "NtOpenFile", "int32_t", [
    koffi.out(koffi.pointer("intptr_t")),
    "uint32_t",
    koffi.pointer(attributes),
    "void *",
    "uint32_t",
    "uint32_t",
  ]);
  const setInfo = nt.func(
    "int32_t __stdcall NtSetInformationFile(intptr_t, void *, void *, uint32_t, int)",
  );
  const close = nt.func("int32_t __stdcall NtClose(intptr_t)");
  const toWin32 = nt.func("uint32_t __stdcall RtlNtStatusToDosError(int32_t)");
  const renameInfo = koffi.struct({
    Flags: "uint32_t",
    RootDirectory: "void *",
    FileNameLength: "uint32_t",
    FileName: "uint16_t",
  });
  const ntPath = (path: string) =>
    Buffer.from(
      toNamespacedPath(path).replace(/^\\\\\?\\/, "\\??\\"),
      "utf16le",
    );

  return (source: string, destination: string, posix: boolean): number => {
    const path = ntPath(source);
    const object = {
      Length: koffi.sizeof(attributes),
      RootDirectory: null,
      ObjectName: {
        Length: path.length,
        MaximumLength: path.length,
        Buffer: path,
      },
      Attributes: 0x40 /* OBJ_CASE_INSENSITIVE */,
      SecurityDescriptor: null,
      SecurityQualityOfService: null,
    };
    const name = ntPath(destination);
    const info = Buffer.alloc(koffi.sizeof(renameInfo) + name.length);
    info.writeUInt32LE(posix ? 3 : 1); // Replace existing, optionally with POSIX semantics.
    info.writeUInt32LE(
      name.length,
      koffi.offsetof(renameInfo, "FileNameLength"),
    );
    name.copy(info, koffi.offsetof(renameInfo, "FileName"));
    const handle = [0];
    const io = Buffer.alloc(2 * koffi.sizeof("intptr_t"));
    // DELETE | SYNCHRONIZE, share read/write/delete, FILE_SYNCHRONOUS_IO_NONALERT.
    const opened = open(handle, 0x110000, object, io, 7, 0x20);
    if (opened < 0)
      throw new Error(
        `Open state publication failed (Win32 ${toWin32(opened)})`,
      );
    try {
      // FileRenameInformationEx (65) and FileRenameInformation (10).
      const status = setInfo(handle[0], io, info, info.length, posix ? 65 : 10);
      return status < 0 ? toWin32(status) : 0;
    } finally {
      close(handle[0]);
    }
  };
}

export function windowsStatePublisher(rename = nativeRename()) {
  return (source: string, destination: string): void => {
    let code = rename(source, destination, true);
    if (code === 87 || code === 50) code = rename(source, destination, false);
    if (code)
      throw new Error(`Replace state publication failed (Win32 ${code})`);
  };
}
