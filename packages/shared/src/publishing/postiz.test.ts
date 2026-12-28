import { randomUUID } from "node:crypto";
import type { LookupFunction } from "node:net";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { fakePostiz } from "../../test/fake-postiz.js";
import { PostizProvider, publicBase } from "./postiz.js";
import type { PostDraft } from "./provider.js";

let fake: Awaited<ReturnType<typeof fakePostiz>>;
let provider: PostizProvider;
beforeEach(async () => {
  vi.stubEnv("MDF_DESKTOP", "1");
  fake = await fakePostiz();
  provider = new PostizProvider(fake);
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await fake.close();
});
const draft: PostDraft = {
  platform: "threads",
  accountId: "threads-fixture",
  renderId: fileURLToPath(
    new URL(
      "../../../../apps/web/public/site/recipes/club-tempo-lift/preview.mp4",
      import.meta.url,
    ),
  ),
  format: "landscape",
  caption: "A test",
  hashtags: [],
  aiGenerated: true,
  madeForKids: false,
  platformExtras: {},
};
it("uploads the render, submits now and checks the accepted post by id", async () => {
  expect(await provider.platforms()).toEqual([
    "threads",
    "linkedin",
    "bluesky",
  ]);
  const media = await provider.stageMedia(draft);
  const { externalId } = await provider.postNow(draft, media, "one");
  expect(await provider.status("one", externalId)).toBe("published");
  const row = fake.posts[0];
  if (!row) throw Error("missing post");
  row.state = "QUEUE";
  expect(await provider.status("one", externalId)).toBe("pending");
  row.state = "ERROR";
  expect(await provider.status("one", externalId)).toBe("failed");
});
it("finds a post on the second page of a window larger than 1 MiB", async () => {
  for (let i = 0; i < 150; i++)
    fake.posts.push({
      id: String(i),
      state: "QUEUE",
      releaseURL: "a".repeat(8000),
    });
  const externalId = new Date().toISOString() + "|149";
  expect(await provider.status("one", externalId)).toBe("pending");
  expect(
    fake.requests.map((path) =>
      new URL(path, fake.url).searchParams.get("page"),
    ),
  ).toEqual(["0", "1"]);
});
it("keeps reflected credentials out of results and errors", async () => {
  fake.control.reflect = true;
  await expect(provider.accounts()).rejects.toMatchObject({
    message: "postiz_response",
  });
  await expect(
    new PostizProvider({ ...fake, key: randomUUID() }).accounts(),
  ).rejects.toMatchObject({ message: "postiz_auth" });
});
it("marks an explicit refusal as safe and never treats a lost response as a rejection", async () => {
  const media = await provider.stageMedia(draft);
  fake.control.reject = draft.accountId;
  await expect(provider.postNow(draft, media, "one")).rejects.toMatchObject({
    message: "postiz_rejected",
    rejected: true,
  });
  fake.control.stall = true;
  await expect(
    new PostizProvider(fake, 200).postNow(draft, media, "two"),
  ).rejects.toMatchObject({ message: "postiz_unavailable", rejected: false });
  expect(await provider.status("two")).toBe("unknown");
});
it("blocks an oversized caption before upload", async () => {
  expect(
    await provider.validate({ ...draft, caption: "a".repeat(501) }),
  ).toEqual(["postiz_rules"]);
  expect(fake.calls).toEqual([]);
});

it("never writes the key to server logs when a provider rejects a request", async () => {
  const spies = [
    vi.spyOn(console, "log"),
    vi.spyOn(console, "info"),
    vi.spyOn(console, "warn"),
    vi.spyOn(console, "error"),
    vi.spyOn(console, "debug"),
  ];
  for (const spy of spies) spy.mockImplementation(() => {});
  try {
    fake.control.reject = draft.accountId;
    await expect(
      provider.postNow(draft, await provider.stageMedia(draft), "one"),
    ).rejects.toMatchObject({ message: "postiz_rejected" });
    expect(
      spies.some((spy) => JSON.stringify(spy.mock.calls).includes(fake.key)),
    ).toBe(false);
  } finally {
    for (const spy of spies) spy.mockRestore();
  }
});

it("sends YouTube's public visibility, audience and AI disclosure through the Postiz schema", async () => {
  fake.accounts.push({
    identifier: "youtube",
    id: "youtube-fixture",
    name: "Video channel",
    disabled: false,
  });
  const video = {
    ...draft,
    platform: "youtube" as const,
    accountId: "youtube-fixture",
    title: "New video",
  };
  const media = await provider.stageMedia(video);
  await provider.postNow(video, media, "one");
  expect(fake.calls).toEqual(["youtube-fixture"]);
});

it.each(["0", "1"])(
  "rejects remote HTTP before fetching in desktop mode %s",
  async (desktop) => {
    vi.stubEnv("MDF_DESKTOP", desktop);
    vi.stubEnv("WORKER_FAKE", "0");
    const fetch = vi
      .spyOn(globalThis, "fetch")
      .mockRejectedValue(new Error("unexpected request"));
    try {
      await expect(
        new PostizProvider({
          ...fake,
          url: "http://postiz.example.invalid",
        }).accounts(),
      ).rejects.toMatchObject({ code: "postiz_url" });
      expect(fetch).not.toHaveBeenCalled();
    } finally {
      fetch.mockRestore();
      vi.unstubAllEnvs();
    }
  },
);
it("never follows an integration redirect", async () => {
  fake.control.redirect = true;
  await expect(provider.accounts()).rejects.toMatchObject({
    code: "postiz_unavailable",
  });
  expect(fake.requests).toEqual(["/public/v1/integrations"]);
});
it.each(["disabled", "reconnectSuggested"])(
  "refuses a %s account before upload",
  async (flag) => {
    const [account] = fake.accounts;
    if (!account) throw Error("missing account");
    Object.assign(account, { [flag]: true });
    await expect(provider.stageMedia(draft)).rejects.toMatchObject({
      code: "postiz_account",
    });
    expect(fake.requests).toEqual(["/public/v1/integrations"]);
  },
);
it("rejects an oversized integrations response", async () => {
  const [account] = fake.accounts;
  if (!account) throw Error("missing account");
  account.name = "a".repeat(1024 * 1024);
  await expect(provider.accounts()).rejects.toMatchObject({
    code: "postiz_response",
  });
});

