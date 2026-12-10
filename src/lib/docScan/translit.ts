/**
 * Offline Devanagari -> English (Roman, UPPERCASE) transliteration for Indian
 * names / places. Deterministic, no network, no API key (free scanner).
 * Output is a best-effort draft; the scan review dialog lets the user fix it.
 */

const DIGITS: Record<string, string> = { "०": "0", "१": "1", "२": "2", "३": "3", "४": "4", "५": "5", "६": "6", "७": "7", "८": "8", "९": "9" };
export const normalizeDigits = (s: string) => s.replace(/[०-९]/g, (d) => DIGITS[d] || d);

const CONS: Record<string, string> = {
  क: "K", ख: "KH", ग: "G", घ: "GH", ङ: "N",
  च: "CH", छ: "CHH", ज: "J", झ: "JH", ञ: "N",
  ट: "T", ठ: "TH", ड: "D", ढ: "DH", ण: "N",
  त: "T", थ: "TH", द: "D", ध: "DH", न: "N",
  प: "P", फ: "PH", ब: "B", भ: "BH", म: "M",
  य: "Y", र: "R", ल: "L", ळ: "L", व: "V",
  श: "SH", ष: "SH", स: "S", ह: "H",
};
const NUKTA_CONS: Record<string, string> = { ड: "R", ढ: "RH", फ: "F", ज: "Z", क: "Q", ख: "KH", ग: "G" };
const INDEP: Record<string, string> = { अ: "A", आ: "A", इ: "I", ई: "I", उ: "U", ऊ: "U", ऋ: "RI", ए: "E", ऐ: "AI", ओ: "O", औ: "AU", ऑ: "O", ऍ: "E" };
const MATRA: Record<string, string> = { "ा": "A", "ि": "I", "ी": "I", "ु": "U", "ू": "U", "ृ": "RI", "े": "E", "ै": "AI", "ो": "O", "ौ": "AU", "ॉ": "O", "ॅ": "E" };
const VIRAMA = "्";
const NUKTA = "़";
const ANUSVARA = "ं";
const CHANDRA = "ँ";
const VISARGA = "ः";

