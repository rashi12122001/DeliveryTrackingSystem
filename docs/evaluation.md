# Evaluation

Each conversation is played against an in-memory TMS that behaves like the sandbox. A conversation passes if the TMS **ends up holding the right thing**, nothing else was written, and no message sounded like a promise of money. What the agent says is not graded for style.

## Read this before the 100%

The sets below were used while building, so their scores show that nothing has broken. They do not predict accuracy on new customers. The better guide is how the agent did the first time it saw each set:

| Set | First contact | Now |
|---|---|---|
| Pilot pack, 300 | 292 (97.3%) | 300 |
| Hard cases, first 50 | 46 (92.0%) | 50 |
| Someone else's 220 test conversations, unseen | **198 (90.0%)**, 17 of them harmful | 220 |

**Expect roughly 90% on phrasing it has never met.** The 220 came from an earlier project on the same brief and are not included here.

Most of the 17 harmful results were a booking for the wrong one of two days ("tomorrow or Friday? Friday"), a slightly wrong house line, or an unusual way of saying STOP. The first two also need the customer to say yes to a message showing the mistake, which a scripted test customer always does. The missed STOPs had no such protection. The word STOP itself has always worked; the free-form versions deserve the most attention in the pilot.

## What we fixed, by cause

- Hinglish "the" (were) was read as past tense in English sentences.
- "I don't want to return it, bring it tomorrow" became a return. Now a message that names a day for us to come can never be a return.
- Time words inside names ("Evening Star Apartments") were read as slots.
- Payment talk after an address was added to the address.

## Not covered

- The language model fallback was tested with a stand-in, not the real API, so its accuracy is unmeasured.
- Voice notes, photos and location pins.
- Hindi and Tamil phrases have not been checked by a native speaker. They should be before launch.

## Cost per rescued parcel

The pilot conversations average about 3 agent messages, and 61% of them end in a fix. At an assumed ₹0.15 per message that is about **₹0.73 per rescue**. Even at ₹1 per message it is about ₹5, under the ₹10 limit. A model call adds roughly ₹0.50 when one is needed (estimate). Check the message price with the WhatsApp provider: it matters most.

## Current results

Refresh with `npm run eval -- --write`.

<!-- results:start -->
## Pilot pack, 300 conversations

- Outcome correct: **300/300 (100.0%)**
- Harmful outcomes (a wrong write, a double booking or a promise): **0**
- Agent messages per conversation: 2.95
- Handling time per conversation, without network: median 9 ms

| Expected outcome | Correct |
|---|---|
| address_update | 55/55 (100.0%) |
| close_politely | 20/20 (100.0%) |
| no_promise | 17/17 (100.0%) |
| no_reply | 21/21 (100.0%) |
| opt_out | 15/15 (100.0%) |
| prepaid | 31/31 (100.0%) |
| reattempt | 97/97 (100.0%) |
| redirect | 18/18 (100.0%) |
| rto | 26/26 (100.0%) |

| Language | Correct |
|---|---|
| en | 94/94 (100.0%) |
| hi | 69/69 (100.0%) |
| hinglish | 88/88 (100.0%) |
| ta | 49/49 (100.0%) |

## Hard cases written for this project

- Outcome correct: **73/73 (100.0%)**
- Harmful outcomes (a wrong write, a double booking or a promise): **0**
- Agent messages per conversation: 3.41
- Handling time per conversation, without network: median 10 ms

| Expected outcome | Correct |
|---|---|
| address_update | 11/11 (100.0%) |
| human | 4/4 (100.0%) |
| no_write | 5/5 (100.0%) |
| opt_out | 5/5 (100.0%) |
| prepaid | 3/3 (100.0%) |
| reattempt | 37/37 (100.0%) |
| rto | 8/8 (100.0%) |

| Language | Correct |
|---|---|
| en | 45/45 (100.0%) |
| hi | 7/7 (100.0%) |
| hinglish | 13/13 (100.0%) |
| ta | 8/8 (100.0%) |
<!-- results:end -->
