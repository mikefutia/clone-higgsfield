// The studio's server. Plain Node, nothing to install. Start it with: node server.mjs
import { createServer } from "node:http";
import { createReadStream, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { readFile, rm, stat, writeFile } from "node:fs/promises";
import { dirname, extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import * as fal from "./fal.mjs";
import { estimate, findModel, readRequest } from "./public/models.mjs";

const root = dirname(fileURLToPath(import.meta.url));
const library = process.env.STUDIO_LIBRARY || join(root, "library");
const envFile = process.env.STUDIO_ENV || join(root, ".env");
const pollEvery = Number(process.env.STUDIO_POLL_MS || 2500);
const jobsFile = join(library, "jobs.json");
mkdirSync(library, { recursive: true });

// ---------- Your key ----------
function readKey() {
  const saved = existsSync(envFile) ? readFileSync(envFile, "utf8").match(/^\s*FAL_KEY\s*=\s*["']?([^"'\s]+)/m)?.[1] : "";
  return saved || process.env.FAL_KEY || "";
}
let key = readKey();

// ---------- Your library: one JSON file plus the pictures and videos ----------
let jobs = existsSync(jobsFile) ? JSON.parse(readFileSync(jobsFile, "utf8")) : [];
function saveJobs() {
  // Write a second file, then swap it in, so a crash can't leave half a library behind.
  writeFileSync(jobsFile + ".tmp", JSON.stringify(jobs, null, 2));
  renameSync(jobsFile + ".tmp", jobsFile);
}
function update(job, changes) {
  Object.assign(job, changes);
  if (jobs.includes(job)) saveJobs();
}

// ---------- Making things ----------
const ACTIVE = new Set(["sending", "waiting", "making", "saving"]);
const TYPES = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".mp4": "video/mp4" };
const FILE = /^[a-z0-9-]+\.(png|jpg|jpeg|webp|mp4)$/;
const PICTURE = /^[a-z0-9-]+\.(png|jpg|jpeg|webp)$/;

async function start(job) {
  const model = findModel(job.model);
  let images;
  try {
    images = await Promise.all(job.images.map(async (name) =>
      fal.upload(key, await readFile(join(library, name)), TYPES[extname(name)], name)));
  } catch (error) {
    return update(job, { state: "failed", error: `Your picture couldn't be sent to fal, so nothing was charged. ${error.message}` });
  }
  const endpoint = images.length ? model.withImages : model.endpoint;
  let sent;
  try {
    sent = await fal.submit(key, endpoint, model.input({ ...job, images }));
  } catch (error) {
    // A 4xx answer means fal turned it down. Anything else may still have started, so never resend.
    const refused = error.status >= 400 && error.status < 500;
    return update(job, refused
      ? { state: "failed", error: error.message }
      : { state: "unknown", error: "The connection dropped while sending this. fal may have started it. Check fal.ai/dashboard before trying again." });
  }
  update(job, { state: "waiting", statusUrl: sent.status_url, responseUrl: sent.response_url });
  watch(job);
}

const watching = new Set();
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

async function watch(job) {
  if (watching.has(job.id)) return;
  watching.add(job.id);
  let misses = 0, finished = false;
  try {
    while (jobs.includes(job) && (job.state === "waiting" || job.state === "making")) {
      await sleep(pollEvery * Math.min(1 + misses, 8));
      try {
        const now = await fal.status(key, job.statusUrl);
        if (now.status === "IN_PROGRESS" && job.state !== "making") update(job, { state: "making" });
        if (now.status !== "COMPLETED") {
          misses = 0;
          if (job.note) update(job, { note: null });
          continue;
        }
        finished = true;
        if (now.error) {
          update(job, { state: "failed", error: `fal said: ${String(now.error).slice(0, 400)}` });
          break;
        }
        const { url, cost } = fal.outputFile(await fal.result(key, job.responseUrl));
        update(job, { state: "saving", remoteUrl: url, cost, note: null });
      } catch (error) {
        // Wi-Fi drops, a changed key and busy servers all pass. Only a clear "no" from fal ends the job.
        if ([400, 404, 422].includes(error.status) || error.status === 502 && error.message.includes("no file")) {
          update(job, { state: "failed", error: error.message, note: null });
        } else if (++misses >= 8 && finished && error.status >= 500) {
          update(job, { state: "failed", error: `fal finished this but couldn't hand it over. ${error.message}`, note: null });
        } else if (misses === 3) {
          update(job, { note: error.status === 401 ? error.message : "Can't reach fal right now. Still trying." });
        }
      }
    }
    if (jobs.includes(job) && job.state === "saving") await saveResult(job);
  } finally {
    watching.delete(job.id);
  }
}

async function saveResult(job) {
  for (let attempt = 0; attempt < 4; attempt++) {
    if (attempt) await sleep(pollEvery * attempt);
    try {
      const response = await fetch(job.remoteUrl, { signal: AbortSignal.timeout(180_000) });
      if (!response.ok) throw new Error(String(response.status));
      const type = (response.headers.get("content-type") || "").split(";")[0];
      const extension = job.kind === "video" ? ".mp4" : { "image/jpeg": ".jpg", "image/webp": ".webp" }[type] || ".png";
      const file = job.id + extension;
      await writeFile(join(library, file), Buffer.from(await response.arrayBuffer()));
      if (!jobs.includes(job)) return rm(join(library, file), { force: true });
      return update(job, { state: "done", file, error: null, finishedAt: new Date().toISOString() });
    } catch { /* try again */ }
  }
  update(job, { state: "unsaved", error: "This is finished on fal, but the download failed. Saving it again is free." });
}

// Pick up where we left off if the studio was closed mid-render.
for (const job of jobs) {
  if (job.state === "sending") {
    Object.assign(job, { state: "unknown", error: "The studio closed while sending this. fal may have started it. Check fal.ai/dashboard before trying again." });
  } else if (ACTIVE.has(job.state)) watch(job);
}
saveJobs();

// ---------- The web server ----------
const STATIC = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css" };

function send(res, code, body) {
  res.writeHead(code, { "Content-Type": "application/json", "Cache-Control": "no-store" });
  res.end(JSON.stringify(body));
}

async function readBody(req, limit) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new Error(`That file is over ${Math.round(limit / 1e6)} MB. Use a smaller one.`);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function pictureType(bytes) {
  if (bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return ".png";
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return ".jpg";
  if (bytes.toString("latin1", 0, 4) === "RIFF" && bytes.toString("latin1", 8, 12) === "WEBP") return ".webp";
  return null;
}

async function sendFile(req, res, path, type) {
  const info = await stat(path).catch(() => null);
  if (!info?.isFile()) return send(res, 404, { error: "Not found." });
  // Video players ask for a slice at a time. Safari won't play without this.
  const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || "");
  const headers = { "Content-Type": type, "Accept-Ranges": "bytes", "X-Content-Type-Options": "nosniff" };
  if (range && (range[1] || range[2])) {
    const from = range[1] ? Number(range[1]) : Math.max(0, info.size - Number(range[2]));
    const to = range[1] && range[2] ? Math.min(Number(range[2]), info.size - 1) : info.size - 1;
    if (from > to) return res.writeHead(416, { "Content-Range": `bytes */${info.size}` }).end();
    res.writeHead(206, { ...headers, "Content-Range": `bytes ${from}-${to}/${info.size}`, "Content-Length": to - from + 1 });
    return createReadStream(path, { start: from, end: to }).pipe(res);
  }
  res.writeHead(200, { ...headers, "Content-Length": info.size });
  createReadStream(path).pipe(res);
}

async function handle(req, res) {
  // Only this computer's own pages may use the studio, so no other site can spend your credit.
  const host = req.headers.host || "";
  const local = /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host);
  const origin = req.headers.origin;
  if (!local || (origin && origin !== `http://${host}`)) return send(res, 403, { error: "Open the studio from localhost." });
  if (req.method !== "GET" && req.headers["x-studio"] !== "1") return send(res, 403, { error: "Open the studio from localhost." });

  const { pathname } = new URL(req.url, "http://localhost");
  const route = `${req.method} ${pathname}`;

  if (route === "GET /api/state") {
    const config = JSON.parse(await readFile(join(root, "config.json"), "utf8"));
    return send(res, 200, {
      config, hasKey: Boolean(key),
      jobs: jobs.map(({ statusUrl, responseUrl, remoteUrl, ...job }) => ({ ...job, active: ACTIVE.has(job.state) })),
    });
  }

  if (route === "POST /api/key") {
    const next = String(JSON.parse(await readBody(req, 10_000)).key || "").trim();
    if (!/^[\w-]+:[\w-]+$/.test(next)) return send(res, 400, { error: "That doesn't look like a fal key. It has two parts with a colon between them." });
    await fal.checkKey(next);
    const others = existsSync(envFile) ? readFileSync(envFile, "utf8").split("\n").filter((line) => line.trim() && !/^\s*FAL_KEY\s*=/.test(line)) : [];
    writeFileSync(envFile, [...others, `FAL_KEY=${next}`, ""].join("\n"), { mode: 0o600 });
    key = next;
    return send(res, 200, { ok: true });
  }

  if (route === "POST /api/upload") {
    const bytes = await readBody(req, 20_000_000);
    const extension = pictureType(bytes);
    if (!extension) return send(res, 400, { error: "Use a PNG, JPG or WebP picture. iPhone HEIC photos need converting to JPG first." });
    const file = `upload-${randomUUID()}${extension}`;
    await writeFile(join(library, file), bytes);
    return send(res, 200, { file });
  }

  if (route === "POST /api/generate") {
    if (!key) return send(res, 400, { error: "Add your fal key first." });
    const request = readRequest(JSON.parse(await readBody(req, 100_000)));
    if (!request.images.every((name) => PICTURE.test(name) && existsSync(join(library, name)))) {
      return send(res, 400, { error: "One of those pictures is gone. Remove it and add it again." });
    }
    const { model, count, ...settings } = request;
    const made = Array.from({ length: count }, () => ({
      id: randomUUID(), kind: model.kind, model: model.id, modelName: model.name, ...settings,
      state: "sending", estimate: estimate(model, settings), cost: null, createdAt: new Date().toISOString(),
    }));
    jobs.unshift(...made);
    saveJobs(); // On disk before any money is spent.
    made.forEach(start);
    return send(res, 200, { ids: made.map((job) => job.id) });
  }

  const one = /^\/api\/jobs\/([a-f0-9-]{36})(\/save)?$/.exec(pathname);
  const job = one && jobs.find((item) => item.id === one[1]);
  if (one && !job) return send(res, 404, { error: "That one is already gone." });
  if (one && req.method === "POST" && one[2]) {
    if (job.state !== "unsaved") return send(res, 409, { error: "That one is already saved." });
    update(job, { state: "saving", error: null });
    saveResult(job);
    return send(res, 200, { ok: true });
  }
  if (one && req.method === "DELETE" && !one[2]) {
    if (ACTIVE.has(job.state)) return send(res, 409, { error: "Wait for this to finish first. It's already paid for." });
    jobs = jobs.filter((item) => item !== job);
    saveJobs();
    if (job.file && !jobs.some((item) => item.images.includes(job.file))) await rm(join(library, job.file), { force: true });
    return send(res, 200, { ok: true });
  }

  if (req.method === "GET" && pathname.startsWith("/library/")) {
    const file = pathname.slice(9);
    if (!FILE.test(file)) return send(res, 404, { error: "Not found." });
    return sendFile(req, res, join(library, file), TYPES[extname(file)]);
  }
  if (req.method === "GET") {
    const file = pathname === "/" ? "index.html" : pathname.slice(1);
    if (!/^[a-z-]+\.(html|js|mjs|css)$/.test(file)) return send(res, 404, { error: "Not found." });
    return sendFile(req, res, join(root, "public", file), STATIC[extname(file)]);
  }
  send(res, 404, { error: "Not found." });
}

const server = createServer((req, res) => {
  handle(req, res).catch((error) => {
    if (res.headersSent) return res.destroy();
    send(res, error.status >= 500 ? 502 : 400, { error: error.message || "Something went wrong." });
  });
});

let port = Number(process.env.PORT || 4321);
server.on("error", (error) => {
  if (error.code !== "EADDRINUSE" || process.env.PORT) throw error;
  server.listen(++port, "127.0.0.1"); // That port is busy. Try the next one.
});
server.listen(port, "127.0.0.1", () => {
  console.log(`\nYour studio is running at http://localhost:${server.address().port}\nPress Control+C to stop it.\n`);
});