/** Whole-word overrides for very common words (spelling people actually use). */
const WORDS: Record<string, string> = { "सर्व": "SARV", "सम्पन्न": "SAMPANN", "सर्वसम्पन्न": "SARVSAMPANN", "पवार": "PAWAR", "भावसार": "BHAVSAR", "मीनाक्षी": "MEENAKSHI", "मनीष": "MANISH", "देवानन्द": "DEVANAND", "देवानंद": "DEVANAND", "जैन": "JAIN", "कुशवाह": "KUSHWAH", "कुशवाहा": "KUSHWAHA", "चौधरी": "CHOUDHARY", "रामेश्वरी": "RAMESHWARI", "रामसिंह": "RAMSINGH", "शिवचरण": "SHIVCHARAN", "देवकली": "DEVKALI", "आकांक्षा": "AAKANKSHA", "दीपक": "DEEPAK", "ताराचंद": "TARACHAND", "गणेशराम": "GANESHRAM", "गणेशरामजी": "GANESHRAM", "सनोडिया": "SANODIYA", "दयाराम": "DAYARAM", "पूनम": "PUNAM", "कनाडिया": "KANADIA", "बिचौली": "BICHOLI", "हप्सी": "HAPSI",
  "सिंह": "SINGH", "सिंघ": "SINGH", "शर्मा": "SHARMA", "वर्मा": "VERMA", "कुमार": "KUMAR", "कुमारी": "KUMARI",
  "देवी": "DEVI", "लाल": "LAL", "राम": "RAM", "चंद": "CHAND", "चन्द": "CHAND", "चंद्र": "CHANDRA", "चन्द्र": "CHANDRA",
  "प्रसाद": "PRASAD", "नारायण": "NARAYAN", "गुप्ता": "GUPTA", "यादव": "YADAV", "जोशी": "JOSHI", "मीणा": "MEENA", "मीना": "MEENA",
  "जाट": "JAT", "गुर्जर": "GURJAR", "राजपूत": "RAJPUT", "पटेल": "PATEL", "खान": "KHAN", "बेगम": "BEGAM", "अली": "ALI",
  "मोहम्मद": "MOHAMMAD", "मुहम्मद": "MOHAMMAD", "अहमद": "AHMED", "हुसैन": "HUSSAIN",
  "सिटी": "CITY", "वाटिका": "VATIKA", "राजधानी": "RAJDHANI", "पारस": "PARAS", "कृष्ण": "KRISHNA", "अलकापुरी": "ALKAPURI", "रतलाम": "RATLAM", "कॉलोनी": "COLONY", "कालोनी": "COLONY", "कोलोनी": "COLONY", "नगर": "NAGAR", "विहार": "VIHAR", "एन्क्लेव": "ENCLAVE",
  "जयपुर": "JAIPUR", "जोधपुर": "JODHPUR", "उदयपुर": "UDAIPUR", "कोटा": "KOTA", "अजमेर": "AJMER", "बीकानेर": "BIKANER",
  "भोपाल": "BHOPAL", "इंदौर": "INDORE", "इन्दौर": "INDORE", "इ्दौर": "INDORE", "उज्जैन": "UJJAIN", "ग्वालियर": "GWALIOR", "जबलपुर": "JABALPUR",
  "लखनऊ": "LUCKNOW", "कानपुर": "KANPUR", "आगरा": "AGRA", "दिल्ली": "DELHI", "मेरठ": "MEERUT", "गाजियाबाद": "GHAZIABAD",
  "राजस्थान": "RAJASTHAN", "मध्यप्रदेश": "MADHYA PRADESH", "उत्तरप्रदेश": "UTTAR PRADESH", "हरियाणा": "HARYANA",
  "विजय": "VIJAY", "संजय": "SANJAY", "अजय": "AJAY", "जय": "JAI", "सुरेश": "SURESH", "रमेश": "RAMESH", "महेश": "MAHESH",
  "भंवर": "BHANWAR", "भँवर": "BHANWAR", "मोहन": "MOHAN", "किशन": "KISHAN", "श्याम": "SHYAM",
  "गोपाल": "GOPAL", "हनुमान": "HANUMAN", "सीता": "SITA", "गीता": "GEETA", "सरस्वती": "SARASWATI", "लक्ष्मी": "LAKSHMI",
  "पूजा": "POOJA", "सुनीता": "SUNITA", "कविता": "KAVITA", "अनीता": "ANITA", "मनोज": "MANOJ", "दिनेश": "DINESH",
  "राजेश": "RAJESH", "राकेश": "RAKESH", "सुभाष": "SUBHASH", "अशोक": "ASHOK", "प्रकाश": "PRAKASH", "ओमप्रकाश": "OMPRAKASH",
};

const isCons = (c: string) => c in CONS;

/** transliterate a single whitespace-free Devanagari token */
const SUFFIXES = ["नगर", "लाल", "चंद", "चन्द", "चंद्र", "चन्द्र", "नारायण", "प्रसाद", "कुमार", "सिंह", "दास", "पाल", "राज", "मल", "राम", "देवी", "शंकर", "नाथ", "सागर", "वती"];

