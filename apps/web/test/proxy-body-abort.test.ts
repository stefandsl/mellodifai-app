// @vitest-environment node
import { spawnSync } from "node:child_process";
import { expect, it } from "vitest";

// Use an isolated Node process so an unhandled stream error has its normal
// fatal behavior. No HTTP listener is needed to exercise the proxy body clone.
it("survives a client disconnect after the proxy replays a POST body", () => {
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
        const body = getCloneableBody(req);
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
    ],
    { encoding: "utf8", cwd: new URL("../", import.meta.url) },
  );
  expect(result.status, result.stderr).toBe(0);
  expect(result.stdout.trim()).toBe("both requests closed");
});
