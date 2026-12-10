/**
 * Deed / khasra text -> structured fields (customer, address parts, plot area).
 * Pure functions, no DOM: safe to unit test in Node.
 */
import { normalizeDigits, toEnglish, hasDevanagari } from "./translit";

export type DocType = "SALE" | "GIFT" | "RELEASE" | "KHASRA" | "UNKNOWN";

export const DOC_TYPE_LABEL: Record<DocType, string> = {
  SALE: "SALE DEED (buyer / क्रेता)",
  GIFT: "GIFT DEED (donee / दान प्राप्तकर्ता)",
  RELEASE: "RELEASE DEED (releasee / प्राप्तकर्ता)",
  KHASRA: "KHASRA / JAMABANDI (owner / खातेदार)",
  UNKNOWN: "UNKNOWN (select manually)",
};

export interface AddressParts {
  plot: string;
  plotLabel?: "PLOT" | "HOUSE";
  phNo?: string;       // patwari halka number
  state?: string;      // short code: MP, MH, RJ ...
  undivided?: boolean; // plot is only a part of a bigger survey no.
  colony: string;
  survey: string;
  village: string;
  tehsil: string;
  district: string;
}

export interface AreaInfo {
  value: number;        // as written in the document
  unit: string;         // normalised unit key
  unitLabel: string;
  sqft: number | null;  // converted to sq.ft (null if not convertible, e.g. bigha)
  raw: string;
}

export interface Party { en: string; original: string; role: "BUYER" | "SELLER" | "UNKNOWN"; how: string; formal?: string; formalLocal?: string }

export interface Boundaries { east: string; west: string; north: string; south: string }

export interface ScanResult {
  docType: DocType;
  parties: Party[];
  boundaries: Boundaries;
  boundariesLocal: Boundaries;
  areaText: string;
  addressLocalOverride?: string;
  buyers: { en: string; original: string }[];
  address: AddressParts;
  addressOriginal: Partial<AddressParts>;
  area: AreaInfo | null;
  warnings: string[];
}

/* ---------- helpers ---------- */

let headAnchored = false; // set per extraction: anchor is a real "property description" heading

const TITLE = "(?:श्रीमती|श्रीमति|श्री|सुश्री|कुमारी|स्व\\.?|श्रीमान|Shri|Shree|Smt|Mrs|Mr|Ms|Miss|Km|Late)";
const REL = "(?:केयर\\s*ऑफ|के\\s*ऑफ|कैयर\\s*ऑफ|care\\s*of|पिता|पुत्र|पुत्री|सुपुत्र|सुपुत्री|पत्नी|पत्नि|पति|विधवा|धर्मपत्नी|आत्मज|S\\/o|D\\/o|W\\/o|H\\/o|C\\/o|son of|daughter of|wife of|widow of)";
const STOP_PLACE = new Set(["तहसील", "तहसिल", "जिला", "जिले", "परगना", "ब्लॉक", "ब्लाक", "पटवार", "पटवारी", "हल्का", "नम्बर", "नंबर", "राजस्व", "विकास", "खण्ड", "म", "प्र", "म.प्र", "मप्र", "मध्य", "प्रदेश", "राज्य", "तथा", "में", "मे", "स्थित", "पर", "की", "का", "के", "है", "एवं", "व", "और", "से", "वार्ड", "थाना", "नगर निगम", "रकबा", "खातेदार", "नाम", "श्री", "श्रीमती", "पुत्र", "पुत्री", "पत्नी", "निवासी", "में", "जाति", "क्षेत्रफल", "खसरा", "वर्ष", "भूखण्ड", "भूखंड", "प्लाट", "प्लॉट", "आराजी", "मौजा", "ग्राम", "गांव", "गाँव", "district", "distt", "tehsil", "tahsil", "village", "vill", "survey", "khasra", "plot", "in", "at", "of", "and", "situated", "area", "measuring"]);

