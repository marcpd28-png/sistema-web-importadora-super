import { promises as fs } from "node:fs";
import { createHash } from "node:crypto";
import path from "node:path";
import sharp, { type Sharp } from "sharp";
import { z } from "zod";

const directory = () => process.env.ASTRA_POSTS_DIR || "/home/IMPORTADORA-media/astra-posts";
const origin = z.enum(["Facebook", "TikTok 1", "TikTok 2"]);
const counters = z.object({ found: z.number(), ready: z.number(), frames: z.number(), failed: z.number(), covers: z.number() });
const state = z.object({ at: z.string(), running: z.boolean(), sources: z.record(z.string(), counters), error: z.string().nullable() });
export type PostStatus = z.infer<typeof state>;
export async function publicationStatus() {
  try { return state.parse(JSON.parse(await fs.readFile(path.join(directory(), "status.json"), "utf8"))); }
  catch { return null; }
}

const frameKey = z.string().regex(/^(?:fb|tt1|tt2)-\d{5,25}$/);
const frameNo = z.number().int().min(1).max(180);
const entry = z.object({
  key: frameKey, origin, text: z.string().max(400), cover: z.boolean(),
  frames: z.array(z.tuple([frameNo, z.string().length(768)])).max(180),
});
type Post = z.infer<typeof entry>;
type Shot = { post: Post; position: number; rgb: Buffer };
type Cache = { root: string; time: number; until: number; shots: Shot[] };
let cache: Cache | undefined;
let loading: Promise<Shot[]> | undefined;

async function loadShots(root: string) {
  if (cache && cache.root === root && cache.until > Date.now()) return cache.shots;
  const file = path.join(root, "index.json");
  const stat = await fs.stat(file);
  if (stat.size > 96 * 1024 * 1024 || Date.now() - stat.mtimeMs > 48 * 3600_000) return [];
  if (cache && cache.root === root && cache.time === stat.mtimeMs) {
    cache.until = Date.now() + 30_000;
    return cache.shots;
  }
  const rows: unknown[] = JSON.parse(await fs.readFile(file, "utf8"));
  const shots: Shot[] = [];
  for (const row of rows) {
    const parsed = entry.safeParse(row);
    if (!parsed.success) continue;
    const post = parsed.data;
    post.frames.forEach((frame, position) => {
      const rgb = Buffer.from(frame[1], "base64");
      frame[1] = "";
      if (rgb.length === 12 * 16 * 3) shots.push({ post, position, rgb });
    });
  }
  cache = { root, time: stat.mtimeMs, until: Date.now() + 30_000, shots };
  return shots;
}

// A second phone recording can contain a smaller portrait player inside
// black margins. Look for a central block with black gutters on all sides.
// Count only the centre strip so the volume bar and reactions stay outside.
async function innerPlayer(image: Sharp, w: number, h: number) {
  const width = 100, height = Math.round(width * h / w);
  if (height < 150 || height > 300) return;
  const pixels = await image.clone().flatten({ background: "#fff" }).greyscale()
    .resize(width, height, { fit: "fill" }).raw().toBuffer();
  const band = (center: number, lit: (i: number) => boolean) => {
    if (!lit(center)) return;
    let a = center, b = center;
    while (lit(a - 1)) a--;
    while (lit(b + 1)) b++;
    return [a, b + 1];
  };
  const rows = band(Math.round(height / 2), y => {
    let count = 0;
    for (let x = 25; x < 75; x++) if (pixels[y * width + x] > 20) count++;
    return count >= 6;
  });
  if (!rows || rows[0] < 6 || rows[1] > height - 6) return;
  const [top, bottom] = rows, span = bottom - top;
  const columns = band(50, x => {
    if (x < 0 || x >= width) return false;
    let count = 0;
    for (let y = top; y < bottom; y++) if (pixels[y * width + x] > 20) count++;
    return count >= span * .35;
  });
  if (!columns) return;
  const [left, right] = columns, size = right - left;
  if (size < 34 || size > 90 || Math.abs(left + right - width) > 6 ||
      Math.abs(span / size - 16 / 9) > .1) return;
  return image.clone().extract({
    left: Math.round(left * w / width), top: Math.round(top * h / height),
    width: Math.round(size * w / width), height: Math.round(span * h / height),
  });
}

// The local signatures are used to find a similar scene, never to choose a SKU.
// Keep the whole photo and account for letterboxing in phone screenshots.
export async function screenViews(bytes: Buffer) {
  const image = sharp(bytes, { limitInputPixels: 40_000_000 });
  const { width: w, height: h } = await image.metadata();
  if (!w || !h || Math.min(w,h) < 100) return [];
  const size = Math.round(w * 16 / 9);
  const views = [image.clone()];
  const player = await innerPlayer(image, w, h);
  if (player) views.push(player);
  if (size < h * .98) {
    for (const offset of [.5, .25, .75, 0]) {
      views.push(image.clone().extract({ left: 0, top: Math.round((h - size) * offset), width: w, height: size }));
    }
  }
  return Promise.all(views.map(v => v.flatten({ background: "#fff" }).toColourspace("srgb")
    .resize(12, 16, { fit: "fill" }).raw().toBuffer()));
}

