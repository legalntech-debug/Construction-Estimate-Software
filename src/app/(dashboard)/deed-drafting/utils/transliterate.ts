// src/app/(dashboard)/deed-drafting/utils/transliterate.ts

const LANG_CODE_MAP: Record<string, string> = {
  HINDI: "hi",
  MARATHI: "mr",
  GUJARATI: "gu",
  ENGLISH: "", // English me convert nahi karna
};

// ✅ In-memory cache (same word dobara instant, network save)
const transliterationCache = new Map<string, string>();

// ✅ Quick dictionary for common legal words (instant, offline)
const QUICK_DICT: Record<string, Record<string, string>> = {
  hi: {
    shri: "श्री",
    shree: "श्री",
    smt: "श्रीमती",
    shrimati: "श्रीमती",
    son: "पुत्र",
    "s/o": "पुत्र श्री",
    "w/o": "पत्नी श्री",
    "d/o": "पुत्री श्री",
    "r/o": "निवासी",
    village: "ग्राम",
    tehsil: "तहसील",
    district: "जिला",
    nagar: "नगर",
    colony: "कॉलोनी",
    sector: "सेक्टर",
    road: "रोड",
    marg: "मार्ग",
  },
  mr: {
    shri: "श्री",
    smt: "श्रीमती",
    "r/o": "राहणार",
    village: "गाव",
  },
  gu: {
    shri: "શ્રી",
    smt: "શ્રીમતી",
  },
};

/**
 * English text ko selected Indian language me transliterate karta hai
 * Google Input Tools API use karta hai (FREE, no API key needed)
 */
export async function transliterateText(
  text: string,
  outputLanguage: string
): Promise<string> {
  if (!text || !text.trim()) return text;

  const langCode = LANG_CODE_MAP[outputLanguage?.toUpperCase()];
  if (!langCode) return text;

  // Already Devanagari/Gujarati chars hain to skip
  if (/[\u0900-\u097F\u0A80-\u0AFF]/.test(text)) return text;

  // ✅ Hamesha lowercase bhejo (RAM / Ram / ram sab same result, cache bhi ek hi) — API caps nahi samajhta
  const queryText = text.toLowerCase();

  const lowerText = queryText.toLowerCase().trim();

  // ✅ 1. Quick dictionary check (fastest — instant, no network)
  const dictHit = QUICK_DICT[langCode]?.[lowerText];
  if (dictHit) {
    return dictHit;
  }

  // ✅ 2. Cache check (fast — same word dobara instant)
  const cacheKey = `${langCode}:${lowerText}`;
  if (transliterationCache.has(cacheKey)) {
    return transliterationCache.get(cacheKey)!;
  }

  // ✅ 3. API call (network + Google response) — timeout + 1 retry, failure cache nahi hota
  const result = await fetchFromGoogle(queryText, langCode);
  if (result) {
    transliterationCache.set(cacheKey, result);
    return result;
  }

  return text;
}

async function fetchFromGoogle(queryText: string, langCode: string): Promise<string | null> {
  const url = `https://inputtools.google.com/request?text=${encodeURIComponent(
    queryText
  )}&itc=${langCode}-t-i0-und&num=1&cp=0&cs=1&ie=utf-8&oe=utf-8&app=demopage`;

  for (let attempt = 0; attempt < 2; attempt++) {
    const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), 4000) : null;
    try {
      const res = await fetch(url, controller ? { signal: controller.signal } : undefined);
      const data = await res.json();
      const hit = data?.[0] === "SUCCESS" ? data?.[1]?.[0]?.[1]?.[0] : null;
      if (hit) return hit;
      return null; // API ne jawab diya par suggestion nahi — retry ka fayda nahi
    } catch (err) {
      if (attempt === 1) console.error("Transliteration error:", err);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
  return null;
}

// English "word" = letters (apostrophe ke saath). Digits, '-', ',', '.' aur '/' kabhi API ko nahi jaate.
const ENGLISH_TOKEN_RE = /[A-Za-z]+(?:['\u2019][A-Za-z]+)*/g;
const TRAILING_TOKEN_RE = /[A-Za-z]+(?:['\u2019][A-Za-z]+)*$/;
const SLASH_FORM_RE = /\b([swdrSWDR])\/([oO])\b/g; // s/o, w/o, d/o, r/o

/**
 * Poori string me jitne bhi English words hain sab ko convert karta hai (digits/punctuation jaise ke taise).
 * Ek hi word do bar ho to API ek hi bar jati hai.
 */
export async function transliterateSegment(text: string, outputLanguage: string): Promise<string> {
  const langCode = LANG_CODE_MAP[outputLanguage?.toUpperCase()];
  if (!langCode || !text || !/[A-Za-z]/.test(text)) return text;

  // s/o, w/o ... pehle dictionary se
  let working = text.replace(SLASH_FORM_RE, (m) => {
    const hit = QUICK_DICT[langCode]?.[m.toLowerCase()];
    return hit ?? m;
  });

  const tokens = Array.from(new Set(working.match(ENGLISH_TOKEN_RE) || []));
  if (tokens.length === 0) return working;

  const converted = await Promise.all(tokens.map((t) => transliterateText(t, outputLanguage)));
  const map = new Map<string, string>();
  tokens.forEach((t, i) => map.set(t, converted[i]));

  return working.replace(ENGLISH_TOKEN_RE, (t) => map.get(t) ?? t);
}

export type ConversionMode = "completed" | "active" | "all";

/**
 * Text ko do hisson me todta hai: head (jise convert karna hai) aur rest (jise chhedna nahi hai).
 *  - completed : cursor se pehle ke sirf POORE hue words (jo word abhi type ho raha hai wo nahi)
 *  - active    : cursor se pehle ka sab kuch (typing rukne par, current word ke saath)
 *  - all       : poora text (field se bahar jaane par)
 */
export function splitForConversion(
  text: string,
  caret: number,
  mode: ConversionMode
): { head: string; rest: string } {
  if (mode === "all") return { head: text, rest: "" };
  const c = Math.max(0, Math.min(caret, text.length));
  const before = text.slice(0, c);
  const after = text.slice(c);
  if (mode === "active") return { head: before, rest: after };
  const m = before.match(TRAILING_TOKEN_RE);
  if (m) return { head: before.slice(0, before.length - m[0].length), rest: m[0] + after };
  return { head: before, rest: after };
}

export function isIndianLang(lang: string): boolean {
  const l = (lang || "").toUpperCase();
  return l === "HINDI" || l === "MARATHI" || l === "GUJARATI";
}

/**
 * ✅ Cache clear karo (optional — logout pe ya debug ke liye)
 */
export function clearTransliterationCache(): void {
  transliterationCache.clear();
}