import { readFileSync, writeFileSync } from 'node:fs';
import { play, type Conversation, type Result } from './score.ts';

const load = (name: string): Conversation[] => readFileSync(new URL(name, import.meta.url), 'utf8').split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l));
const verbose = process.argv.includes('--show'), out: string[] = [];
const pct = (rs: Result[]) => `${rs.filter((r) => r.ok).length}/${rs.length} (${((100 * rs.filter((r) => r.ok).length) / rs.length).toFixed(1)}%)`;
const table = (rs: Result[], title: string, key: (r: Result) => string) => {
  out.push('', `| ${title} | Correct |`, '|---|---|');
  for (const [k, g] of Object.entries(Object.groupBy(rs, key)).sort()) out.push(`| ${k} | ${pct(g!)} |`);
};
let failed = false;
for (const [title, file] of [['Pilot pack, 300 conversations', 'pilot_300.jsonl'], ['Hard cases written for this project', 'hard_cases.jsonl']] as const) {
  const rs: Result[] = [];
  for (const c of load(file)) rs.push(await play(c));
  const ms = rs.map((r) => r.ms).sort((a, b) => a - b), bad = rs.filter((r) => !r.ok);
  out.push('', `## ${title}`, '', `- Outcome correct: **${pct(rs)}**`, `- Harmful outcomes (a wrong write, a double booking or a promise): **${rs.filter((r) => r.harmful).length}**`,
    `- Agent messages per conversation: ${(rs.reduce((n, r) => n + r.messages, 0) / rs.length).toFixed(2)}`, `- Handling time per conversation, without network: median ${ms[ms.length >> 1]!.toFixed(0)} ms`);
  table(rs, 'Expected outcome', (r) => r.conv.gold.action);
  table(rs, 'Language', (r) => r.conv.language);
  if (bad.length) { failed = true; out.push('', '**Misses**', ''); for (const b of bad) out.push(`- ${b.conv.conversation_id} (${b.conv.language}): ${JSON.stringify(b.conv.customer_turns)}: ${b.why}`); }
  if (verbose) for (const b of bad) console.log(`\n--- ${b.conv.conversation_id}: ${b.why}\n${b.transcript.join('\n')}`);
}
console.log(out.join('\n'));
if (process.argv.includes('--write')) {
  const doc = new URL('../docs/evaluation.md', import.meta.url), text = readFileSync(doc, 'utf8'), [a, b] = ['<!-- results:start -->', '<!-- results:end -->'];
  writeFileSync(doc, text.slice(0, text.indexOf(a) + a.length) + '\n' + out.join('\n').trim() + '\n' + text.slice(text.indexOf(b)));
}
process.exitCode = failed ? 1 : 0;
