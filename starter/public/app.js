import { MODELS, estimate, findModel } from "/models.mjs";

const $ = (selector) => document.querySelector(selector);
const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter(Boolean));
  return node;
};
const money = (value) => (value > 0 && value < 0.01 ? "under $0.01" : "$" + value.toFixed(2));

const IDEAS = {
  image: [
    "A cold brew can on wet black stone, water droplets on the can, hard side light, close-up product photo",
    "A woman in her 30s laughing in a sunny kitchen, holding a mug, natural phone photo",
    "A sneaker made entirely of folded paper, studio photo, pale green background",
  ],
  video: [
    "A cold brew can lands in a pile of ice in slow motion, ice bounces toward the camera, crisp cracking sounds",
    "A golden retriever steals a sock off a bed and runs down the hallway, handheld phone video",
    "Steam rises off a bowl of ramen as chopsticks lift the noodles, close-up, quiet restaurant sounds",
  ],
};

let state = { jobs: [], config: {}, hasKey: true };
let tab = localStorage.tab === "video" ? "video" : "image";
let pictures = [];
let timer;

async function api(path, options = {}) {
  let response;
  try {
    response = await fetch(path, { ...options, headers: { "x-studio": "1", ...options.headers } });
  } catch {
    throw new Error("The studio isn't running. Start it again with: node server.mjs");
  }
  const body = await response.json();
  if (!response.ok) throw new Error(body.error);
  return body;
}
const post = (path, body) => api(path, { method: "POST", body: JSON.stringify(body) });

function problem(message = "") {
  $("#problem").textContent = message;
  $("#problem").hidden = !message;
}

// ---------- Settings under the prompt ----------
const model = () => findModel($("#model").value);

function fill(select, options, wanted) {
  select.replaceChildren(...options.map(([value, text]) => el("option", { value, textContent: text })));
  if (options.some(([value]) => String(value) === String(wanted))) select.value = wanted;
}

function drawModels(wanted = localStorage["model-" + tab]) {
  fill($("#model"), MODELS.filter((item) => item.kind === tab).map((item) => [item.id, item.name]), wanted);
  drawSettings();
}

function drawSettings(wanted = {}) {
  const picked = model();
  fill($("#ratio"), picked.ratios.map((ratio) => [ratio, ratio]), wanted.ratio ?? $("#ratio").value);
  fill($("#size"), Object.keys(picked.sizes).map((size) => [size, size]), wanted.size ?? $("#size").value);
  fill($("#seconds"), (picked.seconds ?? []).map((n) => [n, n + "s"]), wanted.seconds ?? ($("#seconds").value || 5));
  if (pictures.length > picked.maxImages) pictures = pictures.slice(0, picked.maxImages);
  drawDock();
}

function drawDock() {
  const picked = model(), video = tab === "video";
  $("#pictures").replaceChildren(...pictures.map((file) => el("div", {},
    el("img", { src: "/library/" + file, alt: "Picture you added" }),
    el("button", { type: "button", textContent: "×", ariaLabel: "Remove picture", onclick: () => { pictures = pictures.filter((item) => item !== file); drawDock(); } }))));
  $("#add span").textContent = video ? "Start from a picture" : "Add pictures";
  $("#add").hidden = pictures.length >= picked.maxImages;
  $("#file").multiple = picked.maxImages > 1;
  $("#seconds-chip").hidden = !video;
  $("#ratio-chip").hidden = Boolean(picked.followsPicture && pictures.length);
  $("#prompt").placeholder = video
    ? (pictures.length ? "Describe what happens in the video" : "Describe your video")
    : (pictures.length ? "Describe what to make with your pictures" : "Describe your image");
  $("#note").textContent = picked.note + ($("#ratio-chip").hidden ? " The video keeps your picture's shape." : "");
  const count = Number($("#count").value);
  const total = estimate(picked, { size: $("#size").value, seconds: Number($("#seconds").value) }) * count;
  $("#go").textContent = `Make ${count === 1 ? (video ? "video" : "image") : count + (video ? " videos" : " images")} · about ${money(total)}`;
  localStorage["model-" + tab] = picked.id;
}

