/** The one sentence per language where the agent may use these words: to say it cannot give them. */
const REFUSALS = /not able to offer discounts, refunds or any change in price|छूट, रिफ़ंड या कीमत में कोई बदलाव नहीं दे सकता|discount, refund ya price mein koi change nahi de sakta|தள்ளுபடி, ரீஃபண்ட் அல்லது விலை மாற்றம் என்னால் தர முடியாது/gu;
const MONEY_WORDS = /discount|refund|cash ?back|coupon|free (?:delivery|shipping)|compensat|% ?off|waive|छूट|रिफ़?ंड|मुफ़?्त|कैशबैक|தள்ளுபடி|ரீஃபண்ட்|இலவச|கேஷ்பேக்/iu;
/** True when a message to a customer mentions money off in any way other than the fixed refusal. */
export const mentionsPromise = (text: string) => MONEY_WORDS.test(text.replace(REFUSALS, ''));
