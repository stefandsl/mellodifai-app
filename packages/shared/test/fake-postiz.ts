import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

export async function fakePostiz() {
  const key = randomUUID();
  const accounts = ["threads", "linkedin", "bluesky"].map((identifier) => ({
    identifier,
    id: `${identifier}-fixture`,
    name: `${identifier} fixture`,
    disabled: false,
  }));
  const calls: string[] = [];
  const posts: { id: string; state: string; releaseURL?: string }[] = [];
  const requests: string[] = [];
  const control = { redirect: false, reject: "", stall: false, reflect: false };
  const server = createServer(async (req, res) => {
    requests.push(req.url ?? "");
    if (control.redirect && req.url === "/public/v1/integrations") {
      res.writeHead(302, { Location: "/redirect-target" });
      res.end();
      return;
    }
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(Buffer.from(chunk));
    const reply = (status: number, data: unknown) => {
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(JSON.stringify(data));
    };
    if (req.headers.authorization !== key)
      return reply(401, { detail: req.headers.authorization });
    const path = req.url?.split("?")[0];
    if (path === "/public/v1/integrations")
      return reply(
        200,
        control.reflect ? [{ ...accounts[0], name: key }] : accounts,
      );
    if (
      path === "/public/v1/upload" &&
      req.headers["content-type"]?.startsWith("multipart/form-data") &&
      Buffer.concat(chunks).includes('name="file"')
    )
      return reply(201, { id: "media", path: "/uploads/video.mp4" });
    if (path === "/public/v1/posts" && req.method === "POST") {
      const body = JSON.parse(Buffer.concat(chunks).toString());
      const [post] = body.posts;
      const id = post.integration.id;
      if (
        (post.settings.__type === "youtube" &&
          (post.settings.selfDeclaredMadeForKids !== "no" ||
            post.settings.made_with_ai !== true)) ||
        body.type !== "now" ||
        body.posts.length !== 1 ||
        post.value[0].image[0].id !== "media" ||
        !accounts.some(
          (a) => a.id === id && a.identifier === post.settings.__type,
        )
      )
        return reply(400, { error: "invalid" });
      calls.push(id);
      if (control.reject === id) {
        control.reject = "";
        return reply(422, { detail: key });
      }
      const postId = randomUUID();
      posts.push({ id: postId, state: "PUBLISHED" });
      if (control.stall) return;
      return reply(201, [{ postId, integration: id }]);
    }
    if (path === "/public/v1/posts" && req.url?.includes("startDate=")) {
      const page = new URL(req.url, "http://localhost").searchParams.get(
        "page",
      );
      if (page === null) return reply(200, { posts });
      const offset = Number(page) * 100;
      return reply(200, {
        posts: posts.slice(offset, offset + 100),
        hasMore: offset + 100 < posts.length,
      });
    }
    reply(404, {});
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  return {
    key,
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    accounts,
    calls,
    requests,
    posts,
    control,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}