async function addFiles(files) {
  problem();
  try {
    for (const file of [...files].slice(0, model().maxImages - pictures.length)) {
      const saved = await api("/api/upload", { method: "POST", body: file });
      pictures.push(saved.file);
      drawDock();
    }
  } catch (error) { problem(error.message); }
}

// ---------- Gallery ----------
const WORDS = { sending: "Sending", waiting: "In line at fal", making: "Making it", saving: "Saving to your computer" };

function card(job) {
  if (job.state === "done") {
    const node = el("button", { type: "button", className: "card", ariaLabel: "Open: " + job.prompt.slice(0, 120), onclick: () => view(job.id) });
    if (job.kind === "image") node.append(el("img", { src: "/library/" + job.file, alt: "", loading: "lazy" }));
    else {
      const clip = el("video", { src: `/library/${job.file}#t=0.1`, muted: true, loop: true, playsInline: true, preload: "metadata" });
      node.append(clip);
      node.onmouseenter = () => clip.play().catch(() => {});
      node.onmouseleave = () => clip.pause();
    }
    return node;
  }
  const buttons = el("div");
  if (job.state === "unsaved") buttons.append(el("button", { type: "button", textContent: "Save it again", onclick: () => act(() => post(`/api/jobs/${job.id}/save`, {})) }));
  if (!job.active) buttons.append(
    el("button", { type: "button", className: job.state === "unsaved" ? "quiet" : "", textContent: "Edit and try again", onclick: () => reuse(job) }),
    el("button", { type: "button", className: "quiet", textContent: "Remove", onclick: () => act(() => api("/api/jobs/" + job.id, { method: "DELETE" })) }));
  return el("div", { className: "card" + (job.active ? " active" : "") }, el("div", { className: "status" },
    el("p", { className: job.active ? "" : "error", textContent: job.active ? job.note || WORDS[job.state] : job.error }),
    el("p", { textContent: job.prompt }), job.active ? null : buttons));
}

const shown = new Map();
function draw() {
  document.title = $("#name").textContent = state.config.name || "My AI Studio";
  document.documentElement.style.setProperty("--accent", state.config.accent || "#ff6a3d");
  for (const button of document.querySelectorAll("[data-tab]")) button.toggleAttribute("aria-current", button.dataset.tab === tab);
  const spent = state.jobs.filter((job) => job.state !== "failed").reduce((sum, job) => sum + (job.cost ?? job.estimate), 0);
  $("#spent").textContent = spent ? `About ${money(spent)} in this library` : "";

  const list = state.jobs.filter((job) => job.kind === tab);
  const gallery = $("#gallery");
  gallery.className = tab;
  // Keep cards that haven't changed, so playing videos don't restart.
  const nodes = list.map((job) => {
    const version = [job.state, job.note, job.error].join();
    const old = shown.get(job.id);
    if (old?.version === version) return old.node;
    const node = card(job);
    shown.set(job.id, { version, node });
    return node;
  });
  if (nodes.length !== gallery.children.length || nodes.some((node, i) => gallery.children[i] !== node)) gallery.replaceChildren(...nodes);

  $("#empty").hidden = list.length > 0;
  $("#empty h1").textContent = tab === "video" ? "Make your first video" : "Make your first image";
  $("#empty p").textContent = "Describe it below, or start with one of these.";
  $("#ideas").replaceChildren(...IDEAS[tab].map((idea) => el("button", { type: "button", textContent: idea, onclick: () => { $("#prompt").value = idea; grow(); $("#prompt").focus(); } })));
}

async function refresh() {
  clearTimeout(timer);
  try {
    state = await api("/api/state");
    draw();
    if (!state.hasKey && !$("#key-dialog").open && !refresh.asked) { refresh.asked = true; $("#key-dialog").showModal(); }
  } catch (error) { problem(error.message); }
  if (state.jobs.some((job) => job.active)) timer = setTimeout(refresh, 2000);
}

async function act(work) {
  problem();
  try { await work(); } catch (error) { problem(error.message); }
  await refresh();
}

function show(next) {
  tab = localStorage.tab = next;
  pictures = [];
  drawModels();
  draw();
}

function reuse(job, changes = {}) {
  $("#viewer").close();
  show(job.kind);
  $("#prompt").value = job.prompt;
  pictures = [...job.images];
  drawModels(job.model);
  drawSettings(job);
  grow();
  $("#prompt").focus();
}