function clean(s: string) {
  return s.replace(/[\u200b\u200c\u200d]/g, "").replace(/[|।॥_~`"“”'‘’()\[\]{}<>:;]+/g, " ").replace(/\s+/g, " ").trim();
}

function prepare(raw: string) {
  let t = normalizeDigits(raw || "").replace(/about:blank/gi, " ").replace(/\b\d{1,2}\/\d{1,2}\/\d{4},?\s+\d{1,2}:\d{2}\b/g, " ").replace(/नें/g, "नं").replace(/न[\u0951-\u0954]/g, "नं").replace(/[\u0951-\u0954]/g, "");
  t = t.replace(/\r/g, "\n").replace(/[ \t]+/g, " ");
  t = t.replace(/(\S)-\n(\S)/g, "$1$2");
  t = t.replace(/\n+/g, " ").replace(/\s+/g, " ");
  t = t.replace(/(\d),(?=\d{2,3}(?!\d))/g, "$1");
  // letter-prefixed numbers written in Devanagari: "बी/73" → "B-73", "ई-14" → "E-14"
  const DEVL: Record<string, string> = { "ए": "A", "बी": "B", "सी": "C", "डी": "D", "ई": "E", "एफ": "F", "जी": "G", "एच": "H" };
  t = t.replace(/(^|[\s,(])(ए|बी|सी|डी|ई|एफ|जी|एच)\s*[-\/]\s*(\d{1,4})(?!\d)/g, (_m, p, l, n) => `${p}${DEVL[l]}-${n}`);
  t = t.replace(/(^|[\s,(])[£€]\s*-\s*(\d)/g, "$1E-$2");
  t = t.replace(/(\d)\s*\/\/+\s*(?=\d)/g, "$1/");
  // OCR quirks
  t = t.replace(/\s*,\s*/g, ", ").replace(/सं[.:]\s*/g, "सं. ").replace(/नं[.:]\s*/g, "नं. ");
  return t.trim();
}

/** Take 1..max words after a position, stopping at stop-words / punctuation / digits. */
function takeWords(text: string, from: number, max = 3): string {
  const rest = text.slice(from).replace(/^[\s:\-–.,]+/, "");
  const out: string[] = [];
  for (const w0 of rest.split(/\s+/)) {
    if (out.length > 0 && w0.startsWith("(")) break; // "गेहूखेड़ा (मुख्य मार्ग से अंदर)" -> village is only the first part
    const w = w0.replace(/[.,;:()]+$/g, "").replace(/^[.,;:()]+/g, "");
    if (!w) continue;
    if (STOP_PLACE.has(w.toLowerCase()) || /\d/.test(w) || /^[A-Za-z]{1,2}$/.test(w)) break;
    if (/^(पंजीयक|रजिस्ट|उप|न्यायालय|registrar|sub|office)/i.test(w) && out.length === 0) return "";
    out.push(w);
    if (out.length >= max || /[,;]$/.test(w0)) break;
  }
  return out.join(" ");
}

function nearest(text: string, re: RegExp, anchor: number | null): RegExpExecArray | null {
  const g = new RegExp(re.source, re.flags.includes("g") ? re.flags : re.flags + "g");
  let best: RegExpExecArray | null = null;
  let bestD = Infinity;
  let m: RegExpExecArray | null;
  while ((m = g.exec(text))) {
    const d = anchor == null ? m.index : Math.abs(m.index - anchor);
    if (d < bestD) { best = m; bestD = d; }
    if (anchor == null) break; // first match
    if (m.index === g.lastIndex) g.lastIndex++;
  }
  return best;
}

/* ---------- document type ---------- */

export function detectDocType(text: string): DocType {
  const t = text.toLowerCase();
  const head = t.slice(0, 1500);
  const score = (words: string[]) =>
    words.reduce((s, w) => s + (head.includes(w) ? 3 : 0) + (t.includes(w) ? 1 : 0), 0);
  const sale = score(["विक्रय पत्र", "विक्रय-पत्र", "विक्रयपत्र", "बैनामा", "विक्रय विलेख", "sale deed", "क्रेता", "विक्रेता", "purchaser", "vendee"]);
  const gift = score(["दान पत्र", "दानपत्र", "दान-पत्र", "हिबा", "उपहार", "gift deed", "दानकर्ता", "donor", "donee", "दान प्राप्तकर्ता"]);
  const rel = score(["हक त्याग", "हकत्याग", "त्याग पत्र", "त्यागपत्र", "रिलीज", "release deed", "relinquish", "releasor", "releasee"]);
  const kh = score(["जमाबंदी", "जमाबन्दी", "खतौनी", "नकल खसरा", "खसरा नकल", "अधिकार अभिलेख", "खातेदार", "ऋण पुस्तिका", "भू-अभिलेख", "भूमि अभिलेख", "record of rights", "jamabandi", "khatauni", "7/12", "सातबारा"]);
  const best = Math.max(sale, gift, rel, kh);
  if (best < 2) return "UNKNOWN";
  if (rel === best && rel >= 3) return "RELEASE";
  if (gift === best && gift >= 3) return "GIFT";
  if (kh === best && kh > sale) return "KHASRA";
  if (sale === best) return "SALE";
  if (kh === best) return "KHASRA";
  return "UNKNOWN";
}

/* ---------- parties ---------- */

const BUYER_MARKERS: Record<DocType, string[]> = {
  SALE: ["क्रेतागण", "क्रेतापक्ष", "क्रेता पक्ष", "क्रेतपक्ष", "क्रेता", "द्वितीय पक्ष", "द्वितीयपक्ष", "द्वितिया ?पक्ष", "द्वितिय पक्ष", "second party", "खरीददार", "खरीदार", "क्रयकर्ता", "क्रेत्री", "purchasers?", "vendees?", "buyers?"],
  GIFT: ["दान प्राप्तकर्ता", "दानप्राप्तकर्ता", "दान ग्रहीता", "दानग्रहीता", "दानग्राही", "दान ग्रहिता", "उपहार प्राप्तकर्ता", "हिबा प्राप्तकर्ता", "donees?", "दान लेने वाला"],
  RELEASE: ["हक त्याग प्राप्तकर्ता", "हकत्याग प्राप्तकर्ता", "त्याग ग्रहीता", "त्यागग्रहीता", "प्राप्तकर्ता", "releasees?", "लाभार्थी"],
  KHASRA: ["खातेदार का नाम", "नाम खातेदार", "खातेदार", "भूमिस्वामी", "काश्तकार", "कास्तकार", "owners?"],
  UNKNOWN: ["क्रेतागण", "क्रेता", "दान प्राप्तकर्ता", "प्राप्तकर्ता", "खातेदार", "purchasers?", "vendees?", "donees?", "releasees?", "buyers?"],
};
const SELLER_WORDS = "(?:विक्रेता|विक्रेतागण|दानकर्ता|दाता|त्यागकर्ता|हकत्यागकर्ता|vendors?|sellers?|donors?|releasors?)";
const NAME_RE = new RegExp(`(?<![\\u0900-\\u097F])${TITLE}\\.?\\s+([^\\s,]+(?:\\s+[^\\s,]+){0,3}?)\\s*(?:,\\s*)?(?=${REL}|निवासी|निवास|आयु|उम्र|उम्र|जाति|r\\/o|resident|aged|age|\\bS\\/o\\b|\\bW\\/o\\b|\\bD\\/o\\b|\\bवल्द\\b|\\bबिन\\b|,|\\(|$)`, "gi");

function stripName(n: string): string {
  let s = clean(n);
  s = s.replace(new RegExp(`^${TITLE}\\.?\\s*`, "i"), "");
  s = s.replace(new RegExp(`\\s*${REL}.*$`, "i"), "");
  s = s.replace(/\s+(निवासी|आयु|उम्र|जाति|वल्द|बिन)\b.*$/, "");
  s = s.replace(/\s+(?:श्रीमती|श्रीमति|श्री|सुश्री)(?=\s|$).*$/, "");
  s = s.replace(/[^\u0900-\u097FA-Za-z.\s]/g, "").replace(/\s+/g, " ").trim();
  if (hasDevanagari(s)) s = s.replace(/(?:\s+[a-z]{1,4})+$/, "").trim(); // OCR junk such as "ofa" where "पत्नि" was
  return s;
}

function personNames(window: string): string[] {
  const out: string[] = [];
  NAME_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = NAME_RE.exec(window))) {
    const before = window.slice(Math.max(0, m.index - 14), m.index);
    // skip fathers / husbands: "पुत्र श्री XYZ"
    if (new RegExp(`${REL}\\s*$`, "i").test(before)) continue;
    const nm = stripName(m[1]);
    if (nm.length >= 3 && nm.split(" ").length <= 4 && !out.includes(nm)) out.push(nm);
    if (m.index === NAME_RE.lastIndex) NAME_RE.lastIndex++;
  }
  return out;
}

const latinGarble = (n: string) => /[A-Za-z]{2,}/.test(n) && hasDevanagari(n);
const nameQuality = (n: string) => (latinGarble(n) ? 0 : 1);

/** keep only the clean Devanagari words of a garbled name ("आशा ane" -> "आशा") */
function salvage(n: string): string {
  return n.split(/\s+/).filter((w) => hasDevanagari(w) && !/[A-Za-z]/.test(w)).join(" ");
}

function findParty(text: string, markers: string[], role: "buyer" | "seller", oppositeWords: string): string[] {
  const alt = markers.join("|");
  const mre = new RegExp(`(?<!वि)(${alt})`, "gi");
  const sre = new RegExp(oppositeWords, "gi");
  const found: string[] = [];
  const push = (n: string) => { if (n && !found.includes(n)) found.push(n); };

  // 0) Registry style: "नाम क्रेता- श्रीमती आशा नागले पत्नि स्व. श्री ... निवासी-"  (name AFTER the label)
  const labelRe = new RegExp(`(?:नाम\\s*(?<!वि)(?:${alt})\\s*(?:[-–:]|का नाम)\\s*|(?<!वि)(?:${alt})\\s*[-–:]\\s*(?=${TITLE}))`, "gi");
  const labelCands: string[] = [];
  let lm: RegExpExecArray | null;
  while ((lm = labelRe.exec(text))) {
    let win = text.slice(lm.index + lm[0].length, lm.index + lm[0].length + 130);
    win = win.split(/निवासी|निवासि|निवास|आयु|उम्र|जाति|मकान|राष्ट्रीयता|पता|r\/o|resident|aged/i)[0];
    // several buyers: "श्री A एवं श्रीमती B"
    for (const part of win.split(/\s+(?:एवं|और|तथा|व|&)\s+/)) {
      const nm = stripName(part);
      if (nm.length >= 3 && nm.split(" ").length <= 4) labelCands.push(nm);
    }
    if (lm.index === labelRe.lastIndex) labelRe.lastIndex++;
  }
  if (!labelCands.length || labelCands.every((n) => !n)) {
    // 0b) label found but OCR jumbled the line: take the first "<name> पत्नि/पुत्र ..." within 300 chars after it
    const l2 = new RegExp(`नाम\\s*(?<!वि)(?:${alt})\\s*[-–:]`, "gi");
    let q: RegExpExecArray | null;
    while ((q = l2.exec(text))) {
      const win = text.slice(q.index + q[0].length, q.index + q[0].length + 300);
      const rr = new RegExp(`((?:[\\u0900-\\u097F]+\\s+){1,2})${REL}`, "i").exec(win);
      if (rr) {
        const words = rr[1].trim().split(/\s+/).filter((w) => !STOP_PLACE.has(w) && !/^(निवासी|वार्ड|तहसील|जिला|अम्बेडकर|मकान|नम्बर|श्रीमती|श्रीमति|श्री)$/.test(w));
        const nm = words.join(" ");
        if (nm.length >= 3) { labelCands.push(nm); break; }
      }
    }
  }
  if (labelCands.length) {
    const clean = labelCands.filter((n) => nameQuality(n) === 1);
    if (clean.length) { clean.forEach(push); return found; }
    const sv = labelCands.map(salvage).filter((n) => n.length >= 3);
    if (sv.length) { push(sv[0]); return found; }
  }

  // 0c) heading style:  "<name> पिता ... निवासी ... ------- द्वितीय पक्ष / क्रेता पक्ष"  (names sit ABOVE the dashed heading)
  {
    const heads: { i: number; end: number; second: boolean }[] = [];
    const hre = /[-–—_]{4,}\s*(?:\d+\s*[.,)]?\s*)?((?:प्रथम|प्रथमा|द्वितीय|द्वितिय|द्वितिया|द्वितीया|दूसरा|पहला)\s*पक्ष|first party|second party|विक्रेता|क्रेता|दानकर्ता|दाता|त्यागकर्ता|donor|donee|प्राप्तकर्ता)(?:\s*\/\s*(?:विक्रेता|क्रेता|दानकर्ता|दाता|प्राप्तकर्ता)(?:\s*पक्ष)?(?:\s*[0-9])?)?/gi;
    let hm: RegExpExecArray | null;
    const hre2 = /(?<![-–—_])\s((?:प्रथम|द्वितीय|द्वितिय)\s*पक्ष\s*\/\s*(?:विक्रेता|क्रेता)\s*पक्ष\s*[0-9])/gi;
    const extra: { i: number; end: number; second: boolean }[] = [];
    while ((hm = hre2.exec(text))) extra.push({ i: hm.index, end: hm.index + hm[0].length , second: /द्वित/.test(hm[1]) });
    const pre = heads.length;
    void pre;
    while ((hm = hre.exec(text))) heads.push({ i: hm.index, end: hm.index + hm[0].length, second: /द्वित|दूसरा|second|^[-–—_]+\s*(?:\d+\s*[.,)]?\s*)?(?:क्रेता|प्राप्तकर्ता|donee)/i.test(hm[0]) });
    for (const x of extra) if (!heads.some((h) => Math.abs(h.end - x.end) < 30)) heads.push(x);
    heads.sort((a, b) => a.i - b.i);
    for (let k = 0; k < heads.length; k++) {
      if (heads[k].second !== (role === "buyer")) continue;
      const start = k > 0 ? heads[k - 1].end + 2 : Math.max(0, heads[k].i - 500);
      for (const n of personNames(text.slice(start, heads[k].i))) if (nameQuality(n) === 1) push(n);
    }
    if (found.length) return found;
  }

  // 1) "<name> ... (hereinafter) <MARKER>" : names sit BEFORE the marker, after the previous party's marker.
  const markPositions: { i: number; end: number; seller: boolean }[] = [];
  let m: RegExpExecArray | null;
  mre.lastIndex = 0;
  while ((m = mre.exec(text))) markPositions.push({ i: m.index, end: m.index + m[0].length, seller: false });
  sre.lastIndex = 0;
  while ((m = sre.exec(text))) markPositions.push({ i: m.index, end: m.index + m[0].length, seller: true });
  markPositions.sort((a, b) => a.i - b.i);

  for (let k = 0; k < markPositions.length; k++) {
    const mp = markPositions[k];
    if (mp.seller) continue;
    const after = text.slice(mp.end, mp.end + 70) + " " + text.slice(Math.max(0, mp.i - 45), mp.i);
    if (!/(कहा|कहल|कहे|कहलाय|संबोधित|सम्बोधित|नाम से|called|referred|known as|हो(?:गा|गे)|के रूप)/i.test(after)) continue;
    const prevEnd = k > 0 ? markPositions[k - 1].end : 0;
    const start = Math.max(prevEnd, mp.i - 420);
    for (const n of personNames(text.slice(start, mp.i))) if (nameQuality(n) === 1) push(n);
  }
  if (found.length) return found;

  // 1b) sentence style: "... श्री B के पक्ष में निष्पादित" / "श्री B को विक्रय/दान किया" -> B is the receiving party
  if (role === "buyer") {
    const sent = /(?:के\s*(?:पक्ष|हक|हित)\s*में|को\s*(?:विक्रय|बेच|दान|हक\s*त्याग)|in favou?r of|to\s+the\s+purchaser)/gi;
    let sm: RegExpExecArray | null;
    while ((sm = sent.exec(text))) {
      const ns = personNames(text.slice(Math.max(0, sm.index - 160), sm.index)).filter((n) => nameQuality(n) === 1);
      if (ns.length) { push(ns[ns.length - 1]); break; }
    }
    if (found.length) return found;
  }

  // 2) loose label style "Purchaser Ram Lal" (only titled names; avoids picking random words)
  mre.lastIndex = 0;
  while ((m = mre.exec(text))) {
    const win = text.slice(m.index + m[0].length, m.index + m[0].length + 90);
    const withTitle = personNames(win).filter((n) => nameQuality(n) === 1);
    if (withTitle.length) { push(withTitle[0]); break; }
  }
  return found;
}

const SELLER_MARKERS = ["विक्रेतागण", "विक्रेतापक्ष", "विक्रेता पक्ष", "विक्रेता", "दानकर्ता", "दान कर्ता", "दाता", "हकत्यागकर्ता", "हक त्यागकर्ता", "त्यागकर्ता", "प्रथम पक्ष", "प्रथमपक्ष", "first party", "vendors?", "sellers?", "donors?", "releasors?"];
const BUYER_WORDS_ALL = "क्रेता|क्रेतापक्ष|द्वितीय पक्ष|दान प्राप्तकर्ता|प्राप्तकर्ता|purchasers?|vendees?|donees?|releasees?";

/** Khasra (प्ररूप एक) table: the भूमिस्वामी cell reads "<name> पत्नी/पुत्र <father/husband> पता <village> …" */
const KH_JUNK = /^(हेक्टेयर|हैक्टेयर|व्यावसायिक|कृषि|आवासीय|सिंचित|असिंचित|पड़ती|रू|रु|भूमि|स्वामी|भूमिस्वामी|शासकीय|औद्योगिक|वर्ग|मीटर|बार्स|ज्यादा|नाम|उसकी|उसके|माता|का|की|के|तथा|या|और|एवं|निवास|पता|वर्ष|प्रत्येक|अंश|सूचना|क्रमांक|चालान|राशि)$/;
function khasraOwner(text: string): string {
  const re = /([\u0900-\u097F]+(?:\s+[\u0900-\u097F]+){0,3})\s+(?:पत्नी|पत्नि|पुत्र|पुत्री|पति|पिता|धर्मपत्नी|विधवा|आत्मज)\s+(?!का\b|की\b|के\b|तथा\b|या\b|और\b)[\u0900-\u097F]/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const ws = m[1].split(/\s+/);
    const keep: string[] = [];
    for (let i = ws.length - 1; i >= 0 && keep.length < 3; i--) { if (KH_JUNK.test(ws[i]) || /^(श्री|श्रीमती|श्रीमति)$/.test(ws[i])) break; keep.unshift(ws[i]); }
    if (keep.length && keep.join(" ").length >= 3) return keep.join(" ");
    if (re.lastIndex === m.index) re.lastIndex++;
  }
  return "";
}

function findBuyers(text: string, type: DocType): string[] {
  return findParty(text, BUYER_MARKERS[type], "buyer", SELLER_WORDS);
}
function findSellers(text: string): string[] {
  return findParty(text, SELLER_MARKERS, "seller", BUYER_WORDS_ALL);
}

/** every titled person in the opening part of the document (before the property description) */
function allPersons(text: string, limit: number): string[] {
  return personNames(text.slice(0, Math.max(800, limit))).filter((n) => nameQuality(n) === 1);
}

/* ---------- property ---------- */

const NUM_TOKEN = "([0-9]+(?:\\s*[/\\-]\\s*[0-9]+)*(?:\\s*(?:मिन|min)\\s*[0-9]*)?)";
const NO_WORD = "(?:संख्या|सं\\.?|नं\\.?|नम्बर|नंबर|क्रमांक|क्रं\\.?|क्र\\.?|No\\.?|Number|#)?";

const PROP_HEAD = /(सम्पत्ति|संपत्ति|सम्पति|संपति|भूमि)\s*का\s*(?:पूर्ण\s*)?(?:विवरण|वर्णन)|(?:भूखण्ड|भूखंड|मूखण्ड)\s*का\s*पूर्ण\s*विवरण|अनुसूची|schedule of (?:the )?property|description of (?:the )?property/gi;

/** first match at/after `from`, else first match anywhere */
function firstFrom(text: string, re: RegExp, from: number): RegExpExecArray | null {
  const g = new RegExp(re.source, re.flags.includes("g") ? re.flags : re.flags + "g");
  let first: RegExpExecArray | null = null;
  let m: RegExpExecArray | null;
  while ((m = g.exec(text))) {
    if (!first) first = m;
    if (m.index >= from) return m;
    if (m.index === g.lastIndex) g.lastIndex++;
  }
  return headAnchored ? null : first; // after a real heading, earlier matches are form fields / party details
}

const BOUNDARY_CTX = /(पूर्व|पश्चिम|पश्मिम|पच्छिम|उत्तर|दक्षिण|दिशा|\beast\b|\bwest\b|\bnorth\b|\bsouth\b|चतुःसीमा|चतुर्थ सीमा)[^.।]{0,22}$/i;

/** like firstFrom, but skips matches that sit in a boundary line ("पूर्व में : प्लॉट 427") */
function firstNonBoundary(text: string, re: RegExp, from: number): RegExpExecArray | null {
  const g = new RegExp(re.source, re.flags.includes("g") ? re.flags : re.flags + "g");
  let first: RegExpExecArray | null = null;
  let m: RegExpExecArray | null;
  while ((m = g.exec(text))) {
    if (BOUNDARY_CTX.test(text.slice(Math.max(0, m.index - 40), m.index))) { if (m.index === g.lastIndex) g.lastIndex++; continue; }
    if (!first) first = m;
    if (m.index >= from) return m;
    if (m.index === g.lastIndex) g.lastIndex++;
  }
  return headAnchored ? null : first;
}

function propertyStart(text: string): number {
  // among all "property description" headings pick the one followed by the most property words
  // (village, tehsil, district, survey, area, plot) - declarations like "संपत्ति का विवरण सत्य है" score low
  const classes = [/ग्राम|गांव|गाँव|village|vill/i, /तहसील|tehsil|tahsil/i, /जिला|district|distt/i, /खसरा|आराजी|survey|khasra|\bGAT\b/i, /क्षेत्रफल|रकबा|वर्ग\s*फ|वर्ग\s*मी|sq\.?\s*(?:ft|m|yd)|area/i, /भूखण्ड|भूखंड|प्लाट|प्लॉट|plot/i];
  PROP_HEAD.lastIndex = 0;
  let best = -1, bestScore = 0;
  let m: RegExpExecArray | null;
  while ((m = PROP_HEAD.exec(text))) {
    const win = text.slice(m.index, m.index + 900);
    const score = classes.filter((c) => c.test(win)).length;
    if (score > bestScore) { best = m.index; bestScore = score; }
    if (m.index === PROP_HEAD.lastIndex) PROP_HEAD.lastIndex++;
  }
  return bestScore >= 2 ? best : 0;
}

function earliest(...ms: (RegExpExecArray | null)[]): RegExpExecArray | null {
  const l = ms.filter((x): x is RegExpExecArray => !!x);
  if (!l.length) return null;
  return l.sort((a, b) => a.index - b.index)[0];
}

function findPlot(text: string, from: number): { v: string; idx: number; kind: "PLOT" | "HOUSE" } | null {
  const VAL = "([A-Za-z]{0,2}\\s*-?\\s*[0-9]+[A-Za-z]?(?:\\s*[/\\-]\\s*[0-9]+[A-Za-z]?)*)";
  const strict = new RegExp(`(?:भूखण्ड|भूखंड|प्लाट|प्लॉट|Plot)\\s*${NO_WORD}\\s*[:\\-–]?\\s*${VAL}`, "i");
  // OCR may garble the word after the label ("क्रमांक>."), but a dash/colon must precede the number
  const loose = /(?:भूखण्ड|भूखंड|प्लाट|प्लॉट|Plot)[^\d\n]{0,14}?[:\-–>.,]+\s*([0-9]+[A-Za-z]?)(?![\d/'"])/i;
  const house = new RegExp(`(?:मकान|भवन|निर्मित\\s*मकान|House|Bungalow|बंगला)\\s*${NO_WORD}\\s*[:\\-–]?\\s*${VAL}`, "i");
  const viaAavasiy = new RegExp(`(?:आवासीय|व्यावसायिक|वाणिज्यिक)\\s+(?:\\S{1,10}\\s+){0,2}?(?:क्रमांक|क्रमाँक|क्र\\.)\\s*[:\\-–]?\\s*${VAL}`, "i");
  const mp = earliest(firstNonBoundary(text, strict, from), firstNonBoundary(text, loose, from)) ;
  const via = firstNonBoundary(text, viaAavasiy, from);
  const mpFinal = earliest(mp, via);
  let mh: RegExpExecArray | null = null;
  if (!mp) {
    // "मकान नम्बर" inside a party's postal address (निवासी ...) is NOT the property
    const g = new RegExp(house.source, "gi");
    let hm: RegExpExecArray | null;
    while ((hm = g.exec(text))) {
      if (!/(निवासी|निवास|पता|r\/o|resident|address)[^।.]{0,40}$/i.test(text.slice(Math.max(0, hm.index - 45), hm.index))) { mh = hm; break; }
    }
  }
  const clean = (v: string) => v.replace(/\s+/g, "").replace(/^([A-Za-z]{1,2})-?/, (_, a) => a.toUpperCase() + "-").replace(/-$/, "");
  const pick = earliest(mpFinal, mh);
  if (!pick) return null;
  const partM = /^[^\d]{0,6}?(?:का|के|की)\s*(पूर्व|पश्चिम|उत्तर|दक्षिण)(?:ी|ीय)?\s*(?:भाग|हिस्सा|अंश)/.exec(text.slice(pick.index + pick[0].length).replace(/^[\s,]+/, ""));
  const partTxt = partM ? ` (${({ पूर्व: "EAST", पश्चिम: "WEST", उत्तर: "NORTH", दक्षिण: "SOUTH" } as Record<string, string>)[partM[1]]} PART)` : "";
  return { v: clean(pick[1]) + partTxt, idx: pick.index, kind: pick === mh && pick !== mpFinal ? "HOUSE" : "PLOT" };
}

function findSurvey(text: string, from: number): { v: string; idx: number } | null {
  const tail = `((?:\\s*(?:,|एवं|व|और|&)\\s*[0-9]+(?:\\s*[/\\-]\\s*[0-9]+)*){0,3})`;
  const strict = new RegExp(`(?:खसरा|खसरे|खसरों|आराजी|आराज़ी|सर्वे|सर्वे\\s*क्र|Survey|Khasra|Khasara|Kh\\.?)\\s*${NO_WORD}\\s*[:\\-–]?\\s*${NUM_TOKEN}${tail}`, "i");
  const loose = new RegExp(`(?:खसरा|खसरे|आराजी|सर्वे|Survey|Khasra)[^\\d\\n]{0,14}?[:\\-–>.,]\\s*${NUM_TOKEN}${tail}`, "i");
  // OCR garbled the word "खसरा" itself: "जो भूमि <junk> क्रमांक- 113/3/1 का अंशभाग"
  const viaBhumi = new RegExp(`भूमि[^\\d\\n]{0,25}?(?:क्रमांक|क्रमाँक|नं\\.?|नंबर|नम्बर)\\s*[:\\-–>.]*\\s*${NUM_TOKEN}${tail}`, "i");
  // OCR often reads "खसरा नं." as "GAT H." / "GAT No."
  const viaGat = new RegExp(`\\b(?:GAT|Gat|gut)\\s*(?:No\\.?|H\\.?|क्र\\.?|नं\\.?)?\\s*[-–:]\\s*${NUM_TOKEN}${tail}`);
  // Khasra table row: <unique id 8-10 digits> <survey no. 76/2 (S)>
  const viaRow = new RegExp(`\\b[0-9]{8,10}\\s+${NUM_TOKEN}${tail}(?:\\s*\\(\\s*[A-Za-z]\\s*\\))?`);
  const m = earliest(firstFrom(text, strict, from), firstFrom(text, loose, from)) || firstFrom(text, viaGat, from) || firstFrom(text, viaBhumi, from) || firstFrom(text, viaRow, from);
  if (!m) return null;
  const v = (m[1] + (m[2] || "")).replace(/\s*(एवं|व|और|&)\s*/g, ", ").replace(/\s*,\s*/g, ", ").replace(/\s*([/\-])\s*/g, "$1").replace(/[\/\-]+$/, "").trim();
  return { v, idx: m.index };
}

function findColony(text: string, anchor: number | null): string {
  const re = /((?:[^\s,.:;()]+\s+){0,3}?)(कॉलोनी|कालोनी|कोलोनी|विहार|एन्क्लेव|आवासीय योजना|सोसायटी|सोसाइटी|नगर|Colony|Nagar|Vihar|Enclave|Society|Extension|एक्सटेंशन|City|सिटी|वाटिका|Vatika|वैली|Valley|रेसीडेंसी|Residency|पुरम|Puram|गार्डन|Garden|एस्टेट|Estate|हाइट्स|Heights|विला|Villa|पार्क|Park)(?=[\s,.]|$)/gi;
  let best = "";
  let bestD = Infinity;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const kw = m[2];
    if (anchor != null && (m.index < anchor - (headAnchored ? 10 : 250) || m.index > anchor + 700)) continue;
    const next = text.slice(m.index + m[0].length, m.index + m[0].length + 14);
    if (/^\s*(निगम|पालिक|परिषद|पंचायत|palika|nigam|parishad)/i.test(next)) continue;
    if (/^(तहसील|ग्राम|जिला)/.test(kw)) continue;
    // words before keyword; stop at stopwords / digits
    const words = m[1].trim().split(/\s+/).filter(Boolean);
    const keep: string[] = [];
    for (let i = words.length - 1; i >= 0; i--) {
      const w = words[i].replace(/[.,;:]+$/, "");
      if (!w || STOP_PLACE.has(w.toLowerCase()) || /\d/.test(w) || /^(संख्या|सं|नं|स्थित|में|मे|जो|यह|वह|एक|कोई|पास|पर|नाम|अन्तर्गत|अंतर्गत|आबादी|रिहायशी|आवासीय|होकर|हुआ|हुई|है|का|की|के|भाग|अंश|अंशभाग)$/.test(w)) break;
      keep.unshift(w);
    }
    if (!keep.length && !/^(कॉलोनी|कालोनी|कोलोनी|नगर)$/.test(kw)) { /* bare keyword */ }
    if (!keep.length) continue;
    let full = [...keep, kw].join(" ");
    const ext = /^\s*(कॉलोनी|कालोनी|कोलोनी|नगर|विहार|एक्सटेंशन|Colony|Nagar|Extension|City|सिटी)(?=[\s,.]|$)/i.exec(text.slice(m.index + m[0].length));
    if (ext) full += " " + ext[1];
    const ph = /^\s*,?\s*((?:फेस|फेज|फेज़|Phase)\s*[-–]?\s*(?:[IVX]{1,4}|[0-9]{1,2}|[ivx]{1,4}|[|lL]))(?![A-Za-z\u0900-\u097F])/.exec(text.slice(m.index + m[0].length + (ext ? ext[0].length : 0)));
    if (ph) full += " " + ph[1].replace(/[|lL]$/, "I");
    const d = anchor == null ? m.index : Math.abs(m.index - anchor);
    if (d < bestD) { best = full; bestD = d; }
  }
  return best;
}

function findPlace(text: string, labels: string, anchor: number | null, max = 3, win = 0): string {
  const re = new RegExp(`(?:${labels})\\.?(?:\\s*/\\s*(?:क्षेत्र|शहर|नगर|वार्ड|कस्बा|गाँव|गांव))?\\s*(?:पंचायत)?\\s*[:\\-]?\\s*`, "gi");
  let best = "";
  let bestD = Infinity;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const v = takeWords(text, m.index + m[0].length, max);
    if (!v || v.length < 2) continue;
    const d = anchor == null ? m.index : Math.abs(m.index - anchor);
    if (win && anchor != null && (m.index < anchor - (headAnchored ? 10 : 250) || m.index > anchor + win)) continue;
    if (d < bestD) { best = v; bestD = d; }
  }
  return best;
}

/* ---------- area ---------- */

const UNITS: { key: string; re: string; label: string; toSqft: number | null }[] = [
  { key: "SQFT", re: "वर्ग\\s*फ[ीिु][टत]|वर्गफ[ीिु][टत]|वर्ग\\s*फुट|sq\\.?\\s*f(?:ee)?t\\.?|square\\s*feet|sqft", label: "SQ.FT", toSqft: 1 },
  { key: "SQYD", re: "वर्ग\\s*गज|वर्गगज|sq\\.?\\s*y(?:ar)?d\\.?|square\\s*yards?|sqyd", label: "SQ.YD", toSqft: 9 },
  { key: "SQM", re: "वर्ग\\s*मी(?:ट|ट)र|वर्गमीटर|वर्ग\\s*मीटर|sq\\.?\\s*m(?:tr|eter|etre)?s?\\.?|square\\s*met(?:er|re)s?|sqm", label: "SQ.MTR", toSqft: 10.7639104 },
  { key: "HECTARE", re: "हेक्टेयर|हैक्टेयर|हेक्टर|है\\.|hectares?|\\bha\\b", label: "HECTARE", toSqft: 107639.104 },
  { key: "ACRE", re: "एकड़|एकड|acres?", label: "ACRE", toSqft: 43560 },
  { key: "BIGHA", re: "बीघा|बीघे|bigha", label: "BIGHA", toSqft: null },
  { key: "BISWA", re: "बिस्वा|biswa", label: "BISWA", toSqft: null },
];

function findArea(text: string, anchor: number | null): AreaInfo | null {
  const cands: { a: AreaInfo; d: number; boost: number; pos: number }[] = [];
  for (const u of UNITS) {
    const re = new RegExp(`([0-9]+(?:\\.[0-9]+)?)\\s*(?:${u.re})`, "gi");
    let m: RegExpExecArray | null;
    while ((m = re.exec(text))) {
      const value = parseFloat(m[1]);
      if (!isFinite(value) || value <= 0) continue;
      const ctx = text.slice(Math.max(0, m.index - 40), m.index);
      const boost = /(क्षेत्रफल|रकबा|area|measuring|कुल)/i.test(ctx) ? -400 : 0;
      cands.push({
        a: { value, unit: u.key, unitLabel: u.label, sqft: u.toSqft ? Math.round(value * u.toSqft * 100) / 100 : null, raw: m[0] },
        d: (anchor == null ? m.index : Math.abs(m.index - anchor)) + boost,
        boost,
        pos: m.index,
      });
    }
  }
  // dimension style "30 x 50 फीट"
  const dim = /([0-9]+(?:\.[0-9]+)?)\s*(?:[x×*]|गुणा)\s*([0-9]+(?:\.[0-9]+)?)\s*(?:फीट|फुट|ft|feet)/i.exec(text);
  if (dim) {
    const v = Math.round(parseFloat(dim[1]) * parseFloat(dim[2]) * 100) / 100;
    cands.push({ a: { value: v, unit: "SQFT", unitLabel: "SQ.FT", sqft: v, raw: dim[0] }, d: (anchor == null ? dim.index : Math.abs(dim.index - anchor)) + 50, boost: 0, pos: dim.index });
  }
  if (!cands.length) return null;
  cands.sort((x, y) => x.d - y.d);
  let top = cands[0];
  // "…1500 वर्ग फीट में से 750 Sq. Ft.": the figure after "में से" is the part sold, even if the sq.m figure beside it was misread
  {
    const ms = /में\s*से\s*([0-9]+(?:\.[0-9]+)?)\s*(?:sq|वर्ग|square)/i.exec(text);
    const whole = ms ? cands.find((c) => c.a.unit === "SQFT" && Math.abs(c.a.value - parseFloat(ms[1])) < 0.01 && c.pos > ms.index - 5) : undefined;
    if (whole && (anchor == null || Math.abs(whole.pos - anchor) < 1500)) top = whole;
  }
  // "1500 वर्ग फीट में से 750 Sq. Ft. (अर्थात 69.68 वर्गमीटर)": the sq.ft figure that matches the sq.m figure beside it is the part really sold
  for (const sm of cands.filter((c) => c.a.unit === "SQM" && c.d < 1500)) {
    const pair = cands.find((c) => c.a.unit === "SQFT" && c.pos < sm.pos && sm.pos - c.pos < 70 && Math.abs(c.a.value - sm.a.value * 10.7639) / c.a.value < 0.03);
    if (pair) { top = pair; break; }
  }
  // "खसरा ... रकबा 0.1354 हेक्टेयर का अंश भाग" is the parent land; the plot itself is the sq.ft / sq.m figure
  if (top.a.unit !== "SQFT" && top.a.unit !== "SQM" && top.a.unit !== "SQYD") {
    const plotFig = cands.find((c) => (c.a.unit === "SQFT" || c.a.unit === "SQM" || c.a.unit === "SQYD") && c.d < 1500);
    if (plotFig) top = plotFig;
  }
  // "20 X 30 = 600 <garbled unit> अर्थात 55.76 वर्गमीटर": the size product matching the sq.m figure is the exact sq.ft
  if (top.a.unit === "SQM" && top.a.sqft != null) {
    const near = text.slice(Math.max(0, top.pos - 140), top.pos);
    const dm = [...near.matchAll(/(\d+(?:\.\d+)?)\s*[xX×*]\s*(\d+(?:\.\d+)?)/g)].pop();
    if (dm) {
      const p = Math.round(parseFloat(dm[1]) * parseFloat(dm[2]) * 100) / 100;
      if (p > 0 && Math.abs(p - top.a.sqft) / p < 0.03) return { value: p, unit: "SQFT", unitLabel: "SQ.FT", sqft: p, raw: dm[0] };
    }
  }
  // "0.0162 हेक्टेयर याने 1750 वर्गफीट": the sq.ft figure written beside a bigger unit is the exact one
  if (top.a.unit !== "SQFT") {
    const sq = cands.find((c) => c.a.unit === "SQFT" && Math.abs(c.pos - top.pos) <= 90);
    if (sq) return sq.a;
  }
  return top.a;
}

/** plot size written with feet marks: 30'-0" X 40'-0"  or  30 x 40 ft */
function findDims(text: string, anchor: number | null): AreaInfo | null {
  const re = /(\d+)\s*['’′]\s*-?\s*(\d{0,2})\s*["”″]?\s*[xX×*]\s*(\d+)\s*['’′]\s*-?\s*(\d{0,2})/g;
  let best: AreaInfo | null = null;
  let bestD = Infinity;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const a = parseInt(m[1]) + (m[2] ? parseInt(m[2]) / 12 : 0);
    const b = parseInt(m[3]) + (m[4] ? parseInt(m[4]) / 12 : 0);
    const v = Math.round(a * b * 100) / 100;
    if (!(v > 0)) continue;
    const d = anchor == null ? m.index : Math.abs(m.index - anchor);
    if (d < bestD) { bestD = d; best = { value: v, unit: "SQFT", unitLabel: "SQ.FT", sqft: v, raw: m[0].replace(/\s+/g, " ") }; }
  }
  return best;
}

/* ---------- main ---------- */

/** e-registration certificates print the buyer in English ("Name Rameswari Choudhri / Father/Husband's Name Ramsingh ..."): use those spellings */
function englishBuyerWords(raw: string): string[] {
  const i = raw.search(/Buyer/i);
  if (i < 0) return [];
  const seg = raw.slice(i, i + 700);
  const out: string[] = [];
  for (const m of seg.matchAll(/(?:^|\n|\s)(?:Father\/Husband'?s\s+)?Name[ \t:]+([A-Za-z][A-Za-z .]{2,40})/g)) for (const w of m[1].split(/\s+/)) if (/^[A-Za-z]{3,}$/.test(w)) out.push(w.toUpperCase());
  // layout OCR puts the label and the value on separate lines: take the capitalised words before the address
  const upto = seg.search(/Address|[A-Z]-\d/);
  for (const w of seg.slice(0, upto > 0 ? upto : 300).split(/[\s\n]+/)) if (/^[A-Z][a-z]{3,}$/.test(w) && !/^(Buyer|Self|Name|Father|Husband|Address|Seller)$/i.test(w)) out.push(w.toUpperCase());
  return out;
}
const skel = (w: string) => w.toUpperCase().replace(/W/g, "V").replace(/[AEIOUH]/g, "").replace(/(.)\1+/g, "$1");
function snapToEnglish(formal: string, eng: string[]): string {
  if (!eng.length) return formal;
  return formal.replace(/[A-Z]{4,}/g, (w) => { const hit = eng.find((x) => x !== w && skel(x) === skel(w) && x.length >= 4); return hit || w; });
}

export function extractFromText(raw: string, forcedType?: DocType): ScanResult {
  const text = prepare(raw);
  const engWords = englishBuyerWords(raw);
  const warnings: string[] = [];
  const docType = forcedType ?? detectDocType(text);

  let buyersHi: string[] = [];
  if (text) buyersHi = findBuyers(text, docType === "UNKNOWN" ? "UNKNOWN" : docType);
  if (docType === "KHASRA" && !buyersHi.length) {
    const o = khasraOwner(text);
    if (o) buyersHi = [o];
  }
  if (!buyersHi.length && docType === "KHASRA") {
    // khasra: name after "खातेदार" label already tried; try first titled name
    buyersHi = personNames(text).slice(0, 1);
  }

  const pStart = propertyStart(text);
  const sellersHi = docType === "KHASRA" ? [] : findSellers(text);
  const personsHi = allPersons(text, pStart > 800 ? pStart : 4000);
  const mkParty = (n: string, role: Party["role"], how: string): Party => ({ original: n, en: hasDevanagari(n) ? toEnglish(n) : n.toUpperCase(), role, how });
  const parties: Party[] = [];
  const seen = new Set<string>();
  for (const n of buyersHi) { if (!seen.has(n)) { seen.add(n); const pp = mkParty(n, "BUYER", "read from the deed"); pp.formal = snapToEnglish(describeBuyer(text, n), engWords); pp.formalLocal = describeBuyerLocal(text, n); parties.push(pp); } }
  for (const n of sellersHi) { if (!seen.has(n)) { seen.add(n); parties.push(mkParty(n, "SELLER", "read from the deed")); } }
  for (const n of personsHi) { if (!seen.has(n) && !buyersHi.includes(n)) { seen.add(n); parties.push(mkParty(n, "UNKNOWN", "name found, role not clear")); } }
  // no explicit buyer but a seller was identified: the next person after the seller(s) is most likely the buyer
  if (!buyersHi.length && sellersHi.length) {
    const lastSeller = Math.max(...sellersHi.map((n) => personsHi.indexOf(n)));
    const guess = personsHi.find((n, i) => i > lastSeller && !sellersHi.includes(n));
    const pp = parties.find((p) => p.original === guess);
    if (pp) { pp.formal = describeBuyer(text, pp.original); pp.formalLocal = describeBuyerLocal(text, pp.original); pp.role = "BUYER"; pp.how = "guessed: first person after the seller — please verify"; buyersHi = [guess!]; warnings.push("Buyer was guessed from the order of names (no clear 'क्रेता / buyer' label) — verify."); }
  }

  const plot = findPlot(text, pStart);
  const survey = findSurvey(text, pStart);
  const anchorIdx = [plot?.idx, survey?.idx].filter((x): x is number => typeof x === "number");
  headAnchored = pStart > 0;
  const anchor = pStart > 0 ? pStart : anchorIdx.length ? Math.min(...anchorIdx) : null;

  const colonyHi = findColony(text, anchor);
  // Khasra header line "ग्राम: X  पटवारी हल्का: X  तहसील: Y  जिला: Z" is exact: use it before any guessing
  const headerPlace = (label: string, max: number) => {
    const m = new RegExp(`(?:${label})\\s*[:：]\\s*`).exec(text);
    return m ? takeWords(text, m.index + m[0].length, max) : "";
  };
  const kh = docType === "KHASRA" ? { v: headerPlace("ग्राम|गांव", 2), t: headerPlace("तहसील|तहसिल", 2), d: headerPlace("जिला", 2) } : null;
  const villageHi = kh?.v || findPlace(text, "ग्राम|गांव|गाँव|मौजा|शहर|Village|Vill|Mauza", anchor, 3, 800);
  const tehsilHi = kh?.t || findPlace(text, "तहसील|तहसिल|तालुका|Tehsil|Tahsil|Taluka", anchor, 2, 800);
  const districtHi = kh?.d || findPlace(text, "जिला|जिले|District|Distt|Dist", anchor, 2, 800);
  let area = findArea(text, anchor);
  const dim = findDims(text, anchor);
  if (dim) {
    if (!area || area.sqft == null) area = dim;
    else if (Math.abs(area.sqft - dim.sqft!) / dim.sqft! > 0.01) {
      if (String(area.sqft).replace(/1/g, "") === String(dim.sqft).replace(/1/g, "")) {
        warnings.push(`Area corrected to ${dim.sqft} SQ.FT using the plot size written in the deed (${dim.raw}) — a digit was misread.`);
        area = dim;
      } else {
        warnings.push(`Area (${area.sqft} SQ.FT) does not match plot size ${dim.raw} = ${dim.sqft} SQ.FT — check which is correct.`);
      }
    }
  }

  const phNo = findPhNo(text, anchor);
  const state = detectState(text, anchor);
  const undivided = /(अविभाजित|पैकी|अंशभाग|एक\s*भाग|हिस्से|part\s+of)/i.test(text.slice(Math.max(0, (anchor ?? 0) - 300), (anchor ?? 0) + 700));
  const bHi = findBoundariesHi(text, pStart);
  const bEn: Boundaries = { east: bHi.east ? boundaryToEnglish(bHi.east) : "", west: bHi.west ? boundaryToEnglish(bHi.west) : "", north: bHi.north ? boundaryToEnglish(bHi.north) : "", south: bHi.south ? boundaryToEnglish(bHi.south) : "" };

  const original: Partial<AddressParts> = { colony: colonyHi, village: villageHi, tehsil: tehsilHi, district: districtHi };
  const en = (s: string) => (s ? toEnglish(s) : "");

  const address: AddressParts = {
    plot: plot?.v || "",
    plotLabel: plot?.kind === "HOUSE" ? "HOUSE" : "PLOT",
    colony: en(colonyHi),
    survey: survey?.v || "",
    village: en(villageHi),
    tehsil: tehsilOf(en(tehsilHi), districtOf(en(districtHi), en(villageHi))),
    district: districtOf(en(districtHi), en(villageHi)),
    phNo,
    state,
    undivided,
  };

  if (!text || text.length < 40) warnings.push("Very little text was read. Use a clearer / straighter scan.");
  if (docType === "UNKNOWN") warnings.push("Document type not detected — select it manually.");
  if (!buyersHi.length) warnings.push("Buyer / receiver name not found — type it manually.");
  if (!address.plot && !address.survey) warnings.push("Neither plot no. nor survey/khasra no. found.");
  if (!address.village && !address.district) warnings.push("Village / district not found.");
  if (!area) warnings.push("Plot area not found.");
  else if (area.sqft == null) warnings.push(`Area is in ${area.unitLabel} (varies by state) — enter SQ.FT manually.`);
  if (buyersHi.length > 3) warnings.push("Many names detected — untick those that are not buyers.");
  if (anchor == null && (address.village || address.district)) warnings.push("Village / tehsil / district may be of a party's residence, not of the property — verify.");

  return {
    docType,
    parties,
    boundaries: bEn,
    boundariesLocal: bHi,
    areaText: areaLine(area),
    buyers: buyersHi.map((b) => ({ original: b, en: hasDevanagari(b) ? toEnglish(b) : b.toUpperCase() })),
    address,
    addressOriginal: original,
    area,
    warnings,
  };
}

/** Build the address in the software's standard format; empty parts are dropped. */
/** "34 (WEST PART)" → "WEST PART OF PLOT NO. 34" */
function plotPhrase(label: "HOUSE" | "PLOT", plot: string): string {
  const m = /^(.*?)\s*\((EAST|WEST|NORTH|SOUTH) PART\)$/.exec(plot);
  return m ? `${m[2]} PART OF ${label} NO. ${m[1]}` : `${label} NO. ${plot}`;
}
/** "SARV SAMPANN NAGAR COLONY" → the word COLONY is redundant after NAGAR */
const tidyColony = (c: string) => c.replace(/\b(NAGAR|VIHAR|ENCLAVE)\s+COLONY$/i, "$1");

export function formatAddress(p: AddressParts): string {
  const t = (s: string) => s.trim().replace(/\s+/g, " ").toUpperCase();
  const plot = t(p.plot), colony = t(p.colony), survey = t(p.survey), vill = t(p.village), teh = t(p.tehsil), dist = t(p.district);
  let head = "";
  if (plot) head = plotPhrase(p.plotLabel === "HOUSE" ? "HOUSE" : "PLOT", plot);
  if (colony) head = head ? `${head}, ${tidyColony(colony)}` : tidyColony(colony);
  if (survey) head = head ? `${head} ON LAND SURVEY NO. ${survey}` : `LAND SURVEY NO. ${survey}`;
  const tail: string[] = [];
  if (vill) tail.push(`VILL. ${vill}`);
  if (teh) tail.push(`TEHSIL ${teh}`);
  let loc = "";
  if (tail.length) loc = tail.join(", ");
  if (dist) loc = loc ? `${loc} & DISTT. ${dist}` : `DISTT. ${dist}`;
  return [head, loc].filter(Boolean).join(", ");
}

/**
 * The Hindi OCR model often drops a leading "1" (e.g. 150 -> 50, 123/4 -> 23/4).
 * An English-only pass reads digits reliably, so numbers in the Hindi text are
 * repaired from it: same position, and the English number ends with the Hindi one.
 */
const digitsOf = (x: string) => x.replace(/[^0-9]/g, "");
function lcs(a: string, b: string): number {
  const dp: number[][] = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0));
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++)
    dp[i][j] = a[i - 1] === b[j - 1] ? dp[i - 1][j - 1] + 1 : Math.max(dp[i - 1][j], dp[i][j - 1]);
  return dp[a.length][b.length];
}
const strip1 = (x: string) => x.replace(/1/g, "").replace(/[\/\-.]{2,}/g, "/").replace(/^[\/\-.]+|[\/\-.]+$/g, "");
function repairedByOnes(h: string, e: string): boolean {
  return e.length > h.length && digitsOf(e).length > digitsOf(h).length && strip1(e) === strip1(h) && strip1(h).length > 0;
}
function similarNumber(h: string, e: string): boolean {
  if (h === e || repairedByOnes(h, e)) return true;
  const dh = digitsOf(h), de = digitsOf(e);
  const slashes = (x: string) => (x.match(/[\/\-.]/g) || []).length;
  // Hindi OCR confuses 1 with 4 / 7 inside numbers; same shape and only such confusions → same number
  if (dh.length >= 3 && dh.length === de.length && slashes(h) === slashes(e) && h.replace(/\d/g, "#") === e.replace(/\d/g, "#")) {
    const ok = [...dh].every((c, i) => c === de[i] || (c + de[i] === "41" || c + de[i] === "14" || c + de[i] === "17" || c + de[i] === "71"));
    if (ok) return true;
  }
  if (dh.length < 3 || de.length < dh.length || lcs(dh, de) < dh.length - 1) return false;
  if (slashes(h) === slashes(e)) return de.length - dh.length <= 1 && (slashes(h) > 0 || lcs(dh, de) === dh.length);
  // survey-like numbers (23/3 vs 113/3/1): OCR may also lose a trailing part
  return slashes(h) >= 1 && Math.abs(slashes(h) - slashes(e)) <= 1 && de.length - dh.length <= 3;
}

export function reconcileDigits(hinText: string, engText: string): string {
  const numRe = /\d+(?:[\/\-.]\d+)*/g;
  // OCR often spaces or doubles the slashes of survey numbers: "462// 2/4 /4" → "462/2/4/4"
  const tidy = (t: string) => normalizeDigits(t).replace(/(?<=\d\/)[Il|](?=\/|\d)/g, "1").replace(/[£€]\s*-\s*(?=\d)/g, "E-").replace(/\b([A-Za-z])-\d[:.](\d{1,4})\b/g, "$1-$2").replace(/(\d)\s*\/+\s*(?=\d)/g, "$1/").replace(/(\d)\s*\/+(?=\s|$)/g, "$1");
  const hinN = tidy(hinText);
  const engN = tidy(engText);
  const hs = hinN.match(numRe) || [];
  const es = engN.match(numRe) || [];
  if (!hs.length || !es.length) return hinN;
  // order-preserving alignment of the two number lists (exact match 3, similar 2)
  const n = hs.length, m = es.length;
  const dp: number[][] = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
  const w = (h: string, e: string) => (h === e ? 3 : repairedByOnes(h, e) ? 3.4 : similarNumber(h, e) ? 2 : -1);
  for (let i = 1; i <= n; i++)
    for (let j = 1; j <= m; j++) {
      const sc = w(hs[i - 1], es[j - 1]);
      dp[i][j] = Math.max(dp[i - 1][j], dp[i][j - 1], sc > 0 ? dp[i - 1][j - 1] + sc : 0);
    }
  const repl: (string | null)[] = new Array(n).fill(null);
  let i = n, j = m;
  while (i > 0 && j > 0) {
    const sc = w(hs[i - 1], es[j - 1]);
    if (sc > 0 && dp[i][j] === dp[i - 1][j - 1] + sc) { repl[i - 1] = es[j - 1]; i--; j--; }
    else if (dp[i - 1][j] >= dp[i][j - 1]) i--;
    else j--;
  }
  let k = 0;
  let out = hinN.replace(numRe, (h) => repl[k++] ?? h);
  // house / part numbers such as "E-22" or "B-05": Hindi OCR reads the letter as a digit ("6-22")
  const letterNums = new Map<string, string>();
  for (const mm of engN.matchAll(/\b([A-Z])\s*-\s*(\d{1,4})\b/g)) letterNums.set(mm[2], mm[1]);
  if (letterNums.size) out = out.replace(/(?<![\w\/])\d\s*-\s*(\d{1,4})\b/g, (full, n) => {
    if (letterNums.has(n)) return `${letterNums.get(n)}-${n}`;
    // digits misread too ("6-43" for "E-13"): accept a single English candidate with the same length and at most one wrong digit
    const c = [...letterNums.entries()].filter(([d]) => d.length === n.length && [...d].filter((ch, ix) => ch !== n[ix]).length <= 1);
    return c.length === 1 ? `${c[0][1]}-${c[0][0]}` : full;
  });
  // boundary plots such as "e-44" (should be E-14): snap to the single English candidate with the same letter and at most one wrong digit
  if (letterNums.size) out = out.replace(/(?<![\w\/-])([A-Za-z])\s*-\s*(\d{1,4})\b/g, (full, l, n) => {
    const L = String(l).toUpperCase();
    if (letterNums.get(n) === L) return `${L}-${n}`;
    const c = [...letterNums.entries()].filter(([d, ll]) => ll === L && d.length === n.length && [...d].filter((ch, ix) => ch !== n[ix]).length <= 1);
    return c.length === 1 ? `${L}-${c[0][0]}` : full;
  });
  return out;
}

/**
 * Hindi-script version of the address (for deeds drafted in Hindi/Marathi).
 * Parts the user did not touch use the original document text; edited parts stay as typed.
 */
export function formatAddressLocal(parts: AddressParts, auto: AddressParts, original: Partial<AddressParts>): string {
  const pick = (k: keyof AddressParts) => String(parts[k] && parts[k] === auto[k] && original[k] ? (original[k] as string) : parts[k] ?? "").trim();
  const plot = pick("plot"), colony = pick("colony"), survey = pick("survey"), vill = pick("village"), teh = pick("tehsil"), dist = pick("district");
  const bits: string[] = [];
  if (plot) bits.push(`${parts.plotLabel === "HOUSE" ? "मकान क्रमांक" : "भूखण्ड संख्या"} ${plot}`);
  if (colony) bits.push(colony);
  let head = bits.join(", ");
  if (survey) head = head ? `${head}, खसरा नं. ${survey}` : `खसरा नं. ${survey}`;
  const tail: string[] = [];
  if (vill) tail.push(`ग्राम ${vill}`);
  if (parts.phNo) tail.push(`पटवारी हल्का नं. ${parts.phNo}`);
  if (teh) tail.push(`तहसील ${teh}`);
  if (dist) tail.push(`जिला ${dist}`);
  return [head, tail.join(", ")].filter(Boolean).join(", ");
}


/* ================= prompt-style output (Mr./Mrs., s/o, PH No., State, boundaries) ================= */

const TITLE_MAP: [RegExp, string][] = [
  [/^(?:श्रीमती|श्रीमति|Smt|Mrs|Shreemati)(?![A-Za-z])\.?/i, "MRS."],
  [/^(?:कुमारी|कु|सुश्री|Km|Kumari|Miss|Ms)(?![A-Za-z])\.?/i, "MS."],
  [/^(?:श्रीमान|श्री|Shri|Shree|Mr)(?![A-Za-z])\.?/i, "MR."],
];
const titleOf = (w: string): string => { for (const [re, t] of TITLE_MAP) if (re.test(w.trim())) return t; return ""; };

const REL_MAP: [RegExp, string][] = [
  [/^(?:पुत्री|सुपुत्री|D\/o|daughter of)/i, "D/O"],
  [/^(?:पुत्र|सुपुत्र|आत्मज|S\/o|son of)/i, "S/O"],
  [/^(?:पत्नी|पत्नि|धर्मपत्नी|विधवा|पति|W\/o|wife of|widow of)/i, "W/O"],
  [/^(?:केयर\s*ऑफ|कैयर\s*ऑफ|के\s*ऑफ|care\s*of|C\/o)/i, "C/O"],
  [/^(?:पिता)/i, "FATHER"],
];

/** Devanagari version for Hindi drafting: "श्री नितेश वर्मा पिता श्री केलाश" (title + name + relation + relative, as written) */
export function describeBuyerLocal(prepared: string, original: string): string {
  const idx = prepared.indexOf(original);
  if (idx < 0) return original;
  const before = prepared.slice(Math.max(0, idx - 16), idx).trim().split(/\s+/).pop() || "";
  const t = titleOf(before) ? before : "";
  const after = prepared.slice(idx + original.length, idx + original.length + 140);
  const rm = new RegExp(`^[\\s,]*(${REL.slice(3, -1)})\\s*(?:[-:]\\s*)?`, "i").exec(after);
  let tail = "";
  if (rm) {
    const rest = after.slice(rm[0].length).split(/निवासी|निवास|आयु|उम्र|जाति|आधार|पता|\(|,|\br\/o\b/i)[0];
    const words = rest.trim().split(/\s+/).filter(Boolean).slice(0, 5).join(" ");
    if (words) tail = ` ${rm[1]} ${words}`;
  }
  return `${t ? t + " " : ""}${original}${tail}`.replace(/\s+/g, " ").trim();
}

/** "श्रीमती आशा नागले पत्नि स्व. श्री मानिकराव नागले" -> "MRS. ASHA NAGLE, W/O LATE MR. MANIKRAO NAGLE" */
export function describeBuyer(prepared: string, original: string): string {
  const idx = prepared.indexOf(original);
  const en = (x: string) => (hasDevanagari(x) ? toEnglish(x) : x.toUpperCase());
  if (idx < 0) return en(original);
  const before = prepared.slice(Math.max(0, idx - 16), idx).trim().split(/\s+/).pop() || "";
  let title = titleOf(before);
  const after = prepared.slice(idx + original.length, idx + original.length + 140);
  let rm = new RegExp(`^[\\s,]*(${REL.slice(3, -1)})\\s*(?:[-:]\\s*)?`, "i").exec(after) as RegExpExecArray | null;
  if (!rm) {
    // OCR garbled the relation word ("पत्नि" → "ofa"): "<name> <junk> श्री <husband/father>" — a Mrs. is then the wife, a Mr. the son
    const gm = /^[\s,]*(\S{1,8})\s+(?=(?:श्रीमती|श्रीमति|श्री|Shri)\.?\s+\S)/i.exec(after);
    if (gm && !/^(निवासी|निवास|आयु|उम्र|जाति|और|एवं|तथा|व)$/.test(gm[1]) && (title === "MRS." || title === "MS." || title === "MR.")) {
      const word = title === "MRS." ? "पत्नी" : title === "MS." ? "पुत्री" : "पुत्र";
      rm = Object.assign([gm[0], word], { index: 0, input: after }) as unknown as RegExpExecArray;
    }
  }
  let rel = "";
  let father = "";
  if (rm) {
    for (const [re, v] of REL_MAP) if (re.test(rm[1])) { rel = v; break; }
    let rest = after.slice(rm[0].length);
    let late = "";
    const lm = /^(?:स्व\.?|स्वर्गीय|late)\s*/i.exec(rest);
    if (lm) { late = "LATE "; rest = rest.slice(lm[0].length); }
    const tm = /^(श्रीमती|श्रीमति|श्री|Shri|Shree|Smt|Mr|Mrs)\.?\s+/i.exec(rest);
    let ftitle = "";
    if (tm) { ftitle = titleOf(tm[1]); rest = rest.slice(tm[0].length); }
    const stop = rest.split(/निवासी|निवास|आयु|उम्र|जाति|आधार|पता|\(|,|[!|]|\s\S*[0-9०-९]\S*|\br\/o\b|\bresident\b/i)[0];
    const words = stop.trim().split(/\s+/).filter((w) => w && !/^(स्व|श्री|श्रीमती|जी)\.?$/.test(w) && /[\u0900-\u097FA-Za-z]/.test(w)).slice(0, 4);
    father = words.length ? `${late}${ftitle ? ftitle + " " : ""}${en(words.join(" "))}` : "";
    if (rel === "FATHER") rel = title === "MRS." || title === "MS." ? "D/O" : "S/O";
  }
  if (!title) title = rel === "W/O" ? "MRS." : rel === "D/O" ? "MS." : rel === "S/O" ? "MR." : "";
  const name = en(original);
  return `${title ? title + " " : ""}${name}${rel && father ? `, ${rel} ${father}` : ""}`;
}

const STATES: [RegExp, string][] = [
  [/म\.?\s*प्र\.?(?!\S*देश\s*\S*उत्तर)|मध्य\s*प्रदेश|madhya\s*pradesh/gi, "MP"],
  [/महाराष्ट्र|maharashtra/gi, "MH"],
  [/राजस्थान|rajasthan/gi, "RJ"],
  [/उत्तर\s*प्रदेश|उ\.?\s*प्र\.?|uttar\s*pradesh/gi, "UP"],
  [/गुजरात|gujarat/gi, "GJ"],
  [/छत्तीसगढ़?|chhattisgarh/gi, "CG"],
  [/हरियाणा|haryana/gi, "HR"],
  [/बिहार|bihar/gi, "BR"],
  [/पंजाब|punjab/gi, "PB"],
  [/दिल्ली|delhi/gi, "DL"],
  [/कर्नाटक|karnataka/gi, "KA"],
  [/उत्तराखंड|उत्तराखण्ड|uttarakhand/gi, "UK"],
  [/झारखंड|झारखण्ड|jharkhand/gi, "JH"],
  [/ओडिशा|उड़ीसा|odisha/gi, "OD"],
  [/तेलंगाना|telangana/gi, "TS"],
  [/आंध्र\s*प्रदेश|andhra/gi, "AP"],
  [/तमिलनाडु|tamil\s*nadu/gi, "TN"],
  [/पश्चिम\s*बंगाल|west\s*bengal/gi, "WB"],
  [/हिमाचल|himachal/gi, "HP"],
];
export function detectState(text: string, anchor: number | null): string {
  const scope = anchor != null ? text.slice(Math.max(0, anchor - 300), anchor + 1000) : text;
  for (const src of [scope, text]) {
    let best = "", bestN = 0;
    for (const [re, code] of STATES) {
      const n = (src.match(re) || []).length;
      if (n > bestN) { bestN = n; best = code; }
    }
    if (best) return best;
  }
  return "";
}

function findPhNo(text: string, anchor: number | null): string {
  const re = /(?:(?:पटवारी\s*)?हल्का|प\.?\s*ह\.?)\s*(?:नम्बर|नंबर|नं\.?|नें\.?|क्र\.?|संख्या)?\s*[-:–]?\s*(?:\/\s*(?:वार्ड|जोन)\s*)*[-:–]?\s*(\d{1,3})\b/gi;
  let best = "", bd = Infinity, m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const d = anchor == null ? m.index : Math.abs(m.index - anchor);
    if (d < bd && (anchor == null || d < 900)) { bd = d; best = m[1]; }
  }
  return best;
}

/* ---------- four boundaries ---------- */
const DIRS: { key: keyof Boundaries; re: string }[] = [
  { key: "east", re: "पूर्व|पूरब|पुरब|east" },
  { key: "west", re: "पश्चिम|पश्मिम|पच्छिम|पश्‍चिम|परश्चिम|पशचिम|west" },
  { key: "north", re: "उत्तर|उत्त्तर|उत्त्र|north" },
  { key: "south", re: "दक्षिण|दक्षिन|south" },
];
const EMPTY_B: Boundaries = { east: "", west: "", north: "", south: "" };

function findBoundariesHi(text: string, from: number): Boundaries {
  const all = DIRS.map((d) => d.re).join("|");
  const labelRe = new RegExp(`(?:दिशा\\s*)?(${all})\\s*(?:दिशा\\s*)?(?:में|मे|की\\s*ओर|ओर|side)?[\\s.]*[:\\-–—;.][\\s:\\-–—;.]*`, "gi");
  const hits: { key: keyof Boundaries; i: number; end: number }[] = [];
  let m: RegExpExecArray | null;
  while ((m = labelRe.exec(text))) {
    if (m.index < from) continue;
    const key = DIRS.find((d) => new RegExp(`^(?:${d.re})$`, "i").test(m![1]))?.key;
    if (key) hits.push({ key, i: m.index, end: m.index + m[0].length });
    if (m.index === labelRe.lastIndex) labelRe.lastIndex++;
  }
  // first run of labels that covers all four directions within 700 chars
  for (let a = 0; a < hits.length; a++) {
    const g4 = [hits[a]];
    for (let b = a + 1; b < hits.length && g4.length < 4; b++) {
      if (g4.some((g) => g.key === hits[b].key) || hits[b].i - hits[a].i > 1800) break;
      g4.push(hits[b]);
    }
    if (g4.length < 3) continue;
    const group = g4;
    const out: Boundaries = { ...EMPTY_B };
    group.forEach((g, k) => {
      const next = group[k + 1]?.i ?? g.end + 110;
      let v = text.slice(g.end, Math.min(next, g.end + 140));
      v = v.split(/(?:नाप|यह\s*कि|उक्त|कुल\s*क्षेत्र|साईज|साइज|इस\s*प्रकार|।|\.\s{2,})/)[0];
      v = v.split(/(?:उपरोक्त|उपर्युक्त|वर्णित|चतुर्थ|चतुःसीमा|दर्शाया|अन्य\s*विवरण)/)[0];
      out[g.key] = trimGarbage(v).replace(/^[\s:\-–.,]+|[\s,.;:\-–]+$/g, "").replace(/\s+/g, " ").trim();
    });
    return out;
  }
  return { ...EMPTY_B };
}

/** drop OCR junk after the real words (two Latin-only words in a row, symbols) */
function trimGarbage(v: string): string {
  const words = v.replace(/[«»*•¢%¥§~|]+/g, " ").split(/\s+/).filter(Boolean);
  const out: string[] = [];
  let hasDev = false;
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    const latin = /^[A-Za-z.]{2,}$/.test(w) && !/^(EWS|LIG|MIG|HIG|NO|PH)\.?$/i.test(w);
    if (hasDev && latin && /^[A-Za-z.]{2,}$/.test(words[i + 1] || "")) break;
    if (hasDevanagari(w)) hasDev = true;
    out.push(w);
  }
  while (out.length > 1 && !hasDevanagari(out[out.length - 1]) && /^[\W_]*[A-Za-z]{0,2}[\W_]*$/.test(out[out.length - 1]) && hasDev) out.pop();
  return out.join(" ");
}

const B_PHRASES: [RegExp, string][] = [
  [/इसी\s+सर्वे\s+न(?:ं|म्बर|\.)*\.?\s*(?:की\s+)?(?:भूमि)?/g, "LAND OF SAME SURVEY NO."],
  [/प्राइवेट\s+भाग|प्रायवेट\s+भाग/g, "PRIVATE PART"],
  [/कच्चा|कच्ची/g, "KACCHA"], [/पक्का|पक्की/g, "PUCCA"],
  [/(श्रीमती|श्री)\s+([^\s]+(?:\s+[^\s]+)?)\s+(?:की|का|के)\s+(भूमि|जमीन|संपत्ति|सम्पत्ति|खेत|मकान|प्लॉट|भूखण्ड|भूखंड)/g, "LAND OF $1 $2"],
  [/अन्य\s+(?:व्यक्ति\s+)?(?:की|कि)\s+(?:भूमि|जमीन|संपत्ति|सम्पत्ति|प्लॉट|भूखण्ड|भूखंड)|दूसरे\s+की\s+भूमि/g, "LAND OF OTHERS"],
  [/खुली\s+(?:भूमि|जमीन)|खाली\s+(?:भूमि|जमीन)/g, "OPEN LAND"],
  [/भूखण्ड|भूखंड|प्लॉट|प्लाट/g, "PLOT"],
  [/क्रमांक|क्रं\.?|क्र\.?|नम्बर|नंबर/g, "NO."],
  [/रास्ता|रास्ते|सड़क|रोड|मार्ग/g, "ROAD"],
  [/(\d+(?:\.\d+)?)\s*(?:मीटर|मी\.?)\s*(?:चौड़ी|चौड़ा|वाईड|वाइड)?/g, "$1 MTR WIDE"],
  [/(\d+(?:\.\d+)?)\s*(?:फीट|फुट)\s*(?:चौड़ी|चौड़ा|वाईड|वाइड)?/g, "$1 FT WIDE"],
  [/भूमि|जमीन|ज़मीन/g, "LAND"], [/खेत/g, "FIELD"], [/मकान/g, "HOUSE"], [/नाला|नाली/g, "DRAIN"],
  [/संपत्ति|सम्पत्ति/g, "PROPERTY"], [/कॉलोनी|कालोनी/g, "COLONY"], [/श्रीमती/g, "MRS."], [/श्री/g, "MR."], [/\s+(?:की|का|के)\s+/g, " "],
];
const KNOWN_DISTRICTS = ["BHOPAL","INDORE","UJJAIN","DEWAS","SEHORE","RAISEN","VIDISHA","JABALPUR","GWALIOR","SAGAR","SATNA","REWA","RATLAM","MANDSAUR","NEEMUCH","KHARGONE","KHANDWA","BURHANPUR","BETUL","HOSHANGABAD","NARMADAPURAM","CHHINDWARA","SHIVPURI","GUNA","DHAR","JHABUA","ALIRAJPUR","BARWANI","JAIPUR","JODHPUR","UDAIPUR","KOTA","AJMER","PUNE","MUMBAI","NAGPUR","NASHIK","LUCKNOW","KANPUR","AGRA","VARANASI","NOIDA","GHAZIABAD","DELHI","RAIPUR","BILASPUR","DURG","AHMEDABAD","SURAT","VADODARA","RAJKOT"];
function lev(a: string, b: string): number {
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
}
/** OCR often garbles one letter of a district name (भोपाल → मोपाल); snap to a known district only if exactly one is within 1 edit. */
/** a city property ("शहर रतलाम") has no separate district in the text: the city's district is the same name */
function districtOf(d: string, village: string): string {
  const fd = fixDistrict(d);
  if (KNOWN_DISTRICTS.includes(fd.trim().toUpperCase())) return fd;
  const v = fixDistrict(village).trim().toUpperCase();
  return KNOWN_DISTRICTS.includes(v) ? v : fd;
}
/** OCR sometimes leaves only 1–3 junk letters for the tehsil ("SER"); a city district's tehsil is normally the same name */
function tehsilOf(t: string, district: string): string {
  const v = t.trim();
  if (!v || v.length >= 4 && /[AEIOU]/i.test(v)) return v;
  const d = district.trim().toUpperCase();
  return KNOWN_DISTRICTS.includes(d) ? d : v;
}
function fixDistrict(d: string): string {
  const u = d.trim().toUpperCase();
  if (u.length < 4 || KNOWN_DISTRICTS.includes(u)) return d;
  const lim = u.length >= 5 ? 2 : 1;
  const sc = KNOWN_DISTRICTS.map((k) => [k, lev(u, k)] as [string, number]).filter(([, n]) => n <= lim).sort((a, b) => a[1] - b[1]);
  return sc.length && (sc.length === 1 || sc[0][1] < sc[1][1]) ? sc[0][0] : d;
}

export function boundaryToEnglish(h: string): string {
  let t = normalizeDigits(h);
  const DIR_EN: Record<string, string> = { पूर्व: "EAST", पश्चिम: "WEST", उत्तर: "NORTH", दक्षिण: "SOUTH" };
  t = t.replace(/\(?\s*चौड़ाई\s*[iIlL|]?\s*(\d+)\s*(?:फीट|फुट|ft)\s*(?:रोड)?\s*\)?/g, " ($1 FT WIDE) ")
    .replace(/(?<![A-Za-z])(?:sto|st0|no0)\s*|नं0\s*|नं०\s*/gi, "नं. ")
    .replace(/(?<=\s|^)(?:है|हैं)(?=\s|[(.,]|$)/g, " ")
    .replace(/\s*(?:का|की)\s*(पूर्व|पश्चिम|उत्तर|दक्षिण)ी?\s*(?:भाग|हिस्सा)/g, (_m, d) => ` (${DIR_EN[d]} PART)`)
    .replace(/बैक\s*लाइन|बैकलाईन|बैकलाइन|बैक\s*लाईन/g, "BACK LINE");
  for (const [re, rep] of B_PHRASES) t = t.replace(re, rep);
  return toEnglish(t).replace(/\bNN\b\.?/g, "NO.").replace(/\bMR\. LAND/g, "LAND").replace(/\s+(FEAR|DISHA|DISA|HAI)\.?$/i, "").trim();
}

/* ---------- final formatters ---------- */
export type AddressStyle = "PROMPT" | "ON_SURVEY";

export function formatAddressPrompt(p: AddressParts): string {
  const t = (x?: string) => (x || "").trim().replace(/\s+/g, " ").toUpperCase();
  const plot = t(p.plot), colony = t(p.colony), survey = t(p.survey), vill = t(p.village), ph = t(p.phNo), teh = t(p.tehsil), dist = t(p.district), st = t(p.state);
  const first: string[] = [];
  if (plot) first.push(plotPhrase(p.plotLabel === "HOUSE" ? "HOUSE" : "PLOT", plot));
  if (colony) first.push(tidyColony(colony));
  const parts: string[] = [];
  if (first.length) parts.push(first.join(", "));
  if (survey) parts.push(!plot && p.undivided ? `PLOT PART OF LAND/SURVEY NO. ${survey}` : `SURVEY NO. ${survey}`);
  if (vill) parts.push(`VILL. ${vill}`);
  if (ph) parts.push(`PH NO. ${ph}`);
  if (teh) parts.push(`TEHSIL ${teh}`);
  if (dist) parts.push(`DISTT. ${dist}`);
  if (st) parts.push(`STATE ${st}`);
  return parts.join(", ");
}

export function areaLine(a: AreaInfo | null): string {
  if (!a) return "";
  if (a.unit === "SQFT" || a.sqft == null) return a.sqft != null ? `Total Area: ${a.sqft} sq. ft.` : "";
  return `Total Area: ${a.sqft} sq. ft. (Converted from ${a.value} ${a.unitLabel.toLowerCase().replace("sq.", "sq. ")})`;
}

/* ================= AI (Gemini) result -> same ScanResult the popup uses ================= */
export function resultFromAi(d: any): ScanResult {
  const up = (x: any) => String(x ?? "").trim().toUpperCase();
  const arr = (x: any): string[] => (Array.isArray(x) ? x.map((v) => String(v).trim()).filter(Boolean) : []);
  const buyers = arr(d?.buyers);
  const hi = arr(d?.buyers_hindi);
  const a = d?.address || {};
  const address: AddressParts = {
    plot: up(a.plot), plotLabel: "PLOT", colony: up(a.colony), survey: up(a.survey), village: up(a.village),
    tehsil: up(a.tehsil), district: up(a.district), phNo: up(a.ph_no), state: up(a.state), undivided: !!a.undivided_part,
  };
  const unitKey = up(d?.area_unit).replace(/\s+/g, "");
  const sqft = Number(d?.area_sqft) > 0 ? Math.round(Number(d.area_sqft) * 100) / 100 : null;
  const val = Number(d?.area_value) || 0;
  const area: AreaInfo | null = val > 0 || sqft
    ? { value: val || (sqft as number), unit: /SQ\.?FT/.test(unitKey) ? "SQFT" : unitKey || "OTHER", unitLabel: up(d?.area_unit) || "SQ.FT", sqft, raw: `${val || sqft} ${up(d?.area_unit)}`.trim() }
    : null;
  const b = d?.boundaries || {}, bh = d?.boundaries_hindi || {};
  const bd = (o: any): Boundaries => ({ east: up(o.east), west: up(o.west), north: up(o.north), south: up(o.south) });
  const typeMap: Record<string, DocType> = { SALE: "SALE", GIFT: "GIFT", RELEASE: "RELEASE", KHASRA: "KHASRA" };
  const warnings = ["Read by AI (Gemini) — compare every field with the document before confirming."];
  if (!buyers.length) warnings.push("Buyer name not found — type it manually.");
  if (area && area.sqft == null) warnings.push(`Area is in ${area.unitLabel} — enter SQ.FT manually.`);
  return {
    docType: typeMap[up(d?.doc_type)] || "UNKNOWN",
    parties: buyers.map((n, i) => ({ en: n.toUpperCase(), formal: n.toUpperCase(), original: hi[i] || n, formalLocal: hi[i] || n, role: "BUYER" as const, how: "read by AI" })),
    boundaries: bd(b),
    boundariesLocal: { east: String(bh.east || ""), west: String(bh.west || ""), north: String(bh.north || ""), south: String(bh.south || "") },
    areaText: areaLine(area),
    addressLocalOverride: String(d?.address_hindi || "").trim() || undefined,
    buyers: buyers.map((n, i) => ({ en: n.toUpperCase(), original: hi[i] || n })),
    address,
    addressOriginal: {},
    area,
    warnings,
  };
}
