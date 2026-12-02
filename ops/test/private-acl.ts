import { expect, vi } from "vitest";
import { secureWindowsOwnerOnly } from "../lib/windows-acl.js";

/** Atomic writers set the ACL on the staging file before publishing it. */
export function expectPrivateAcl(path: string, staged = false): void {
  if (process.platform !== "win32") return;
  if (!staged) {
    expect(secureWindowsOwnerOnly).toHaveBeenCalledWith(path, false);
    return;
  }
  const suffixes = vi
    .mocked(secureWindowsOwnerOnly)
    .mock.calls.filter(
      ([file, directory]) => directory === false && file.startsWith(path),
    )
    .map(([file]) => file.slice(path.length));
  expect(suffixes, `owner-only staging file for ${path}`).toContainEqual(
    expect.stringMatching(
      /^\.[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\.tmp$/u,
    ),
  );
}
