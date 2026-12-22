# Walkthrough notes

## Role-play: "Your bot sent my courier on the wrong day"

1. **Own it.** "You are right to be angry. Give me the AWB and I will tell you what happened while we are on the line."
2. **Open the timeline.** It shows the customer's words, what the agent understood, the plan it repeated back, the customer's yes, and the TMS write with its number of tries.
3. **Say which of three things it was.**
   - *The agent misread, and the customer said yes without noticing.* Our fault. The message becomes a test case today, and we search the log for others like it.
   - *The customer changed their mind.* The timeline shows both bookings, each with its own yes.
   - *Someone else changed the shipment afterwards.* The TMS timeline has an entry that ours does not.
4. **Fix this parcel first.** Take over the conversation, agree the right slot with the customer, and correct it in the TMS.
5. **Limit the damage.** If it could be a pattern, switch off "Book a re-attempt" for that brand. Those cases go to the desk until it is fixed.
6. **Follow up in writing the same day:** how many parcels, what caused it, what stops it happening again.

Do not say "the AI made a mistake", or that it cannot happen again.

## Trade-offs

| Chose | Over | Because | Cost |
|---|---|---|---|
| Rules first, model second | Model for everything | Same input, same result; fast; private; almost free | New phrasing needs new rules |
| Fixed phrases | Generated replies | No promise can slip out | Sounds less natural |
| Always confirm | Acting on a clear request | A wrong booking gets a courier penalised | One extra message |
| SQLite, one process | Postgres and workers | 30 requests a minute is the ceiling anyway | No second instance |
| Browser chat and keypad call | WhatsApp and telephone | Approval takes longer than the placement | Must be swapped for a real rollout |
| Ask a person after a return is confirmed | Rebooking automatically | The TMS allows both at once, and the courier may already be moving | Some rescues wait for the desk |

## Week 1 of a real rollout

Start with two brands and one city, and keep a comparison group on the old process.

**Every day:** double bookings, messages after STOP, promises (all must be 0); share of customers who reply; share reached within 30 minutes; share passed to a person, and why; writes waiting for the TMS.

**End of week:** re-attempts that were actually delivered, compared with the old process; 100 conversations read by Fatima's team, 25 per language; cost per rescue from real invoices.

**Stop and fix if** there is one double booking, one message after STOP, or more than 5% of the conversations read show a wrong understanding.
