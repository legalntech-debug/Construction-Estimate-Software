// Scanner "learning from corrections".
//
// What is stored (ONLY when the user ticks the consent box in the scan popup):
//   the value the scanner proposed and the value the user finally used, for each field
//   (name, plot, colony, survey, village, tehsil, district, PH no., area, 4 boundaries) + doc type.
//   NO document, NO image, NO raw text, NO Aadhaar / PAN.
//
// What is learned: word-level spelling fixes (e.g. SARVA -> SARV). A fix is used for every later scan only after it
// was made at least twice (see get_scan_learning() in supabase_scan_learning.sql) and only if the two words look alike.
import type { ScanResult } from "./extract";

export type WordFix = { wrong: string; right: string; n: number };

export const FIELD_KEYS = ["name", "plot", "colony", "survey", "village", "tehsil", "district", "phNo", "area", "east", "west", "north", "south"] as const;
export type FieldKey = (typeof FIELD_KEYS)[number];
export type FieldPair = { auto: string; final: string };
export type FieldSnap = Record<FieldKey, string>;

const TEXT_FIELDS: FieldKey[] = ["name", "colony", "village", "tehsil", "district", "east", "west", "north", "south"];

const norm = (s: string) => (s || "").toUpperCase().replace(/\s+/g, " ").trim();
const words = (s: string) => norm(s).split(/[\s,&/()]+/).filter(Boolean);

function lev(a: string, b: string): number {
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
}

/** two words are "the same word spelled differently" (not a different person / place) */
export function looksLikeSpellingFix(wrong: string, right: string): boolean {
  if (wrong === right || wrong.length < 3 || right.length < 3) return false;
  if (/\d/.test(wrong) || /\d/.test(right)) return false;
  if (!/^[A-Z.]+$/.test(wrong) || !/^[A-Z.]+$/.test(right)) return false;
  if (wrong[0] !== right[0]) return false; // a different first letter is usually a different person / place
  return lev(wrong, right) <= (Math.max(wrong.length, right.length) <= 5 ? 1 : 2);
}

/** word pairs the user changed (only when both texts have the same number of words, so the pairing is certain) */
export function wordPairs(auto: string, final: string): [string, string][] {
  const a = words(auto), f = words(final);
  if (!a.length || a.length !== f.length) return [];
  const out: [string, string][] = [];
  a.forEach((w, i) => { if (w !== f[i] && looksLikeSpellingFix(w, f[i])) out.push([w, f[i]]); });
  return out;
}

export function buildFeedback(auto: FieldSnap, final: FieldSnap) {
  const fields: Record<string, FieldPair> = {};
  let changed = 0;
  const pairs: [string, string][] = [];
  for (const k of FIELD_KEYS) {
    const a = norm(auto[k]), f = norm(final[k]);
    fields[k] = { auto: a, final: f };
    if (a !== f) {
      changed++;
      if (TEXT_FIELDS.includes(k)) for (const p of wordPairs(a, f)) if (!pairs.some((q) => q[0] === p[0] && q[1] === p[1])) pairs.push(p);
    }
  }
  return { fields, changed, total: FIELD_KEYS.length, words: pairs.slice(0, 30) };
}

/* ---------- learned fixes: load + apply ---------- */
let cache: Map<string, string> | null = null;
let loading: Promise<Map<string, string>> | null = null;
const LS_KEY = "scanLearnedWords";

export function loadLearning(supabase: any): Promise<Map<string, string>> {
  if (cache) return Promise.resolve(cache);
  if (loading) return loading;
  loading = (async () => {
    const map = new Map<string, string>();
    try {
      const raw = localStorage.getItem(LS_KEY);
      if (raw) { const j = JSON.parse(raw); if (j?.t > Date.now() - 6 * 3600e3) (j.rows as WordFix[]).forEach((r) => map.set(r.wrong, r.right)); }
    } catch { /* storage unavailable */ }
    if (!map.size) {
      try {
        const { data } = await supabase.rpc("get_scan_learning");
        const rows: WordFix[] = (Array.isArray(data) ? data : []).filter((r: WordFix) => r?.wrong && r?.right && looksLikeSpellingFix(String(r.wrong), String(r.right)));
        rows.forEach((r) => map.set(String(r.wrong).toUpperCase(), String(r.right).toUpperCase()));
        try { localStorage.setItem(LS_KEY, JSON.stringify({ t: Date.now(), rows })); } catch { /* ignore */ }
      } catch { /* table not created yet / offline: scanner works without learning */ }
    }
    cache = map;
    return map;
  })();
  return loading;
}

const fixText = (s: string, map: Map<string, string>) =>
  !s || !map.size ? s : s.replace(/[A-Za-z.]{3,}/g, (w) => map.get(w.toUpperCase()) ?? w);

/** same result, with every learned spelling fix applied (names, colony, village, tehsil, district, boundaries) */
export function applyLearned(r: ScanResult, map: Map<string, string>): ScanResult {
  if (!map.size) return r;
  const fx = (s: string) => fixText(s, map);
  return {
    ...r,
    parties: r.parties.map((p) => ({ ...p, en: fx(p.en), formal: p.formal ? fx(p.formal) : p.formal })),
    buyers: r.buyers.map((b: any) => ({ ...b, en: fx(b.en), formal: b.formal ? fx(b.formal) : b.formal })),
    address: { ...r.address, colony: fx(r.address.colony), village: fx(r.address.village), tehsil: fx(r.address.tehsil), district: fx(r.address.district) },
    boundaries: { east: fx(r.boundaries.east), west: fx(r.boundaries.west), north: fx(r.boundaries.north), south: fx(r.boundaries.south) },
  };
}

export async function saveFeedback(supabase: any, payload: { docType: string; source: "AI" | "OFFLINE"; auto: FieldSnap; final: FieldSnap }) {
  const { data: sess } = await supabase.auth.getSession();
  const uid = sess?.session?.user?.id;
  if (!uid) return;
  const fb = buildFeedback(payload.auto, payload.final);
  await supabase.from("scan_feedback").insert({
    user_id: uid,
    doc_type: payload.docType,
    source: payload.source,
    fields: fb.fields,
    changed_count: fb.changed,
    total_count: fb.total,
    words: fb.words,
    app_version: "v24",
  });
}
