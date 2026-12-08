# SkillGraph

Turns your ChatGPT, Claude and Claude Code conversations into `SKILL.md`, `AGENTS.md` and a temporal knowledge graph, using DeepSeek (`deepseek-flash`).

No login. Conversations are parsed and scrubbed in the browser and never stored on the server; only the generated results are saved under an anonymous workspace id.

## Pipeline

| # | Stage | Runs on | Output (viewable + downloadable as JSON) |
|---|---|---|---|
| 1 | Parse | browser | conversations from `.zip` / `conversations.json` / `.jsonl` (max 100) |
| 2 | Scrub | browser | redacted conversations + list of what was removed |
| 3 | Extract | deepseek-flash, fast | observations with quotes, entities, relations |
| 4 | Filter | browser | kept vs dropped (ungrounded quote, assistant-originated, temporary, generic) |
| 5 | Merge | deepseek-flash, thinking | items with evidence; changed preferences marked superseded |
| 6 | Write skills | deepseek-flash, thinking | one SKILL.md per procedure |
| 7 | Knowledge graph | browser | entities + facts; newer facts expire contradicted ones |

Then: Review (accept / edit / reject) → Export (zip, or the saved workspace link).

## Setup

```bash
npm install
cp .env.example .env.local   # add your DEEPSEEK_API_KEY
npm run dev                  # http://localhost:5173 (serves /api too)
npm test
npm run build
```

Environment variables:

- `DEEPSEEK_API_KEY` (required): server-side only, never sent to the browser.
- `BLOB_READ_WRITE_TOKEN`: Vercel Blob store for saved workspaces. Set automatically when you connect a Blob store to the Vercel project. Locally, workspaces are written to `.data/`.
- `BLOB_ACCESS`: `private` (default) or `public`, matching the Blob store.
- `DEEPSEEK_BASE_URL`: optional, defaults to `https://api.deepseek.com`.

## Layout

- `api/`: Vercel functions: `llm.ts` (model stages; prompts live on the server), `workspace.ts` (save/load results).
- `server/`: DeepSeek client, prompts + output validation, storage.
- `src/lib/`: parsing, scrubbing, filtering, pipeline runner, workspace store, file generation.
- `src/kg/`: temporal knowledge graph engine.
- `src/pages/`: Landing, Import, Process, Review, Graph, Export.
