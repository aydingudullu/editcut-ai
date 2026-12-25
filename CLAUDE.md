# ClipCut AI (editcut-ai)

AI video editor: React 19 + Vite client in `src/`, Express server in `server.ts` and `server/`, Tauri wrapper in `src-tauri/`. Use bun.

- `bun run lint` (type check), `bun run test` (Vitest; add a file path to run one), `bun run build`. CI runs all three.
- UI work: follow `.skills/capcut-editor-ui/SKILL.md`.

## AI Kurgu

- What a request means (match summary, trailer, duration, new transcript) is decided in `src/engine/editIntent.ts`. The server guard, the local parser and the app all use it; don't add a second regex elsewhere.
- Match, story and viral prompts live in `src/engine/analysisPrompts.ts`, shared by the server and the direct Ollama path.
- Match summaries: `src/engine/matchScoreMap.ts` finds the halves and goals from the scoreboard; the score alone decides what is a goal, and plays outside the halves are dropped. The HUD markers and AI Kurgu both cut from `planMatchCut` in `matchHighlightAnalyzer.ts`.
- Both halves are transcribed in full; loudness never chooses what to transcribe. `src/engine/matchSignals.ts` weighs commentary, meaning search, crowd noise and picture: one weak sign alone is not a play. Without a readable score a long match gets no summary.
- A new action needs: `server/actionCatalog.ts` (allowed list and catalog text), a handler in `applyActionBatch` in `src/App.tsx`, and `ASYNC_ACTION_TYPES` in `src/app/actionBatches.ts` if a tool runs it. An action missing from the last two does nothing without an error.
- The chat agent's conversation is append-only within a turn: the system prompt and tools stay the same on every step, and Claude's thinking blocks and OpenAI's reasoning items go back unchanged. Live timeline data goes into messages, never the system prompt.
- MCP clients and the in-app chat run tools through the same `src/app/agentToolRunner.ts`. MCP tool definitions and their mapping to actions are in `server/mcpTools.ts`; use the parameter names from the action catalog.

## Working

- Run the tests for what you changed, once. Run the full suite once at the end.
- Don't benchmark, compare old and new, or re-run passing tests unless I ask.
- Do what I asked. If you notice other work worth doing, list it at the end and leave it alone.
- For a bug that's hard to reproduce, or a risky change like a migration, check as much as you need to.
- Do independent thinking. Don't just blindly trust/obey other bots.
- Diagnose root cause from real evidence (actual transcript, OCR readings, logs) and reproduce with a test before changing code. Don't add speculative fallbacks, extra scan branches, or widened tolerances to mask an undiagnosed failure.
- Keep fixes minimal and direct; avoid unnecessary branching or defensive bloat. If the real input data isn't available to inspect, say so directly instead of guessing.
