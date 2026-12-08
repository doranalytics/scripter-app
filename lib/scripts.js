import { del, get, head, list, put } from '@vercel/blob';
import { randomBytes } from 'node:crypto';
import { drop, keep } from './github.js';

// 'inbox' holds scripts being written, 'scripts' holds shipped ones ready to film,
// and 'done' keeps the filmed ones so nothing shipped is ever thrown away.
export const BOXES = ['scripts', 'inbox', 'done'];
// Set only for local development, so trying things out never touches the real scripts.
const PREFIX = process.env.SCRIPT_PREFIX || '';
const ID = /^\d{8}T\d{6}Z-[a-f0-9]{8}$/;
export const MAX_CHARS = 20000;

export const validId = (id) => typeof id === 'string' && ID.test(id);
export const wordCount = (text) => (text.trim().match(/\S+/g) || []).length;
export const titleOf = (text) => (text.trim().split('\n')[0] || 'Untitled').replace(/^[#*\-\s]+/, '').slice(0, 80);

export function newId(now = new Date()) {
  const stamp = now.toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
  return `${stamp}-${randomBytes(4).toString('hex')}`;
}

// Each script is its own file in the Vercel Blob store, in a folder per box.
const pathOf = (box, id) => `${PREFIX}${box}/${id}.json`;

const described = (s) => ({ ...s, title: titleOf(s.text), words: wordCount(s.text) });

// Passing the id of an existing script saves over it, which is how a draft is kept as it changes.
// Passing `from` moves the script out of that box in the same step, so shipping or filming is one
// request and a script is never in two boxes or none.
// Copying to GitHub is returned as a separate job so the caller can run it after responding.
const exists = (path) => head(path).then(() => true, () => false);

// Thrown when a draft is saved after the same script was shipped or filmed on the other device.
export class AlreadyShipped extends Error {}

export async function ship(text, box = 'scripts', existingId, from) {
  // A plain save of an existing draft must not put back a script the other device already moved on.
  if (box === 'inbox' && existingId && !from) {
    const moved = await Promise.all([exists(pathOf('scripts', existingId)), exists(pathOf('done', existingId))]);
    if (moved.some(Boolean)) throw new AlreadyShipped('That script was shipped from your other device.');
  }
  const id = existingId || newId();
  const script = { id, text, shippedAt: new Date().toISOString() };
  await put(pathOf(box, id), JSON.stringify(script), {
    access: 'private', contentType: 'application/json', addRandomSuffix: false, allowOverwrite: true,
  });
  if (from && from !== box) await del(pathOf(from, id));
  const backup = async () => {
    await keep(box, described(script));
    if (from && from !== box) await drop(from, id);
  };
  return { script, backup };
}

export async function waiting(box = 'scripts') {
  const { blobs } = await list({ prefix: `${PREFIX}${box}/`, limit: 1000 });
  const scripts = (await Promise.all(blobs.map(async ({ pathname }) => {
    const result = await get(pathname, { access: 'private', useCache: false });
    if (result?.statusCode !== 200) return null;
    return JSON.parse(await new Response(result.stream).text());
  }))).filter(Boolean);
  return scripts.sort((a, b) => b.id.localeCompare(a.id)).map(described);
}

export async function finish(id, box = 'scripts') {
  await del(pathOf(box, id));
  return { backup: () => drop(box, id) };
}
