import { after } from 'next/server';
import { allowed, denied, json } from '@/lib/auth.js';
import { AlreadyShipped, BOXES, finish, MAX_CHARS, ship, validId, waiting } from '@/lib/scripts.js';

function boxOf(request) {
  const box = new URL(request.url).searchParams.get('box') || 'scripts';
  return BOXES.includes(box) ? box : null;
}
const noBox = () => json({ error: 'Unknown box.' }, 400);
const failed = (error) => json({ error: error.message || 'Something went wrong.' }, 503);

// The GitHub copy is a backup, so it runs after the page has its answer and never slows it down.
const backUp = (job) => after(() => job().catch((error) => console.error('GitHub backup failed:', error)));

export async function GET(request) {
  if (!allowed(request)) return denied();
  const box = boxOf(request);
  if (!box) return noBox();
  try {
    return json({ scripts: await waiting(box) });
  } catch (error) {
    return failed(error);
  }
}

export async function POST(request) {
  if (!allowed(request)) return denied();
  const box = boxOf(request);
  if (!box) return noBox();
  const { text, id: existing, from } = await request.json().catch(() => ({}));
  if (existing !== undefined && !validId(existing)) return json({ error: 'Unknown script.' }, 400);
  if (from !== undefined && !BOXES.includes(from)) return noBox();
  if (typeof text !== 'string' || !text.trim()) return json({ error: 'Nothing to ship.' }, 400);
  if (text.length > MAX_CHARS) return json({ error: 'That script is too long to ship.' }, 413);
  try {
    const { script, backup } = await ship(text.trim(), box, existing, from);
    backUp(backup);
    return json({ id: script.id, shippedAt: script.shippedAt }, 201);
  } catch (error) {
    if (error instanceof AlreadyShipped) return json({ error: error.message }, 409);
    return failed(error);
  }
}

export async function DELETE(request) {
  if (!allowed(request)) return denied();
  const id = new URL(request.url).searchParams.get('id');
  const box = boxOf(request);
  if (!box) return noBox();
  if (!validId(id)) return json({ error: 'Unknown script.' }, 400);
  try {
    const { backup } = await finish(id, box);
    backUp(backup);
    return json({ done: true });
  } catch (error) {
    return failed(error);
  }
}
