import { readFileSync } from 'node:fs';
import { play, type Conversation } from './score.ts';

/** Scores any JSONL file in the pilot pack's format: node eval/file.ts path/to/conversations.jsonl */
const rows: Conversation[] = readFileSync(process.argv[2]!, 'utf8').split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l));
let ok = 0, harmful = 0;
for (const c of rows) {
  const r = await play(c);
  if (r.ok) ok++; else console.log(`${c.conversation_id} [${c.gold.action}] ${JSON.stringify(c.customer_turns)}\n    ${r.why}`);
  if (r.harmful) harmful++;
}
console.log(`${ok}/${rows.length} correct, ${harmful} harmful`);
