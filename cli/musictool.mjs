#!/usr/bin/env node
import { randomUUID } from "node:crypto";
import { createWriteStream, openAsBlob } from "node:fs";
import { mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, extname, join } from "node:path";
import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { setTimeout as sleep } from "node:timers/promises";
import { parseArgs } from "node:util";
import { parseFile } from "music-metadata";

const configPath = () => join(homedir(), ".musictool", "config.json");

async function login() {
  let apiKey = process.env.MUSICTOOL_API_KEY?.trim();
  if (!apiKey) {
    if (process.stdin.isTTY) process.stderr.write("MUSICTOOL API key (input hidden): ");
    const input = createInterface({
      input: process.stdin,
      terminal: Boolean(process.stdin.isTTY),
      output: new Writable({
        write(_chunk, _encoding, done) {
          done();
        },
      }),
    });
    try {
      for await (const line of input) {
        apiKey = line.trim();
        break;
      }
    } finally {
      input.close();
      if (process.stdin.isTTY) process.stderr.write("\n");
    }
  }
  if (!apiKey || /\s/.test(apiKey))
    throw new Error("Enter a valid API key from https://musictool.tools/mcp.");
  await mkdir(join(homedir(), ".musictool"), { recursive: true, mode: 0o700 });
  const temporary = configPath() + "." + randomUUID();
  try {
    await writeFile(temporary, JSON.stringify({ apiKey }) + "\n", { mode: 0o600, flag: "wx" });
    await rename(temporary, configPath());
  } finally {
    await rm(temporary, { force: true });
  }
  return { configured: true };
}

const API = "https://musictool.tools/api/v1";
const setup =
  "Configure an API key from https://musictool.tools/mcp with musictool login or MUSICTOOL_API_KEY.";
const help = `Usage: musictool <command> [options]

  login
  credits
  generate <prompt> [--model MODEL] [--instrumental]
  extend <song-id> [--continue-at SECONDS] [--lyrics TEXT] [--style TEXT] [--title TEXT]
  cover <audio-file-or-id> <prompt> [--model MODEL] [--instrumental]
  lyrics <theme> [--language LANGUAGE]
  stems <audio-file-or-asset-id>
  vocal-cleanup <audio-file-or-asset-id> [--model MODEL] [--format FORMAT]
  songs [<song-id>] [--page N] [--page-size N] [--q QUERY] [--workspace-id ID]
  job <song|lyrics|stems|vocal-cleanup> <job-id> [--wait] [-o PATH]
  download <song-id> [-o PATH]

  song create, song extend, and song cover are aliases.
  Submissions accept --workspace-id ID, --request-id UUID and --wait.
  Audio jobs accept -o, --out PATH (implies --wait).
  stems and vocal-cleanup submissions with --wait save audio in the current directory by default.
  Use a directory for stems or for multiple generated songs.
  Use --json for machine-readable output or --help for usage.`;

