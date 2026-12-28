// @vitest-environment node
import { spawnSync } from "node:child_process";
import { expect, it } from "vitest";

// Use an isolated Node process so an unhandled stream error has its normal
// fatal behavior. No HTTP listener is needed to exercise the proxy body clone.
it.each(["standard", "minimal"])(
  "survives a client disconnect after %s proxy body replay",
  (mode) => {
    const result = spawnSync(
      process.execPath,
      [
        "-e",
        `
    const assert = require("node:assert/strict");
    const { IncomingMessage } = require("node:http");
    const { Socket } = require("node:net");
    const { getCloneableBody } = require("next/dist/server/body-streams");
    (async () => {
      for (const observeError of [false, true]) {
        const req = new IncomingMessage(new Socket());
        req.method = "POST";
        let body;
        if (process.argv[1] === "minimal") {
          const Server = require("next/dist/compiled/next-server/server.runtime.prod").default;
          const { getRequestMeta } = require("next/dist/server/request-meta");
          const wrapper = { originalRequest: req, headers: {}, url: "/" };
          Server.prototype.attachRequestMeta.call({ nextConfig: { experimental: {} } }, wrapper, { query: {} });
          body = getRequestMeta(wrapper, "clonableBody");
        } else {
          body = getCloneableBody(req);
        }
        body.cloneBodyStream().resume();
        req.complete = true;
        req.push(Buffer.from("request body"));
        req.push(null);
        await body.finalize();
        assert.equal(req.read(7).toString(), "request");
        const reset = Object.assign(new Error("aborted"), { code: "ECONNRESET" });
        let received;
        if (observeError) req.on("error", err => { received = err; });
        const closed = new Promise(resolve => req.once("close", resolve));
        req.destroy(reset);
        await closed;
        assert.equal(received, observeError ? reset : undefined);
      }
      console.log("both requests closed");
    })();
  `,
        mode,
      ],
      { encoding: "utf8", cwd: new URL("../", import.meta.url) },
    );
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout.trim()).toBe("both requests closed");
  },
);
