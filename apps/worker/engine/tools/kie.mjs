// kie.ai client for Suno V6 (jobs API, docs.kie.ai/suno-api/generate-music).
// Reads KIE_API_KEY from the environment (or KIE_ENV when MELLODIFAI_ENV_ONLY is not set)
// and never prints it. All state goes to out/<lang>/ under ENGINE_WORKSPACE (or engine root).
//
//   node tools/kie.mjs credit                       balance (1 credit = $0.005; one generate call = 12)
//   node tools/kie.mjs job <lang>                   write out/<lang>/job.json from versions/<lang>/ (no network)
//   node tools/kie.mjs generate <lang>              check balance, submit job, save out/<lang>/task.json
//   node tools/kie.mjs wait <lang> [sec]            poll until done, save record.json, download take-N.mp3
//   node tools/kie.mjs lyrics-ts <lang> <N>         word timestamps for take N -> aligned-take<N>.json
//   node tools/kie.mjs get <path>                   raw GET for debugging
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const DATA_ROOT = process.env.ENGINE_WORKSPACE || ROOT;
const BASE = (process.env.KIE_API_BASE || "https://api.kie.ai").replace(
  /\/+$/,
  "",
);
const GENERATE_COST = 12;

function apiKey() {
  if (process.env.KIE_API_KEY?.trim()) return process.env.KIE_API_KEY.trim();
  if (process.env.MELLODIFAI_ENV_ONLY === "1") {
    throw new Error(
      "MELLODIFAI_ENV_ONLY: refusing key files (including KIE_ENV); set KIE_API_KEY",
    );
  }
  const envPath = process.env.KIE_ENV?.trim();
  if (!envPath) throw new Error("KIE_API_KEY is not set");
  const line = readFileSync(envPath, "utf8")
    .split(/\r?\n/)
    .find((l) => l.startsWith("KIE_API_KEY="));
  if (!line) throw new Error(`KIE_API_KEY not found in ${envPath}`);
  return line
    .slice("KIE_API_KEY=".length)
    .trim()
    .replace(/^["']|["']$/g, "");
}

async function call(method, path, body) {
  const res = await fetch(BASE + path, {
    method,
    headers: {
      Authorization: `Bearer ${apiKey()}`,
      "Content-Type": "application/json",
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    json = { raw: text.slice(0, 500) };
  }
  if (!res.ok || (json.code && json.code !== 200)) {
    throw new Error(
      `HTTP ${res.status} ${path}: ${JSON.stringify(json).slice(0, 500)}`,
    );
  }
  return json;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const outDir = (lang) => {
  const d = join(DATA_ROOT, "out", lang);
  mkdirSync(d, { recursive: true });
  return d;
};
const read = (lang, f) =>
  readFileSync(join(DATA_ROOT, "versions", lang, f), "utf8").trim();

export function buildJob(lang) {
  const s = JSON.parse(read(lang, "settings.json"));
  return {
    model: "ai-music-api/generate",
    input: {
      custom_mode: true,
      instrumental: false,
      model: s.model,
      title: read(lang, "title.txt").slice(0, 80),
      style: read(lang, "style.txt"),
      lyrics: readFileSync(
        join(DATA_ROOT, "versions", lang, "lyrics.txt"),
        "utf8",
      ),
      negative_tags: read(lang, "exclude.txt"),
      vocal_gender: s.vocal_gender,
      style_weight: s.style_weight,
      weirdness_constraint: s.weirdness_constraint,
      variety: s.variety,
      duration: s.duration,
    },
  };
}

// The record layout differs between kie products; collect every object that carries an audio URL.
function findTracks(node, acc = []) {
  if (Array.isArray(node)) {
    for (const n of node) findTracks(n, acc);
  } else if (node && typeof node === "object") {
    const url =
      node.audioUrl ||
      node.audio_url ||
      node.sourceAudioUrl ||
      node.source_audio_url;
    if (typeof url === "string" && url.startsWith("http")) {
      acc.push({
        id: node.id || node.audioId || node.audio_id,
        url,
        duration: node.duration,
        title: node.title,
      });
    }
    for (const v of Object.values(node)) {
      findTracks(
        typeof v === "string" && v.startsWith("{") ? safeJson(v) : v,
        acc,
      );
    }
  }
  return acc;
}

const safeJson = (s) => {
  try {
    return JSON.parse(s);
  } catch {
    return null;
  }
};

async function download(url, path) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`download ${res.status} ${url}`);
  writeFileSync(path, Buffer.from(await res.arrayBuffer()));
}

const [cmd, a1, a2] = process.argv.slice(2);
if (cmd === "credit") {
  const r = await call("GET", "/api/v1/chat/credit");
  console.log(
    JSON.stringify({
      credits: r.data,
      usd: r.data * 0.005,
      generate_calls_affordable: Math.floor(r.data / GENERATE_COST),
    }),
  );
} else if (cmd === "job") {
  const job = buildJob(a1);
  writeFileSync(join(outDir(a1), "job.json"), JSON.stringify(job, null, 1));
  console.log(
    `job.json written: model=${job.input.model} title="${job.input.title}" style=${job.input.style.length}ch lyrics=${job.input.lyrics.length}ch duration=${job.input.duration}s`,
  );
} else if (cmd === "generate") {
  const credits = (await call("GET", "/api/v1/chat/credit")).data;
  if (credits < GENERATE_COST) {
    console.error(
      `balance ${credits} credits < ${GENERATE_COST} needed for one call: top up at kie.ai first`,
    );
    process.exit(4);
  }
  const r = await call("POST", "/api/v1/jobs/createTask", buildJob(a1));
  writeFileSync(
    join(outDir(a1), "task.json"),
    JSON.stringify(
      { taskId: r.data.taskId, submitted: new Date().toISOString() },
      null,
      1,
    ),
  );
  console.log(`submitted ${a1}: taskId=${r.data.taskId}`);
} else if (cmd === "wait") {
  const { taskId } = JSON.parse(
    readFileSync(join(outDir(a1), "task.json"), "utf8"),
  );
  const deadline = Date.now() + (Number(a2) || 900) * 1000;
  let last = "";
  while (Date.now() < deadline) {
    const info = await call(
      "GET",
      `/api/v1/jobs/recordInfo?taskId=${encodeURIComponent(taskId)}`,
    );
    const state = info?.data?.state ?? info?.data?.status ?? "unknown";
    if (state !== last) {
      console.error(`[${new Date().toISOString()}] ${state}`);
      last = state;
    }
    if (/success/i.test(state)) {
      writeFileSync(
        join(outDir(a1), "record.json"),
        JSON.stringify(info, null, 1),
      );
      const tracks = findTracks(info.data).filter(
        (t, i, all) => all.findIndex((u) => u.url === t.url) === i,
      );
      for (const [i, t] of tracks.entries()) {
        const file = join(outDir(a1), `take-${i + 1}.mp3`);
        await download(t.url, file);
        console.log(
          `take-${i + 1}.mp3  id=${t.id}  duration=${t.duration ?? "?"}s`,
        );
      }
      writeFileSync(
        join(outDir(a1), "takes.json"),
        JSON.stringify(tracks, null, 1),
      );
      process.exit(0);
    }
    if (/fail|error/i.test(state)) {
      writeFileSync(
        join(outDir(a1), "record.json"),
        JSON.stringify(info, null, 1),
      );
      console.error(`failed: ${JSON.stringify(info.data).slice(0, 400)}`);
      process.exit(2);
    }
    await sleep(15000);
  }
  console.error("timeout");
  process.exit(3);
} else if (cmd === "lyrics-ts") {
  const { taskId } = JSON.parse(
    readFileSync(join(outDir(a1), "task.json"), "utf8"),
  );
  const takes = JSON.parse(
    readFileSync(join(outDir(a1), "takes.json"), "utf8"),
  );
  const take = takes[Number(a2) - 1];
  const r = await call("POST", "/api/v1/generate/get-timestamped-lyrics", {
    taskId,
    audioId: take.id,
  });
  const n = r?.data?.alignedWords?.length ?? 0;
  if (!n) {
    console.error(`no alignedWords: ${JSON.stringify(r).slice(0, 300)}`);
    process.exit(2);
  }
  writeFileSync(
    join(outDir(a1), `aligned-take${a2}.json`),
    JSON.stringify(r.data, null, 1),
  );
  console.log(`aligned-take${a2}.json written (${n} words)`);
} else if (cmd === "replace") {
  const [takeN, startS, endS, segFile] = process.argv.slice(4);
  const { taskId } = JSON.parse(
    readFileSync(join(outDir(a1), "task.json"), "utf8"),
  );
  const take = JSON.parse(readFileSync(join(outDir(a1), "takes.json"), "utf8"))[
    Number(takeN) - 1
  ];
  const job = buildJob(a1).input;
  const segment = readFileSync(segFile, "utf8");
  const r = await call("POST", "/api/v1/jobs/createTask", {
    model: "ai-music-api/replace-section",
    input: {
      task_id: taskId,
      audio_id: take.id,
      model: job.model,
      prompt: segment,
      lyrics: segment,
      full_lyrics: job.lyrics,
      tags: job.style,
      negative_tags: job.negative_tags,
      title: job.title,
      vocal_gender: job.vocal_gender,
      infill_start_s: Number(startS),
      infill_end_s: Number(endS),
    },
  });
  const sub = r.data.taskId;
  console.error(`replace submitted: ${sub}`);
  for (let i = 0; i < 80; i++) {
    const info = await call(
      "GET",
      `/api/v1/jobs/recordInfo?taskId=${encodeURIComponent(sub)}`,
    );
    const state = info?.data?.state ?? "";
    if (/success/i.test(state)) {
      writeFileSync(
        join(outDir(a1), `replace-take${takeN}.json`),
        JSON.stringify(info, null, 1),
      );
      const tracks = findTracks(info.data).filter(
        (t, k, all) => all.findIndex((u) => u.url === t.url) === k,
      );
      for (const [k, t] of tracks.entries()) {
        await download(
          t.url,
          join(outDir(a1), `take-${takeN}-fix-${k + 1}.mp3`),
        );
        console.log(
          `take-${takeN}-fix-${k + 1}.mp3  id=${t.id}  duration=${t.duration ?? "?"}s`,
        );
      }
      process.exit(0);
    }
    if (/fail|error/i.test(state)) {
      console.error(JSON.stringify(info.data).slice(0, 500));
      process.exit(2);
    }
    await sleep(10000);
  }
  process.exit(3);
} else if (cmd === "probe") {
  const credits = (await call("GET", "/api/v1/chat/credit")).data;
  if (credits >= GENERATE_COST) {
    console.error(
      `balance ${credits}: probe refused, it would create a paid job`,
    );
    process.exit(5);
  }
  const res = await fetch(`${BASE}/api/v1/jobs/createTask`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey()}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(buildJob(a1)),
  });
  console.log(res.status, (await res.text()).slice(0, 400));
} else if (cmd === "get") {
  console.log(JSON.stringify(await call("GET", a1), null, 1));
} else {
  console.error(
    "usage: credit | job <lang> | generate <lang> | wait <lang> [sec] | lyrics-ts <lang> <N> | get <path>",
  );
  process.exit(1);
}