// ---------- One result, full size ----------
function startFrom(job, kind) {
  $("#viewer").close();
  show(kind);
  pictures = [job.file];
  $("#prompt").value = "";
  grow();
  // Keep the picture's shape, or the closest one this model makes.
  const [width, height] = job.ratio.split(":").map(Number);
  drawSettings({ ratio: model().ratios.includes(job.ratio) ? job.ratio : width > height ? "16:9" : "9:16" });
  $("#prompt").focus();
}
function view(id) {
  const job = state.jobs.find((item) => item.id === id);
  const url = "/library/" + job.file, image = job.kind === "image";
  $("#stage").replaceChildren(image ? el("img", { src: url, alt: job.prompt }) : el("video", { src: url, controls: true, autoplay: true, loop: true, playsInline: true }));
  $("#viewer h2").textContent = job.modelName;
  $("#details").textContent = [job.seconds && job.seconds + "s", job.size, job.ratio, job.cost === null ? `about ${money(job.estimate)}` : money(job.cost)].filter(Boolean).join(" · ");
  $("#full-prompt").textContent = job.prompt;
  const button = (textContent, onclick, className = "") => el("button", { type: "button", textContent, onclick, className });
  const remove = button("Delete", async () => {
    if (remove.dataset.sure) { $("#viewer").close(); return act(() => api("/api/jobs/" + id, { method: "DELETE" })); }
    remove.dataset.sure = "1";
    remove.textContent = "Delete for good?";
  });
  $("#actions").replaceChildren(...[
    image && button("Turn into a video", () => startFrom(job, "video"), "main"),
    image && button("Edit this image", () => startFrom(job, "image")),
    button("Use this prompt again", () => reuse(job)),
    el("a", { href: url, download: job.file, textContent: "Download" }),
    remove,
    button("Close", () => $("#viewer").close()),
  ].filter(Boolean));
  $("#viewer").showModal();
}
$("#viewer").onclose = () => $("#stage").replaceChildren(); // Stops the video.

// ---------- Buttons ----------
function grow() {
  $("#prompt").style.height = "auto";
  $("#prompt").style.height = $("#prompt").scrollHeight + "px";
}
$("#prompt").oninput = grow;
$("#prompt").onkeydown = (event) => {
  if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) $("#dock").requestSubmit();
};
for (const button of document.querySelectorAll("[data-tab]")) button.onclick = () => { if (button.dataset.tab !== tab) show(button.dataset.tab); };
$("#model").onchange = () => drawSettings();
for (const id of ["#ratio", "#size", "#seconds", "#count"]) $(id).onchange = drawDock;
$("#add").onclick = () => $("#file").click();
$("#file").onchange = async () => { const files = [...$("#file").files]; $("#file").value = ""; await addFiles(files); };
document.ondragover = (event) => event.preventDefault();
document.ondrop = (event) => { event.preventDefault(); addFiles(event.dataTransfer.files); };
document.onpaste = (event) => { if (event.clipboardData.files.length) { event.preventDefault(); addFiles(event.clipboardData.files); } };

$("#dock").onsubmit = async (event) => {
  event.preventDefault();
  if (!state.hasKey) return $("#key-dialog").showModal();
  $("#go").disabled = true; // One click, one charge.
  await act(() => post("/api/generate", {
    model: model().id, prompt: $("#prompt").value, images: pictures,
    ratio: $("#ratio").value, size: $("#size").value,
    seconds: Number($("#seconds").value) || null, count: Number($("#count").value),
  }));
  $("#go").disabled = false;
  scrollTo({ top: 0, behavior: "smooth" });
};

$("#change-key").onclick = () => $("#key-dialog").showModal();
$("[data-close]").onclick = () => $("#key-dialog").close();
$("#key-form").onsubmit = async (event) => {
  event.preventDefault();
  const error = $("#key-form .error");
  error.hidden = true;
  try {
    await post("/api/key", { key: $("#key").value });
    $("#key").value = "";
    $("#key-dialog").close();
    await refresh();
  } catch (reason) {
    error.textContent = reason.message;
    error.hidden = false;
  }
};

addEventListener("focus", refresh);
drawModels();
refresh();
