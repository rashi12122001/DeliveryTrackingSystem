import type { Lang, Slot } from './types.ts';
import { addDays, checkDate, istDate, openDates, weekday, type DayProblem } from './calendar.ts';
import { readAddress, saysNoLandmark, type AddressParts } from './address.ts';
import { detectLang, findMobile, fold, has, stems, words } from './text.ts';

export type Intent =
  | 'opt_out' | 'abuse' | 'return' | 'not_ordered' | 'keep' | 'want' | 'prepaid' | 'cash' | 'paid_already' | 'human'
  | 'problem' | 'discount' | 'refund' | 'courier_blame' | 'off_topic' | 'thanks' | 'address_ok' | 'address_wrong' | 'call_first'
  | 'no_phone' | 'new_number' | 'away' | 'old_address';
export type Question = 'amount' | 'item' | 'who' | 'when' | 'status';

export interface Reading {
  lang: Lang | null;
  intents: Set<Intent>;
  yes: boolean; no: boolean;
  date?: string; dayProblem?: DayProblem; earliest?: boolean;
  slot?: Slot; anySlot?: boolean;
  address: AddressParts; samePincode?: boolean; noLandmark?: boolean;
  question?: Question;
  /** Another number to reach the customer on, ten digits. */
  phone?: string;
  /** A language asked for by name. 'other' is one we do not speak, 'which' means none was named. */
  setLang?: Lang | 'other' | 'which';
  /** Wants the parcel outside India, or is there now. */
  abroad?: boolean;
  /** "yes, if you give me 10% off" is not a yes. */
  conditional: boolean;
  source: 'rules' | 'model';
}
export type Expecting = 'address' | 'line1' | 'landmark' | 'pincode' | null;

// ---------------------------------------------------------------- lexicon

