// Runs the whole studio against a pretend fal. Free: nothing here reaches the internet.
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MODELS, estimate, readRequest } from "./public/models.mjs";

const folder = mkdtempSync(join(tmpdir(), "studio-test-"));
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
let fake, fakeUrl, studio, url;
let submits = [], requests = new Map(), downloadsWork = true;

const until = async (check, what) => {
  for (let i = 0; i < 200; i++) {
    const value = await check();
    if (value) return value;
    await new Promise((done) => setTimeout(done, 25));
  }
  throw new Error("Timed out waiting for " + what);
};

async function open() {
  studio = spawn(process.execPath, ["server.mjs"], {
    cwd: import.meta.dirname,
    env: { ...process.env, PORT: "0", FAL_KEY: "", STUDIO_LIBRARY: join(folder, "library"), STUDIO_ENV: join(folder, ".env"), STUDIO_POLL_MS: "10", FAL_QUEUE_URL: fakeUrl + "/queue", FAL_REST_URL: fakeUrl + "/rest", FAL_API_URL: fakeUrl + "/api" },
  });
  let output = "";
  studio.stdout.on("data", (data) => { output += data; });
  studio.stderr.on("data", (data) => { output += data; });
  url = await until(() => output.match(/http:\/\/localhost:\d+/)?.[0], "the studio to start");
}
const close = () => new Promise((done) => { studio.once("exit", done); studio.kill("SIGKILL"); });
const api = async (path, options = {}) => {
  const response = await fetch(url + path, { ...options, headers: { "x-studio": "1", ...options.headers } });
  return { status: response.status, body: await response.json() };
};
const make = (changes = {}) => api("/api/generate", { method: "POST", body: JSON.stringify({ model: "nano-banana-3", prompt: "a red cup", ratio: "1:1", size: "1K", images: [], ...changes }) });
const job = async (id) => (await api("/api/state")).body.jobs.find((item) => item.id === id);
const settled = (id) => until(async () => { const found = await job(id); return !found.active && found; }, "the job to finish");

before(async () => {
  fake = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = Buffer.concat(chunks);
    const json = (code, value) => { res.writeHead(code, { "Content-Type": "application/json" }); res.end(JSON.stringify(value)); };
    if (req.url.startsWith("/api")) return req.headers.authorization === "Key good:key" ? json(200, {}) : json(401, {});
    if (req.url.startsWith("/rest")) return json(200, { upload_url: fakeUrl + "/put", file_url: fakeUrl + "/uploaded.png" });
    if (req.url === "/put") return json(200, {});
    if (req.url === "/file.png") { if (!downloadsWork) return json(500, {}); res.writeHead(200, { "Content-Type": "image/png" }); return res.end(PNG); }
    if (req.method === "POST") {
      const input = JSON.parse(body), id = String(submits.length);
      submits.push({ endpoint: req.url.replace("/queue/", ""), input });
      if (input.prompt === "drop") return req.socket.destroy();
      if (input.prompt === "refuse") return json(422, { detail: [{ msg: "Not allowed." }] });
      if (input.prompt === "broke") return json(403, { detail: "User is locked. Reason: Exhausted balance." });
      requests.set(id, input.prompt);
      return json(200, { status_url: `${fakeUrl}/queue/x/requests/${id}/status`, response_url: `${fakeUrl}/queue/x/requests/${id}` });
    }
    const [, id, isStatus] = req.url.match(/requests\/(\d+)(\/status)?/);
    const prompt = requests.get(id);
    if (isStatus) return json(200, prompt === "slow" ? { status: "IN_PROGRESS" } : { status: "COMPLETED", ...(prompt === "bad" ? { error: "Model crashed" } : {}) });
    json(200, { images: [{ url: fakeUrl + "/file.png" }], usage: { cost: 0.0413 } });
  });
  await new Promise((done) => fake.listen(0, "127.0.0.1", done));
  fakeUrl = `http://127.0.0.1:${fake.address().port}`;
  await open();
});
after(async () => { await close(); fake.close(); rmSync(folder, { recursive: true }); });