class CliError extends Error {
  constructor(code, message, status) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

async function configuredKey() {
  const environmentKey = process.env.MUSICTOOL_API_KEY?.trim();
  if (environmentKey) return environmentKey;
  try {
    const { apiKey } = JSON.parse(await readFile(configPath(), "utf8"));
    if (typeof apiKey === "string" && apiKey.trim()) return apiKey.trim();
  } catch (error) {
    if (error.code !== "ENOENT")
      throw new CliError("invalid_config", "Could not read ~/.musictool/config.json.");
  }
  throw new CliError("missing_api_key", setup);
}

function client(apiKey) {
  return async (path, body, signal) => {
    const headers = { Authorization: "Bearer " + apiKey, Accept: "application/json" };
    if (body) headers["Content-Type"] = "application/json";
    const response = await fetch(API + path, {
      headers,
      method: body ? "POST" : "GET",
      body: body && JSON.stringify(body),
      redirect: "error",
      signal: signal ?? AbortSignal.timeout(30_000),
    }).catch(() => {
      throw new CliError("network_error", "Could not reach the MUSICTOOL API.");
    });
    const data = await response.json().catch(() => undefined);
    if (!response.ok) {
      const code = typeof data?.error === "string" ? data.error : "http_error";
      const message =
        data?.message ??
        (response.status === 401 ? setup : `API request failed (${response.status}).`);
      const error = new CliError(code, message, response.status);
      error.retryAfter = Number(response.headers.get("Retry-After"));
      throw error;
    }
    if (data === undefined)
      throw new CliError("invalid_response", "The API returned invalid JSON.");
    return data;
  };
}

const commands = {
  login: [0, 0, []],
  credits: [0, 0, []],
  generate: [1, 1, ["model", "instrumental"]],
  extend: [1, 1, ["continue-at", "lyrics", "style", "title"]],
  cover: [2, 2, ["model", "instrumental"]],
  lyrics: [1, 1, ["language"]],
  stems: [1, 1, []],
  "vocal-cleanup": [1, 1, ["model", "format"]],
  songs: [0, 1, ["page", "page-size", "q", "workspace-id"]],
  job: [2, 2, ["wait", "out"]],
  download: [1, 1, ["out"]],
};
const submissionKinds = new Map([
  ["generate", "song"],
  ["extend", "song"],
  ["cover", "song"],
  ["lyrics", "lyrics"],
  ["stems", "stems"],
  ["vocal-cleanup", "vocal-cleanup"],
]);

function parse(args) {
  const global = { json: { type: "boolean" }, help: { type: "boolean", short: "h" } };
  let { values, tokens } = parseArgs({ args, options: global, strict: false, tokens: true });
  if (values.help || !args.length) return { command: "help", values };
  // Global options may precede the command.
  const first = tokens.find((token) => token.kind === "positional");
  let command = first?.value;
  if (first) args.splice(first.index, 1);
  if (command === "song") {
    const alias = args.splice(first.index, 1)[0];
    command =
      alias === "create" ? "generate" : ["extend", "cover"].includes(alias) ? alias : undefined;
  }
  if (!Object.hasOwn(commands, command))
    throw new CliError("usage", "Unknown command. Run musictool --help.");
  const [min, max, flags] = commands[command];
  const kind = submissionKinds.get(command);
  const names = kind
    ? [...flags, "workspace-id", "request-id", "wait", ...(kind === "lyrics" ? [] : ["out"])]
    : flags;
  const options = { ...global };
  for (const name of names) {
    options[name] = ["wait", "instrumental"].includes(name)
      ? { type: "boolean" }
      : { type: "string" };
  }
  if (options.out) options.out.short = "o";
  let positionals;
  try {
    ({ positionals, values } = parseArgs({ args, options, allowPositionals: true }));
  } catch (error) {
    throw new CliError("usage", error.message);
  }
  if (
    positionals.length < min ||
    positionals.length > max ||
    positionals.some((value) => !value.trim()) ||
    values.out === ""
  ) {
    throw new CliError("usage", `Invalid arguments for ${command}. Run musictool --help.`);
  }
  return { command, values, positionals };
}

async function main() {
  const { command, values, positionals } = parse(process.argv.slice(2));
  if (command === "help") return console.log(help);
  const result =
    command === "login"
      ? await login()
      : await run(command, values, positionals, client(await configuredKey()));
  if (values.json) console.log(JSON.stringify(result));
  else if (command === "login") console.log("API key saved.");
  else if (command === "credits") {
    console.log(
      `Available credits: ${result.balance} (plan: ${result.planBalance}, check-in: ${result.checkinBalance}, permanent: ${result.permanentBalance})`,
    );
    const access = result.paidAccess;
    if (access) {
      const status = access.subscribed
        ? (access.planId ?? "active subscription")
        : access.paid
          ? "credit pack"
          : "inactive";
      console.log(`Paid access: ${status}`);
    }
  } else if (command === "download") console.log(`Saved ${result.file}`);
  else console.log(JSON.stringify(result, null, 2));
}

const jobPaths = new Map([
  ["song", "/song-jobs"],
  ["lyrics", "/lyrics"],
  ["stems", "/stems"],
  ["vocal-cleanup", "/vocal-cleanup"],
]);
const activeStatuses = new Set([
  "submitting",
  "generating",
  "active",
  "queued",
  "running",
  "storing",
]);
const successfulStatuses = new Set(["complete", "partially_complete", "ready"]);
const terminalStatuses = new Set(["failed", "dismissed", "canceled"]);

function resourceId(id) {
  if (id === "." || id === "..") throw new CliError("usage", "Invalid resource ID.");
  return encodeURIComponent(id);
}

async function fileStat(path) {
  return stat(path).catch((error) => {
    if (error.code !== "ENOENT") throw error;
  });
}

async function mediaRequest(url, options, action) {
  const response = await fetch(url, { ...options, signal: AbortSignal.timeout(120_000) }).catch(
    () => {
      throw new CliError(`${action}_failed`, `Audio ${action} could not reach storage.`);
    },
  );
  if (!response.ok) {
    throw new CliError(
      `${action}_failed`,
      `Audio ${action} failed (${response.status}).`,
      response.status,
    );
  }
  return response;
}

const audioTypes = new Map([
  [".mp3", "audio/mpeg"],
  [".wav", "audio/wav"],
  [".flac", "audio/flac"],
  [".aiff", "audio/aiff"],
  [".aif", "audio/aiff"],
  [".m4a", "audio/mp4"],
  [".aac", "audio/aac"],
  [".ogg", "audio/ogg"],
  [".webm", "audio/webm"],
]);

async function assetId(request, source, workspaceId) {
  const local = await fileStat(source);
  if (!local) {
    if (/[/\\]/.test(source) || audioTypes.has(extname(source).toLowerCase())) {
      throw new CliError("file_not_found", `Audio file not found: ${source}`);
    }
    return source;
  }
  const filename = basename(source);
  const contentType = audioTypes.get(extname(filename).toLowerCase());
  if (!contentType || !local.isFile() || local.size <= 0 || local.size > 50 * 1024 * 1024) {
    throw new CliError("invalid_audio", "Choose a supported audio file up to 50 MiB.");
  }
  const durationMs = await parseFile(source, { duration: true, skipCovers: true })
    .then(({ format }) => Math.ceil(format.duration * 1_000))
    .catch(() => NaN);
  if (!Number.isFinite(durationMs) || durationMs <= 0 || durationMs > 480_000) {
    throw new CliError("invalid_audio", "Choose readable audio up to 8 minutes long.");
  }
  const upload = await request("/assets/upload-url", { filename, contentType });
  await mediaRequest(
    upload.uploadUrl,
    {
      method: "PUT",
      headers: { "Content-Type": upload.contentType },
      body: await openAsBlob(source),
      redirect: "error",
    },
    "upload",
  );
  const asset = await request("/assets", {
    filename,
    contentType: upload.contentType,
    key: upload.key,
    durationMs,
    workspaceId,
  });
  return asset.id;
}

async function download(url, path) {
  const response = await mediaRequest(url, {}, "download");
  await mkdir(dirname(path), { recursive: true });
  const temporary = join(dirname(path), ".musictool-" + randomUUID());
  try {
    await pipeline(response.body, createWriteStream(temporary, { flags: "wx" }));
    await rename(temporary, path);
  } finally {
    await rm(temporary, { force: true });
  }
  return path;
}

const songDownload = (request, id) => request(`/songs/${resourceId(id)}/download`);
const safeFilename = (id) => id.replace(/[^a-zA-Z0-9_-]/g, "_");

async function outputPath(out, filename, directory = false) {
  return directory || (await fileStat(out))?.isDirectory() ? join(out, filename) : out;
}

async function saveJob(request, kind, job, out) {
  if (kind === "vocal-cleanup") {
    if (!job.url)
      throw new CliError("download_unavailable", "The cleanup job has no downloadable audio.");
    const format = ["mp3", "wav", "flac"].includes(job.format) ? job.format : "mp3";
    const filename = `${safeFilename(job.jobId)}.${format}`;
    const path = out ? await outputPath(out, filename) : `vocal-cleanup-${filename}`;
    return [await download(job.url, path)];
  }
  out ??= `stems-${safeFilename(job.jobId)}`;
  // Older separation jobs stored each track as a song.
  const tracks =
    kind === "stems"
      ? job.tracks
        ? job.tracks
            .filter(({ url }) => url)
            .map(({ kind, url }) => ({ url, filename: `${safeFilename(kind)}.mp3` }))
        : job.outputs.map(({ id, stem }) => ({ id, filename: `${safeFilename(stem)}.mp3` }))
      : job.landedSongIds.map((id) => ({ id, filename: `${safeFilename(id)}.mp3` }));
  if (!tracks.length)
    throw new CliError("download_unavailable", "The job has no downloadable tracks.");
  const files = [];
  for (const track of tracks) {
    const path = await outputPath(out, track.filename, kind === "stems" || tracks.length > 1);
    const url = track.url ?? (await songDownload(request, track.id)).url;
    files.push(await download(url, path));
  }
  return files;
}

async function finishJob(request, kind, id, values, submission) {
  const path = jobPaths.get(kind) + "/" + resourceId(id);
  if (!values.wait && !values.out) return submission ?? request(path);

  const requestId = submission?.requestId;
  const assetId = submission?.assetId;
  try {
    const timeout = AbortSignal.timeout(15 * 60_000);
    for (;;) {
      let job;
      try {
        job = await request(
          path,
          undefined,
          AbortSignal.any([timeout, AbortSignal.timeout(30_000)]),
        );
      } catch (error) {
        if (error.status !== 429 || error.code !== "rate_limited") throw error;
        const delay =
          Number.isFinite(error.retryAfter) && error.retryAfter > 0 ? error.retryAfter : 60;
        await sleep(delay * 1000, undefined, { signal: timeout });
        continue;
      }
      if (successfulStatuses.has(job.status)) {
        if (kind === "song" && values.out) {
          if (job.pendingSongIds ? job.pendingSongIds.length : !job.landedSongIds?.length) {
            await sleep(2_000, undefined, { signal: timeout });
            continue;
          }
        }
        const saveByDefault = submission && (kind === "stems" || kind === "vocal-cleanup");
        const files =
          values.out || saveByDefault ? await saveJob(request, kind, job, values.out) : undefined;
        return { ...job, requestId, assetId, files };
      }
      if (terminalStatuses.has(job.status)) {
        throw new CliError(
          "job_failed",
          job.errorMessage || `Job ended with status ${job.status}.`,
        );
      }
      if (!activeStatuses.has(job.status)) {
        throw new CliError("invalid_response", "The API returned an unknown job status.");
      }
      await sleep(2_000, undefined, { signal: timeout });
    }
  } catch (error) {
    error.details = { jobId: id, jobKind: kind, requestId, assetId };
    error.message += ` (job ${kind} ${id})`;
    throw error;
  }
}

async function run(command, values, positionals, request) {
  const [first, second] = positionals;
  if (command === "credits") return request("/credits");
  if (command === "songs") {
    const query = new URLSearchParams();
    for (const [flag, key] of [
      ["page", "page"],
      ["page-size", "pageSize"],
      ["q", "q"],
      ["workspace-id", "workspaceId"],
    ]) {
      if (values[flag] !== undefined) query.set(key, values[flag]);
    }
    if (first && query.size)
      throw new CliError("usage", "Song listing filters require songs without an ID.");
    return request(
      first ? "/songs/" + resourceId(first) : "/songs" + (query.size ? "?" + query : ""),
    );
  }
  if (command === "download") {
    const { url } = await songDownload(request, first);
    const filename = safeFilename(first) + ".mp3";
    const file = await download(
      url,
      values.out ? await outputPath(values.out, filename) : filename,
    );
    return { songId: first, file };
  }
  if (command === "job") {
    if (!jobPaths.has(first) || (first === "lyrics" && values.out)) {
      throw new CliError(
        "usage",
        "Use job <song|lyrics|stems|vocal-cleanup> <job-id>. Only audio jobs support --out.",
      );
    }
    return finishJob(request, first, second, values);
  }

  const requestId = values["request-id"] ?? randomUUID();
  const workspaceId = values["workspace-id"];
  const body = { requestId, workspaceId };
  let endpoint = "/" + command;
  let sourceAssetId;
  switch (command) {
    case "generate":
    case "cover": {
      const cover = command === "cover";
      if (cover) sourceAssetId = await assetId(request, first, workspaceId);
      endpoint = cover ? `/songs/${resourceId(sourceAssetId)}/cover` : "/songs";
      Object.assign(body, {
        prompt: cover ? second : first,
        model: values.model,
        instrumental: values.instrumental,
      });
      break;
    }
    case "extend": {
      const continueAt =
        values["continue-at"] === undefined ? undefined : Number(values["continue-at"]);
      if (continueAt !== undefined && (!Number.isFinite(continueAt) || continueAt <= 0)) {
        throw new CliError("usage", "--continue-at must be a positive number of seconds.");
      }
      endpoint = `/songs/${resourceId(first)}/extend`;
      Object.assign(body, {
        continueAt,
        lyrics: values.lyrics,
        style: values.style,
        title: values.title,
      });
      break;
    }
    case "lyrics":
      Object.assign(body, { theme: first, language: values.language });
      break;
    case "stems":
    case "vocal-cleanup":
      sourceAssetId = await assetId(request, first, workspaceId);
      Object.assign(body, {
        assetId: sourceAssetId,
        model: values.model,
        format: values.format,
      });
      break;
  }
  const job = await request(endpoint, body).catch((error) => {
    error.details = { requestId, assetId: sourceAssetId };
    throw error;
  });
  return finishJob(request, submissionKinds.get(command), job.jobId, values, {
    ...job,
    requestId,
    assetId: sourceAssetId,
  });
}

try {
  await main();
} catch (error) {
  const message = error.message;
  const output = {
    error: error.code ?? "cli_error",
    message,
    status: error.status,
    ...error.details,
  };
  console.error(process.argv.slice(2).includes("--json") ? JSON.stringify(output) : message);
  process.exitCode = 1;
}
