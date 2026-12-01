"""Check PE imports against the clean Windows baseline, never the build host's PATH."""
import argparse
import mmap
import struct
from pathlib import Path


def imported_dlls(path):
    with path.open("rb") as file, mmap.mmap(file.fileno(), 0, access=mmap.ACCESS_READ) as pe:
        def word(offset):
            return struct.unpack_from("<H", pe, offset)[0]

        def dword(offset):
            return struct.unpack_from("<I", pe, offset)[0]

        nt = dword(60)
        if pe[:2] != b"MZ" or pe[nt:nt + 4] != b"PE\0\0":
            raise ValueError(f"{path}: invalid PE header")
        optional = nt + 24
        dirs = optional + {0x10b: 96, 0x20b: 112}[word(optional)]
        sections = optional + word(nt + 20)

        def offset(rva):
            for i in range(word(nt + 6)):
                header = sections + 40 * i
                start = dword(header + 12)
                if start <= rva < start + dword(header + 16):
                    return dword(header + 20) + rva - start
            raise ValueError(f"{path}: invalid RVA {rva:#x}")

        imports = []
        for index, stride, name_index in [(1, 20, 12), (13, 32, 4)]:
            if index >= dword(dirs - 4):
                continue
            table = dword(dirs + index * 8)
            if not table:
                continue
            row = offset(table)
            while any(pe[row:row + stride]):
                address = dword(row + name_index)
                if index == 13 and not dword(row) & 1:
                    address -= dword(optional + 28)
                name = offset(address)
                imports.append(pe[name:pe.find(b"\0", name)].decode("ascii").lower())
                row += stride
        return imports


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("roots", nargs="+", type=Path)
    parser.add_argument("--rest-path", type=Path, help="PostgreSQL bin from the PostgREST service plan")
    parser.add_argument("--node-dir", type=Path, help="Shipped node directory on desktop child PATH")
    args = parser.parse_args()
    system = set(Path(__file__).with_name("windows-system-dlls.txt").read_text().split())
    missing = set()
    seen = set()
    count = 0

    def check(binary, search):
        key = (binary, search)
        if key in seen:
            return
        seen.add(key)
        for name in imported_dlls(binary):
            if name in system:
                continue
            dll = next((p / name for p in search if (p / name).is_file()), None)
            if dll:
                check(dll, search)
            else:
                missing.add(f"{binary.name}: missing {name}")

    for root in args.roots:
        binaries = [root] if root.is_file() else list(root.rglob("*.exe"))
        if not binaries:
            parser.error(f"no executables in {root}")
        for exe in binaries:
            search = (exe.parent,)
            if args.rest_path and (exe.name.lower() == "postgrest.exe" or
                                   exe.is_relative_to(args.rest_path.parent)):
                search += (args.rest_path,)
            if args.node_dir:
                search += (args.node_dir,)
            check(exe, search)
            count += 1
    print(f"Checked {count} executables and their imported DLLs")
    if missing:
        raise SystemExit("\n".join(sorted(missing)))


if __name__ == "__main__":
    main()
