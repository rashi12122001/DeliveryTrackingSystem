import { digits, fold } from './text.ts';

export interface AddressParts {
  line1?: string; landmark?: string; pincode?: string;
  /** Something offered as a pincode that cannot be one, e.g. five digits. */
  badPincode?: string;
  /** The message with the address removed, so "Evening Star Apartments" is never read as a time slot. */
  rest: string;
}

const PLACE = /(?:nagar|colony|street|road|flat|house|plot|lane|apartments?|apts?|sector|block|floor|cross|main|society|tower|building|bldg|gali|mohalla|chowk|marg|door|villa|niwas|bhavan|bhawan|residency|enclave|extension|extn|layout|phase|stage|vihar|puram|heights|makan|room|unit|suite|wing|plaza|complex|campus|hostel|नगर|गली|मकान|रोड|कॉलोनी|मार्ग|फ्लैट|सेक्टर|मोहल्ला|தெரு|சாலை|நகர்|வீடு|வீட்டு|எண்|कॉलोनी|गांव|பிளாட்|காலனி)/iu;
const CITY = /^(?:mumbai|delhi|new delhi|pune|bengaluru|bangalore|hyderabad|chennai|coimbatore|lucknow|patna|jaipur)$/i;
const PIN_WORD = '(?:pin\\s?code|pincode|pin|zip(?: code)?|पिनकोड|पिन कोड|पिन|பின்கோடு|பின் கோடு|பின்)';
const LEAD_IN = new RegExp('^[\\s,:-]*(?:' + [
  'wait', '(?:galat|wrong) (?:likha|typed)', 'नहीं', 'இல்லை', 'sorry', 'please', 'hi', 'hello', 'yes', 'no', 'and', 'aur', 'haan', 'nahi', 'ok(?:ay)?', 'actually', 'update(?: (?:it|the address|my address))?(?: to)?', 'change(?: it| the address| my address)?(?: to)?', 'deliver(?: it)? (?:to|at)',
  '(?:the |my |mera |meri |our )?(?:correct |new |full |right |complete |sahi |naya |pura |poora |delivery )*(?:address|pata|pta)(?: (?:is|was|hai|galat|wrong|incorrect|incomplete|ye|yeh|thappu))*',
  '(?:ye|yeh) (?:hai|address hai)', 'it(?:\'s| is)(?: at)?', 'i (?:live|stay) (?:at|in)', 'main .{0,12}rehta (?:hoon|hun)',
  '(?:the )?(?:house|flat|door) (?:no|number)\\.? (?:is |was )?missing(?: tha)?', 'ghar ka number missing tha', 'missing (?:hai|tha)', 'galat hai',
  '(?:मेरा |मेरी )?(?:सही |नया |पूरा )*पता(?: (?:गलत|ग़लत|है|यह|ये))*', 'माफ़? कीजिए', 'सही', 'है',
  '(?:என் |எனது )?(?:சரியான |புதிய |முழு )*முகவரி(?:யை)?(?: (?:தவறு|இது))*', 'மன்னிக்கவும்',
].join('|') + ')(?=$|[\\s,:.।-])[\\s,:.।-]*', 'iu');
const TALK = /\b(?:deliver|bhej|bhejo|bhejna|aa ?jao|aana|send|come|tomorrow|today|kal|parso|aaj|morning|evening|afternoon|shaam|subah|dopahar|please|thanks|thank you|wrong|galat|missing|idiots?|useless|hai|hain|tha|i (?:will|am|want|need|have|can|live)|i'(?:ll|m)|will|want|pay|upi|online|cash|call|phone|yes|cod)\b|कल|परसों|आज|भेज|शाम|सुबह|दोपहर|गलत|ग़लत|நாளை|இன்று|காலை|மாலை|மதியம்|அனுப்பு|தவறு/iu;
const NEAR_BEFORE = /\b(?:land ?mark(?:\s*(?:is|hai|:|-))?|near(?: to| by)?|close to|next to|beside|opp(?:osite)?\.?(?: to)?|behind|in front of)\s+([^,.;।\n]+)|(?:लैंडमार्क|லேண்ட்மார்க்)[\s:-]*([^,.;।\n]+)/iu;
const NEAR_AFTER = /([^,.;।\n]+?)\s*(?:\b(?:ke|k)\s+(?:paas|pas|samne|saamne|peeche|piche|nazdeek|nazdik|bagal(?: mein| me)?)\b|\b(?:pakkathula|pakkathil|arugil|kitta)\b|के\s+(?:पास|सामने|पीछे|नज़दीक|नजदीक|बगल(?: में)?)|அருகில்|அருகே|பக்கத்தில்|பக்கத்துல|எதிரில்)(?:\s*(?:hai|है|में|mein))?/iu;

/**
 * Splits "send it to flat 5 Gandhi road tomorrow evening" into the place and the talk on either side.
 * Time words before the place word belong to the name: "Evening Star Apartments".
 */
function splitTalk(piece: string): [name: string, before: string, after: string] {
  const lastPlace = [...piece.matchAll(new RegExp(PLACE.source, 'giu'))].at(-1)!, end = lastPlace.index + lastPlace[0].length;
  const later = piece.slice(end).search(TALK), stop = later < 0 ? piece.length : end + later;
  const verb = [...piece.slice(0, lastPlace.index).matchAll(/\b(?:deliver|bhej ?(?:do|dena|dijiye)?|bhejo|send|come|aa ?jao|aana|hai|hain|tha|please|wrong|galat|missing)\b(?:\s+(?:it|to|at|on|me|pe|par))*|भेज \S+|है|गलत/giu)].at(-1);
  const start = verb ? verb.index + verb[0].length : 0;
  return [tidy(piece.slice(start, stop).replace(/\s+(?:and|aur|और|pe|par|on)\s*$/iu, '')), piece.slice(0, start), piece.slice(stop)];
}

const tidy = (s: string) => s.replace(/\s+/g, ' ').replace(/^[\s,.;:।-]+|[\s,.;:।-]+$/gu, '').trim();

/**
 * Reads a house line, a landmark and a pincode out of free text.
 * `expecting` says what the agent just asked for, which allows bare answers such as "40002" or "SBI ATM".
 */
export function readAddress(input: string, expecting: 'address' | 'line1' | 'landmark' | 'pincode' | null): AddressParts {
  let t = digits(input).replace(/\b\d{10}\b/g, ' ');
  const out: AddressParts = { rest: input };

  // Pincode. The last one offered wins, unless the customer says that one is the wrong one.
  const labelled = new RegExp(`${PIN_WORD}[^\\d\\n]{0,14}(\\d[\\d ]{0,8}\\d|\\d)(?!\\d)`, 'giu');
  const good = [...t.matchAll(/(?<!\d)([1-9]\d{2} ?\d{3})(?!\d)/g)].filter((m) => {
    const before = t.slice(0, m.index), after = t.slice(m.index + m[0].length);
    return !/(?:\bnot|instead of|नहीं|\bisn't)\s*$/iu.test(before)
      && !/^\s*(?:is (?:wrong|not|incorrect)|galat|nahi|गलत|ग़लत|नहीं|தவறு|இல்லை)/iu.test(after);
  });
  if (good.length) out.pincode = good.at(-1)![1]!.replace(' ', '');
  else {
    const m = [...t.matchAll(labelled)].at(-1)?.[1]?.replace(/ /g, '')
      ?? (expecting ? t.match(/(?:^|[\s,])(\d{4,5}|\d{7,9}|0\d{5})\s*(?:$|[.।]|hai\b|है)/iu)?.[1] : undefined)
      ?? (expecting === 'pincode' ? t.match(/\d+/)?.[0] : undefined);
    if (m) out.badPincode = m;
  }
  const pinTail = new RegExp(`(?:[,\\s]*(?:and )?(?:my |the |sahi |correct )*${PIN_WORD}(?:\\s*(?:is|hai|no|number|है))?[\\s:.,-]*)?(?<!\\d)(?:[1-9]\\d{2} ?\\d{3}|${out.badPincode ?? 'x{9}'})(?!\\d)(?:\\s*(?:hai|है))?`, 'giu');
  if (out.pincode || out.badPincode) t = t.replace(pinTail, ' ; ');

  // Landmark. "SBI ATM ke paas" puts the marker after the name, English puts it before.
  const after = t.match(NEAR_AFTER), before = after ? null : t.match(NEAR_BEFORE);
  const mark = after ?? before;
  const markText = mark && tidy((mark[1] ?? mark[2] ?? '').replace(/\s+(?:hai|है|and|aur)$/iu, ''));
  if (mark && markText && !/^(?:my|mera|the)?\s*(?:house|ghar|home|me)$/i.test(markText)) {
    out.landmark = markText.replace(/^(?:the|a|it'?s|it is)\s+/i, '');
    t = t.replace(mark[0], ' ; ');
  }

  // House line: comma pieces that look like a place, with the talk around them dropped.
  const strong = expecting || out.pincode || out.landmark || /\b(?:address|pata)\b|पता|முகவரி/iu.test(input);
  if (strong) {
    const kept: string[] = [], spoken: string[] = [];
    let newSentence = false;
    for (let piece of t.replace(/\b(no|st|rd|apt|dr|mr|h)\.\s*/gi, '$1 ').split(/([,;\n]|[।!?]|\.(?=\s|$))/u)) {
      if (/^[.।!?]$/u.test(piece)) { newSentence = true; continue; }
      let last: string;
      do { last = piece; piece = piece.replace(LEAD_IN, ''); } while (piece !== last);
      piece = tidy(piece.replace(/^[^\d:]{0,40}:\s*/u, '')); // "new one: Plot 14"
      if (!piece) continue;
      const place = PLACE.test(piece);
      const code = /^[a-z]{0,3}[-/ ]?\d{1,4}[a-z]?(?:[-/]\d+)*(?:st|nd|rd|th)?$/i.test(piece);
      if (place && TALK.test(piece)) {
        const [name, before, after] = splitTalk(piece);
        kept.push(name); spoken.push(before, after);
      } else if (place || code || (kept.length && !newSentence && !TALK.test(piece) && piece.split(' ').length <= 5)) kept.push(piece);
      else spoken.push(piece);
      newSentence = false;
    }
    while (kept.length > 1 && CITY.test(kept.at(-1)!)) kept.pop();
    const line = tidy(kept.join(', '));
    if (line && (line.length >= 5 || (expecting === 'line1' && /\d/.test(line)))) { out.line1 = line; out.rest = spoken.join(' . '); }
    else if (out.pincode || out.badPincode || out.landmark) out.rest = t;
  }
  return out;
}

/** "302" or "Flat 302" on its own completes the address on file instead of replacing it. */
export function completeLine(given: string, onFile: string): string {
  const bare = /^(?:(?:flat|house|door|plot|h|room|makan)\s*(?:no|number)?\s*)?[a-z]{0,2}[-/ ]?\d{1,4}[a-z]?$/i.test(given.trim());
  return bare ? `${given.trim()}, ${onFile.replace(/^\s*[a-z]?-?\d+[a-z]?\s*,\s*/i, '')}` : given;
}

const CITY_PREFIX: Record<string, string> = {
  '110': 'Delhi', '400': 'Mumbai', '411': 'Pune', '560': 'Bengaluru', '500': 'Hyderabad',
  '600': 'Chennai', '641': 'Coimbatore', '226': 'Lucknow', '800': 'Patna', '302': 'Jaipur',
};
/** The courier routes by city, so a corrected pincode in another city has to move the city too. */
export const cityFor = (pincode: string, current: string) => CITY_PREFIX[pincode.slice(0, 3)] ?? current;

export const saysNoLandmark = (raw: string) =>
  /\bno (?:land ?mark|such)|(?:land ?mark|koi) (?:nahi|nhi)|don'?t have|nothing nearby|लैंडमार्क नहीं|कोई नहीं|எதுவும் இல்லை|^(?:no|none|nahi|नहीं|नही|இல்லை|na)[.! ]*$/iu.test(fold(raw));
