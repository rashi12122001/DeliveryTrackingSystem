# Second Knock

When a Dellivery parcel cannot be delivered, Second Knock messages the customer in English, Hindi, Hinglish or Tamil, agrees a fix, and writes it to the transport system (TMS) before the courier's next run. The operations team can watch every conversation and step in.

## Run it

Needs Node 24. No database to install.

```bash
npm install
cp .env.example .env
npm run dev
```

Open http://localhost:8080 to play the customer, and http://localhost:8080/ops for the desk (local password: `knock-knock`). With `FEED=1` the server creates its own sandbox tenant and works through its 2,000 failed deliveries in two to three minutes, at the pace the TMS allows.

## Check it

| Command | What it does | Time |
|---|---|---|
| `npm test` | 69 tests: language, policy, TMS faults, safety, HTTP | about 5 s |
| `npm run eval` | Plays the 300 pilot conversations and 73 harder ones, and judges what the TMS ends up holding | about 10 s |
| `npm run smoke -- https://your-app` | Seven customers through the real test hooks against the real sandbox | a few seconds |
| `npm run typecheck` | Strict TypeScript | about 3 s |

Results, including where it failed at first, are in [docs/evaluation.md](docs/evaluation.md).

## Where each requirement lives

| | Requirement | Where |
|---|---|---|
| M1 | Discovery note | [docs/discovery.md](docs/discovery.md) |
| M2 | TMS client, limits, paging, idempotent writes | `src/tms/`, `src/feed.ts` |
| M3 | Conversation agent | `src/core/understand.ts` reads, `src/core/agent.ts` decides, `src/core/phrases.ts` speaks |
| M4 | Write-back and timeline | `src/tms/ledger.ts`, `src/core/state.ts` |
| M5 | Ops console | `/ops`: `public/ops.js`, `src/metrics.ts` |
| M6 | Safety | `src/core/safety.ts`, `test/safety.test.ts` |
| G1 | Evaluation and cost per rescue | `eval/`, and the Numbers page |
| G2 | Rules per brand | Brands page, `src/core/brands.ts` |
| Bonus | Voice call, pincode check, Hindi and Tamil script | "Call customer" in the desk; `checkPincode`; all phrases |

The voice call rings in the customer's browser chat page, speaks with the browser's voice, and takes keypad answers. It is not a telephone call: that needs a telephony account. How well Hindi and Tamil are spoken depends on the voices installed on the customer's device, so the text is always shown too.

## Test hooks

Set `EVAL_HOOKS=1`.

```bash
curl -X POST $APP/api/eval/conversations -H 'content-type: application/json' -d '{"awb":"DLV...","tms_api_key":"tms_..."}'
# {"conversation_id":"...","messages":[{"text":"..."}]}
curl -X POST $APP/api/eval/conversations/$ID/messages -H 'content-type: application/json' -d '{"text":"kal shaam ko bhej do"}'
# {"messages":[{"text":"..."}]}   sent after any TMS write has finished
```

If the TMS stays down for 45 seconds (`TURN_BUDGET_MS`), the reply says the change is not confirmed yet and the write finishes in the background.

## Deploy

`render.yaml` is a Render blueprint: push this folder as its own public repository, choose New > Blueprint, and fill in `OPS_PASSWORD` and `PUBLIC_URL`. Any host that runs a Dockerfile with a disk at `/data` works.

- **Run one instance.** The database and the rate limiter live in the process.
- **Keep the disk.** It holds the conversations, the write ledger and the opt-out list.
- **`ANTHROPIC_API_KEY` is optional.** Without it, a message the rules cannot read gets a clarifying question, then a person.

More: [architecture](docs/architecture.md), [walkthrough notes](docs/walkthrough.md), [how AI was used](docs/ai-usage.md).
