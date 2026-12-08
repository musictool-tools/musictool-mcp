#!/usr/bin/env node
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createWriteStream, openAsBlob } from "node:fs";
import { mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { homedir } from "node:os";
import { basename, dirname, extname, join } from "node:path";
import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { setTimeout as sleep } from "node:timers/promises";
import { parseArgs } from "node:util";
import { parseFile } from "music-metadata";

const configPath = () => join(homedir(), ".musictool", "config.json");

async function saveApiKey(apiKey) {
  await mkdir(join(homedir(), ".musictool"), { recursive: true, mode: 0o700 });
  const temporary = configPath() + "." + randomUUID();
  try {
    await writeFile(temporary, JSON.stringify({ apiKey }) + "\n", { mode: 0o600, flag: "wx" });
    await rename(temporary, configPath());
  } finally {
    await rm(temporary, { force: true });
  }
}

function openExternal(url) {
  if (process.env.MUSICTOOL_NO_BROWSER === "1") return;
  const [cmd, args] =
    process.platform === "darwin"
      ? ["open", [url]]
      : process.platform === "win32"
        ? ["cmd", ["/c", "start", "", url]]
        : ["xdg-open", [url]];
  try {
    const child = spawn(cmd, args, { detached: true, stdio: "ignore" });
    child.on("error", () => {});
    child.unref();
  } catch {
    // Ignore browser launch failures; the URL is printed on stderr.
  }
}

function renderLoginPage(state) {
  return `<!doctype html>
<html lang="en" class="dark">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>Connect MUSICTOOL</title>
<style>
  :root{--bg:#0a0a0a;--card:#111111;--raised:#171717;--border:#262626;--fg:#ededed;--dim:#b2b2b2;--muted:#949494;--primary:#00ff88;--primary-fg:#0a0a0a;--err:#ff5c5c}
  *{box-sizing:border-box}
  body{margin:0;min-height:100svh;display:grid;place-items:center;padding:24px;background:radial-gradient(640px 320px at 50% 0%,rgba(0,255,136,.12),transparent 70%),radial-gradient(rgba(237,237,237,.08) 1px,transparent 1px) 0 0/22px 22px,var(--bg);color:var(--fg);font:14px/1.5 ui-sans-serif,system-ui,-apple-system,Segoe UI,Roboto,sans-serif;-webkit-font-smoothing:antialiased}
  .card{width:100%;max-width:440px;background:rgba(17,17,17,.94);border:1px solid var(--border);border-radius:18px;padding:28px;box-shadow:0 24px 60px rgba(0,0,0,.65),inset 0 1px 0 rgba(255,255,255,.04);backdrop-filter:blur(12px)}
  .badge{display:inline-flex;align-items:center;gap:7px;padding:4px 10px;border-radius:999px;border:1px solid rgba(0,255,136,.28);background:rgba(0,255,136,.08);color:var(--primary);font:600 11px/1 ui-monospace,SFMono-Regular,Menlo,monospace;letter-spacing:.04em;text-transform:uppercase}
  .dot{width:6px;height:6px;border-radius:999px;background:var(--primary);box-shadow:0 0 10px var(--primary)}
  h1{margin:14px 0 6px;font-size:22px;font-weight:700;letter-spacing:-.025em}
  p.sub{margin:0 0 22px;color:var(--dim);font-size:13px}
  .step{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:12px 14px;border:1px solid var(--border);border-radius:12px;background:var(--raised);margin-bottom:18px}
  .step-text{font-size:13px;color:var(--dim)}
  .step-text strong{color:var(--fg);font-weight:600;display:block;margin-bottom:2px}
  a.link-btn{flex-shrink:0;display:inline-flex;align-items:center;gap:6px;padding:8px 12px;border-radius:10px;border:1px solid var(--border);background:var(--card);color:var(--fg);text-decoration:none;font-size:12px;font-weight:600;transition:border-color .15s,background-color .15s}
  a.link-btn:hover{border-color:rgba(0,255,136,.45);background:#1b1b1b}
  label{display:block;font-size:12px;font-weight:600;color:var(--dim);margin-bottom:7px}
  .field{position:relative;display:flex;align-items:center}
  input{width:100%;height:42px;padding:0 64px 0 13px;border-radius:11px;border:1px solid var(--border);background:#0c0c0c;color:var(--fg);font:13px/1 ui-monospace,SFMono-Regular,Menlo,monospace;outline:none;transition:border-color .15s,box-shadow .15s}
  input:focus{border-color:var(--primary);box-shadow:0 0 0 3px rgba(0,255,136,.15)}
  .toggle{position:absolute;right:8px;height:28px;padding:0 9px;border:1px solid transparent;border-radius:7px;background:transparent;color:var(--muted);font-size:11px;font-weight:600;cursor:pointer}
  .toggle:hover{color:var(--fg);background:var(--raised)}
  button.primary{margin-top:14px;width:100%;height:42px;border:0;border-radius:11px;background:var(--primary);color:var(--primary-fg);font-size:13px;font-weight:700;cursor:pointer;transition:filter .15s,transform .15s}
  button.primary:hover:not(:disabled){filter:brightness(1.06)}
  button.primary:active:not(:disabled){transform:scale(.98)}
  button.primary:disabled{opacity:.55;cursor:not-allowed}
  .msg{margin-top:12px;min-height:18px;font-size:12px;color:var(--err)}
  .foot{margin-top:18px;padding-top:14px;border-top:1px solid var(--border);color:var(--muted);font-size:11.5px}
  .ok{display:none;text-align:center;padding:10px 0 4px}
  .ok-icon{width:46px;height:46px;margin:0 auto 14px;border-radius:999px;background:rgba(0,255,136,.12);border:1px solid rgba(0,255,136,.35);display:grid;place-items:center;color:var(--primary);font-size:22px}
  .ok h2{margin:0 0 6px;font-size:19px}
  .ok p{margin:0;color:var(--dim);font-size:13px}
</style>
</head>
<body>
  <main class="card">
    <div id="form-view">
      <span class="badge"><span class="dot"></span>MUSICTOOL Local Auth</span>
      <h1>Connect your API key</h1>
      <p class="sub">Saved locally to <code>~/.musictool/config.json</code> (0600). Never sent to chat or project files.</p>
      <div class="step">
        <div class="step-text"><strong>Need an API key?</strong>Create or copy one from your MUSICTOOL dashboard.</div>
        <a class="link-btn" href="https://musictool.tools/mcp" target="_blank" rel="noopener noreferrer">Open /mcp ↗</a>
      </div>
      <form id="f" autocomplete="off">
        <label for="k">MUSICTOOL API Key</label>
        <div class="field">
          <input id="k" type="password" placeholder="mt_live_..." spellcheck="false" autocomplete="off" required autofocus />
          <button type="button" class="toggle" id="t">Show</button>
        </div>
        <button type="submit" class="primary" id="b">Verify &amp; Save Key</button>
        <div class="msg" id="m" role="alert"></div>
      </form>
      <div class="foot">Running locally on 127.0.0.1 · Closes automatically once verified.</div>
    </div>
    <div id="ok-view" class="ok">
      <div class="ok-icon">✓</div>
      <h2>Connected to MUSICTOOL</h2>
      <p id="ok-meta">Your API key is verified and saved locally. You can close this tab.</p>
    </div>
  </main>
<script>
const STATE=${JSON.stringify(state)};
const f=document.getElementById("f"),k=document.getElementById("k"),b=document.getElementById("b"),m=document.getElementById("m"),t=document.getElementById("t");
t.onclick=()=>{const p=k.type==="password";k.type=p?"text":"password";t.textContent=p?"Hide":"Show";};
f.onsubmit=async(e)=>{
  e.preventDefault();m.textContent="";const apiKey=k.value.trim();
  if(!apiKey||/\\s/.test(apiKey)){m.textContent="Enter a valid API key with no spaces.";return;}
  b.disabled=true;b.textContent="Verifying…";
  try{
    const r=await fetch("/save",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({state:STATE,apiKey})});
    const d=await r.json().catch(()=>({}));
    if(!r.ok){m.textContent=d.error||"Verification failed.";b.disabled=false;b.textContent="Verify & Save Key";return;}
    document.getElementById("form-view").style.display="none";
    if(typeof d.balance==="number"){document.getElementById("ok-meta").textContent="Verified ("+d.balance+" credits available). You can close this tab.";}
    document.getElementById("ok-view").style.display="block";
  }catch{m.textContent="Could not reach the local CLI server.";b.disabled=false;b.textContent="Verify & Save Key";}
};
</script>
</body>
</html>`;
}

async function loginWithBrowser() {
  const state = randomUUID();
  const headers = {
    "Cache-Control": "no-store",
    "Content-Security-Policy":
      "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'",
    "X-Frame-Options": "DENY",
  };
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (err, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      server.close();
      if (err) reject(err);
      else resolve(value);
    };
    const server = createServer(async (req, res) => {
      try {
        const reqUrl = new URL(req.url ?? "/", "http://127.0.0.1");
        if (req.method === "GET" && reqUrl.pathname === "/") {
          if (reqUrl.searchParams.get("state") !== state) {
            res.writeHead(403, { ...headers, "Content-Type": "text/plain; charset=utf-8" });
            res.end("Invalid authorization session.");
            return;
          }
          res.writeHead(200, { ...headers, "Content-Type": "text/html; charset=utf-8" });
          res.end(renderLoginPage(state));
          return;
        }
        if (req.method === "POST" && reqUrl.pathname === "/save") {
          let raw = "";
          for await (const chunk of req) {
            raw += chunk;
            if (raw.length > 8192) {
              res.writeHead(413, { ...headers, "Content-Type": "application/json" });
              res.end(JSON.stringify({ error: "Payload too large." }));
              return;
            }
          }
          const body = JSON.parse(raw || "{}");
          if (body?.state !== state) {
            res.writeHead(403, { ...headers, "Content-Type": "application/json" });
            res.end(JSON.stringify({ error: "Invalid session state." }));
            return;
          }
          const apiKey = typeof body.apiKey === "string" ? body.apiKey.trim() : "";
          if (!apiKey || /\s/.test(apiKey)) {
            res.writeHead(400, { ...headers, "Content-Type": "application/json" });
            res.end(
              JSON.stringify({ error: "Enter a valid API key from https://musictool.tools/mcp." }),
            );
            return;
          }
          let credits;
          try {
            credits = await client(apiKey)("/credits");
          } catch (error) {
            res.writeHead(400, { ...headers, "Content-Type": "application/json" });
            res.end(JSON.stringify({ error: error.message || "API key verification failed." }));
            return;
          }
          await saveApiKey(apiKey);
          res.writeHead(200, { ...headers, "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true, balance: credits?.balance }));
          setTimeout(() => finish(null, { configured: true }), 50);
          return;
        }
        res.writeHead(404, { ...headers, "Content-Type": "text/plain; charset=utf-8" });
        res.end("Not found");
      } catch {
        res.writeHead(400, { ...headers, "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "Invalid request." }));
      }
    });
    const timer = setTimeout(() => {
      finish(new CliError("timeout", "Browser login timed out after 5 minutes."));
    }, 300_000);
    server.on("error", (err) => finish(err));
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const url = `http://127.0.0.1:${address.port}/?state=${state}`;
      process.stderr.write(`Open ${url} to save your MUSICTOOL API key.\n`);
      openExternal(url);
    });
  });
}

async function login(options = {}) {
  if (options.browser) return loginWithBrowser();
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
  await saveApiKey(apiKey);
  return { configured: true };
}

const API = "https://musictool.tools/api/v1";
const setup =
  "Configure an API key from https://musictool.tools/mcp with musictool login or MUSICTOOL_API_KEY.";
const help = `Usage: musictool <command> [options]

  login [--browser]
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
  login: [0, 0, ["browser"]],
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
    options[name] = ["wait", "instrumental", "browser"].includes(name)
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
      ? await login(values)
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
