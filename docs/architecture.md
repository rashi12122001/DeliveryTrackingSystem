# Architecture

```
TMS feed (poll, webhook hint) ──► Service ──► agent ──► customer chat / browser call
                                    │           │
                                    │           └─ yes from the customer
                                    ▼                    ▼
                               event log            write ledger ──► TMS
                                    │
                                    └──► desk: list, timeline, takeover, numbers
```

One Node process, one SQLite file, one runtime dependency (the Anthropic SDK, used only if a key is set).

## Four decisions that shape the code

**1. The timeline is the state.** Everything that happens to a parcel is an event in an append-only table; database triggers refuse edits. `apply()` in `src/core/state.ts` turns events into state and is the only code that does. The desk's timeline and the agent's memory cannot disagree, and "why did it do that?" is answered by reading the log. A test replays a conversation and compares.

**2. The rules read, the policy decides, fixed phrases speak.** `understand.ts` turns a message into a `Reading`: day, slot, address parts, intents. `agent.ts` decides from the reading and the state. `phrases.ts` holds every sentence the agent can say. A model that never writes to customers cannot promise a refund.

**3. The model may suggest, only the customer may confirm.** If the rules find nothing in a message, Claude labels it, using the same `Reading` type. A yes from the model is never accepted as consent: the agent asks again. A model outage costs one clarifying question.

**4. Every TMS change goes through the ledger.** `src/tms/ledger.ts`:

- The intent and its idempotency key are saved before anything is sent, so a crash cannot forget a write.
- Every retry uses the saved key, including after a restart.
- The key covers the payload, because the TMS silently ignores a different payload under an old key. It also covers a revision number, because otherwise morning → evening → morning would replay the first booking and change nothing.
- If all retries are lost, the shipment is read back. If it shows the change, the write is done.
- If more than three minutes have passed since we last looked, the shipment is checked before booking, in case the desk changed it.

## TMS limits

Each TMS key has its own limiter: 28 requests in any 60 seconds, two below the documented limit because the clocks differ. Customers waiting for an answer go ahead of polling, and polling may use two thirds of the budget at most. `Retry-After` pauses everyone using that key. Polling is the source of truth; the webhook only makes it faster, and its body is never trusted: we take the AWB and read the NDR ourselves.

## Privacy

- The phone number from the TMS is hashed and masked on arrival, and never stored raw. A different number that a customer types in the chat is kept, because the courier needs it: it goes into the TMS booking note, or to the desk if the visit is already booked. It is masked in logs, and a message with a mobile number in it is masked before anything goes to the model.
- Messages that look like an address are not sent to the model at all. Others are masked first: names, numbers, emails, order ids, and known address parts.
- Logs pass through the same masking.
- TMS keys are encrypted at rest. Chat links contain 128 random bits.
- Addresses are stored in plain text in the database, because the desk needs them. Encrypt the disk.
- The default model, Claude Opus 5.6, requires 30-day retention at Anthropic. Legal should approve that, or change `LLM_MODEL`, before a key is set in production.

## Changing the address, and places we cannot reach

The client's data has no distance rule. The only coverage check it gives is the TMS pincode endpoint, so that decides. If the pincode is not served, or the place is outside India, the customer can send another address, keep the old one, or return the parcel. A move to another city is allowed if the pincode is served; it is named in the confirmation and flagged on the timeline. Whether the parcel can reach the new city by the chosen day is a question for Karan: the sandbox does not say.

## Known limits

- One instance only. More would need Postgres and a shared limiter.
- STOP covers the person for the real feed, but one parcel for demo and test conversations, because the sandbox gives every test parcel the same phone number.
- If the disk is lost, so is the local opt-out list. The TMS still marks the parcels that were opted out.
- "Leave it with my neighbour" is not understood as a delivery instruction.
- Tamil typed in English letters is understood, and answered in Tamil script.
- The desk shares one password, so the timeline says "Desk", not who.
