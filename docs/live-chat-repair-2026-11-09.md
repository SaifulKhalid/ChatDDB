# Live chat repair — 9 November 2026

## Result

Repaired and verified **https://chat.labddb.workers.dev/**. The live `chat` Worker now runs version **`4b54b698-eec4-407a-89f1-cc1bf119083c`**, deployment **`8576b6fe-8dcc-4634-a30b-4f6f25597d2e`**. Its previous version was `62c09233-91b2-481f-9eef-61bdda0d703b`.

The current checkout's default Wrangler target is `chatddb-f5`. The live `chat` Worker contains an older implementation, so it received a narrow patch built from its downloaded code. This preserved the existing frontend, database, storage, secrets, compatibility date and runtime settings. The shared protocol fix is also integrated into this checkout's active provider adapter.

## Diagnosis

The marked live request exposed three problems:

1. AgentRouter rejects `/v1/chat/completions` for the configured model and explicitly requires `/v1/responses`.
2. The fallback was configured at `https://freemodel.dev/v1`, which returns a website 404 for API requests.
3. The legacy chat route rethrows `UpstreamError`, while its HTTP boundary only formats `ApiError`; exhausted upstream failures therefore became the generic HTTP 500.

Image testing also found the live registry's explicit `vision: false` flag. After verifying image analysis through the Responses endpoint on a staged version, the live model's image capability was enabled.

## Changes

- `worker/adapters/responses.ts` retries an explicit protocol rejection at the same gateway's `/responses` endpoint. Other successes and errors retain the existing behavior.
- Message history, image inputs, function calls/results, token limits and reasoning options are converted to the Responses request shape. `store: false` keeps conversation state under the application's existing database model.
- Responses output is translated into the existing chat response format. Streaming text, usage, tool calls, refusals, terminal errors and cancellation are handled. Completed output does not duplicate already streamed text, and truncated streams report an error.
- `worker/adapters/openai.ts` uses that helper for chat execution and route probes.
- The legacy live patch applies the same helper to chat and title generation, maps exhausted upstream errors to safe 502/429 responses, and enables the verified image capability.

`scripts/build-chat-hotfix.mjs` verifies the original bundle's SHA-256 before applying its limited replacements. The original snapshot, patch manifest and deployment API results are under the gitignored `.analysis/live-worker/` directory. The expected original bundle hash is `123f8df6362eca901979ac690f8495944e67cd2650129ca2268d0afd7f2154cb`.

## Validation

- `npm run test:responses`: 10 protocol regression tests passed, including fragmented UTF-8/SSE, tool results, failure handling and cancellation.
- `npm run test:provider`: 10 existing checks passed.
- `npm run test:orchestration`: 15 existing checks passed.
- Patched legacy chat and title functions passed their regression checks.
- The new Worker module passed an explicit TypeScript check; `npm run build` passed.
- `npm run lint` passed with three pre-existing React Fast Refresh warnings.
- Staged bindings and runtime metadata were compared with the original version and matched.

The staged version and then the direct production URL passed:

| User flow | Production evidence |
|---|---|
| Send a message | HTTP 200; `LIVE_AUDIT_OK 42` |
| Follow-up context | Recalled `cedar` |
| Reload and reopen history | Both saved replies restored |
| Edit a message | Regenerated `QA_EDIT_OK 15` |
| Mobile layout and history | No horizontal overflow; drawer opened and closed |
| Upload an image | HTTP 201 |
| Analyze the image | HTTP 200; “A blue square and a green circle.” |
| Reload the attachment | Stored thumbnail loaded successfully |
| Conversation title | Saved as “Live Audit Cedar Code Word” |

Production chat responses in this run started in approximately 2.3–2.7 seconds. The browser tests used the real signed-in session and live APIs. Staged requests used a version URL with the same production bindings and only test conversations/files.

Results: `shots/live-fix-2026-11-09/production/authenticated-report.json`. Screenshot: `shots/live-fix-2026-11-09/production/21-final.png`. The earlier failure report is retained under `shots/live-audit-2026-11-09/`.

## Remaining fallback configuration

FreeModel's published API base URL is **`https://api.freemodel.dev/v1`**, with `auto` documented as its routing model. An isolated, undeployed version forced the primary to fail and tested that configuration with the existing secret. It returned **401 `invalid_api_key`**. That diagnostic version was not promoted; the verified primary repair remains active.

Restoring this backup requires a valid `FREEMODEL_API_KEY`. Once available, set `FREEMODEL_BASE_URL` to `https://api.freemodel.dev/v1` and `FREEMODEL_MODEL` to `auto`, repeat the isolated failover test, and promote the configuration only after it succeeds. No secret values were exported into the report or source code.

## References

- [Responses migration: messages, items and tool results](https://developers.openai.com/api/docs/guides/migrate-to-responses)
- [Responses streaming events](https://developers.openai.com/api/docs/guides/streaming-responses)
- [Cloudflare real-time logs](https://developers.cloudflare.com/workers/observability/logs/real-time-logs/)
- [FreeModel API address and usage example](https://freemodel.dev/)