it("returns unknown after ten full pages without the accepted id", async () => {
  for (let i = 0; i <= 1000; i++)
    fake.posts.push({ id: String(i), state: "PUBLISHED" });
  expect(await provider.status("one", new Date().toISOString() + "|1000")).toBe(
    "unknown",
  );
  expect(fake.requests).toHaveLength(10);
});

it("refuses a short configured key before requesting accounts", async () => {
  await expect(
    new PostizProvider({ ...fake, key: "x".repeat(15) }).accounts(),
  ).rejects.toMatchObject({ code: "postiz_auth" });
  expect(fake.requests).toHaveLength(0);
});

it("accepts public HTTPS hosts and rejects non-public hosted endpoints", () => {
  vi.stubEnv("MDF_DESKTOP", "0");
  vi.stubEnv("WORKER_FAKE", "0");
  try {
    for (const host of [
      "localhost",
      "localhost.",
      "test.localhost...",
      "100.127.255.255",
      "224.0.0.1",
      "240.0.0.1",
      "255.255.255.255",
      "198.19.255.255",
      "192.0.0.255",
      "[64:ff9b::a00:1]",
      "[2002::1]",
      "[::a00:1]",
      "[ff02::1]",
      "test.localhost",
      "127.1",
      "127.255.255.255",
      "0.0.0.0",
      "10.0.0.1",
      "172.16.0.1",
      "172.31.255.255",
      "192.168.0.1",
      "169.254.255.255",
      "[::]",
      "[::1]",
      "[fe80::1]",
      "[febf::1]",
      "[fc00::1]",
      "[fdff::1]",
      "[::ffff:10.0.0.1]",
      "[::ffff:7f00:1]",
      "[::ffff:a9fe:1]",
    ])
      expect(() => publicBase("https://" + host), host).toThrow("postiz_url");
    for (const host of ["127.0.0.1", "[::1]", "localhost."])
      expect(() => publicBase("http://" + host)).toThrow("postiz_url");
    for (const host of [
      "postiz.example",
      "8.8.8.8",
      "172.32.0.1",
      "[2606:4700::1111]",
      "[::ffff:8.8.8.8]",
    ])
      expect(publicBase("https://" + host)).toBe(
        "https://" + new URL("https://" + host).host + "/public/v1",
      );
    expect(() => publicBase("http://localhost:9000")).toThrow("postiz_url");
  } finally {
    vi.unstubAllEnvs();
  }
});

it("allows a desktop owner's local Postiz service", () => {
  vi.stubEnv("WORKER_FAKE", "0");
  for (const host of [
    "localhost:9000",
    "127.0.0.1:7777",
    "192.168.1.12",
    "10.0.0.2",
    "nas.local",
  ]) {
    for (const scheme of ["http", "https"]) {
      const url = scheme + "://" + host;
      expect(publicBase(url)).toBe(url + "/public/v1");
    }
  }
});

it("checks every hosted socket lookup, including mixed DNS answers", async () => {
  vi.stubEnv("MDF_DESKTOP", "0");
  vi.stubEnv("WORKER_FAKE", "0");
  const answers = [{ address: "8.8.8.8", family: 4 }];
  const resolve: LookupFunction = (_host, options, cb) =>
    cb(null, options.all ? answers : "127.0.0.1", 4);
  vi.resetModules();
  vi.doMock("node:dns", () => ({ lookup: resolve }));
  // Capture the actual connect settings on the dispatcher passed to fetch.
  class FakeAgent {
    constructor(readonly options: { connect: { lookup: LookupFunction } }) {}
  }
  vi.doMock("undici", () => ({ Agent: FakeAgent }));
  const fetch = vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValue(Response.json([]));
  try {
    const { PostizProvider: Provider } = await import("./postiz.js");
    const name = "127.0.0.1.nip.io";
    await new Provider({ ...fake, url: `https://${name}` }).accounts();
    const init = fetch.mock.calls[0]?.[1] as { dispatcher?: FakeAgent };
    expect(init.dispatcher).toBeInstanceOf(FakeAgent);
    const lookup = init.dispatcher?.options.connect.lookup;
    if (!lookup) throw Error("missing connect lookup");
    const cb = vi.fn();
    lookup(name, { all: true }, cb);
    expect(cb).toHaveBeenLastCalledWith(null, answers, 4);
    answers.push({ address: "127.0.0.1", family: 4 });
    for (const all of [true, false]) {
      lookup(name, { all }, cb);
      expect(cb).toHaveBeenLastCalledWith(
        expect.objectContaining({ code: "postiz_url" }),
        "",
      );
    }
  } finally {
    fetch.mockRestore();
    vi.doUnmock("node:dns");
    vi.doUnmock("undici");
    vi.resetModules();
  }
});
