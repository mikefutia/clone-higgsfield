// Compares public/models.mjs with fal's live model pages. Free, and needs no key.
import { MODELS, PRICES_CHECKED } from "./public/models.mjs";

const options = (field) => [field, ...(field?.anyOf ?? [])].flatMap((part) => part?.enum ?? []).map(String);
const limits = (field) => [field, ...(field?.anyOf ?? [])].find((part) => part?.maximum !== undefined);

async function check(model, endpoint, images) {
  const response = await fetch(`https://fal.ai/api/openapi/queue/openapi.json?endpoint_id=${endpoint}`, { signal: AbortSignal.timeout(30_000) });
  if (!response.ok) return [`${endpoint} isn't available on fal any more (${response.status}).`];
  const schemas = (await response.json()).components.schemas;
  const fields = Object.entries(schemas).find(([name]) => name.endsWith("Input"))[1];
  const problems = [];
  for (const size of Object.keys(model.sizes)) for (const ratio of model.ratios) for (const seconds of model.seconds ?? [null]) {
    const input = model.input({ prompt: "x", ratio, size, seconds, images });
    for (const required of fields.required ?? []) if (!(required in input)) problems.push(`needs "${required}"`);
    for (const [name, value] of Object.entries(input)) {
      const field = fields.properties[name];
      if (!field) { problems.push(`no longer takes "${name}"`); continue; }
      const allowed = options(field), range = limits(field);
      if (allowed.length && !allowed.includes(String(value))) problems.push(`"${name}" can't be ${value}`);
      if (range && typeof value === "number" && (value > range.maximum || value < range.minimum)) problems.push(`"${name}" can't be ${value}`);
    }
  }
  return [...new Set(problems)].map((problem) => `${endpoint}: ${problem}`);
}

const checks = await Promise.all(MODELS.map(async (model) => {
  const found = await Promise.all([check(model, model.endpoint, []), check(model, model.withImages, ["https://example.com/a.png"])])
    .catch((error) => [[`Couldn't reach fal: ${error.message}`]]);
  return { model, problems: found.flat() };
}));
for (const { model, problems } of checks) {
  console.log(`${problems.length ? "CHANGED" : "OK     "}  ${model.name}`);
  for (const problem of problems) console.log(`         ${problem}`);
  if (problems.length) console.log(`         See https://fal.ai/models/${model.endpoint}/llms.txt`);
}
console.log(`\nPrices were last checked on ${PRICES_CHECKED}. This doesn't check prices. They're listed at fal.ai/models.`);
process.exitCode = checks.some(({ problems }) => problems.length) ? 1 : 0;
