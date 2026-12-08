# Scripter

A simple script page for short videos. Write a script on your computer, hit Ship, then on your phone open Shipped, tap Copy and paste it into a teleprompter (like the one in Instagram's Edits app).

Made by Doranalytics: https://doranalytics.ai/scripter

## What it does

- **Write.** One plain page. It saves about a second after you stop typing. The bottom left shows the word count and the estimated Reel time.
- **Inbox.** Every script you have not shipped. Switch between them, start a new one, or delete one (two clicks).
- **Ship.** Moves the script from the Inbox to Shipped and clears the page.
- **Shipped.** Everything shipped, each with a Copy button. Clicking a script's name brings it back to the page.
- **Edit with AI, only when asked.** Select text and a small Edit button appears. Say what should change, then Use it, Try again or Discard.
- **Undo and Redo.** Buttons and Cmd+Z.

The same page runs on a computer and a phone. Your scripts live in your own Vercel Blob store, not on the device. Whichever device saved last wins.

## Read this first: there is no sign-in

Scripter opens instantly on any device because it has no login. That means **anyone who has your address can read, change and delete your scripts.** The API only accepts requests from the page itself (or ones carrying `PAGE_KEY`), which stops other sites and simple bots and nothing more. Keep your address private, and do not put anything secret in a script.

## Set it up

The easy way: copy the install prompt at https://doranalytics.ai/scripter and paste it into Claude Code. It does the steps below with you.

By hand:

1. Install git and Node 20 or newer.
2. `git clone https://github.com/doranalytics/scripter-app scripter && cd scripter && npm install`
3. Make a free Vercel account and link the folder: `npx vercel link`
4. On vercel.com, open the project's **Storage** tab, create a **Blob** store and connect it to the project. That sets `BLOB_READ_WRITE_TOKEN`.
5. `npx vercel env pull .env.local`, then add `SCRIPT_PREFIX=dev-` to `.env.local` so local runs use their own boxes and never touch your real scripts.
6. `npm run dev` and try it.
7. `npx vercel deploy --prod`. Open the address on your phone and add it to your home screen.

### Optional settings

| Variable | What it does |
|---|---|
| `AI_GATEWAY_MODEL` | The model for Edit with AI, through Vercel's AI Gateway. Default: Claude Sonnet, falling back to Gemini Flash. |
| `PAGE_KEY` | Lets tools and agents use the API from outside the browser. See `AGENT-ACCESS.md`. |
| `GITHUB_TOKEN`, `GITHUB_REPO` | Keeps a copy of every shipped script as a Markdown file in a GitHub repo of yours (`owner/name`). |

## How it is built

- Next.js 16, React 19, Tailwind 4, shadcn/ui on Base UI. The whole interface is `app/page.tsx`.
- `app/api/scripts/route.js` lists, saves and deletes. `app/api/help/route.js` does the AI edit.
- `lib/scripts.js` stores each script as a small JSON file in a private Vercel Blob store, in boxes: `inbox`, `scripts` (shipped) and `done`.
- `lib/auth.js` is the request check described above.

`npm test` runs the tests.

## Known limits

- Nothing is saved while offline. The status line says "Not saved" when a save fails.
- Reel time is an estimate at 160 words a minute until you set your pace by clicking the word count.
- Lists load every script in full, so they get slow once Shipped holds a few hundred.

## License

MIT. See `LICENSE`.