function translitToken(tok: string): string {
  if (WORDS[tok]) return WORDS[tok];
  for (const suf of SUFFIXES) {
    if (tok.length > suf.length + 1 && tok.endsWith(suf)) {
      if (suf === "नगर") return translitToken(tok.slice(0, tok.length - suf.length)) + " NAGAR";
      return translitToken(tok.slice(0, tok.length - suf.length)) + translitToken(suf);
    }
  }
  const chars = Array.from(tok);
  // build syllable list: { text, explicit(vowel written), inherent(bool), cluster(bool: followed by virama-joined cons) }
  type Syl = { c: string; v: string; inherent: boolean; nasal: string; conj?: boolean };
  const syl: Syl[] = [];
  let pendingConj = "";
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    if (isCons(ch)) {
      let c = CONS[ch];
      if (chars[i + 1] === NUKTA) { c = NUKTA_CONS[ch] || c; i++; }
      // conjunct: cons + virama + cons
      if (chars[i + 1] === VIRAMA) {
        i++; // consume virama
        if (ch === "क" && chars[i + 1] === "ष") { pendingConj += "KSH"; i++; if (chars[i + 1] === VIRAMA) { i++; } else { /* fallthrough: cluster consumed, vowel handled next loop */ syl.push({ c: pendingConj, v: "", inherent: true, nasal: "" }); pendingConj = ""; const s = syl[syl.length - 1]; // read vowel
          const nx = chars[i + 1]; if (nx && MATRA[nx]) { s.v = MATRA[nx]; s.inherent = false; i++; } } continue; }
        if (ch === "ज" && chars[i + 1] === "ञ") { pendingConj += "GY"; i++; if (chars[i + 1] !== VIRAMA) { const s: Syl = { c: pendingConj, v: "", inherent: true, nasal: "" }; pendingConj = ""; const nx = chars[i + 1]; if (nx && MATRA[nx]) { s.v = MATRA[nx]; s.inherent = false; i++; } syl.push(s); } else i++; continue; }
        pendingConj += c;
        continue;
      }
      const s: Syl = { c: pendingConj + c, v: "", inherent: true, nasal: "", conj: pendingConj !== "" };
      pendingConj = "";
      const nx = chars[i + 1];
      if (nx && MATRA[nx]) { s.v = MATRA[nx]; s.inherent = false; i++; }
      syl.push(s);
    } else if (INDEP[ch]) {
      syl.push({ c: pendingConj, v: INDEP[ch], inherent: false, nasal: "" });
      pendingConj = "";
    } else if (ch === ANUSVARA || ch === CHANDRA) {
      const last = syl[syl.length - 1];
      if (last) last.nasal = "N"; // resolved below
    } else if (ch === VISARGA) {
      const last = syl[syl.length - 1];
      if (last) last.nasal += "H";
    }
    // other chars (danda, punctuation) ignored
  }
  if (pendingConj) syl.push({ c: pendingConj, v: "", inherent: false, nasal: "" });

  // decide kept schwas
  const keep: boolean[] = syl.map((s) => s.inherent);
  const n = syl.length;
  // word-final schwa is dropped, except after a conjunct (CHANDRA, MITRA, PUTRA)
  if (n > 0 && syl[n - 1].inherent && !syl[n - 1].conj) keep[n - 1] = false;
  for (let i = n - 2; i >= 1; i--) {
    if (!syl[i].inherent || syl[i].nasal || syl[i].conj) continue;
    const prevHasVowel = !syl[i - 1].inherent || keep[i - 1];
    const next = syl[i + 1];
    const nextHasVowel = !next.inherent || keep[i + 1];
    if (prevHasVowel && nextHasVowel && !next.conj) keep[i] = false;
  }

  let out = "";
  for (let i = 0; i < n; i++) {
    const s = syl[i];
    out += s.c;
    out += s.inherent ? (keep[i] ? "A" : "") : s.v;
    if (s.nasal) {
      const nextC = syl[i + 1]?.c?.[0] || "";
      const nasalCh = "PBM".includes(nextC) && nextC ? "M" : !nextC ? "N" : "N";
      out += s.nasal.replace("N", nasalCh);
    }
  }
  return out.replace(/NG?([KG])/g, "N$1");
}

export function hasDevanagari(s: string) { return /[ऀ-ॿ]/.test(s); }

/** Devanagari (or mixed) text -> English UPPERCASE. Latin text is just uppercased. */
export function toEnglish(text: string): string {
  if (!text) return "";
  const t = normalizeDigits(text).replace(/[।|॥]/g, " ");
  const out = t
    .split(/(\s+)/)
    .map((w) => (hasDevanagari(w) ? w.replace(/[^ऀ-ॿ]+/g, (m) => m).split(/([^ऀ-ॿ]+)/).map((p) => (hasDevanagari(p) ? translitToken(p) : p)).join("") : w))
    .join("");
  return out.replace(/\s+/g, " ").trim().toUpperCase();
}