// Reviewed regions of the store's multi-product Reel. Pin the actual frame,
// since regenerated indexes can reuse a file number for a different scene.
// A region identifies only the family. No customer images or identifiers.
const robotScenes = [
  { family: "aibi", frame: 5, digest: "a9837dab33494e4f29c838de88497b36bef5f2f893db44efea12442c26e86d61",
    region: { left: 295, top: 206, width: 106, height: 159 } },
  { family: "emo", frame: 7, digest: "c30b71f0973c4a24b337964eeaff175800a60f2af3f430e6b030a12d0db6ef9a",
    region: null },
] as const;

// Cropping and re-recording change exposure. Require both the geometry
// (normalized correlation) and similar colours, rejecting flat backgrounds.
export function sameRobotView(a: Buffer, b: Buffer) {
  if (a.length !== 576 || b.length !== a.length) return false;
  let x = 0, y = 0, xx = 0, yy = 0, xy = 0, distance = 0;
  for (let i = 0; i < a.length; i++) {
    x += a[i]; y += b[i]; xx += a[i] ** 2; yy += b[i] ** 2;
    xy += a[i] * b[i]; distance += Math.abs(a[i] - b[i]);
  }
  const n = a.length, vx = xx - x * x / n, vy = yy - y * y / n;
  return distance < n * 34 && Math.min(vx, vy) > n * 30 ** 2 &&
    xy - x * y / n > .89 * Math.sqrt(vx * vy);
}

export async function reviewedRobotScene(bytes: Buffer) {
  try {
    const root = directory();
    const [shots, views] = await Promise.all([loadShots(root), screenViews(bytes)]);
    const post = shots.find(s => s.post.key === "fb-1728117038875206")?.post;
    if (!post || post.cover || post.origin !== "Facebook") return;
    const matches: (typeof robotScenes)[number]["family"][] = [];
    for (const { family, frame, digest, region } of robotScenes) {
      if (!post.frames.some(([n]) => n === frame)) continue;
      const file = path.join(root, post.key, String(frame).padStart(3, "0") + ".jpg");
      const data = await fs.readFile(file).catch(() => null);
      if (!data || createHash("sha256").update(data).digest("hex") !== digest) continue;
      const ref = sharp(data);
      const rgb = await (region ? ref.extract(region) : ref).resize(12, 16, { fit: "fill" }).raw().toBuffer();
      if (views.some(v => sameRobotView(v, rgb))) matches.push(family);
    }
    if (matches.length === 1) return matches[0];
  } catch { return; }
}

export function closestScene(views: Buffer[], shots: Shot[]) {
  let best: Shot | undefined;
  // Allow a changed subtitle or moving hands only with a wide separation
  // from every other post. Store backgrounds repeat across unrelated ads.
  let min = 22 * 576;
  const byPost = new Map<string, number>();
  for (const { length } of views) if (length !== 576) return;
  for (const shot of shots) {
    const { key } = shot.post;
    for (const pixels of views) {
      let dist = 0;
      for (let i = 0; i < 576; i++) {
        dist += Math.abs(pixels[i] - shot.rgb[i]);
        if (dist >= min + 10 * 576) break;
      }
      if (dist < (byPost.get(key) ?? Infinity)) byPost.set(key, dist);
      if (dist < min) { min = dist; best = shot; }
    }
  }
  const lead = (min < 17 * 576 ? 2 : 9) * 576;
  if (!best || [...byPost].some(([key, d]) => key !== best!.post.key && d <= min + lead)) return;
  return best;
}

export type Scene = {
  origin: Post["origin"];
  title: string;
  image: string;
  cover: boolean;
  details?: string[];
};

async function readFrame(root: string, post: Post, position: number) {
  const frame = post.frames[position];
  if (!frame) return;
  const file = path.join(root, post.key, String(frame[0]).padStart(3, "0") + ".jpg");
  const data = await fs.readFile(file).catch(() => null);
  if (!data?.length || data.length > 600_000 || data[0] !== 255 || data[1] !== 216) return;
  return "data:image/jpeg;base64," + data.toString("base64");
}

export async function findPublicationScene(bytes: Buffer): Promise<Scene | undefined> {
  try {
    const root = directory();
    loading ??= loadShots(root).finally(() => { loading = undefined; });
    const [views, shots] = await Promise.all([screenViews(bytes), loading]);
    const view = closestScene(views, shots);
    if (!view) return;
    const { post, position } = view;
    const image = await readFrame(root, post, position);
    if (!image) return;
    // The opening often names the product. Nearby shots can show a label or a
    // different angle. Never mix posts, or treat these shots as catalog references.
    const positions = post.cover ? [] : [...new Set([0, position - 2, position + 2])]
      .filter(i => i !== position && i >= 0 && i < post.frames.length);
    const frames = await Promise.all(positions.map(i => readFrame(root, post, i)));
    const details = [...new Set(frames.filter((s): s is string => !!s && s !== image))];
    return { origin: post.origin, title: post.text, cover: post.cover, image, details };
  } catch { return; } // Offline discovery cannot block the normal catalog matcher.
}