test("every model has a price and builds a request for each option", () => {
  for (const model of MODELS) for (const size of Object.keys(model.sizes)) for (const ratio of model.ratios) for (const seconds of model.seconds ?? [null]) {
    assert.ok(estimate(model, { size, seconds }) > 0);
    readRequest({ model: model.id, prompt: "x", size, ratio, seconds, images: [] });
    assert.ok(model.input({ prompt: "x", size, ratio, seconds, images: ["u"] }).prompt);
  }
});
test("nothing can be made before a key is added, and a bad key isn't saved", async () => {
  assert.equal((await make()).status, 400);
  const bad = await api("/api/key", { method: "POST", body: JSON.stringify({ key: "bad:key" }) });
  assert.match(bad.body.error, /didn't accept/);
  assert.equal(existsSync(join(folder, ".env")), false);
  writeFileSync(join(folder, ".env"), "OTHER=keep\n");
  assert.equal((await api("/api/key", { method: "POST", body: JSON.stringify({ key: "good:key" }) })).status, 200);
  assert.equal(readFileSync(join(folder, ".env"), "utf8"), "OTHER=keep\nFAL_KEY=good:key\n");
  assert.equal(submits.length, 0);
});
test("the key is never sent to the browser", async () => {
  assert.doesNotMatch(JSON.stringify((await api("/api/state")).body), /good:key/);
  assert.notEqual((await fetch(url + "/.env")).status, 200);
  assert.notEqual((await fetch(url + "/library/..%2f.env")).status, 200);
});
test("other websites can't spend your credit", async () => {
  const count = submits.length;
  const body = JSON.stringify({ model: "nano-banana-3", prompt: "x", ratio: "1:1", size: "1K" });
  assert.equal((await fetch(url + "/api/generate", { method: "POST", body })).status, 403);
  assert.equal((await api("/api/generate", { method: "POST", body, headers: { Origin: "https://evil.example" } })).status, 403);
  assert.equal(submits.length, count);
});
test("a picture is made, saved and priced from the real cost", async () => {
  const { body } = await make({ count: 2 });
  assert.equal(body.ids.length, 2);
  for (const id of body.ids) {
    const done = await settled(id);
    assert.equal(done.state, "done");
    assert.equal(done.cost, 0.0413);
    const file = await fetch(`${url}/library/${done.file}`, { headers: { Range: "bytes=0-3" } });
    assert.equal(file.status, 206);
    assert.equal((await file.arrayBuffer()).byteLength, 4);
  }
});
test("adding a picture uses the model's picture endpoint", async () => {
  const saved = await api("/api/upload", { method: "POST", body: PNG });
  await settled((await make({ images: [saved.body.file] })).body.ids[0]);
  assert.equal(submits.at(-1).endpoint, "google/nano-banana-3/edit");
  assert.deepEqual(submits.at(-1).input.image_urls, [fakeUrl + "/uploaded.png"]);
  assert.equal((await api("/api/upload", { method: "POST", body: "not a picture" })).status, 400);
});
test("a refusal, an empty balance and a crash each say what happened", async () => {
  for (const [prompt, words] of [["refuse", /Not allowed/], ["broke", /balance has run out/], ["bad", /Model crashed/]]) {
    const done = await settled((await make({ prompt })).body.ids[0]);
    assert.equal(done.state, "failed");
    assert.match(done.error, words);
  }
});
test("a dropped connection is never sent twice", async () => {
  const count = submits.length;
  const done = await settled((await make({ prompt: "drop" })).body.ids[0]);
  assert.equal(done.state, "unknown");
  assert.equal(submits.length, count + 1);
});
test("a failed download can be saved again without paying again", async () => {
  downloadsWork = false;
  const id = (await make()).body.ids[0];
  assert.equal((await settled(id)).state, "unsaved");
  downloadsWork = true;
  const count = submits.length;
  await api(`/api/jobs/${id}/save`, { method: "POST", body: "{}" });
  assert.equal((await settled(id)).state, "done");
  assert.equal(submits.length, count);
});
test("closing the studio mid-render doesn't lose the result", async () => {
  const count = submits.length;
  const id = (await make({ prompt: "slow" })).body.ids[0];
  await until(async () => (await job(id)).state === "making", "it to start");
  await close();
  requests.set(String(submits.length - 1), "ready");
  await open();
  assert.equal((await settled(id)).state, "done");
  assert.equal(submits.length, count + 1);
});
test("deleting removes the file", async () => {
  const done = await settled((await make()).body.ids[0]);
  assert.equal((await api("/api/jobs/" + done.id, { method: "DELETE" })).status, 200);
  assert.equal(existsSync(join(folder, "library", done.file)), false);
});
