import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const bin = fileURLToPath(new URL("./musictool.mjs", import.meta.url));
const nodeBin = process.versions.bun ? "node" : process.execPath;

test("login accepts a key on stdin, stores it privately, and returns JSON", async () => {
  const home = await mkdtemp(join(tmpdir(), "musictool-test-"));
  try {
    const child = spawn(nodeBin, [bin, "login", "--json"], {
      env: { ...process.env, HOME: home, USERPROFILE: home, MUSICTOOL_API_KEY: "" },
    });
    let stdout = "";
    child.stdout.setEncoding("utf8").on("data", (chunk) => (stdout += chunk));
    child.stdin.end("test-key\n");
    assert.equal(await new Promise((resolve) => child.once("close", resolve)), 0);
    assert.deepEqual(JSON.parse(stdout), { configured: true });
    const config = join(home, ".musictool", "config.json");
    assert.deepEqual(JSON.parse(await readFile(config, "utf8")), { apiKey: "test-key" });
    const result = await invoke(
      ["credits", "--json"],
      (url, options) => {
        assert.equal(options.headers.Authorization, "Bearer test-key");
        return Response.json({ balance: 5 });
      },
      { HOME: home, USERPROFILE: home, MUSICTOOL_API_KEY: "" },
    );
    assert.deepEqual(result, { code: 0, stdout: '{"balance":5}\n', stderr: "" });
    if (process.platform !== "win32") assert.equal((await stat(config)).mode & 0o777, 0o600);
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});

async function invoke(args, mock, env = {}, cwd) {
  const setup = `import assert from "node:assert/strict"; globalThis.fetch = async (...args) => (${mock})(...args);`;
  const child = spawn(
    nodeBin,
    ["--import", "data:text/javascript," + encodeURIComponent(setup), bin, ...args],
    {
      cwd,
      env: { ...process.env, MUSICTOOL_API_KEY: "test-key", ...env },
    },
  );
  const chunks = { stdout: "", stderr: "" };
  for (const stream of ["stdout", "stderr"]) {
    child[stream].setEncoding("utf8").on("data", (chunk) => (chunks[stream] += chunk));
  }
  return { code: await new Promise((resolve) => child.once("close", resolve)), ...chunks };
}

test("credits sends bearer auth and returns the unwrapped JSON result", async () => {
  const mock = (url, options) => {
    assert.equal(url, "https://musictool.tools/api/v1/credits");
    assert.equal(options.headers.Authorization, "Bearer test-key");
    return Response.json({
      balance: 42,
      planBalance: 40,
      permanentBalance: 2,
      checkinBalance: 0,
      paidAccess: { paid: true, subscribed: true, planId: "pro" },
    });
  };
  const json = await invoke(["credits", "--json"], mock);
  assert.equal(json.code, 0, json.stderr);
  assert.deepEqual(JSON.parse(json.stdout), {
    balance: 42,
    planBalance: 40,
    permanentBalance: 2,
    checkinBalance: 0,
    paidAccess: { paid: true, subscribed: true, planId: "pro" },
  });
  const human = await invoke(["credits"], mock);
  assert.equal(human.code, 0, human.stderr);
  assert.match(human.stdout, /Available credits: 42/);
  assert.match(human.stdout, /Paid access: pro/);
});

test("HTTP and usage errors exit nonzero with structured stderr", async () => {
  const result = await invoke(["credits", "--json"], () =>
    Response.json({ error: "paid_access_required" }, { status: 403 }),
  );
  assert.equal(result.code, 1);
  assert.equal(result.stdout, "");
  assert.equal(JSON.parse(result.stderr).error, "paid_access_required");
  const invalid = await invoke(["credits", "--wait", "--json"], () => {
    throw new Error("Unexpected API request");
  });
  assert.equal(invalid.code, 1);
  assert.equal(JSON.parse(invalid.stderr).error, "usage");
});

test("song create submits request ID, polls song jobs, and downloads without bearer auth", async () => {
  const dir = await mkdtemp(join(tmpdir(), "musictool-test-"));
  try {
    const out = join(dir, "track.mp3");
    const result = await invoke(
      [
        "song",
        "create",
        "A jazz waltz",
        "--request-id",
        "b9880ab3-87a4-4cb4-b687-034fc05fabdc",
        "-o",
        out,
        "--json",
      ],
      async (url, options) => {
        if (url.endsWith("/api/v1/songs")) {
          assert.equal(options.method, "POST");
          assert.deepEqual(JSON.parse(options.body), {
            prompt: "A jazz waltz",
            requestId: "b9880ab3-87a4-4cb4-b687-034fc05fabdc",
          });
          return Response.json({ jobId: "generation-1", status: "submitting" }, { status: 202 });
        }
        if (url.endsWith("/song-jobs/generation-1")) {
          globalThis.polls = (globalThis.polls ?? 0) + 1;
          if (globalThis.polls === 1) {
            return Response.json({
              status: "complete",
              pendingSongIds: ["song-1"],
              landedSongIds: [],
            });
          }
          return Response.json({
            jobId: "generation-1",
            status: "complete",
            songIds: ["song-1", "placeholder"],
            pendingSongIds: [],
            landedSongIds: ["song-1"],
          });
        }
        if (url.endsWith("/songs/song-1/download")) {
          return Response.json({ url: "https://storage.example/track.mp3" });
        }
        assert.equal(url, "https://storage.example/track.mp3");
        assert.equal(new Headers(options.headers).has("Authorization"), false);
        return new Response("audio");
      },
    );
    assert.equal(result.code, 0, result.stderr);
    assert.deepEqual(JSON.parse(result.stdout).files, [out]);
    assert.equal(await readFile(out, "utf8"), "audio");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("stems uploads with the signed content type, registers the asset, and saves both tracks", async () => {
  const dir = await mkdtemp(join(tmpdir(), "musictool-test-"));
  try {
    const audio = join(dir, "voice.wav");
    // PCM mono 8 kHz, 8-bit, one second.
    const header = Buffer.from(
      "52494646641f000057415645666d74201000000001000100401f0000401f00000100080064617461401f0000",
      "hex",
    );
    await writeFile(audio, Buffer.concat([header, Buffer.alloc(8000, 128)]));
    const out = join(dir, "stems");
    const result = await invoke(
      ["stems", audio, "--workspace-id", "workspace", "--out", out, "--json"],
      async (url, options) => {
        if (url.endsWith("/assets/upload-url")) {
          assert.deepEqual(JSON.parse(options.body), {
            filename: "voice.wav",
            contentType: "audio/wav",
          });
          return Response.json({
            uploadUrl: "https://storage.example/upload",
            key: "uploads/user/audio",
            contentType: "audio/x-wav",
          });
        }
        if (url === "https://storage.example/upload") {
          assert.equal(options.method, "PUT");
          assert.deepEqual([...new Headers(options.headers)], [["content-type", "audio/x-wav"]]);
          assert.equal((await new Response(options.body).arrayBuffer()).byteLength, 8044);
          return new Response(null, { status: 200 });
        }
        if (url.endsWith("/api/v1/assets")) {
          assert.deepEqual(JSON.parse(options.body), {
            filename: "voice.wav",
            key: "uploads/user/audio",
            contentType: "audio/x-wav",
            durationMs: 1000,
            workspaceId: "workspace",
          });
          return Response.json({ id: "asset-1", songId: "backing-song-1" });
        }
        if (url.endsWith("/api/v1/stems")) {
          assert.equal(JSON.parse(options.body).assetId, "asset-1");
          return Response.json({ jobId: "stem-1", status: "queued" }, { status: 202 });
        }
        if (url.endsWith("/api/v1/stems/stem-1")) {
          return Response.json({
            jobId: "stem-1",
            status: "ready",
            tracks: [
              { kind: "vocals", url: "https://storage.example/track-1" },
              { kind: "instrumental", url: "https://storage.example/track-2" },
            ],
          });
        }
        assert.ok(url.startsWith("https://storage.example/"));
        assert.equal(new Headers(options.headers).has("Authorization"), false);
        return new Response(url.split("/").pop());
      },
    );
    assert.equal(result.code, 0, result.stderr);
    const { jobId, assetId, files } = JSON.parse(result.stdout);
    assert.equal(jobId, "stem-1");
    assert.equal(assetId, "asset-1");
    assert.deepEqual(files, [join(out, "vocals.mp3"), join(out, "instrumental.mp3")]);
    assert.equal(await readFile(files[0], "utf8"), "track-1");
    assert.equal(await readFile(files[1], "utf8"), "track-2");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("extend and cover send the public song fields", async () => {
  const extended = await invoke(
    ["extend", "song-1", "--continue-at", "12.5", "--title", "Encore", "--json"],
    (url, options) => {
      assert.equal(url, "https://musictool.tools/api/v1/songs/song-1/extend");
      const { requestId, ...body } = JSON.parse(options.body);
      assert.ok(requestId);
      assert.deepEqual(body, { continueAt: 12.5, title: "Encore" });
      return Response.json(
        { jobId: "extension-1", status: "generating", requestId },
        { status: 202 },
      );
    },
  );
  assert.equal(extended.code, 0, extended.stderr);

  const covered = await invoke(
    ["cover", "asset-2", "Studio version", "--model", "V6", "--instrumental", "--json"],
    (url, options) => {
      assert.equal(url, "https://musictool.tools/api/v1/songs/asset-2/cover");
      const { requestId, ...body } = JSON.parse(options.body);
      assert.deepEqual(body, { prompt: "Studio version", model: "V6", instrumental: true });
      return Response.json({ jobId: "cover-1", status: "generating", requestId }, { status: 202 });
    },
  );
  assert.equal(covered.code, 0, covered.stderr);
});

test("lyrics polls its own endpoint and surfaces the completed draft", async () => {
  const result = await invoke(
    ["lyrics", "A quiet city", "--language", "en", "--wait", "--json"],
    (url, options) => {
      if (url.endsWith("/api/v1/lyrics")) {
        const { requestId, ...body } = JSON.parse(options.body);
        assert.deepEqual(body, { theme: "A quiet city", language: "en" });
        return Response.json({ jobId: "lyrics-1", status: "active", requestId }, { status: 202 });
      }
      assert.ok(url.endsWith("/api/v1/lyrics/lyrics-1"));
      const run = { id: "lyrics-1", status: "complete" };
      return Response.json({ jobId: run.id, status: run.status, run });
    },
  );
  assert.equal(result.code, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).run.status, "complete");
});

for (const [kind, expectedFiles] of [
  ["stems", [join("stems-job-1", "vocals.mp3"), join("stems-job-1", "instrumental.mp3")]],
  ["vocal-cleanup", ["vocal-cleanup-job-1.wav"]],
]) {
  test(`${kind} --wait saves audio in a default local path`, async () => {
    const dir = await mkdtemp(join(tmpdir(), "musictool-test-"));
    try {
      const result = await invoke(
        [kind, "asset-1", "--wait", "--json"],
        (url, options) => {
          const endpoint = "/api/v1/" + process.argv[2];
          if (url.endsWith(endpoint)) {
            assert.equal(JSON.parse(options.body).assetId, "asset-1");
            return Response.json({ jobId: "job-1", status: "queued" }, { status: 202 });
          }
          if (url.endsWith(endpoint + "/job-1")) {
            return Response.json({
              jobId: "job-1",
              status: "ready",
              format: "wav",
              url: "https://storage.example/audio",
              outputs: [
                { id: "song-1", stem: "vocals" },
                { id: "song-2", stem: "instrumental" },
              ],
            });
          }
          if (/\/songs\/song-[12]\/download$/.test(url)) {
            return Response.json({ url: "https://storage.example/audio" });
          }
          assert.equal(url, "https://storage.example/audio");
          assert.equal(new Headers(options.headers).has("Authorization"), false);
          return new Response("audio");
        },
        {},
        dir,
      );
      assert.equal(result.code, 0, result.stderr);
      assert.deepEqual(JSON.parse(result.stdout).files, expectedFiles);
      for (const file of expectedFiles) {
        assert.equal(await readFile(join(dir, file), "utf8"), "audio");
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
}

test("job resumes cleanup downloads and reports failed jobs", async () => {
  const dir = await mkdtemp(join(tmpdir(), "musictool-test-"));
  try {
    const result = await invoke(
      ["job", "vocal-cleanup", "cleanup-1", "--out", dir, "--json"],
      (url, options) => {
        if (url.endsWith("/api/v1/vocal-cleanup/cleanup-1")) {
          return Response.json({
            jobId: "cleanup-1",
            status: "ready",
            format: "wav",
            url: "https://storage.example/clean.wav",
          });
        }
        assert.equal(url, "https://storage.example/clean.wav");
        assert.equal(new Headers(options.headers).has("Authorization"), false);
        return new Response("clean audio");
      },
    );
    assert.equal(result.code, 0, result.stderr);
    const file = join(dir, "cleanup-1.wav");
    assert.deepEqual(JSON.parse(result.stdout).files, [file]);
    assert.equal(await readFile(file, "utf8"), "clean audio");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }

  const failed = await invoke(["job", "stems", "stem-2", "--wait", "--json"], (url) => {
    assert.ok(url.endsWith("/api/v1/stems/stem-2"));
    return Response.json({ jobId: "stem-2", status: "failed", outputs: [] });
  });
  assert.equal(failed.code, 1);
  assert.equal(JSON.parse(failed.stderr).error, "job_failed");
  assert.equal(JSON.parse(failed.stderr).jobId, "stem-2");
});

test("login --browser serves a local auth page, validates the key, and stores it privately", async () => {
  const home = await mkdtemp(join(tmpdir(), "musictool-test-"));
  try {
    const setup = `globalThis.fetch = async (url, options) => {
      if (url === "https://musictool.tools/api/v1/credits" && options.headers.Authorization === "Bearer mt_live_browser") {
        return Response.json({ balance: 120 });
      }
      return Response.json({ error: "unauthorized", message: "Invalid key" }, { status: 401 });
    };`;
    const child = spawn(
      nodeBin,
      [
        "--import",
        "data:text/javascript," + encodeURIComponent(setup),
        bin,
        "login",
        "--browser",
        "--json",
      ],
      {
        env: {
          ...process.env,
          HOME: home,
          USERPROFILE: home,
          MUSICTOOL_API_KEY: "",
          MUSICTOOL_NO_BROWSER: "1",
        },
      },
    );
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8").on("data", (chunk) => (stdout += chunk));
    const url = await new Promise((resolve, reject) => {
      child.stderr.setEncoding("utf8").on("data", (chunk) => {
        stderr += chunk;
        const match = stderr.match(/http:\/\/127\.0\.0\.1:\d+\/\?state=[a-f0-9-]+/i);
        if (match) resolve(match[0]);
      });
      child.once("close", (code) => reject(new Error(`Exited early (${code}): ${stderr}`)));
    });
    const parsed = new URL(url);
    const state = parsed.searchParams.get("state");
    const page = await fetch(url);
    assert.equal(page.status, 200);
    assert.match(await page.text(), /Connect your API key/);

    const badState = await fetch(`${parsed.origin}/save`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ state: "wrong", apiKey: "mt_live_browser" }),
    });
    assert.equal(badState.status, 403);

    const badKey = await fetch(`${parsed.origin}/save`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ state, apiKey: "mt_live_bad" }),
    });
    assert.equal(badKey.status, 400);

    const saved = await fetch(`${parsed.origin}/save`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ state, apiKey: "mt_live_browser" }),
    });
    assert.equal(saved.status, 200);
    assert.deepEqual(await saved.json(), { ok: true, balance: 120 });

    assert.equal(await new Promise((resolve) => child.once("close", resolve)), 0);
    assert.deepEqual(JSON.parse(stdout), { configured: true });
    const config = join(home, ".musictool", "config.json");
    assert.deepEqual(JSON.parse(await readFile(config, "utf8")), { apiKey: "mt_live_browser" });
    if (process.platform !== "win32") assert.equal((await stat(config)).mode & 0o777, 0o600);
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});
