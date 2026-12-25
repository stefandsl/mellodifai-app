import { execFile } from "node:child_process";
import { promisify } from "node:util";

/** Replace the DACL and owner on Windows with the current user only.
 * Runs atomically via .NET SetAccessControl so elevated sessions (which default
 * new-object ownership to BUILTIN\Administrators and materialize explicit
 * CREATOR OWNER grants) never leave extra grants or a non-user owner behind. */
export async function secureWindowsOwnerOnly(
  path: string,
  directory: boolean,
): Promise<void> {
  const secType = directory
    ? "System.Security.AccessControl.DirectorySecurity"
    : "System.Security.AccessControl.FileSecurity";
  const ioType = directory ? "System.IO.Directory" : "System.IO.File";
  const inherit = directory ? "ContainerInherit,ObjectInherit" : "None";
  const script =
    `$ErrorActionPreference='Stop'; ` +
    `$user=[Security.Principal.WindowsIdentity]::GetCurrent().User; ` +
    `$sec=New-Object ${secType}; ` +
    // A standard account owns a newly created file but can lack WRITE_OWNER.
    `$current=[${ioType}]::GetAccessControl($env:MDF_PRIVATE_PATH).GetOwner([Security.Principal.SecurityIdentifier]); ` +
    `if ($current -ne $user) { $sec.SetOwner($user) }; ` +
    `$sec.SetAccessRuleProtection($true,$false); ` +
    `$sec.SetAccessRule((New-Object System.Security.AccessControl.FileSystemAccessRule($user,'FullControl','${inherit}','None','Allow'))); ` +
    `[${ioType}]::SetAccessControl($env:MDF_PRIVATE_PATH,$sec)`;
  try {
    await promisify(execFile)(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-Command", script],
      {
        windowsHide: true,
        env: {
          NODE_ENV: process.env.NODE_ENV ?? "production",
          SystemRoot: process.env.SystemRoot,
          MDF_PRIVATE_PATH: path,
        },
      },
    );
  } catch {
    throw new Error(
      directory
        ? "Cannot secure the log folder ACL"
        : "Cannot secure private file ACL",
    );
  }
}
