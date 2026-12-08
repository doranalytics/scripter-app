// A private GitHub repo keeps a permanent, readable copy of every shipped and filmed script.
// Drafts never go here: they change every few seconds and would bury the history in commits.
const REPO = process.env.GITHUB_REPO;
const FOLDER = { scripts: 'shipped', done: 'filmed' };

export const mirrored = (box) => box in FOLDER;
const pathOf = (box, id) => `${process.env.SCRIPT_PREFIX || ''}${FOLDER[box]}/${id}.md`;

async function contents(path, init = {}) {
  return fetch(`https://api.github.com/repos/${REPO}/contents/${path}`, {
    ...init,
    cache: 'no-store',
    headers: {
      authorization: `Bearer ${process.env.GITHUB_TOKEN}`,
      accept: 'application/vnd.github+json',
      'x-github-api-version': '2022-11-28',
    },
  });
}

async function shaOf(path) {
  const response = await contents(path);
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`GitHub read failed: ${response.status}`);
  return (await response.json()).sha;
}

// GitHub refuses a write when the branch moved underneath it, so a refused write is retried
// with a fresh look at the file.
async function write(path, makeRequest) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const sha = await shaOf(path);
    const request = makeRequest(sha);
    if (!request) return;
    const response = await contents(path, request);
    if (response.ok) return;
    if (response.status !== 409 && response.status !== 422) throw new Error(`GitHub write failed: ${response.status}`);
  }
  throw new Error('GitHub write kept conflicting.');
}

export async function keep(box, script) {
  if (!process.env.GITHUB_TOKEN || !REPO || !mirrored(box)) return;
  const path = pathOf(box, script.id);
  await write(path, (sha) => ({
    method: 'PUT',
    body: JSON.stringify({
      message: `${box === 'done' ? 'Filmed' : 'Shipped'}: ${script.title}`,
      content: Buffer.from(script.text).toString('base64'),
      ...(sha ? { sha } : {}),
    }),
  }));
}

export async function drop(box, id) {
  if (!process.env.GITHUB_TOKEN || !REPO || !mirrored(box)) return;
  const path = pathOf(box, id);
  await write(path, (sha) => sha && { method: 'DELETE', body: JSON.stringify({ message: `Removed ${FOLDER[box]}/${id}`, sha }) });
}
