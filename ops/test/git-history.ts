import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { deflateSync } from "node:zlib";

/** A minimal Git repository with two empty commits, a lightweight tag and
 * optionally an annotated tag. The readers under test still invoke real Git. */
export function createGitHistory(
  repo: string,
  oldTag: string,
  newTag?: string,
) {
  const put = (path: string, content: string | Buffer) => {
    const file = join(repo, ".git", path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, content);
  };
  // Git's loose object format is the type, byte length, NUL, then payload.
  const object = (type: string, data: string) => {
    const bytes = Buffer.from(`${type} ${Buffer.byteLength(data)}\0${data}`);
    const id = createHash("sha1").update(bytes).digest("hex");
    put(`objects/${id.slice(0, 2)}/${id.slice(2)}`, deflateSync(bytes));
    return id;
  };
  const tree = object("tree", "");
  const author = "Test <test@example.invalid>";
  function commit(message: string, timestamp: number, parent?: string) {
    const identity = `${author} ${timestamp} +0000`;
    const headers = [`tree ${tree}`];
    if (parent) headers.push(`parent ${parent}`);
    headers.push(`author ${identity}`, `committer ${identity}`);
    return object("commit", [...headers, "", message, ""].join("\n"));
  }
  const first = commit("old", 1794304800);
  const last = commit("new", 1795687200, first);
  put("HEAD", "ref: refs/heads/main\n");
  put("refs/heads/main", `${last}\n`);
  put(`refs/tags/${oldTag}`, `${first}\n`);
  if (newTag) {
    const tag = object(
      "tag",
      `object ${last}\ntype commit\ntag ${newTag}\ntagger ${author} 1795687200 +0000\n\nNew release\n`,
    );
    put(`refs/tags/${newTag}`, `${tag}\n`);
  }
}
