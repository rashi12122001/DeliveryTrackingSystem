# Discovery note: NDR rescue pilot

**For:** Ritu Malhotra, Head of Last-Mile Operations. **Sources:** client brief, kick-off call, 2,000 NDR events, 300 sample conversations, and hands-on tests of the TMS sandbox on 23 December 2026.

## The problem

About 18% of cash-on-delivery parcels fail on the first attempt. Forty people call those customers from a spreadsheet and reach about 35%, usually after the courier has already started the return. Each return costs the brand ₹150 to ₹200. The delay does the damage: most of these failures can be fixed with one short exchange, if it happens in time.

## Users

| Who | Needs |
|---|---|
| Customer | To answer in their own language in under a minute, and not be chased |
| NDR desk (Fatima's team) | To see only the conversations that need a person, with the full story |
| Head of operations (Ritu) | To know how many parcels were rescued and what each rescue cost |
| TMS team (Karan) | No double bookings, and no more than 30 requests a minute |
| Legal | No phone numbers or addresses sent to AI vendors; STOP is final |

## Today and in the pilot

**Today:** attempt fails → event sits in the TMS → someone copies it to a sheet → calls, mostly unanswered → outcome typed in late, or the parcel is already going back.

**Pilot:** attempt fails → chat message on the next poll → customer replies → agent repeats the plan back → customer says yes → TMS updated → courier sees it on the next run. No answer after one reminder → the desk.

## What the data says

- Most failures are fixable: 38% customer not reachable, 23% address, 14% asked for another day, 12% cash not ready. Only 13% are refusals.
- 31% of events have no preferred language, so the agent has to follow the customer's own words.
- Half of the events are already second attempts. The next one is likely to be the last chance.

## How we will measure it

| Measure | Now | Target, week 4 | How |
|---|---|---|---|
| RTO rate, pilot brands | 31% | below 24% | TMS final status, against brands not in the pilot |
| Re-attempt success | not known | above 70% | Delivered ÷ re-attempts booked by the agent |
| Median time to resolve | not known | under 2 hours | First message to TMS update |
| Reached within 30 minutes | not known | above 95% | Failed attempt to first message |
| Cost per rescued parcel | not known | under ₹10 | Messages and model calls ÷ rescues |
| **Must stay at zero** | | 0 | Double bookings, promises of money, messages after STOP |

"Rescued" on the console means the customer confirmed a fix and the TMS has it. It is an early signal, not a delivery. The first two measures need the courier's final status, which the sandbox does not provide.

## Scope

**In:** all five failure reasons, four languages, new slot, corrected address with a pincode check, switch to prepaid, confirmed return, one reminder, opt-out, desk with takeover, rules per brand, numbers, and a keypad call in the browser.

**Out, and why:** real WhatsApp and telephone lines (template approval and accounts take longer than five days); refunds and discounts (nobody may promise them); choosing courier routes; editing the order; more than one server (the load is about 30 requests a minute).

## Risks

| Risk | What we do |
|---|---|
| The TMS applies a write but the reply is lost | Each write is saved with a key before sending; every retry reuses it; if all replies are lost, we read the shipment back |
| The TMS accepts a booking after a confirmed return (tested) | The agent refuses and passes the case to a person |
| A reused key with a different slot is silently ignored (tested) | The key covers the slot and a revision number |
| The agent misunderstands | Nothing is written without a clear yes; three unread messages in a row go to a person |
| The desk and the agent act on the same parcel | Shipment is checked again before booking; takeover silences the agent |
| Fewer customers answer chat than expected | Watch the reply rate from day one; turn on the call for silent customers per brand |

## Questions for Dellivery

1. Does a corrected address need a new slot, or does the courier go on the next run anyway? We ask the customer for a day.
2. When exactly do the three slots end? We assumed noon, 4 pm and 9 pm.
3. Does STOP cover one parcel or the person? We treat it as the person.
4. Can we get final delivery status? Without it, the two main targets cannot be measured.
