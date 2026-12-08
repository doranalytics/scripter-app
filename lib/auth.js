import { timingSafeEqual } from 'node:crypto';

// There is no sign-in, by the owner's choice: this is a personal tool and the plain address
// should open on any of his devices. Requests are accepted only from the page itself, which
// keeps other sites and simple scripts from using the API. That is a courtesy check, not real
// protection: anyone who opens the address in a browser can read and change the scripts.
function fromThisSite(request) {
  const host = new URL(request.url).host;
  if (request.headers.get('sec-fetch-site') === 'same-origin') return true;
  for (const name of ['origin', 'referer']) {
    const value = request.headers.get(name);
    try { if (value && new URL(value).host === host) return true; } catch {}
  }
  return false;
}

// The key still works, for tools that reach the API from outside a browser.
function hasKey(request) {
  const expected = process.env.PAGE_KEY;
  const given = request.headers.get('x-page-key');
  if (!expected || !given) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export const allowed = (request) => fromThisSite(request) || hasKey(request);

export const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

export const denied = () => json({ error: 'Open the page in a browser to use it.' }, 401);