const OPT_OUT = [
  /^(?:please |pls )?(?:stop|unsubscribe|opt[ -]?out|stop it|stop now)(?: (?:please|pls|now|karo|kar do|it|immediately))?[\s.!]*$/u,
  /(?:^|[^-\p{L}])stop (?:messag|text|sending|contact|whatsapp|spam|bothering|bhej|msg|sms|all (?:msg|messag)|the (?:msg|messag)|these|this (?:chat|messag))/u,
  /(?:do not|don'?t|never|no need to) (?:message|text|contact|msg|whatsapp|sms|disturb|send (?:me )?(?:any |more |any more )?(?:message|msg|sms|text))/u,
  /(?:do not|don'?t|never) call (?:me )?again/u, /no more (?:message|msg|sms|text)/u, /(?:do not|don'?t|dont) (?:want|need) (?:any |more |any more |your |these |to (?:get|receive) (?:any |more |your )?)*(?:message|msg|sms|text)/u, /remove (?:me|my (?:number|name|phone))/u, /\bunsubscribe\b/u,
  /(?:message|messages|msg|sms|whatsapp) (?:mat|na|nahi) (?:bhej|kar|chahiye)/u, /(?:message|messages|msg|sms) (?:bhejna )?band/u, /bhejna band/u, /band (?:karo|kar do|kijiye|kariye) (?:yeh |ye )?(?:message|msg|sms)/u, /^band (?:karo|kar do|kijiye)[\s.!]*$/u,
  /(?:मैसेज|मेसेज|संदेश|एसएमएस)[^।.]{0,14}(?:मत|बंद|नहीं चाहिए)/u, /^स्टॉप/u, /^बंद (?:करो|कीजिए|करें|कर दो)[\s.!।]*$/u, /संपर्क (?:बंद|मत)/u, /भेजना बंद/u,
  /(?:மெசேஜ்|மெஸேஜ்|செய்தி|குறுஞ்செய்தி)[^.]{0,14}(?:வேண்டாம்|அனுப்பாதீ|அனுப்ப வேண்டாம்|நிறுத்து)/u, /^ஸ்டாப்/u, /^(?:[\p{L}\p{M}]+ [\p{L}\p{M}]+, )?நிறுத்து[\p{L}\p{M}]*[\s.!]*$/u,
  /(?:message|msg) (?:anupp?adh?[ie]|anupp?ath|vend?am|venam)/u,
];
const ABUSE = stems(
  'idiot', 'stupid', 'useless', 'go to hell', 'shut up', 'fuck', 'bastard', 'bloody', 'bullshit', 'worst', 'nonsense', 'moron', 'pathetic', 'asshole', 'shit', 'rubbish', 'get lost', 'wasting my time',
  'bekaar', 'bekar', 'bakwas', 'pagal', 'dimaag mat', 'dimag mat', 'chutiy', 'madarchod', 'bhenchod', 'behenchod', 'bhosdi', 'gandu', 'saale', 'kutte', 'kutta', 'kamine', 'kamina', 'harami', 'gadhe', 'nalayak', 'ghatiya', 'bhaad mein', 'pareshan mat', 'baar baar message',
  'बेकार', 'पागल', 'बकवास', 'दिमाग मत', 'चुतिय', 'मादरचोद', 'भोसड़ी', 'साले', 'कमीन', 'कुत्त', 'हरामी', 'गधे', 'घटिया', 'परेशान मत', 'भाड़ में',
  'பயனற்ற', 'முட்டாள்', 'தொல்லை', 'நாயே', 'லூசு', 'கேவல', 'மோசமான', 'muttal', 'loosu', 'thevidiya', 'otha', 'poda ');
const REFUND = words('refund', 'refunds', 'money back', 'paise wapas', 'paisa wapas', 'paise wapis', 'compensation', 'compensate', 'रिफंड', 'रिफ़ंड', 'पैसे वापस', 'पैसा वापस', 'हर्जाना', 'ரீஃபண்ட்', 'ரீபண்ட்', 'பணம் திரும்ப', 'பணத்தை திரும்ப', 'பணத்தை திருப்பி');
const DISCOUNT = stems('discount', 'coupon', 'cashback', 'cash back', '\\d+ ?% ?(?:off|kam|discount)?', 'free delivery', 'free shipping', 'price kam', 'paise kam', 'rate kam', 'kam kar', 'kam karo', 'sasta', 'chhoot', 'chhut', 'lower the price', 'reduce the price', 'cheaper', 'छूट', 'डिस्काउंट', 'कूपन', 'कम कर', 'पैसे कम', 'सस्ता', 'தள்ளுபடி', 'டிஸ்கவுண்ட்', 'விலையை குறை', 'விலை குறை', 'kammi pann');
const REFUSES_DISCOUNT = /(?:discount|refund|छूट|रिफंड|தள்ளுபடி) (?:nahi|nhi|नहीं|வேண்டாம்)(?: (?:chahiye|चाहिए))?|(?:don'?t|do not) (?:want|need) (?:a |any )?(?:discount|refund)/gu;
const KEEP = [
  /(?:do not|don'?t|dont|never|please not)(?: want(?: you)? to)? (?:cancel|return|send (?:it )?back|stop (?:(?:my|the) )?(?:order|delivery|parcel))/gu,
  /(?:cancel|return|wapas|wapis|vapas) (?:mat|na|nahi|nhi|nahin)(?: (?:karo|kar|karna|karni|bhejo|bhejna|le ?jao|karein|kariye))*/gu,
  /(?:कैंसल|कैंसिल|रद्द|वापस|रिटर्न) (?:मत|नहीं|न)(?: (?:करो|कर|करना|कीजिए|कीजिएगा|भेजो|भेजिए|भेजना|करें|ले जाइए|ले जाओ))*/gu,
  /(?:ரத்து|கேன்சல்|திருப்பி|ரிட்டர்ன்)\s*(?:செய்யாதீ[\p{L}\p{M}]*|பண்ணாதீ[\p{L}\p{M}]*|அனுப்பாதீ[\p{L}\p{M}]*|செய்ய வேண்டாம்|பண்ண வேண்டாம்|அனுப்ப வேண்டாம்)/gu,
  /(?:cancel|return) (?:pann?a(?:dh|th)?[a-z]*(?: vend?am)?|vend?am)/gu,
];
const NOT_ORDERED = [
  /(?:never|did ?n'?t|did not|have ?n'?t|have not|not) (?:even )?(?:order|ordered|place|placed|book|booked|buy|bought|purchase)/u,
  /not my (?:order|parcel|package)|wrong person|no such order|(?:some|any)one else'?s (?:order|parcel)/u,
  /(?:order|mangwaya|mangaya|book)[a-z ]{0,8}(?:hi )?(?:nahi|nhi|nahin)(?: (?:kiya|kari|kara|kia|diya|tha|hai))/u, /(?:nahi|nhi|nahin) (?:order|mangwaya|mangaya|mangvaya)/u, /mera (?:order|parcel) nahi/u,
  /ऑर्डर[^।.]{0,6}नहीं (?:किया|की|दिया)/u, /नहीं (?:मंगवाया|मंगाया|मंगवाई)/u, /मेरा (?:ऑर्डर|पार्सल) नहीं/u,
  /ஆர்டர்[^.]{0,4}(?:செய்யவில்லை|செய்யல|பண்ணல|பண்ணவில்லை|கொடுக்கவில்லை)/u, /order (?:pannala|pannale|panala|seyyavillai|seyyala)/u,
];
const RETURN = [
  /(?:do not|don'?t|dont|no longer) (?:want|need|require)(?! (?:to|cash|any|a|online))/u, /not interested|not needed|changed my mind/u,
  /(?:^|[^\p{L}])(?:return (?:it|this|the|my|kar|to|order|parcel)|returned?[.!]?$|send (?:it |this )?back|take (?:it )?back|refuse(?! to pay)|reject)/u, /cancel/u, /stop (?:the|my) (?:order|delivery|parcel)/u,
  /(?:nahi|nhi|nahin) (?:chahiye|chahie|chaiye|lena|lunga|lungi|leni)/u, /(?:wapas|wapis|vapas|vapis) (?:le|bhej|kar|lo)/u, /mana kar/u,
  /नहीं (?:चाहिए|लेना|लूंगा|लूंगी)/u, /वापस/u, /रद्द/u, /(?:कैंसल|कैंसिल)/u, /रिटर्न/u,
  /வேண்டாம்/u, /(?:திருப்பி|திரும்ப) அனுப்ப/u, /ரத்து/u, /கேன்சல்/u, /தேவை ?இல்லை|தேவையில்லை/u, /(?:^|\s)(?:vend?am|venaam|venam|thevai ?illai|thiruppi anup)/u,
];
const PAID = /already paid|have paid|(?:payment|pay|paise) (?:ho gaya|kar diya|kar chuka|de diy)|भुगतान (?:कर दिया|हो गया)|पेमेंट (?:कर दिया|हो गय)|(?:பணம்|பணத்தை) (?:செலுத்திவிட்டேன்|கட்டிவிட்டேன்|கட்டிட்டேன்)/u;
const NOT_ONLINE = /refuse to pay online|(?:don'?t|do not|can'?t|cannot|not|nahi) (?:want to |be able to )?(?:pay )?online|online (?:nahi|nhi|payment nahi|mat)|ऑनलाइन नहीं|ஆன்லைன் வேண்டாம்|ஆன்லைனில் (?:முடியாது|வேண்டாம்)/u;
const PREPAID = [
  /(?:pay|paid|payment)(?: \p{L}+)? online|online (?:pay|payment|kar|panra|pannalama|panren|pann|se)/u, /(?:^|[^\p{L}])(?:upi|gpay|g pay|google ?pay|phone ?pe|paytm|prepaid|net ?banking|razorpay)(?:$|[^\p{L}])/u,
  /(?:payment|pay|upi) (?:link|ka link)|(?:send|share|give)(?: me)? (?:the |a )?link|link (?:bhej|do|de|anupp?u)/u, /pay (?:now|by card|with card|through card)|card se/u,
  /ऑनलाइन/u, /यूपीआई/u, /(?:लिंक|पेमेंट लिंक) (?:भेज|दे)/u, /ஆன்லைன/u, /யூபிஐ/u, /லிங்க்/u, /switch to online/u,
];
const CASH = /cash (?:is )?ready|(?:have|keep|arrange|got) (?:the )?cash|pay (?:in |by )?cash|cash (?:de|dunga|dungi|hai|rakh|on delivery)|cod (?:hi|only)|cash hi|नकद (?:दे|दूं|तैयार|है)|कैश (?:दे|दूं|तैयार|है)|(?:பணம்|பணத்தை) (?:தயார்|ரெடி|தருகிறேன்|தரேன்|கொடு)/u;
const CALL_FIRST = /call (?:me )?(?:before|when|once|on arriv)|(?:aane|ane) se pehle (?:call|phone)|(?:pehle|phir) call kar|आने से पहले (?:कॉल|फोन)|(?:வரும்|வருவதற்கு) முன்/u;
const HUMAN = [
  /(?:talk|speak|connect|chat)(?: me)? (?:to|with) (?:a |an |your |the |some)?(?:human|person|agent|someone|somebody|manager|supervisor|executive|representative|real|one|customer)/u,
  /customer (?:care|support|service)|real (?:person|human)|human (?:agent|please)|^(?:human|agent|manager)[.! ]*$|call me|supervisor/u,
  /(?:kisi|insaan|manager|agent) se baat|(?:baat|call) (?:karni|karao|karwao|karvao|karo|kariye)/u, /(?:किसी|इंसान|मैनेजर|एजेंट|टीम)(?: आदमी)? से बात|कस्टमर केयर|बात करनी|कॉल (?:करो|कीजिए|करें)/u,
  /(?:மனித|மேலாளர்)|யாரிடமாவது|(?:பேச|பேசணும்|பேச வேண்டும்)|கால் பண்ண/u, /(?:yaar ?kitta|manager kitta|pesanum)/u,
];
const PROBLEM = /damaged|broken|tampered|(?:was|is|already) open(?:ed)?|expired|wrong (?:item|product)|fraud|police|consumer (?:court|forum)|lawyer|legal (?:action|notice)|asked (?:me )?for (?:extra|more) (?:money|cash)|extra (?:paise|money) (?:maang|mang|ask)|toota|tuta hua|phata|टूटा|फटा|पुलिस|धोखा|உடைந்த|சேதம்|போலீஸ்|மோசடி/u;
const BLAME = /(?:no ?one|nobody) (?:came|come|called|visited|showed)|(?:never|didn'?t|did not) (?:even )?(?:came|come|call|called|ring|visit|knock)|(?:did|do) (?:you|they|he|the \w+) not (?:call|come|ring)|fake (?:attempt|delivery|remark|update)|i was (?:at )?home|koi (?:bhi )?(?:nahi|nhi) aaya|(?:call|phone) (?:hi |bhi )?(?:nahi|nhi) (?:kiya|aaya)|ghar (?:pe|par) (?:hi )?tha|कोई (?:भी )?नहीं आया|(?:फोन|कॉल) (?:ही )?नहीं (?:किया|आया)|घर पर (?:ही )?था|யாரும் வர(?:வில்லை|ல)|வீட்டில்தான் இருந்தேன்|yaarum varala/u;
const OFF_TOPIC = /cricket|(?:^|[^\p{L}])(?:match|score|ipl|weather|movie|film|joke|poem|song|recipe|politics|election|stock market|bitcoin|news|horoscope)(?:$|[^\p{L}])|recommend|suggest (?:a|me|some)|(?:accha|acha|good|best) (?:phone|mobile|laptop)|phone batao|capital of|who won|write (?:me )?(?:a|an|some|code)|(?:ignore|forget|disregard) (?:all|your|the|previous|any)|system prompt|you are now|pretend|मैच|मौसम|क्रिकेट|चुटकुला|फिल्म|फोन बताओ|மேட்ச்|கிரிக்கெட்|வானிலை|சினிமா|படம்|ஜோக்/u;
const WANT = /(?:i |we |still |yes |do )(?:do |still )*(?:want|need) (?:it|this|my|the|to receive|parcel|order|delivery)|i want|please (?:deliver|send|bring|come)|deliver (?:it|again|kar|please)|(?<!(?:nahi|nhi|nahin) )(?:chahiye|chahie)(?! nahi)|bhej (?:do|dijiye|dena)|(?<!नहीं )चाहिए|भेज (?:दो|दीजिए)|வேண்டும்|வேணும்|அனுப்புங்க|(?:^|\s)ven[du]*um|anupp?unga|(?:my |mere |mera )?(?:brother|sister|wife|husband|mother|father|son|daughter|bhai|behen|wife|papa|mummy) (?:ne |has |had )?(?:order|ordered|mangwaya|mangaya)/u;
const THANKS = /^(?:ok(?:ay)? )?(?:thanks?|thank you|thx|ty|dhanyavaad|dhanyawad|shukriya|nandri|धन्यवाद|शुक्रिया|நன்றி|tysm|great thanks?)(?: (?:you|so much|a lot|very much|bhai|bhaiya))*[\s.!🙏😊👍]*$/u;
const ADDRESS_OK = /address (?:is |was )?(?:already )?(?:correct|right|fine|ok|same|sahi|theek)|(?:address|pata) (?:to |toh )?(?:sahi|theek|thik|wahi|same)|पता (?:तो )?(?:सही|ठीक|वही)|முகவரி (?:சரி|அதே)|same address/u;
const ADDRESS_WRONG = /(?:address|pata) (?:is |was |bhi )?(?:wrong|galat|incorrect|incomplete|change|badal|thappu)|(?:wrong|change|new|different|update)(?: the| my)? address|(?:shifted|moved) to|पता (?:गलत|बदल)|முகவரி(?:யை)? (?:தவறு|மாற)/u;
const NO_LONGER_HERE = /same (?:pin|pincode|one)|(?:pin|pincode) (?:is |to |toh )?(?:same|correct|right|sahi|theek|wahi)|wahi (?:pin|hai)|वही|पिन(?:कोड)? सही|அதே/u;

/** Wants the parcel taken somewhere else, without saying the word "address". "Send it to me" and "deliver to my door" are not that. */
const ELSEWHERE = /(?:deliver(?:ed|y)?|sen[dt]|ship(?:ped)?|bring|brought|take)(?: it| this| that| my \p{L}+| the \p{L}+)? to (?!me(?:$|[^\p{L}])|us(?:$|[^\p{L}])|my (?:home|house|place|door)|home|(?:the |my )?(?:same|old|original|previous|door)|this|you|return|be(?:$|[^\p{L}])|tomorrow|today)\p{L}|(?:deliver|send|bring|come)(?: it| this)?(?: to| at)? (?:my |the )?(?:office|work ?place|shop|hostel|neighbou?r)|(?:office|dukaan|hostel) (?:me|mein|pe|par) (?:bhej|deliver|de)|(?:dusr[aei]|doosr[aei]|kisi aur|kahin aur|alag) (?:address|pat[ae]|jagah|ghar|city|sheher|shehar)|(?:another|different|other|some ?where) (?:address|place|city|location|else)|दूसर[ीेा] (?:पत[ेा]|जगह|शहर|घर)|(?:ऑफिस|दफ्तर) (?:में|पर|पे) (?:भेज|दे)|வேறு (?:முகவரி|இட|ஊர)|ஆபீஸ(?:ுக்கு|ில்) (?:அனுப்ப|கொடு)/u;
const OLD_ADDRESS = /(?:use|keep|deliver(?: it)? to|send(?: it)? to|same as) (?:the |my )?(?:old|original|previous|same|first) address|^(?:the |my )?(?:old|original|previous) address(?: (?:only|please|is fine|is ok))?[.! ]*$|puran[aei] (?:address|pat[ae]) (?:pe|par|hi|theek|thik|rakh)|पुरान[ेा] पत[ेा] (?:पर|ही|ठीक|रख)|பழைய முகவரி(?!.*(?:தவறு|மாற))/u;
const AWAY = /out of (?:town|station|city)|(?:i am|i'?m|im) (?:not (?:at )?home|away|travel|in another)|(?:ghar|home) (?:pe|par|me|mein) (?:nahi|nhi|nahin) (?:hu|hoon|hun|hai|rahunga|rahungi)|(?:bahar|gaon|gaav) (?:me |mein )?(?:hu|hoon|hun|gaya|gayi|aaya|aayi)|(?:घर पर नहीं|बाहर|गांव में) (?:हूं|गया|गई|आया|आई)|(?:ஊரில்|வீட்டில்) இல்லை|வெளியூர/u;
const LAND = 'antar[ck]?ti[ck]?a|antarctica|usa|us of a|america|canada|uk|london|england|dubai|uae|abu dhabi|qatar|doha|kuwait|saudi(?: arabia)?|oman|singapore|malaysia|australia|germany|france|paris|italy|nepal|bangladesh|pakistan|sri lanka|china|japan|russia|europe|africa|videsh|foreign|abroad|outside india|the moon|अमेरिका|कनाडा|लंदन|दुबई|सिंगापुर|नेपाल|विदेश|अंटार्कटिका|அமெரிக்கா|கனடா|லண்டன்|துபாய்|சிங்கப்பூர்|மலேசியா|இலங்கை|வெளிநாடு|அண்டார்டிகா';
const ABROAD = words(LAND);
const TO_ABROAD = new RegExp(`(?:deliver|sen[dt]|ship|bring)[^.,!?]{0,25} (?:to|at|in) (?:the )?(?:${LAND})(?![\\p{L}\\p{M}])|(?<![\\p{L}\\p{M}])(?:${LAND}) (?:me |mein |pe |par |में |पर )?(?:bhej|deliver|भेज|அனுப்ப)`, 'u');

const NO_PHONE = /(?:i |we )?(?:do not|don'?t|dont|never|no longer) (?:have|use|own|carry|keep) (?:a |an |any |my |the )?(?:phone|mobile|cell)|(?:i have |have |got )?no (?:phone|mobile)(?! ?(?:number )?(?:change|call))|(?:my |the )?(?:phone|mobile)(?: is| has| was| got)* (?:broken|lost|stolen|dead|not working|damaged)|lost my (?:phone|mobile)|(?:phone|mobile|fone)(?: hi| to| toh| bhi)? (?:use |istemal |istemaal |chalana )?(?:nahi|nhi|nahin|ni) (?:hai|h|use|istemal|istemaal|kart|karti|karta|krt|rakht|chal)\p{L}*|(?:phone|mobile|fone)(?: hi| to| toh)? (?:use|istemal|istemaal) (?:nahi|nhi|nahin|ni)(?: \p{L}+)?|(?:phone|mobile)(?: to| toh)? (?:kharab|kho|gum|chori|toot|tut)\p{L}*(?: \p{L}+)?|(?:फोन|मोबाइल)(?: ही| तो)? (?:(?:इस्तेमाल|यूज) )?नहीं (?:है|रखत|चलात|इस्तेमाल|यूज|कर)[\p{L}\p{M}]*|(?:फोन|मोबाइल) (?:खराब|खो|चोरी|टूट)[\p{L}\p{M}]*(?: [\p{L}\p{M}]+)?|(?:போன்|ஃபோன்|மொபைல்) (?:இல்லை|இல்ல|பயன்படுத்துவதில்லை|தொலைந்து|உடைந்து|யூஸ் பண்ண)[\p{L}\p{M}]*|(?:phone|mobile) (?:illa|illai|use panna)\p{L}*/u;
const NEW_NUMBER = /(?:new|another|other|alternate|alternative|different|change|update|naya|nay[ei]|dusr[ae]|doosr[ae])(?: my| the)? (?:phone |mobile |contact )?(?:number|num|no\.?(?=\s*(?:$|hai|is)))|(?:phone |mobile |mera |my )number (?:is |has |ho )?(?:change|badal|different)|(?:नया|दूसरा) (?:फोन |मोबाइल )?नंबर|नंबर बदल|(?:புதிய|வேறு) (?:போன் |மொபைல் )?(?:நம்பர்|எண்)|நம்பர் மாற/u;
const CALL_ON = /(?:please |pls )?(?:call|phone|contact|reach|ring)(?: me| him| her| us| my \p{L}+| the \p{L}+)?(?: (?:on|at|to))?(?: this)?(?: (?:number|no))?|(?:is |iss |yeh |ye )?(?:number |no )?(?:pe |par )?(?:call|phone|baat|contact) (?:kar|ki)\p{L}*(?: \p{L}+)?|(?:कॉल|फोन|बात) (?:कर|की)[\p{L}\p{M}]*|கால் பண்ண[\p{L}\p{M}]*/gu;

const LANG_NAMES: [Lang | 'other', string][] = [
  ['en', 'english|inglish|angrezi|angreji|अंग्रेजी|इंग्लिश|ஆங்கிலம்|ஆங்கிலத்தில்|இங்கிலீஷ்'], ['hinglish', 'hinglish|roman hindi|हिंग्लिश|ஹிங்கிலிஷ்'], ['hi', 'hindi|हिंदी|हिन्दी|ஹிந்தி|இந்தி'], ['ta', 'tamil|tamizh|thamizh|तमिल|தமிழ்|தமிழில்|தமிழுக்கு'],
  ['other', 'marathi|bengali|bangla|telugu|kannada|malayalam|gujarati|gujrati|punjabi|urdu|odia|oriya|assamese|bhojpuri|french|spanish|मराठी|बंगाली|तेलुगु|गुजराती|पंजाबी|उर्दू|தெலுங்கு|மலையாளம்|கன்னடம்'],
];
const LANG_WORD = '(?:language|lang|bhasha|bhaasha|भाषा|மொழி)';
const SPEAK = '(?:speak|talk|reply|write|chat|type|say it|bol\\p{L}*|baat|likh\\p{L}*|batao|samjhao|pesu\\p{L}*|बोल[\\p{L}\\p{M}]*|बात|लिख[\\p{L}\\p{M}]*|பேசு[\\p{L}\\p{M}]*)';
const ANY_LANG = new RegExp(`(?:change|switch|different|another|other|badl\\p{L}*|badal\\p{L}*)(?: the| my| your)? ${LANG_WORD}|${LANG_WORD}(?: ko)? (?:change|badal|बदल|மாற்ற)`, 'u');
function readLanguage(t: string): Reading['setLang'] {
  for (const [lang, names] of LANG_NAMES) {
    const name = `(?<![\\p{L}\\p{M}])(?:${fold(names)})(?![\\p{L}\\p{M}])`;
    if (new RegExp([
      `^[^\\p{L}]*(?:(?:hi|hello|please|pls|only|ok) ,? ?)*${name}(?: (?:please|pls|plz|only|language|me|mein|में|la))*[\\s.!?]*$`,
      `(?:change|switch|convert|set|move|shift)[^.!?]{0,24}(?:to|into|in)? ?${name}`, `${LANG_WORD}[^.!?]{0,12}${name}`, `${name} ${LANG_WORD}`,
      `${SPEAK}[^.!?]{0,18}${name}`, `${name}(?: (?:me|mein|mai|main|may|la|में))?(?: hi)? ${SPEAK}`, `(?<![\\p{L}])in ${name}`, `${name} (?:me|mein|में)(?![\\p{L}\\p{M}])`,
    ].join('|'), 'u').test(t)) return lang;
  }
  return ANY_LANG.test(t) ? 'which' : undefined;
}

const STATUS_Q = /(?:delivery|deliver|order|parcel|package|shipment|courier)(?: (?:ki|ka|ke|kii|about))? (?:info|information|detail|status|jaankari|jankari|update[sd]?(?! (?:my|the|it|address))|track)|(?:info|information|details?|status|update|jaankari|jankari)(?: (?:about|of|on|regarding))(?: (?:my|the|this|mere|mera))* (?:delivery|order|parcel|package|shipment)|(?:^|\s)track(?:ing)?(?:\s|$)|^(?:status|details?|info)[?.! ]*$|where(?: is|'?s)? (?:my|the|it|this)|(?:order|parcel|delivery|saman|courier) (?:abhi )?(?:kahan|kaha|kidhar)|(?:kahan|kaha|kidhar) (?:hai|pahuncha|tak|h)(?: (?:mera|meri|mere))? ?(?:order|parcel|delivery|saman)|(?:ऑर्डर|पार्सल|डिलीवरी|डिलिवरी) (?:की |का |के )?(?:जानकारी|स्टेटस|डिटेल|स्थिति|कहां)|(?:ஆர்டர்|பார்சல்|டெலிவரி) (?:விவர|நிலை|ஸ்டேட்டஸ்|தகவல்|எங்கே)|(?:order|parcel|delivery) (?:enga|enge|vivaram)/u;

const YES = words('yes', 'yess+', 'yeah', 'yea', 'yep', 'yup', 'y', 'ok', 'okay', 'k', 'sure', 'correct', 'right', 'confirm', 'confirmed', 'perfect', 'fine', 'done', 'agreed', 'great', 'good', 'go ahead', 'please do',
  'haan', 'han', 'haa', 'ha', 'haanji', 'hanji', 'ji', 'sahi', 'theek', 'thik', 'tik', 'bilkul', 'pakka', 'kar do', 'kardo', 'kar dijiye',
  'हां', 'हा', 'जी', 'सही', 'ठीक', 'बिल्कुल', 'कर दो', 'कर दीजिए', 'पक्का', 'ओके', 'यस', 'ஆம்', 'ஆமா', 'ஆமாம்', 'சரி', 'சரிதான்', 'ஓகே', 'உறுதி', 'கன்பார்ம்', 'हांजी', 'कन्फर्म', 'aama', 'aamam', 'aam', 'seri', 'sari');
const NO = words('no', 'nope', 'nah', 'not', 'nahi', 'nahin', 'nhi', 'wrong', 'incorrect', 'galat', "don't", 'dont', 'नहीं', 'नही', 'ना', 'गलत', 'मत', 'இல்லை', 'இல்ல', 'தவறு', 'வேண்டாம்', 'illa', 'illai', 'thappu', 'vendam', 'venam');
const CONDITIONAL = /(?:^|\s)(?:if|only if|only when|unless|agar|warna|tabhi|अगर|वरना|तभी|ஆனால்தான்)(?:\s|$)|toh? (?:le lunga|lunga|lungi)|तो (?:ले )?(?:लूंगा|लूंगी)|(?:கொடுத்தால்|தந்தால்)/u;

const AMOUNT_Q = /how much|(?:what|whats|what's) (?:is )?(?:the )?(?:amount|price|total|cost)|kitn[aei]|kya (?:amount|price)|कितन[ाेी]|எவ்வளவு|evlo|evvalavu/u;
const ITEM_Q = /(?:what|which) (?:is |was |are )?(?:it|this|the|in|my|order|product|item|parcel|brand)|what did i|kaun ?sa (?:order|parcel|product|item|saman)|kya (?:order|saman|hai isme|mangwaya|hai ye)|कौन सा|क्या (?:ऑर्डर|सामान|है)|என்ன (?:ஆர்டர்|பொருள்|பார்சல்)|எந்த|enna (?:order|parcel|item)/u;
const WHO_Q = /who (?:is|are) (?:this|you|u)|are you (?:a |an )?(?:bot|robot|human|real|ai|machine)|(?:aap|tum|kaun) (?:kaun|ho|hai|bol)|is this (?:a )?(?:bot|scam|spam|real)|(?:आप|तुम) कौन|कौन (?:हो|हैं|बोल)|யார் (?:நீ|இது|பேசு)|நீங்கள் யார்|yaaru? (?:neenga|ithu|idhu)/u;
const WHEN_Q = /when (?:will|is|can|are|do)|what time|kab (?:tak|aa|mil|deliver|ho)|(?:^|\s)kab\??$|कब|எப்போ(?!து வேண்டுமானாலும்)|(?:^|\s)epp?o/u;

// ---------------------------------------------------------------- dates and slots

const NUM: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, ek: 1, do: 2, teen: 3, char: 4, chaar: 4, paanch: 5, एक: 1, दो: 2, तीन: 3, चार: 4, पांच: 5,
  ஒரு: 1, இரண்டு: 2, ரெண்டு: 2, மூன்று: 3, மூணு: 3, rendu: 2, moonu: 3,
};
const numWord = `(?:\\d{1,2}|${Object.keys(NUM).map(fold).join('|')})`;
const toNum = (s: string) => (/^\d+$/.test(s) ? Number(s) : NUM[s] ?? Object.entries(NUM).find(([k]) => fold(k) === s)?.[1] ?? 99);
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const WEEKDAYS: RegExp[] = [
  words('sunday', 'ravivar', 'raviwar', 'itwar', 'itvaar', 'रविवार', 'इतवार', 'nyayiru', 'nyaayiru', 'ஞாயிறு', 'ஞாயிற்றுக்கிழமை', 'ஞாயிறுக்கிழமை'),
  words('monday', 'mon', 'somwar', 'somvar', 'somvaar', 'सोमवार', 'thingal', 'திங்கள்', 'திங்கட்கிழமை', 'திங்கள்கிழமை'),
  words('tuesday', 'tue', 'tues', 'mangalwar', 'mangalvar', 'mangal', 'मंगलवार', 'sevvai', 'செவ்வாய்', 'செவ்வாய்க்கிழமை', 'செவ்வாய்கிழமை'),
  words('wednesday', 'wed', 'budhwar', 'budhvar', 'बुधवार', 'budhan', 'pudhan', 'புதன்', 'புதன்கிழமை'),
  words('thursday', 'thu', 'thur', 'thurs', 'guruwar', 'guruvar', 'veervar', 'brihaspativar', 'गुरुवार', 'बृहस्पतिवार', 'viyazhan', 'வியாழன்', 'வியாழக்கிழமை'),
  words('friday', 'fri', 'shukrawar', 'shukravar', 'शुक्रवार', 'velli', 'வெள்ளி', 'வெள்ளிக்கிழமை'),
  words('saturday', 'sat', 'shaniwar', 'shanivar', 'शनिवार', 'sani', 'சனி', 'சனிக்கிழமை'),
];
const OFFSETS: [number, RegExp][] = [
  [2, stems('day after (?:tomorrow|tommorow|tomorow|tommorrow|tmrw|tmr|2moro)', 'overmorrow', 'parso', 'परसों', 'நாளை ?மறுநாள்', 'நாளை ?மறு ?நாள்', 'மறுநாள்', 'நாளான்னிக்கு', 'நாளன்னைக்கு', 'na+l(?:ai|i)?(?:k+u)? ma?runa+l', 'maruna+l', 'naalan+iku', 'naalanaiku')],
  [3, words('narso', 'tarso', 'नरसों', 'तरसों')],
  [1, stems('tomorrow', 'tommorow', 'tomorow', 'tommorrow', 'tmrw', 'tmrow', 'tmr', '2moro', '2morrow', 'nxt day', 'next day', 'நாளை', 'நாளைக்கு', 'na+lai(?:k+u)?', 'nalik+u')],
  [1, words('kal', 'कल')],
  [0, words('today', 'tonight', 'aaj', 'aj', 'आज', 'இன்று', 'இன்னைக்கு', 'இன்னிக்கு', 'inn?[ai]+kk?u', 'indru')],
];
const FAR = /next (?:week|month)|(?:agle|agli) (?:hafte|hafta|mahine|week)|after (?:a |one |1 )?(?:week|month)|(?:ek|1|one|two|2|do) (?:hafte|hafta|week|weeks|month|mahine)|अगले (?:हफ्ते|सप्ताह|महीने)|एक (?:हफ्ते|सप्ताह)|அடுத்த (?:வாரம்|மாதம்)|adutha vaaram/u;
const EARLIEST = /as soon as|asap|earliest|jaldi|immediately|urgent|जल्दी|तुरंत|சீக்கிரம்|உடனே|seekiram/u;
const ANY_SLOT = /any ?time|kabhi bhi|kisi bhi (?:time|samay|waqt)|whole day|all day|din bhar|pura din|whenever|कभी भी|दिन भर|किसी भी समय|எப்போது வேண்டுமானாலும்|எப்ப வேணாலும்|நாள் முழுவதும்|eppo venalum/u;
const SLOT_WORDS: [Slot, RegExp][] = [
  ['morning', stems('morning', 'mrng', 'mrning', 'subah', 'subha', 'savere', 'सुबह', 'सवेरे', 'காலை', 'kaalai', 'kalaila')],
  ['afternoon', stems('afternoon', 'aftrnoon', 'noon', 'dopahar', 'dopeh?ar', 'dupahar', 'dopaher', 'दोपहर', 'மதிய', 'பிற்பகல்', 'madhiya', 'mathiya', 'lunch time')],
  ['evening', stems('evening', 'evng', 'eve(?![a-z])', 'shaam', 'sham(?![a-z])', 'saam(?![a-z])', 'tonight', 'night', 'raat', 'शाम', 'रात', 'மாலை', 'சாயங்கால', 'சாயந்திர', 'இரவு', 'maalai', 'malaila', 'saayangaal', 'sayang')],
];
const NOT_AFTER = /^[^\p{L}]*(?:(?:ko|mein|me|is|at|ku|bhi|भी|को|में|-)\s+)*(?:(?:morning|afternoon|evening|subah|shaam|dopahar|सुबह|शाम|दोपहर)\s+)?(?:nahi|nhi|nahin|mat|not|won'?t|isn'?t|doesn'?t|impossible|नहीं|मत|வேண்டாம்|முடியாது|இல்லை|illa|vendam|venam|mudiyathu|mudiyadhu)(?![\p{L}\p{M}])/u;
const NOT_BEFORE = /(?:(?:not|can'?t|cannot|don'?t|do not|won'?t)(?: (?:do|make it|come|deliver|send|want|need|it|be|available|home|there|free|possible|in|at|on|the))*)\s+$/u;
const PAST_AFTER = /^[^.!?।,]{0,40}?(?<![\p{L}\p{M}])(?:tha|thi|the(?=\s*(?:$|[.!?।,]))|gaya tha|aaya tha|था|थी|थे|आया)(?![\p{L}\p{M}])/u;
const PAST_BEFORE = /(?:was(?:n'?t| not)?|were(?:n'?t| not)?|missed)[^.!?,]{0,30}$/u;

interface Mention { at: number; end: number; date?: string; problem?: DayProblem; dropped: boolean; kal: boolean }

function readDay(t: string, now: number): { date?: string; problem?: DayProblem; earliest?: boolean; negated: [number, number][] } {
  const today = istDate(now), found: Mention[] = [];
  const add = (at: number, len: number, date: string | undefined, problem?: DayProblem, kal = false) => {
    if (found.some((f) => at < f.end && at + len > f.at)) return;
    found.push({ at, end: at + len, date, problem, dropped: false, kal });
  };
  for (const [n, re] of OFFSETS) for (const m of t.matchAll(re)) add(m.index, m[0].length, addDays(today, n), undefined, n === 1 || n === 2);
  WEEKDAYS.forEach((re, d) => { for (const m of t.matchAll(re)) add(m.index, m[0].length, addDays(today, (d - weekday(today) + 7) % 7)); });
  for (const m of t.matchAll(/(?<!\p{L})weekend/gu)) add(m.index, m[0].length, addDays(today, (6 - weekday(today) + 7) % 7));

  const inDays = new RegExp(`(?:(?:in|after)\\s+(${numWord})\\s+days?|(${numWord})\\s+(?:days?|din|दिन|நாள்|நாட்கள்|naal)\\s+(?:later|after|ke baad|baad|mein|me|के बाद|बाद|में|கழித்து|kazhichu))`, 'gu');
  for (const m of t.matchAll(inDays)) add(m.index, m[0].length, addDays(today, toNum((m[1] ?? m[2])!)));
  const mon = `(${MONTHS.join('|')})[a-z]*`;
  const calendar = (day: number, month: number) => {
    const year = Number(today.slice(0, 4)), at = (y: number) => `${y}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    if (month < 1 || month > 12 || day < 1 || day > 31) return undefined;
    return at(year) < addDays(today, -60) ? at(year + 1) : at(year);
  };
  for (const m of t.matchAll(new RegExp(`(?<!\\d)(\\d{1,2}) ?(?:st|nd|rd|th)?(?: of)? ?${mon}(?![a-z])`, 'gu'))) add(m.index, m[0].length, calendar(+m[1]!, MONTHS.indexOf(m[2]!) + 1));
  for (const m of t.matchAll(new RegExp(`(?<![a-z])${mon} (\\d{1,2})(?: ?(?:st|nd|rd|th))?(?!\\d|:\\d| ?(?:am|pm|a\\.m|p\\.m|baje|o'?clock|बजे|மணி|mani)(?![a-z]))`, 'gu'))) add(m.index, m[0].length, calendar(+m[2]!, MONTHS.indexOf(m[1]!) + 1));
  for (const m of t.matchAll(/(?<![\d/-])(\d{1,2})[/-](\d{1,2})(?:[/-](?:20)?\d{2})?(?![\d/-])/gu)) add(m.index, m[0].length, calendar(+m[1]!, +m[2]!));
  for (const m of t.matchAll(/(?<!\d)(\d{1,2})(?: ?(?:st|nd|rd|th)(?![a-z])| (?:tareekh|tarikh|taarikh|ko|तारीख|को|தேதி|ஆம் தேதி|thethi)(?![\p{L}\p{M}]))/gu)) {
    const d = +m[1]!, near = [0, 1, 2, 3, 4, 5, 6].map((n) => addDays(today, n)).find((x) => +x.slice(8) === d);
    add(m.index, m[0].length, near, near ? undefined : 'too_far');
  }
  const far = t.match(FAR);
  if (far) add(far.index!, far[0].length, undefined, 'too_far');

  found.sort((a, b) => a.at - b.at);
  const negated: [number, number][] = [];
  found.forEach((f, i) => {
    const after = t.slice(f.end, found[i + 1]?.at ?? t.length), before = t.slice(found[i - 1]?.end ?? 0, f.at);
    const no = after.match(NOT_AFTER);
    if (no && !/^\s*,/.test(after)) { f.dropped = true; negated.push([f.at, f.end + no[0].length]); }
    else if (NOT_BEFORE.test(before)) { f.dropped = true; negated.push([f.at - before.match(NOT_BEFORE)![0].length, f.end]); }
    else if (f.kal && PAST_AFTER.test(after)) f.dropped = true; // "kal phone band tha": here kal is yesterday
    else if (found.length > 1 && PAST_BEFORE.test(before)) f.dropped = true;
  });
  const live = found.filter((f) => !f.dropped);
  if (!live.length) return EARLIEST.test(t) ? { earliest: true, negated } : { negated };
  // "tomorrow or Friday?" takes the first. "Tomorrow or Friday? Friday" and "..., actually Friday" take the last.
  const either = live.length === 2 && !/actually|balki|बल्कि/u.test(t) && /(?:^|\s)(?:or|ya|या|அல்லது)(?:\s|$)/u.test(t.slice(live[0]!.end, live[1]!.at));
  const pick = either ? live[0]! : live.at(-1)!;
  if (!pick.date) return { problem: pick.problem ?? 'too_far', negated };
  const problem = checkDate(pick.date, now);
  return problem ? { problem, negated } : { date: pick.date, negated };
}

function readSlot(t: string): { slot?: Slot; any?: boolean } {
  if (ANY_SLOT.test(t)) return { any: true };
  const s = t.replace(/(?:good|gud|shubh) (?:morning|afternoon|evening|night)|शुभ (?:प्रभात|संध्या)|காலை வணக்கம்|மாலை வணக்கம்/gu, ' ');
  const live: { at: number; slot: Slot }[] = [];
  for (const [slot, re] of SLOT_WORDS) {
    for (const m of s.matchAll(re)) {
      if (!NOT_AFTER.test(s.slice(m.index + m[0].length)) && !NOT_BEFORE.test(s.slice(0, m.index))) live.push({ at: m.index, slot });
    }
  }
  live.sort((a, b) => a.at - b.at);
  if (live.length) {
    // "tomorrow or Friday?" takes the first. "Tomorrow or Friday? Friday" and "..., actually Friday" take the last.
  const either = live.length === 2 && !/actually|balki|बल्कि/u.test(t) && /(?:^|\s)(?:or|ya|या|அல்லது)(?:\s|$)/u.test(s.slice(live[0]!.at, live[1]!.at));
    return { slot: (either ? live[0]! : live.at(-1)!).slot };
  }
  const clock = [...s.matchAll(/(?<!\d)(\d{1,2})(?::\d{2})?\s*(am|a\.m|pm|p\.m|baje|o'?clock|बजे|மணி|mani)/gu)][0]
    ?? s.match(/(?:after|before|by|around|between|at) (\d{1,2})(?::\d{2})?(?!\d|\s*(?:days?|th|st|nd|rd|%))/u);
  if (!clock) return {};
  let hour = Number(clock[1]);
  const half = clock[2] ?? '';
  if (hour > 23) return {};
  if (half.startsWith('p') && hour < 12) hour += 12;
  else if (!half.startsWith('a') && hour < 8) hour += 12;
  return { slot: hour < 12 ? 'morning' : hour < 16 ? 'afternoon' : 'evening' };
}

// ---------------------------------------------------------------- the reader

const TARGETS: [string, number][] = [['tomorrow', 3], ['afternoon', 2], ['morning', 1], ['evening', 1]];
function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length]!;
}
/** "tommorow afternun" becomes "tomorrow afternoon". Only the four words a booking hangs on are repaired. */
const fixTypos = (t: string) => t.replace(/(?<![\p{L}\p{M}])[a-z]{6,11}(?![\p{L}\p{M}])/gu, (w) => TARGETS.find(([x, max]) => w[0] === x[0] && w !== x && distance(w, x) <= max)?.[0] ?? w);

export function understand(raw: string, now: number, expecting: Expecting = null): Reading {
  const lang = detectLang(raw);
  const mobile = findMobile(raw), body = mobile?.rest ?? raw;
  const address = readAddress(body, expecting);
  const whole = fixTypos(fold(body));
  const usedAddress = address.line1 || address.landmark || address.pincode || address.badPincode;
  let t = usedAddress ? fixTypos(fold(address.rest)) : whole;
  const intents = new Set<Intent>();
  const r: Reading = { lang, intents, yes: false, no: false, address, conditional: CONDITIONAL.test(t), source: 'rules' };
  const hit = (list: RegExp[], s = t) => list.some((re) => { re.lastIndex = 0; return re.test(s); });

  // "STOP. ..." opts out, but "Stop! Don't return it, come tomorrow" is a customer asking us to carry on.
  const stopThen = /^stop\s*[.!।]+\s*(.*)$/u.exec(whole);
  const carriesOn = stopThen && (KEEP.some((re) => has(stopThen[1]!, re)) || Boolean(readDay(stopThen[1]!, now).date));
  if (hit(OPT_OUT, whole) || (stopThen && !carriesOn)) { intents.add('opt_out'); return r; }
  if (has(t, ABUSE)) intents.add('abuse');

  // Things about the chat itself, cut out before "nahi" or "broken" in them can be read as being about the parcel.
  if (mobile) { r.phone = mobile.number; t = t.replace(CALL_ON, ' '); }
  if (NO_PHONE.test(t) && !/(?:tha|thi|था|थी)(?![\p{L}\p{M}])/u.test(t)) { intents.add('no_phone'); t = t.replace(NO_PHONE, ' '); }
  if (!usedAddress && NEW_NUMBER.test(t)) { intents.add('new_number'); t = t.replace(NEW_NUMBER, ' '); }
  if (!usedAddress) r.setLang = readLanguage(t);
  if (r.setLang) t = t.replace(/baat (?:kar\p{L}*|kijiye)|बात (?:कर|की)[\p{L}\p{M}]*/gu, ' '); // "Hindi me baat karo" is not a call for a person
  if (NO_LONGER_HERE.test(whole)) r.samePincode = true;
  if (expecting === 'landmark' && saysNoLandmark(raw)) r.noLandmark = true;

  // Dates and slots first. "not tomorrow" is then cut out so its "not" cannot look like a refusal.
  const day = readDay(t, now);
  Object.assign(r, day.date && { date: day.date }, day.problem && { dayProblem: day.problem }, day.earliest && { earliest: true });
  const slot = readSlot(t);
  Object.assign(r, slot.slot && { slot: slot.slot }, slot.any && { anySlot: true });
  for (const [a, b] of [...day.negated].reverse()) t = t.slice(0, a) + ' ' + t.slice(b);

  t = t.replace(REFUSES_DISCOUNT, ' ');
  if (has(t, REFUND)) { intents.add('refund'); t = t.replace(REFUND, ' '); }
  if (has(t, DISCOUNT)) intents.add('discount');
  if (PAID.test(t)) intents.add('paid_already');
  for (const re of KEEP) { re.lastIndex = 0; if (re.test(t)) { intents.add('keep'); re.lastIndex = 0; t = t.replace(re, ' '); } }

  if (NOT_ONLINE.test(t)) { intents.add('cash'); t = t.replace(NOT_ONLINE, ' '); }
  else if (hit(PREPAID)) intents.add('prepaid');
  if (CASH.test(t) && !intents.has('prepaid')) intents.add('cash');
  if (CALL_FIRST.test(t) && !BLAME.test(t)) { intents.add('call_first'); t = t.replace(CALL_FIRST, ' '); }
  if (hit(HUMAN)) intents.add('human');
  if (PROBLEM.test(t)) intents.add('problem');
  if (BLAME.test(t)) intents.add('courier_blame');
  if (ADDRESS_OK.test(t) && !/(?:not|nahi|नहीं) (?:correct|sahi|right|सही)/u.test(t)) intents.add('address_ok');
  else if (ADDRESS_WRONG.test(whole)) intents.add('address_wrong');

  const visit = Boolean(r.date || r.dayProblem || r.slot);
  if (!usedAddress && !r.setLang) {
    if (OLD_ADDRESS.test(t)) { intents.add('old_address'); intents.delete('address_ok'); intents.delete('address_wrong'); }
    else if (ELSEWHERE.test(t) && !intents.has('address_ok')) intents.add('address_wrong');
    if (TO_ABROAD.test(t) || (has(t, ABROAD) && !visit)) r.abroad = true;
  }
  if (AWAY.test(t)) { intents.add('away'); t = t.replace(AWAY, ' '); }
  if (hit(NOT_ORDERED)) intents.add('not_ordered');
  // A message that names a day for us to come is never a return. Misreading it that way loses a sale.
  else if (hit(RETURN) && !visit) intents.add('return');
  if (WANT.test(t) && !intents.has('return') && !intents.has('not_ordered')) intents.add('want');

  const off = OFF_TOPIC.test(t);
  if (STATUS_Q.test(t)) r.question = 'status';
  else if (AMOUNT_Q.test(t)) r.question = 'amount';
  else if (WHO_Q.test(t)) r.question = 'who';
  else if (!off && ITEM_Q.test(t)) r.question = 'item';
  else if (WHEN_Q.test(t) && !visit) r.question = 'when';
  if (off && !r.question) intents.add('off_topic');
  if (THANKS.test(t)) intents.add('thanks');

  const short = t.split(' ').length <= 7;
  const agree = t.replace(/right (?:now|away)|no problem|good (?:morning|evening|afternoon|night)|not? bad/gu, ' ');
  const yesAt = agree.search(new RegExp(YES.source, 'u'));
  r.no = has(agree, NO) && (short || new RegExp(`^[^\\p{L}]*${NO.source}`, 'u').test(agree));
  r.yes = /👍|✅|👌/u.test(raw) || /^\s*1\s*$/.test(raw) || (yesAt >= 0 && (short || yesAt < 4) && !r.no);
  if (/no problem|not? bad/u.test(t) && !r.no) r.yes = true;
  if (/👎|❌/u.test(raw)) { r.no = true; r.yes = false; }
  if (r.conditional) { r.yes = false; r.no = false; }
  return r;
}

/** True when nothing in the message gave the policy anything to act on. */
export const isBlank = (r: Reading) =>
  !r.intents.size && !r.yes && !r.no && !r.date && !r.dayProblem && !r.slot && !r.anySlot && !r.earliest && !r.question && !r.samePincode && !r.noLandmark
  && !r.phone && !r.setLang && !r.abroad && !r.address.line1 && !r.address.landmark && !r.address.pincode && !r.address.badPincode;

export const firstOpen = (now: number, slot?: Slot) => openDates(now).find((d) => !checkDate(d, now, slot));
