param([int]$RootProcessId)
$ErrorActionPreference = 'Stop'
# Windows PowerShell ships with Windows. Toolhelp reads parent IDs directly
# from the kernel snapshot without starting a WMI provider.
Add-Type -TypeDefinition @"
using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Diagnostics;
using System.Runtime.InteropServices;
public static class RenderProcesses {
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct Entry {
        public uint Size, Usage, Id;
        public UIntPtr Heap;
        public uint Module, Threads, Parent;
        public int Priority;
        public uint Flags;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst=260)] public string Name;
    }
    [DllImport("kernel32", SetLastError=true)] static extern IntPtr CreateToolhelp32Snapshot(uint flags, uint id);
    [DllImport("kernel32", CharSet=CharSet.Unicode, SetLastError=true)] static extern bool Process32First(IntPtr snapshot, ref Entry e);
    [DllImport("kernel32", CharSet=CharSet.Unicode, SetLastError=true)] static extern bool Process32Next(IntPtr snapshot, ref Entry e);
    [DllImport("kernel32")] static extern bool CloseHandle(IntPtr handle);

    public static void Stop(int id) {
        using (var process = Process.GetProcessById(id)) Stop(process);
    }

    static void Stop(Process process) {
        var id = process.Id;
        // Retain a handle before terminating, pinning this process identity.
        var handle = process.Handle;
        var born = process.StartTime;
        process.Kill();
        process.WaitForExit();
        // The held handle prevents PID reuse. After exit the process can
        // no longer add children, even while the snapshot is being taken.
        var children = new List<int>();
        var snapshot = CreateToolhelp32Snapshot(2, 0);
        if (snapshot == new IntPtr(-1)) throw new Win32Exception();
        try {
            var e = new Entry { Size = (uint)Marshal.SizeOf(typeof(Entry)) };
            if (!Process32First(snapshot, ref e)) throw new Win32Exception();
            do { if (e.Parent == id) children.Add((int)e.Id); }
            while (Process32Next(snapshot, ref e));
        } finally { CloseHandle(snapshot); }
        foreach (var child in children) {
            try {
                using (var proc = Process.GetProcessById(child)) {
                    if (proc.StartTime >= born) Stop(proc);
                }
            } catch (ArgumentException) { /* child already exited */ }
        }
    }
}
"@
[RenderProcesses]::Stop($RootProcessId)
