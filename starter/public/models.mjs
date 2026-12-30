// Every model the studio can use. This is the file to edit when you add one.
// The browser and the server both read it, so the price on the button and the
// request that gets sent always come from the same place.
//
// Prices are fal's list prices in US dollars, read from each model's page on
// PRICES_CHECKED. Run `npm run check` to see if a model's options have changed.

export const PRICES_CHECKED = "2026-12-30";

const imageRatios = ["4:5", "1:1", "9:16", "16:9", "3:4", "4:3"];

// Seedance bills by tokens: width x height x 24 frames x seconds / 1024.
const seedancePerSecond = (width, height, per1000) =>
  ((width * height * 24) / 1024 / 1000) * per1000;

export const MODELS = [
  {
    id: "nano-banana-3",
    kind: "image",
    name: "Nano Banana 3",
    note: "Lowest cost here. A good place to start.",
    endpoint: "google/nano-banana-3",
    withImages: "google/nano-banana-3/edit",
    maxImages: 6,
    ratios: imageRatios,
    // Billed by tokens, so these are typical costs. The real cost comes back with each picture.
    sizes: { "1K": 0.05, "2K": 0.07 },
    input: ({ prompt, ratio, size, images }) => ({
      prompt,
      aspect_ratio: ratio,
      resolution: size,
      num_images: 1,
      ...(images.length ? { image_urls: images } : {}),
    }),
  },
  {
    id: "nano-banana-2",
    kind: "image",
    name: "Nano Banana 2",
    note: "Fixed price per picture.",
    endpoint: "fal-ai/nano-banana-2",
    withImages: "fal-ai/nano-banana-2/edit",
    maxImages: 6,
    ratios: imageRatios,
    sizes: { "1K": 0.08, "2K": 0.12, "4K": 0.16 },
    input: ({ prompt, ratio, size, images }) => ({
      prompt,
      aspect_ratio: ratio,
      resolution: size,
      num_images: 1,
      ...(images.length ? { image_urls: images } : {}),
    }),
  },
  {
    id: "nano-banana-pro",
    kind: "image",
    name: "Nano Banana Pro",
    note: "Costs more. Try it when a picture has a lot of text in it.",
    endpoint: "fal-ai/nano-banana-pro",
    withImages: "fal-ai/nano-banana-pro/edit",
    maxImages: 6,
    ratios: imageRatios,
    sizes: { "1K": 0.15, "2K": 0.15, "4K": 0.3 },
    input: ({ prompt, ratio, size, images }) => ({
      prompt,
      aspect_ratio: ratio,
      resolution: size,
      num_images: 1,
      ...(images.length ? { image_urls: images } : {}),
    }),
  },
  {
    id: "gemini-omni",
    kind: "video",
    name: "Gemini Omni Flash 1.2",
    note: "Use 360p for cheap drafts. Sound included.",
    endpoint: "google/gemini-omni-flash/v1.2/text-to-video",
    withImages: "google/gemini-omni-flash/v1.2/image-to-video",
    maxImages: 1,
    ratios: ["9:16", "16:9"],
    seconds: [3, 5, 8, 10, 15],
    sizes: { "360p": 0.0273, "720p": 0.0819, "1080p": 0.1229 },
    input: ({ prompt, ratio, size, seconds, images }) => ({
      prompt,
      aspect_ratio: ratio,
      resolution: size,
      duration: seconds,
      ...(images.length ? { image_url: images[0] } : {}),
    }),
  },
  {
    id: "happy-wan",
    kind: "video",
    name: "Happy Wan",
    note: "Low cost per second. Sound included.",
    endpoint: "alibaba/happy-wan/text-to-video",
    withImages: "alibaba/happy-wan/image-to-video",
    maxImages: 1,
    ratios: ["9:16", "4:3", "1:1", "3:4", "16:9"],
    followsPicture: true,
    seconds: [3, 5, 8, 10, 15],
    sizes: { "480p": 0.05, "720p": 0.1, "1080p": 0.2 },
    input: ({ prompt, ratio, size, seconds, images }) => ({
      prompt,
      aspect_ratio: images.length ? "adaptive" : ratio,
      resolution: size,
      duration: seconds,
      audio: true,
      ...(images.length ? { start_image_url: images[0] } : {}),
    }),
  },
  {
    id: "seedance-2-6",
    kind: "video",
    name: "Seedance 2.6",
    note: "The most expensive one here. Draft on another model first.",
    endpoint: "bytedance/seedance-2.6/text-to-video",
    withImages: "bytedance/seedance-2.6/image-to-video",
    maxImages: 1,
    ratios: ["9:16", "3:4", "1:1", "4:3", "16:9"],
    followsPicture: true,
    seconds: [4, 5, 8, 10, 15],
    sizes: {
      "720p": seedancePerSecond(1280, 720, 0.0234),
      "1080p": seedancePerSecond(1920, 1080, 0.0256),
    },
    input: ({ prompt, ratio, size, seconds, images }) => ({
      prompt,
      aspect_ratio: images.length ? "auto" : ratio,
      resolution: size,
      duration: String(seconds),
      generate_audio: true,
      ...(images.length ? { image_url: images[0] } : {}),
    }),
  },
];

export const findModel = (id) => MODELS.find((model) => model.id === id);

/** Estimated cost in dollars for one picture or one clip. */
export function estimate(model, { size, seconds }) {
  const rate = model.sizes[size];
  return model.kind === "video" ? rate * seconds : rate;
}

/** Checks a request from the browser. Returns clean settings, or throws with a message to show. */
export function readRequest(body) {
  const model = findModel(body?.model);
  if (!model) throw new Error("Pick a model first.");
  const prompt = typeof body.prompt === "string" ? body.prompt.trim() : "";
  if (!prompt) throw new Error("Write what you want to see first.");
  if (prompt.length > 8000) throw new Error("That prompt is over 8,000 characters. Shorten it and try again.");
  const images = Array.isArray(body.images) ? body.images : [];
  if (images.length > model.maxImages) {
    throw new Error(`${model.name} takes up to ${model.maxImages} picture${model.maxImages === 1 ? "" : "s"}.`);
  }
  if (!model.ratios.includes(body.ratio)) throw new Error("Pick a shape for this model.");
  if (!Object.hasOwn(model.sizes, body.size)) throw new Error("Pick a size for this model.");
  if (model.kind === "video" && !model.seconds.includes(body.seconds)) throw new Error("Pick a length for this model.");
  const count = body.count ?? 1;
  if (!Number.isInteger(count) || count < 1 || count > 4) throw new Error("You can make 1 to 4 at a time.");
  return {
    model, prompt, images, count,
    ratio: body.ratio,
    size: body.size,
    seconds: model.kind === "video" ? body.seconds : null,
  };
}
