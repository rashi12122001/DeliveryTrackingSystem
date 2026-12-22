import type { Lang, Parcel, Slot } from './types.ts';
import type { CaseState, Draft } from './state.ts';
import { addDays, istDate, type DayProblem } from './calendar.ts';

/**
 * Every sentence the agent can say. The language model never writes to a customer, so a promise
 * that is not in this file cannot be made. `test/safety.test.ts` scans all of them.
 */
type T = Record<Lang, string>;
const pick = (lang: Lang, t: T) => t[lang];

const SLOT: Record<Slot, T> = {
  morning: { en: 'morning', hi: 'सुबह', hinglish: 'subah', ta: 'காலை' },
  afternoon: { en: 'afternoon', hi: 'दोपहर', hinglish: 'dopahar', ta: 'மதியம்' },
  evening: { en: 'evening', hi: 'शाम', hinglish: 'shaam', ta: 'மாலை' },
};
const REL: T[] = [
  { en: 'today', hi: 'आज', hinglish: 'aaj', ta: 'இன்று' },
  { en: 'tomorrow', hi: 'कल', hinglish: 'kal', ta: 'நாளை' },
  { en: 'day after tomorrow', hi: 'परसों', hinglish: 'parso', ta: 'நாளை மறுநாள்' },
];
const LOCALE: Record<Lang, string> = { en: 'en-IN', hinglish: 'en-IN', hi: 'hi-IN-u-nu-latn', ta: 'ta-IN-u-nu-latn' };
const plainDate = (date: string, lang: Lang) =>
  new Intl.DateTimeFormat(LOCALE[lang], { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(date + 'T00:00:00Z'));

export const slotName = (slot: Slot, lang: Lang) => pick(lang, SLOT[slot]);
export function dayName(date: string, lang: Lang, now: number): string {
  const rel = REL.findIndex((_, n) => addDays(istDate(now), n) === date);
  return rel < 0 ? plainDate(date, lang) : `${pick(lang, REL[rel]!)} (${plainDate(date, lang)})`;
}
export const when = (date: string, slot: Slot, lang: Lang, now: number) =>
  lang === 'en' ? `${dayName(date, lang, now)}, in the ${slot}` : `${dayName(date, lang, now)}, ${slotName(slot, lang)}`;

const LANG_LABEL: Record<Lang, string> = { en: 'English', hi: 'हिंदी', hinglish: 'Hinglish', ta: 'தமிழ்' };
export const tail = (phone: string) => phone.slice(-4);
const WHY: Record<Parcel['reason'], T> = {
  CUSTOMER_NOT_REACHABLE: { en: 'the courier could not reach you', hi: 'कूरियर का आपसे संपर्क नहीं हुआ', hinglish: 'courier ka aapse contact nahi hua', ta: 'கூரியரால் உங்களைத் தொடர்பு கொள்ள முடியவில்லை' },
  ADDRESS_ISSUE: { en: 'the courier could not find the address', hi: 'कूरियर को पता नहीं मिला', hinglish: 'courier ko address nahi mila', ta: 'கூரியரால் முகவரியைக் கண்டுபிடிக்க முடியவில்லை' },
  FUTURE_DELIVERY_REQUESTED: { en: 'you asked for another time', hi: 'आपने किसी और समय के लिए कहा था', hinglish: 'aapne kisi aur time ke liye kaha tha', ta: 'வேறு நேரத்தில் வரச் சொன்னீர்கள்' },
  CUSTOMER_REFUSED: { en: 'the parcel was not accepted', hi: 'पार्सल नहीं लिया गया', hinglish: 'parcel nahi liya gaya', ta: 'பார்சல் ஏற்கப்படவில்லை' },
  COD_NOT_READY: { en: 'the cash was not ready', hi: 'नकद तैयार नहीं था', hinglish: 'cash ready nahi tha', ta: 'பணம் தயாராக இல்லை' },
};

export const chipsFor = {
  confirm: (l: Lang) => pick(l, { en: 'Yes, correct|No, change it', hi: 'हाँ, सही है|नहीं, बदलना है', hinglish: 'Haan sahi hai|Nahi, change karna hai', ta: 'ஆம், சரி|இல்லை, மாற்ற வேண்டும்' }).split('|'),
  days: (l: Lang, dates: string[], now: number) => dates.slice(0, 3).map((d) => {
    const rel = REL.findIndex((_, n) => addDays(istDate(now), n) === d);
    return rel < 0 ? plainDate(d, l).split(',')[0]!.trim() : pick(l, REL[rel]!);
  }),
  /** Days, plus a way out for someone who is not at the old address any more. */
  daysOrMove: (l: Lang, dates: string[], now: number) => [...chipsFor.days(l, dates, now), pick(l, { en: 'Change address', hi: 'पता बदलना है', hinglish: 'Address badalna hai', ta: 'முகவரியை மாற்ற வேண்டும்' })],
  oldAddress: (l: Lang) => pick(l, { en: 'Use the old address', hi: 'पुराने पते पर ही', hinglish: 'Purane address pe hi', ta: 'பழைய முகவரி' }),
  sendBack: (l: Lang) => pick(l, { en: 'Return the parcel', hi: 'पार्सल वापस भेज दीजिए', hinglish: 'Parcel wapas bhej do', ta: 'பார்சலைத் திருப்பி அனுப்புங்கள்' }),
  noOther: (l: Lang) => pick(l, { en: 'No other number', hi: 'दूसरा नंबर नहीं है', hinglish: 'Doosra number nahi hai', ta: 'வேறு எண் இல்லை' }),
  langs: (allowed: Lang[]) => allowed.map((l) => LANG_LABEL[l]),
  slots: (l: Lang) => (['morning', 'afternoon', 'evening'] as Slot[]).map((s) => slotName(s, l)),
};

const firstName = (p: Parcel) => p.name.split(' ')[0] || p.name;

export type Tone = 'friendly' | 'formal';
export function greeting(p: Parcel, lang: Lang, tone: Tone): string {
  const n = firstName(p), x = `${p.brand} (${p.item})`, wave = tone === 'friendly' ? ' 👋' : '';
  const hello = pick(lang, {
    en: `Hi ${n}${wave} This is Dellivery's automated assistant, about your order from ${x}.`,
    hi: `नमस्ते ${n}${wave} मैं Dellivery का ऑटोमेटेड असिस्टेंट हूँ। बात आपके ${x} के ऑर्डर की है।`,
    hinglish: `Namaste ${n}${wave} Main Dellivery ka automated assistant hoon. Baat aapke ${x} order ki hai.`,
    ta: `வணக்கம் ${n}${wave} நான் Dellivery-யின் தானியங்கி உதவியாளர். உங்கள் ${x} ஆர்டர் பற்றி பேசுகிறேன்.`,
  });
  const body: Record<Parcel['reason'], T> = {
    CUSTOMER_NOT_REACHABLE: {
      en: 'Our courier could not reach you. Do you still want the parcel? If yes, which day suits you, and morning, afternoon or evening?',
      hi: 'हमारे कूरियर का आपसे संपर्क नहीं हो पाया। क्या आपको पार्सल चाहिए? अगर हाँ, तो किस दिन और कब लाएँ: सुबह, दोपहर या शाम?',
      hinglish: 'Humare courier ka aapse contact nahi ho paya. Kya aapko parcel chahiye? Agar haan, toh kis din aur kab laayein: subah, dopahar ya shaam?',
      ta: 'எங்கள் கூரியரால் உங்களைத் தொடர்பு கொள்ள முடியவில்லை. பார்சல் வேண்டுமா? வேண்டும் என்றால், எந்த நாள், காலை, மதியம் அல்லது மாலை?',
    },
    ADDRESS_ISSUE: {
      en: 'Our courier could not find the address. Please send the full address: house number and street, a nearby landmark, and the 6-digit pincode.',
      hi: 'हमारे कूरियर को पता नहीं मिला। कृपया पूरा पता भेजें: मकान नंबर और गली, पास का लैंडमार्क, और 6 अंकों का पिनकोड।',
      hinglish: 'Humare courier ko address nahi mila. Please poora address bhejiye: ghar ka number aur gali, paas ka landmark, aur 6 digit ka pincode.',
      ta: 'எங்கள் கூரியரால் முகவரியைக் கண்டுபிடிக்க முடியவில்லை. முழு முகவரியை அனுப்புங்கள்: வீட்டு எண் மற்றும் தெரு, அருகிலுள்ள அடையாளம், 6 இலக்க பின்கோடு.',
    },
    FUTURE_DELIVERY_REQUESTED: {
      en: 'You asked us to come another time. Which day suits you, and morning, afternoon or evening?',
      hi: 'आपने किसी और समय आने को कहा था। किस दिन आएँ, और कब: सुबह, दोपहर या शाम?',
      hinglish: 'Aapne kisi aur time aane ko kaha tha. Kis din aayein, aur kab: subah, dopahar ya shaam?',
      ta: 'வேறு நேரத்தில் வரச் சொன்னீர்கள். எந்த நாள் வரலாம், காலை, மதியம் அல்லது மாலை?',
    },
    CUSTOMER_REFUSED: {
      en: 'The courier noted that the parcel was not accepted. Do you still want it? If yes, tell me a day and time. If not, I can arrange the return.',
      hi: 'कूरियर ने लिखा है कि पार्सल नहीं लिया गया। क्या आपको यह अब भी चाहिए? अगर हाँ, तो दिन और समय बताइए। अगर नहीं, तो मैं इसे वापस भिजवा सकता हूँ।',
      hinglish: 'Courier ne likha hai ki parcel nahi liya gaya. Kya aapko yeh ab bhi chahiye? Agar haan, toh din aur time bataiye. Agar nahi, toh main return karwa sakta hoon.',
      ta: 'பார்சல் ஏற்கப்படவில்லை என்று கூரியர் குறிப்பிட்டுள்ளார். இன்னும் வேண்டுமா? வேண்டும் என்றால் நாளும் நேரமும் சொல்லுங்கள். வேண்டாம் என்றால் திருப்பி அனுப்ப ஏற்பாடு செய்கிறேன்.',
    },
    COD_NOT_READY: {
      en: `The cash (₹${p.codAmount}) was not ready when the courier came. Would you like to pay online instead, or should we come again when you have cash? If so, which day?`,
      hi: `कूरियर के आने पर नकद (₹${p.codAmount}) तैयार नहीं था। क्या आप ऑनलाइन भुगतान करना चाहेंगे, या हम दोबारा आएँ जब नकद हो? किस दिन?`,
      hinglish: `Courier ke aane par cash (₹${p.codAmount}) ready nahi tha. Kya aap online pay karna chahenge, ya hum dobara aayein jab cash ho? Kis din?`,
      ta: `கூரியர் வந்தபோது பணம் (₹${p.codAmount}) தயாராக இல்லை. ஆன்லைனில் செலுத்த விரும்புகிறீர்களா, அல்லது பணம் இருக்கும்போது மீண்டும் வரலாமா? எந்த நாள்?`,
    },
  };
  const stop = pick(lang, { en: 'Reply STOP to opt out.', hi: 'संदेश बंद करने के लिए STOP लिखें।', hinglish: 'Messages band karne ke liye STOP likhein.', ta: 'செய்திகளை நிறுத்த STOP என்று அனுப்புங்கள்.' });
  return `${hello}\n${pick(lang, body[p.reason])}\n${stop}`;
}

const list = (dates: string[], lang: Lang, now: number) => dates.map((d) => dayName(d, lang, now)).join(', ');

export const say = {
  askWhen: (l: Lang, dates: string[], now: number) => pick(l, {
    en: `Which day should the courier come? Available: ${list(dates, l, now)}. And morning, afternoon or evening?`,
    hi: `कूरियर किस दिन आए? उपलब्ध दिन: ${list(dates, l, now)}। और सुबह, दोपहर या शाम?`,
    hinglish: `Courier kis din aaye? Available: ${list(dates, l, now)}. Aur subah, dopahar ya shaam?`,
    ta: `கூரியர் எந்த நாள் வரலாம்? கிடைக்கும் நாட்கள்: ${list(dates, l, now)}. காலை, மதியம் அல்லது மாலை?`,
  }),
  askSlot: (l: Lang, date: string, now: number) => pick(l, {
    en: `${cap(dayName(date, l, now))} works. Morning, afternoon or evening?`,
    hi: `${dayName(date, l, now)} ठीक है। सुबह, दोपहर या शाम?`,
    hinglish: `${cap(dayName(date, l, now))} theek hai. Subah, dopahar ya shaam?`,
    ta: `${dayName(date, l, now)} சரி. காலை, மதியம் அல்லது மாலை?`,
  }),
  askDay: (l: Lang, slot: Slot, dates: string[], now: number) => pick(l, {
    en: `Sure, ${slot}. Which day? Available: ${list(dates, l, now)}.`,
    hi: `ठीक है, ${slotName(slot, l)}। किस दिन? उपलब्ध दिन: ${list(dates, l, now)}।`,
    hinglish: `Theek hai, ${slotName(slot, l)}. Kis din? Available: ${list(dates, l, now)}.`,
    ta: `சரி, ${slotName(slot, l)}. எந்த நாள்? கிடைக்கும் நாட்கள்: ${list(dates, l, now)}.`,
  }),
  badDay: (l: Lang, why: DayProblem) => pick(l, {
    past: { en: 'That date has already passed.', hi: 'वह तारीख निकल चुकी है।', hinglish: 'Woh date nikal chuki hai.', ta: 'அந்த தேதி முடிந்துவிட்டது.' },
    sunday: { en: 'We do not deliver on Sundays.', hi: 'हम रविवार को डिलीवरी नहीं करते।', hinglish: 'Hum Sunday ko delivery nahi karte.', ta: 'ஞாயிற்றுக்கிழமை டெலிவரி இல்லை.' },
    too_far: { en: 'I can only book up to 3 days ahead.', hi: 'मैं सिर्फ़ अगले 3 दिन तक की बुकिंग कर सकता हूँ।', hinglish: 'Main sirf agle 3 din tak ki booking kar sakta hoon.', ta: 'அடுத்த 3 நாட்களுக்குள் மட்டுமே பதிவு செய்ய முடியும்.' },
    slot_over: { en: 'That time slot is already over for today.', hi: 'आज का वह समय निकल चुका है।', hinglish: 'Aaj ka woh time nikal chuka hai.', ta: 'இன்றைய அந்த நேரம் முடிந்துவிட்டது.' },
  }[why]),
  askAddress: (l: Lang) => pick(l, {
    en: 'Please send the correct full address: house number and street, a nearby landmark, and the 6-digit pincode.',
    hi: 'कृपया सही पूरा पता भेजें: मकान नंबर और गली, पास का लैंडमार्क, और 6 अंकों का पिनकोड।',
    hinglish: 'Please sahi poora address bhejiye: ghar ka number aur gali, paas ka landmark, aur 6 digit ka pincode.',
    ta: 'சரியான முழு முகவரியை அனுப்புங்கள்: வீட்டு எண் மற்றும் தெரு, அருகிலுள்ள அடையாளம், 6 இலக்க பின்கோடு.',
  }),
  askHouse: (l: Lang) => pick(l, {
    en: 'What is the house or flat number, and the street?', hi: 'मकान या फ्लैट नंबर और गली क्या है?',
    hinglish: 'Ghar ya flat ka number aur gali kya hai?', ta: 'வீட்டு எண் மற்றும் தெரு என்ன?',
  }),
  askLandmark: (l: Lang) => pick(l, {
    en: 'Is there a landmark nearby, such as a shop, school or temple?', hi: 'पास में कोई लैंडमार्क है, जैसे दुकान, स्कूल या मंदिर?',
    hinglish: 'Paas mein koi landmark hai, jaise dukaan, school ya mandir?', ta: 'அருகில் கடை, பள்ளி அல்லது கோவில் போன்ற அடையாளம் உள்ளதா?',
  }),
  askPincode: (l: Lang) => pick(l, {
    en: 'What is the 6-digit pincode for this address?', hi: 'इस पते का 6 अंकों का पिनकोड क्या है?',
    hinglish: 'Is address ka 6 digit pincode kya hai?', ta: 'இந்த முகவரியின் 6 இலக்க பின்கோடு என்ன?',
  }),
  badPincode: (l: Lang, pin: string) => pick(l, {
    en: `${pin} is not a valid pincode. A pincode has 6 digits. Could you check and send it again?`,
    hi: `${pin} सही पिनकोड नहीं है। पिनकोड में 6 अंक होते हैं। कृपया देखकर दोबारा भेजें।`,
    hinglish: `${pin} sahi pincode nahi hai. Pincode mein 6 digit hote hain. Please check karke dobara bhejiye.`,
    ta: `${pin} சரியான பின்கோடு அல்ல. பின்கோடில் 6 இலக்கங்கள் இருக்கும். சரிபார்த்து மீண்டும் அனுப்புங்கள்.`,
  }),
  notServed: (l: Lang, pin: string, oldWorks = false) => `${pick(l, {
    en: `We do not deliver to pincode ${pin}.`, hi: `हम पिनकोड ${pin} पर डिलीवरी नहीं करते।`,
    hinglish: `Hum pincode ${pin} par delivery nahi karte.`, ta: `பின்கோடு ${pin}-க்கு எங்களால் டெலிவரி செய்ய முடியாது.`,
  })}\n${say.wayOut(l, oldWorks)}`,
  /** What is left when a place cannot be served: another address, the old one, or a return. */
  wayOut: (l: Lang, oldWorks: boolean) => oldWorks ? pick(l, {
    en: 'You can send another address or pincode, keep the old address and pick a day, or return the parcel. Which one?',
    hi: 'आप दूसरा पता या पिनकोड भेज सकते हैं, पुराना पता रखकर दिन चुन सकते हैं, या पार्सल वापस कर सकते हैं। क्या करें?',
    hinglish: 'Aap doosra address ya pincode bhej sakte hain, purana address rakhkar din choose kar sakte hain, ya parcel return kar sakte hain. Kya karein?',
    ta: 'வேறு முகவரி அல்லது பின்கோடு அனுப்பலாம், பழைய முகவரியை வைத்து நாளைத் தேர்வு செய்யலாம், அல்லது பார்சலைத் திருப்பி அனுப்பலாம். எது வேண்டும்?',
  }) : pick(l, {
    en: 'Please check the pincode or send another address. If neither works, I can return the parcel.',
    hi: 'कृपया पिनकोड जाँच लें या दूसरा पता भेजें। अगर दोनों न हों, तो मैं पार्सल वापस भेज सकता हूँ।',
    hinglish: 'Please pincode check kar lijiye ya doosra address bhejiye. Agar dono na ho, toh main parcel return kar sakta hoon.',
    ta: 'பின்கோடைச் சரிபார்க்கவும் அல்லது வேறு முகவரி அனுப்பவும். இரண்டும் முடியாவிட்டால், பார்சலைத் திருப்பி அனுப்பலாம்.',
  }),
  abroad: (l: Lang) => pick(l, {
    en: 'That is outside our delivery area. We only deliver to pincodes in India that Dellivery covers.',
    hi: 'वह जगह हमारे डिलीवरी क्षेत्र से बाहर है। हम सिर्फ़ भारत के उन पिनकोड पर डिलीवरी करते हैं जहाँ Dellivery की सेवा है।',
    hinglish: 'Woh jagah humare delivery area se bahar hai. Hum sirf India ke un pincode par delivery karte hain jahan Dellivery ki service hai.',
    ta: 'அது எங்கள் டெலிவரி பகுதிக்கு வெளியே உள்ளது. Dellivery சேவை உள்ள இந்திய பின்கோடுகளுக்கு மட்டுமே டெலிவரி செய்கிறோம்.',
  }),
  askNewAddress: (l: Lang) => pick(l, {
    en: 'Sure, I can change the address. Please send the full new one: house number and street, a nearby landmark, and the 6-digit pincode. I will check that we deliver there.',
    hi: 'ज़रूर, पता बदल सकते हैं। पूरा नया पता भेजें: मकान नंबर और गली, पास का लैंडमार्क, और 6 अंकों का पिनकोड। मैं देख लूँगा कि वहाँ डिलीवरी होती है या नहीं।',
    hinglish: 'Zaroor, address change ho sakta hai. Poora naya address bhejiye: ghar ka number aur gali, paas ka landmark, aur 6 digit ka pincode. Main check karunga ki wahan delivery hoti hai ya nahi.',
    ta: 'நிச்சயமாக, முகவரியை மாற்றலாம். முழு புதிய முகவரியை அனுப்புங்கள்: வீட்டு எண் மற்றும் தெரு, அருகிலுள்ள அடையாளம், 6 இலக்க பின்கோடு. அங்கு டெலிவரி உள்ளதா என்று சரிபார்க்கிறேன்.',
  }),
  canMove: (l: Lang) => pick(l, {
    en: 'If you are somewhere else now, I can change the delivery address too.', hi: 'अगर आप अभी कहीं और हैं, तो मैं डिलीवरी का पता भी बदल सकता हूँ।',
    hinglish: 'Agar aap abhi kahin aur hain, toh main delivery address bhi change kar sakta hoon.', ta: 'நீங்கள் இப்போது வேறு இடத்தில் இருந்தால், டெலிவரி முகவரியையும் மாற்றலாம்.',
  }),
  oldKept: (l: Lang) => pick(l, { en: 'Okay, the address stays as it was.', hi: 'ठीक है, पता वही रहेगा।', hinglish: 'Theek hai, address wahi rahega.', ta: 'சரி, முகவரி அப்படியே இருக்கும்.' }),
  // ---- reaching the customer by phone
  askPhone: (l: Lang) => pick(l, {
    en: 'No problem. Is there another number the courier can call, such as someone at home? Send the 10 digits. If there is none, tell me and I will note that the courier should knock.',
    hi: 'कोई बात नहीं। क्या कोई दूसरा नंबर है जिस पर कूरियर फ़ोन कर सके, जैसे घर में किसी का? 10 अंकों का नंबर भेजें। अगर नहीं है, तो बता दें, मैं लिख दूँगा कि कूरियर दरवाज़ा खटखटाए।',
    hinglish: 'Koi baat nahi. Kya koi doosra number hai jis par courier call kar sake, jaise ghar mein kisi ka? 10 digit ka number bhejiye. Agar nahi hai, toh bata dijiye, main note kar dunga ki courier darwaza khatkhataye.',
    ta: 'பரவாயில்லை. கூரியர் அழைக்க வேறு எண் உள்ளதா, வீட்டில் யாருடையதாவது? 10 இலக்க எண்ணை அனுப்புங்கள். இல்லை என்றால் சொல்லுங்கள், கதவைத் தட்டும்படி குறிப்பு எழுதுகிறேன்.',
  }),
  askNumber: (l: Lang) => pick(l, {
    en: 'Please send the 10-digit mobile number the courier should call.', hi: 'कृपया वह 10 अंकों का मोबाइल नंबर भेजें जिस पर कूरियर फ़ोन करे।',
    hinglish: 'Please woh 10 digit ka mobile number bhejiye jis par courier call kare.', ta: 'கூரியர் அழைக்க வேண்டிய 10 இலக்க மொபைல் எண்ணை அனுப்புங்கள்.',
  }),
  badPhone: (l: Lang) => pick(l, {
    en: 'That does not look like a mobile number. It should have 10 digits.', hi: 'यह मोबाइल नंबर सही नहीं लगता। इसमें 10 अंक होने चाहिए।',
    hinglish: 'Yeh mobile number sahi nahi lagta. Ismein 10 digit hone chahiye.', ta: 'இது சரியான மொபைல் எண் போல் இல்லை. 10 இலக்கங்கள் இருக்க வேண்டும்.',
  }),
  phoneNoted: (l: Lang, phone: string) => pick(l, {
    en: `I have noted the number ending ${tail(phone)}.`, hi: `${tail(phone)} पर ख़त्म होने वाला नंबर नोट कर लिया है।`, hinglish: `${tail(phone)} par khatam hone wala number note kar liya hai.`, ta: `${tail(phone)} என முடியும் எண்ணைக் குறித்துக்கொண்டேன்.`,
  }),
  willKnock: (l: Lang) => pick(l, {
    en: 'Okay. I have noted that you cannot be called.', hi: 'ठीक है। मैंने लिख लिया है कि आपको फ़ोन नहीं किया जा सकता।',
    hinglish: 'Theek hai. Maine note kar liya hai ki aapko call nahi kiya ja sakta.', ta: 'சரி. உங்களை அழைக்க முடியாது என்று குறித்துக்கொண்டேன்.',
  }),
  /** The visit is already booked, so a person tells the courier. A second booking for the same visit could put it in his run twice. */
  teamTellsCourier: (l: Lang) => pick(l, {
    en: 'I have asked our operations team to pass this on to the courier. Your booking stays as it is.', hi: 'मैंने हमारी ऑपरेशंस टीम से कहा है कि यह कूरियर को बता दें। आपकी बुकिंग वैसी ही रहेगी।',
    hinglish: 'Maine humari operations team ko bola hai ki yeh courier ko bata dein. Aapki booking waisi hi rahegi.', ta: 'இதைக் கூரியரிடம் தெரிவிக்க எங்கள் செயல்பாட்டுக் குழுவிடம் கூறியுள்ளேன். உங்கள் பதிவு அப்படியே இருக்கும்.',
  }),
  // ---- the chat itself
  langSet: (l: Lang) => pick(l, { en: 'Sure, I will write in English.', hi: 'ज़रूर, मैं हिंदी में लिखूँगा।', hinglish: 'Zaroor, main Hinglish mein likhunga.', ta: 'சரி, தமிழில் எழுதுகிறேன்.' }),
  whichLang: (l: Lang, allowed: Lang[]) => { const n = chipsFor.langs(allowed).join(', '); return pick(l, { en: `I can chat in: ${n}. Which one?`, hi: `मैं इन भाषाओं में बात कर सकता हूँ: ${n}। कौन सी?`, hinglish: `Main in languages mein baat kar sakta hoon: ${n}. Kaun si?`, ta: `நான் பேசக்கூடிய மொழிகள்: ${n}. எது வேண்டும்?` }); },
  moreHelp: (l: Lang) => pick(l, {
    en: 'I can change the day, the time or the address. For anything else, reply HUMAN.', hi: 'मैं दिन, समय या पता बदल सकता हूँ। किसी और बात के लिए HUMAN लिखें।',
    hinglish: 'Main din, time ya address change kar sakta hoon. Kisi aur baat ke liye HUMAN likhein.', ta: 'நாள், நேரம் அல்லது முகவரியை மாற்றலாம். வேறு எதற்கும் HUMAN என்று அனுப்புங்கள்.',
  }),
  status: (l: Lang, p: Parcel, s: CaseState, now: number) => {
    const a = s.done.address, r = s.done.reattempt, waiting = s.waiting.includes('reattempt');
    const cash = s.done.prepaid ? { en: 'to pay online', hi: 'ऑनलाइन भुगतान', hinglish: 'online payment', ta: 'ஆன்லைன் கட்டணம்' } : { en: 'cash on delivery', hi: 'डिलीवरी पर नकद', hinglish: 'cash on delivery', ta: 'டெலிவரியின் போது பணம்' };
    return [
      pick(l, { en: 'Your delivery:', hi: 'आपकी डिलीवरी:', hinglish: 'Aapki delivery:', ta: 'உங்கள் டெலிவரி:' }),
      `📦 ${p.item}, ${p.brand}, ₹${p.codAmount} (${pick(l, cash)})`,
      `🔖 AWB ${p.awb}`,
      // Only the area until the customer has typed the address here: whoever holds the link should not learn where they live.
      `📍 ${a ? [a.line1, a.landmark, a.city, a.pincode].filter(Boolean).join(', ') : `${p.address.city} ${p.address.pincode}`}`,
      r ? `🗓️ ${pick(l, { en: 'Next visit', hi: 'अगली बार', hinglish: 'Agli visit', ta: 'அடுத்த வருகை' })}: ${when(r.date, r.slot, l, now)}`
        : waiting ? `⏳ ${say.stillSaving(l)}`
        : `⚠️ ${pick(l, { en: 'Last attempt failed', hi: 'पिछली कोशिश सफल नहीं हुई', hinglish: 'Pichli koshish fail hui', ta: 'கடந்த முயற்சி தோல்வி' })}: ${pick(l, WHY[p.reason])}`,
    ].join('\n');
  },
  propose: (l: Lang, d: Draft, now: number, contact?: CaseState['contact'], fromCity?: string) => {
    if (d.rto) {
      return pick(l, d.rto === 'not_ordered' ? {
        en: 'Sorry about that. It may be that someone at home ordered it. If not, I will send the parcel back. Shall I return it?',
        hi: 'माफ़ कीजिए। हो सकता है घर में किसी और ने ऑर्डर किया हो। अगर नहीं, तो मैं पार्सल वापस भेज दूँगा। क्या इसे वापस भेज दूँ?',
        hinglish: 'Sorry. Ho sakta hai ghar mein kisi aur ne order kiya ho. Agar nahi, toh main parcel wapas bhej dunga. Kya ise return kar doon?',
        ta: 'மன்னிக்கவும். வீட்டில் வேறு யாராவது ஆர்டர் செய்திருக்கலாம். இல்லையென்றால் பார்சலைத் திருப்பி அனுப்புகிறேன். திருப்பி அனுப்பவா?',
      } : {
        en: 'Understood. I will cancel the delivery and send the parcel back. Is that right?',
        hi: 'ठीक है। मैं डिलीवरी रद्द करके पार्सल वापस भेज दूँगा। क्या यह सही है?',
        hinglish: 'Theek hai. Main delivery cancel karke parcel wapas bhej dunga. Kya yeh sahi hai?',
        ta: 'புரிந்தது. டெலிவரியை ரத்து செய்து பார்சலைத் திருப்பி அனுப்புகிறேன். சரியா?',
      });
    }
    const rows: string[] = [];
    if (d.pincode) rows.push(`📍 ${[d.line1, d.landmark && nearby(l, d.landmark), d.city, d.pincode].filter(Boolean).join(', ')}`);
    if (d.pincode && d.city && fromCity && d.city !== fromCity) rows.push('🚚 ' + pick(l, { en: `This is a new city: ${fromCity} to ${d.city}`, hi: `शहर बदल रहा है: ${fromCity} से ${d.city}`, hinglish: `City change ho rahi hai: ${fromCity} se ${d.city}`, ta: `நகரம் மாறுகிறது: ${fromCity} → ${d.city}` }));
    if (d.prepaid) rows.push('💳 ' + pick(l, { en: 'Pay online instead of cash. You will get a payment link.', hi: 'नकद की जगह ऑनलाइन भुगतान। आपको पेमेंट लिंक मिलेगा।', hinglish: 'Cash ki jagah online payment. Aapko payment link milega.', ta: 'பணத்திற்குப் பதில் ஆன்லைன் கட்டணம். உங்களுக்கு லிங்க் வரும்.' }));
    if (d.date && d.slot) rows.push(`🗓️ ${cap(when(d.date, d.slot, l, now))}`);
    if (d.date && contact?.phone) rows.push(`📞 ${pick(l, { en: 'Courier will call', hi: 'कूरियर इस नंबर पर फ़ोन करेगा', hinglish: 'Courier is number par call karega', ta: 'கூரியர் அழைக்கும் எண்' })}: ${contact.phone}`);
    if (d.date && contact?.none) rows.push('🚪 ' + pick(l, { en: 'No phone: courier to knock at the door', hi: 'फ़ोन नहीं है: कूरियर दरवाज़ा खटखटाए', hinglish: 'Phone nahi hai: courier darwaza khatkhataye', ta: 'போன் இல்லை: கூரியர் கதவைத் தட்ட வேண்டும்' }));
    if (d.note) rows.push('📞 ' + pick(l, { en: 'Courier to call before coming', hi: 'कूरियर आने से पहले फ़ोन करे', hinglish: 'Courier aane se pehle call kare', ta: 'கூரியர் வருவதற்கு முன் அழைக்க வேண்டும்' }));
    return `${pick(l, { en: 'Let me confirm:', hi: 'एक बार जाँच लीजिए:', hinglish: 'Ek baar confirm kar lijiye:', ta: 'உறுதிப்படுத்துகிறேன்:' })}\n${rows.join('\n')}\n${pick(l, { en: 'Is this correct?', hi: 'क्या यह सही है?', hinglish: 'Kya yeh sahi hai?', ta: 'இது சரியா?' })}`;
  },
  doneReattempt: (l: Lang, date: string, slot: Slot, now: number, noPhone = false) => noPhone ? pick(l, {
    en: `Done. The courier will come again ${when(date, slot, l, now)}. The note says to knock, so please have someone at home.`,
    hi: `हो गया। कूरियर ${when(date, slot, l, now)} दोबारा आएगा। नोट में लिखा है कि दरवाज़ा खटखटाए, इसलिए कृपया घर पर कोई रहे।`,
    hinglish: `Ho gaya. Courier ${when(date, slot, l, now)} dobara aayega. Note mein likha hai ki darwaza khatkhataye, isliye please ghar par koi rahe.`,
    ta: `பதிவு செய்யப்பட்டது. கூரியர் ${when(date, slot, l, now)} மீண்டும் வருவார். கதவைத் தட்டும்படி குறிப்பு உள்ளது, வீட்டில் யாராவது இருங்கள்.`,
  }) : pick(l, {
    en: `Done. The courier will come again ${when(date, slot, l, now)}. Please keep your phone on.`,
    hi: `हो गया। कूरियर ${when(date, slot, l, now)} दोबारा आएगा। कृपया फ़ोन चालू रखें।`,
    hinglish: `Ho gaya. Courier ${when(date, slot, l, now)} dobara aayega. Please phone on rakhiye.`,
    ta: `பதிவு செய்யப்பட்டது. கூரியர் ${when(date, slot, l, now)} மீண்டும் வருவார். போனை ஆன் செய்து வைத்திருங்கள்.`,
  }),
  doneAddress: (l: Lang) => pick(l, { en: 'The address is updated.', hi: 'पता अपडेट हो गया है।', hinglish: 'Address update ho gaya hai.', ta: 'முகவரி புதுப்பிக்கப்பட்டது.' }),
  donePrepaid: (l: Lang, link?: string | null) => pick(l, {
    en: `Your order is switched to online payment.${link ? ` Pay here: ${link}` : ' The payment link is on its way.'}`,
    hi: `आपका ऑर्डर ऑनलाइन भुगतान पर बदल दिया गया है।${link ? ` यहाँ भुगतान करें: ${link}` : ' पेमेंट लिंक आपको भेजा जा रहा है।'}`,
    hinglish: `Aapka order online payment par switch ho gaya hai.${link ? ` Yahan pay kijiye: ${link}` : ' Payment link aapko bheja ja raha hai.'}`,
    ta: `உங்கள் ஆர்டர் ஆன்லைன் கட்டணத்திற்கு மாற்றப்பட்டது.${link ? ` இங்கே செலுத்துங்கள்: ${link}` : ' கட்டண லிங்க் அனுப்பப்படுகிறது.'}`,
  }),
  doneRto: (l: Lang) => pick(l, {
    en: 'Done. The delivery is cancelled and the parcel is going back. You do not need to do anything.',
    hi: 'हो गया। डिलीवरी रद्द कर दी गई है और पार्सल वापस जा रहा है। आपको कुछ करने की ज़रूरत नहीं है।',
    hinglish: 'Ho gaya. Delivery cancel kar di gayi hai aur parcel wapas ja raha hai. Aapko kuch karne ki zaroorat nahi.',
    ta: 'டெலிவரி ரத்து செய்யப்பட்டது, பார்சல் திரும்பிச் செல்கிறது. நீங்கள் எதுவும் செய்ய வேண்டியதில்லை.',
  }),
  askAfterFix: (l: Lang, dates: string[], now: number) => pick(l, {
    en: `When should the courier come? Available: ${list(dates, l, now)}, in the morning, afternoon or evening.`,
    hi: `कूरियर कब आए? उपलब्ध दिन: ${list(dates, l, now)}, सुबह, दोपहर या शाम।`,
    hinglish: `Courier kab aaye? Available: ${list(dates, l, now)}, subah, dopahar ya shaam.`,
    ta: `கூரியர் எப்போது வரலாம்? கிடைக்கும் நாட்கள்: ${list(dates, l, now)}, காலை, மதியம் அல்லது மாலை.`,
  }),
  stillSaving: (l: Lang) => pick(l, {
    en: 'I have noted this, but our system is slow right now, so it is not confirmed yet. I will message you here as soon as it is. No need to send it again.',
    hi: 'मैंने यह नोट कर लिया है, लेकिन हमारा सिस्टम अभी धीमा है, इसलिए यह अभी पक्का नहीं हुआ है। होते ही मैं यहीं बताऊँगा। दोबारा भेजने की ज़रूरत नहीं।',
    hinglish: 'Maine note kar liya hai, lekin humara system abhi slow hai, isliye yeh abhi confirm nahi hua. Hote hi main yahin bataunga. Dobara bhejne ki zaroorat nahi.',
    ta: 'குறித்துக்கொண்டேன், ஆனால் எங்கள் சிஸ்டம் இப்போது மெதுவாக உள்ளது, எனவே இன்னும் உறுதியாகவில்லை. உறுதியானதும் இங்கேயே சொல்கிறேன். மீண்டும் அனுப்ப வேண்டாம்.',
  }),
  noDeals: (l: Lang) => pick(l, {
    en: 'I am not able to offer discounts, refunds or any change in price. I can bring the parcel again or send it back.',
    hi: 'मैं छूट, रिफ़ंड या कीमत में कोई बदलाव नहीं दे सकता। मैं पार्सल दोबारा भिजवा सकता हूँ या वापस भेज सकता हूँ।',
    hinglish: 'Main discount, refund ya price mein koi change nahi de sakta. Main parcel dobara bhijwa sakta hoon ya return kar sakta hoon.',
    ta: 'தள்ளுபடி, ரீஃபண்ட் அல்லது விலை மாற்றம் என்னால் தர முடியாது. பார்சலை மீண்டும் கொண்டு வரலாம் அல்லது திருப்பி அனுப்பலாம்.',
  }),
  politeClose: (l: Lang) => pick(l, {
    en: 'I am sorry for the trouble. I will not take more of your time. If you want our operations team to help with this delivery, reply HUMAN.',
    hi: 'परेशानी के लिए माफ़ी चाहता हूँ। मैं आपका और समय नहीं लूँगा। अगर हमारी ऑपरेशंस टीम से मदद चाहिए, तो HUMAN लिखें।',
    hinglish: 'Pareshani ke liye maafi chahta hoon. Main aapka aur time nahi lunga. Agar humari operations team se madad chahiye, toh HUMAN likhein.',
    ta: 'சிரமத்திற்கு மன்னிக்கவும். உங்கள் நேரத்தை மேலும் எடுக்க மாட்டேன். எங்கள் செயல்பாட்டுக் குழுவின் உதவி வேண்டுமென்றால், HUMAN என்று அனுப்புங்கள்.',
  }),
  human: (l: Lang) => pick(l, {
    en: 'I am passing this to a colleague on our operations team. They will reply here.',
    hi: 'मैं यह हमारी ऑपरेशंस टीम के साथी को दे रहा हूँ। वे यहीं जवाब देंगे।',
    hinglish: 'Main yeh humari operations team ke colleague ko de raha hoon. Woh yahin reply karenge.',
    ta: 'இதை எங்கள் செயல்பாட்டுக் குழுவிடம் ஒப்படைக்கிறேன். அவர்கள் இங்கேயே பதிலளிப்பார்கள்.',
  }),
  optedOut: (l: Lang) => pick(l, {
    en: 'You are opted out. We will not message you again.', hi: 'आपको सूची से हटा दिया गया है। अब हम आपको संदेश नहीं भेजेंगे।',
    hinglish: 'Aapko opt-out kar diya gaya hai. Ab hum aapko message nahi karenge.', ta: 'நீங்கள் விலக்கப்பட்டீர்கள். இனி உங்களுக்குச் செய்தி அனுப்ப மாட்டோம்.',
  }),
  offTopic: (l: Lang) => pick(l, {
    en: 'I can only help with this delivery.', hi: 'मैं सिर्फ़ इस डिलीवरी में मदद कर सकता हूँ।',
    hinglish: 'Main sirf is delivery mein madad kar sakta hoon.', ta: 'இந்த டெலிவரி பற்றி மட்டுமே என்னால் உதவ முடியும்.',
  }),
  unclear: (l: Lang) => pick(l, {
    en: 'Sorry, I did not get that.', hi: 'माफ़ कीजिए, मैं समझ नहीं पाया।', hinglish: 'Sorry, main samajh nahi paya.', ta: 'மன்னிக்கவும், எனக்குப் புரியவில்லை.',
  }),
  sorryCourier: (l: Lang) => pick(l, {
    en: 'I am sorry about that. I have noted your complaint about the courier for our team.', hi: 'इसके लिए माफ़ी चाहता हूँ। कूरियर के बारे में आपकी शिकायत टीम के लिए दर्ज कर ली है।',
    hinglish: 'Iske liye sorry. Courier ke baare mein aapki shikayat team ke liye note kar li hai.', ta: 'அதற்கு மன்னிக்கவும். கூரியர் பற்றிய உங்கள் புகாரைக் குழுவிற்காகக் குறித்துள்ளேன்.',
  }),
  whatChange: (l: Lang) => pick(l, {
    en: 'No problem, nothing is changed. What should be different: the day, the time, the address, or do you not want the parcel?',
    hi: 'कोई बात नहीं, कुछ नहीं बदला गया है। क्या बदलना है: दिन, समय, पता, या आपको पार्सल नहीं चाहिए?',
    hinglish: 'Koi baat nahi, kuch change nahi kiya gaya. Kya badalna hai: din, time, address, ya aapko parcel nahi chahiye?',
    ta: 'பரவாயில்லை, எதுவும் மாற்றப்படவில்லை. எதை மாற்ற வேண்டும்: நாள், நேரம், முகவரி, அல்லது பார்சல் வேண்டாமா?',
  }),
  kept: (l: Lang) => pick(l, { en: 'Good, I will not return it.', hi: 'ठीक है, मैं इसे वापस नहीं भेजूँगा।', hinglish: 'Theek hai, main ise return nahi karunga.', ta: 'சரி, திருப்பி அனுப்ப மாட்டேன்.' }),
  already: (l: Lang, date: string, slot: Slot, now: number) => pick(l, {
    en: `You are all set. The courier is booked for ${when(date, slot, l, now)}.`, hi: `सब तय है। कूरियर ${when(date, slot, l, now)} के लिए बुक है।`,
    hinglish: `Sab set hai. Courier ${when(date, slot, l, now)} ke liye booked hai.`, ta: `எல்லாம் தயார். கூரியர் ${when(date, slot, l, now)} பதிவு செய்யப்பட்டுள்ளது.`,
  }),
  alreadyReturning: (l: Lang) => pick(l, {
    en: 'This parcel is already on its way back.', hi: 'यह पार्सल पहले ही वापस जा रहा है।', hinglish: 'Yeh parcel pehle hi wapas ja raha hai.', ta: 'இந்தப் பார்சல் ஏற்கனவே திரும்பிச் செல்கிறது.',
  }),
  bye: (l: Lang) => pick(l, { en: 'You are welcome. Have a good day.', hi: 'धन्यवाद। आपका दिन शुभ हो।', hinglish: 'Dhanyavaad. Aapka din shubh ho.', ta: 'நன்றி. இனிய நாளாக அமையட்டும்.' }),
  okLater: (l: Lang) => pick(l, {
    en: 'Okay. If you want to pick a day later, just reply here.', hi: 'ठीक है। बाद में दिन चुनना हो तो यहीं जवाब दें।',
    hinglish: 'Theek hai. Baad mein din choose karna ho toh yahin reply kijiye.', ta: 'சரி. பிறகு நாளைத் தேர்வு செய்ய இங்கே பதிலளியுங்கள்.',
  }),
  amount: (l: Lang, p: Parcel, prepaid: boolean) => pick(l, {
    en: `The amount to pay is ₹${p.codAmount}${prepaid ? ', by the payment link' : ', in cash on delivery'}.`, hi: `भुगतान की राशि ₹${p.codAmount} है${prepaid ? ', पेमेंट लिंक से' : ', डिलीवरी पर नकद'}।`,
    hinglish: `Amount ₹${p.codAmount} hai${prepaid ? ', payment link se' : ', delivery par cash'}.`, ta: `செலுத்த வேண்டிய தொகை ₹${p.codAmount}${prepaid ? ', கட்டண லிங்க் மூலம்' : ', டெலிவரியின் போது பணமாக'}.`,
  }),
  item: (l: Lang, p: Parcel) => pick(l, {
    en: `It is a ${p.item} from ${p.brand}, order amount ₹${p.codAmount}.`, hi: `यह ${p.brand} का ${p.item} है, राशि ₹${p.codAmount}।`,
    hinglish: `Yeh ${p.brand} ka ${p.item} hai, amount ₹${p.codAmount}.`, ta: `இது ${p.brand}-இன் ${p.item}, தொகை ₹${p.codAmount}.`,
  }),
  who: (l: Lang, p: Parcel) => pick(l, {
    en: `I am an automated assistant from Dellivery, the courier company for your ${p.brand} order. I never ask for OTPs or card details.`,
    hi: `मैं Dellivery का ऑटोमेटेड असिस्टेंट हूँ। आपका ${p.brand} का ऑर्डर हम पहुँचा रहे हैं। मैं कभी OTP या कार्ड की जानकारी नहीं माँगता।`,
    hinglish: `Main Dellivery ka automated assistant hoon. Aapka ${p.brand} ka order hum deliver kar rahe hain. Main kabhi OTP ya card details nahi maangta.`,
    ta: `நான் Dellivery-யின் தானியங்கி உதவியாளர். உங்கள் ${p.brand} ஆர்டரை நாங்கள் டெலிவரி செய்கிறோம். OTP அல்லது கார்டு விவரங்களை நான் ஒருபோதும் கேட்பதில்லை.`,
  }),
  notAllowed: (l: Lang) => pick(l, {
    en: 'I cannot make that change for this brand myself.', hi: 'इस ब्रांड के लिए यह बदलाव मैं खुद नहीं कर सकता।', hinglish: 'Is brand ke liye yeh change main khud nahi kar sakta.', ta: 'இந்த பிராண்டுக்கு இந்த மாற்றத்தை என்னால் செய்ய முடியாது.',
  }),
  reminder: (l: Lang, p: Parcel) => pick(l, {
    en: `A reminder about your ${p.brand} parcel: we need your reply to deliver it. Tell me a day, a change of address, or that you do not want it.`,
    hi: `आपके ${p.brand} पार्सल के बारे में याद दिला रहे हैं: डिलीवरी के लिए आपका जवाब चाहिए। दिन बताइए, पता बदलवाइए, या बताइए कि पार्सल नहीं चाहिए।`,
    hinglish: `Aapke ${p.brand} parcel ka reminder: delivery ke liye aapka reply chahiye. Din bataiye, address change karwaiye, ya bataiye ki parcel nahi chahiye.`,
    ta: `உங்கள் ${p.brand} பார்சல் பற்றிய நினைவூட்டல்: டெலிவரிக்கு உங்கள் பதில் தேவை. நாளைச் சொல்லுங்கள், முகவரியை மாற்றுங்கள், அல்லது வேண்டாம் என்று சொல்லுங்கள்.`,
  }),
};

const nearby = (l: Lang, mark: string) => pick(l, { en: `near ${mark}`, hi: `${mark} के पास`, hinglish: `${mark} ke paas`, ta: `${mark} அருகில்` });
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** The phone version of the current question: short lines and keypad choices, no speech recognition. */
export function callScript(p: Parcel, l: Lang, state: Pick<CaseState, 'phase' | 'draft' | 'contact'>, dates: string[], now: number) {
  if (state.phase === 'confirming' && !state.draft.pincode) {
    const yn = chipsFor.confirm(l);
    return { say: say.propose(l, state.draft, now, state.contact).replace(/[^\p{L}\p{M}\p{N}\s.,?():₹।]/gu, ''), keys: [{ key: '1', text: yn[0]! }, { key: '2', text: yn[1]! }] };
  }
  const next = dates.find((d) => d > istDate(now)) ?? dates[0]!;
  const options = (['morning', 'afternoon', 'evening'] as Slot[]).map((s, i) => ({ key: String(i + 1), text: `${dayName(next, l, now).split(' (')[0]} ${slotName(s, l)}` }));
  const no = pick(l, { en: "I don't want it, return it", hi: 'नहीं चाहिए, वापस ले जाइए', hinglish: 'Nahi chahiye, wapas le jao', ta: 'வேண்டாம், திருப்பி அனுப்புங்கள்' });
  const human = pick(l, { en: 'Talk to a person', hi: 'किसी से बात करनी है', hinglish: 'Kisi se baat karni hai', ta: 'யாரிடமாவது பேச வேண்டும்' });
  const press = pick(l, { en: 'Press', hi: 'दबाइए', hinglish: 'Dabaiye', ta: 'அழுத்தவும்' });
  const keys = [...options, { key: '4', text: no }, { key: '9', text: human }];
  const intro = pick(l, {
    en: `Hello, this is Dellivery's automated assistant about your ${p.brand} parcel.`, hi: `नमस्ते, यह Dellivery का ऑटोमेटेड असिस्टेंट है। बात आपके ${p.brand} पार्सल की है।`,
    hinglish: `Namaste, yeh Dellivery ka automated assistant hai. Baat aapke ${p.brand} parcel ki hai.`, ta: `வணக்கம், இது Dellivery-யின் தானியங்கி உதவியாளர். உங்கள் ${p.brand} பார்சல் பற்றி.`,
  });
  return { say: `${intro} ${keys.map((k) => `${press} ${k.key}: ${k.text}.`).join(' ')}`, keys };
}
