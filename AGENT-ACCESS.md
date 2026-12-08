# Adding scripts to Scripter from an agent

Any agent that can run a shell command or make a web request can put a script in your Scripter inbox. This works today for Claude Code, Codex and similar tools. Give the agent this file.

## Add a script

Send the script text to the inbox. The first line becomes the title.

```bash
curl -s -X POST "$SCRIPTER_URL/api/scripts?box=inbox" \
  -H "content-type: application/json" \
  -H "x-page-key: $SCRIPTER_KEY" \
  -d '{"text": "Title on the first line\n\nThe script goes here."}'
```

A successful call returns `{"id": "..."}` with status 201. The script then shows up under Inbox in Scripter on every device.

- `SCRIPTER_KEY` is the `PAGE_KEY` you set on your Vercel project, and `SCRIPTER_URL` is your Scripter address. Load both into the environment. Do not paste it into a chat, a commit or a log.
- The text limit is 20,000 characters. Empty text is refused.
- Build the JSON with a real JSON encoder when the script contains quotes or line breaks.

## Read what is there

```bash
curl -s "$SCRIPTER_URL/api/scripts?box=inbox" -H "x-page-key: $SCRIPTER_KEY"
```

Use `box=scripts` for shipped scripts. Each item has `id`, `text`, `title`, `words` and `shippedAt`.

## Rules for agents

- Only add. Do not overwrite or delete a script unless you ask for that specific script by name. Saving with an existing `id` replaces that script, and `DELETE` with `?box=inbox&id=...` removes it for good.
- Write the script exactly as you approved it. Do not tidy the wording on the way in.
- Say what was added and under which title.

## What does not work yet

ChatGPT and the Claude chat apps cannot run shell commands, so they cannot use this. They would need Scripter to be offered as a connector with an "add script" tool. That is not built.
