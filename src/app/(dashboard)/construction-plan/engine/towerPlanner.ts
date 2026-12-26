/* =========================================================
   TOWER PLANNER
   - Tower ka STAIR CORE = upar ki floor ki stair ka exact rect (x, y, w, h). Koi "+3'/4' width" nahi.
   - User tower area / dimension zyada de to stair ke bagal me alag "TOWER ROOM" box banta hai.
   - Sab coordinates UPPER FLOOR ke plan-local ft me hain, isliye tower stair ke theek upar aata hai.
========================================================= */

import type { FloorRoom } from './planningTypes';

export interface Rect { x: number; y: number; w: number; h: number }

export const TOWER_MIN_ROOM_SIDE_FT = 3.5;
export const TOWER_MIN_EXTRA_AREA_SQFT = 12;
const MIN_SHARED_EDGE_FT = 2.5;

export type TowerPlacement = 'RIGHT' | 'LEFT' | 'BELOW' | 'ABOVE';

export interface TowerLayoutInput {
  /** Upar ki floor ki stair ka rect (plan-local ft) */
  stair: Rect;
  /** Upar ki floor ka clear size: tower isse bahar nahi ja sakta */
  canvasW: number;
  canvasL: number;
  /** User ka total tower area (sq.ft). Stair core se zyada ho to extra room banega */
  towerArea?: number;
  /** User ke diye extra TOWER ROOM ke dimensions (dono > 0 ho to area se zyada priority) */
  roomWidth?: number;
  roomLength?: number;
  /** Stair ki pehli riser jis face par hai (ground/upper stair ka entryFace). Is taraf TOWER ROOM nahi aayega. */
  entryFace?: 'TOP' | 'BOTTOM' | 'LEFT' | 'RIGHT';
  /** v24: stair ka exit (upar pahunchne wala) face - is taraf mumty lobby (landing) banti hai. Na ho to entryFace ka ulta. */
  exitFace?: 'TOP' | 'BOTTOM' | 'LEFT' | 'RIGHT';
  /** v26: stair ka type. U / C (DOG_LEGGED, 2_QUARTER_*) stair me upar pahunchne ka face = entry face (dono flight ek hi taraf se shuru/khatam), landing door wali side. */
  stairType?: string;
  /** Pehli riser ke samne free landing (ft). Default 3.5 */
  entryClearFt?: number;
  /** v13: user ka diya tower box (W x L). Stair se bada ho to stair ke bottom se peeche (nahi to aage, nahi to dono taraf barabar) badhta hai */
  boxW?: number;
  boxL?: number;
}

export interface TowerLayout {
  stair: Rect;
  room: Rect | null;
  /** v13: box ke baaki hisse (side / end strips) - room ke saath milkar poora box banate hain */
  extraRooms?: Rect[];
  /** v23: box ke patle tukde (< 3.5 ft) - stair core (mumty) ke saath lobby/landing ki tarah jud jaate hain */
  thinRooms?: Rect[];
  /** v25: stair ke bagal ki patti me TOILET / UTILITY (lobby se darwaza) */
  services?: Array<{ r: Rect; kind: 'TOILET' | 'UTILITY' }>;
  /** v24: stair ke exit ke samne landing (lobby) - yahan khade hokar user door tak aata hai */
  lobby?: Rect;
  /** v23: user ka tower box (stair + rooms) - iske bahar ka roof = OPEN TERRACE */
  box?: Rect;
  placement: TowerPlacement | null;
  /** v19: SINGLE = stair + extra ek hi kamra (beech me wall nahi) / SEPARATE = stair core (mumty) alag + adjoining room alag */
  mode?: 'SINGLE' | 'SEPARATE';
  stairArea: number;
  roomArea: number;
  totalArea: number;
  bounds: Rect;
  notes: string[];
}

const r2 = (v: number) => Number(v.toFixed(2));
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Tower ke stair ka area - AUTO (stair rect ka area) */
export function towerStairArea(stair: Pick<Rect, 'w' | 'h'>): number {
  return r2(Math.max(0, stair.w) * Math.max(0, stair.h));
}

const uniqNum = (a: number[]) => a.filter((v, i) => a.findIndex((u) => Math.abs(u - v) < 0.01) === i);

/** v23: canvas ka woh hissa jo rects se khali hai -> kam se kam rectangles (OPEN TERRACE). Row-first aur column-first dono try, kam tukde wala jeeta. */
export function freeRectsOf(W: number, L: number, used: Rect[], minSide = 0.5): Rect[] {
  const xs = uniqNum([0, W, ...used.flatMap((u) => [u.x, u.x + u.w]).map((v) => clamp(v, 0, W))]).sort((a, b) => a - b);
  const ys = uniqNum([0, L, ...used.flatMap((u) => [u.y, u.y + u.h]).map((v) => clamp(v, 0, L))]).sort((a, b) => a - b);
  const occ = (i: number, j: number) => used.some((u) => u.x < xs[i + 1] - 0.005 && u.x + u.w > xs[i] + 0.005 && u.y < ys[j + 1] - 0.005 && u.y + u.h > ys[j] + 0.005);
  const nx = xs.length - 1, ny = ys.length - 1;
  const build = (rowFirst: boolean): Rect[] => {
    const grid: boolean[][] = Array.from({ length: nx }, (_, i) => Array.from({ length: ny }, (_, j) => !occ(i, j)));
    const out: Rect[] = [];
    if (rowFirst) {
      type Span = { i0: number; i1: number; j0: number; j1: number };
      let open: Span[] = [];
      for (let j = 0; j <= ny; j++) {
        const spans: Array<[number, number]> = [];
        if (j < ny) { let i = 0; while (i < nx) { if (grid[i][j]) { let k = i; while (k + 1 < nx && grid[k + 1][j]) k++; spans.push([i, k]); i = k + 1; } else i++; } }
        const next: Span[] = [];
        for (const o of open) {
          const m = spans.findIndex((q) => q[0] === o.i0 && q[1] === o.i1);
          if (m >= 0) { next.push({ ...o, j1: j }); spans.splice(m, 1); }
          else out.push({ x: xs[o.i0], y: ys[o.j0], w: xs[o.i1 + 1] - xs[o.i0], h: ys[o.j1 + 1] - ys[o.j0] });
        }
        for (const q of spans) next.push({ i0: q[0], i1: q[1], j0: j, j1: j });
        open = next;
      }
    } else {
      type Span = { j0: number; j1: number; i0: number; i1: number };
      let open: Span[] = [];
      for (let i = 0; i <= nx; i++) {
        const spans: Array<[number, number]> = [];
        if (i < nx) { let j = 0; while (j < ny) { if (grid[i][j]) { let k = j; while (k + 1 < ny && grid[i][k + 1]) k++; spans.push([j, k]); j = k + 1; } else j++; } }
        const next: Span[] = [];
        for (const o of open) {
          const m = spans.findIndex((q) => q[0] === o.j0 && q[1] === o.j1);
          if (m >= 0) { next.push({ ...o, i1: i }); spans.splice(m, 1); }
          else out.push({ x: xs[o.i0], y: ys[o.j0], w: xs[o.i1 + 1] - xs[o.i0], h: ys[o.j1 + 1] - ys[o.j0] });
        }
        for (const q of spans) next.push({ j0: q[0], j1: q[1], i0: i, i1: i });
        open = next;
      }
    }
    return out.map((q) => ({ x: r2(q.x), y: r2(q.y), w: r2(q.w), h: r2(q.h) })).filter((q) => q.w >= minSide && q.h >= minSide);
  };
  const a = build(true), b = build(false);
  const maxA = (l: Rect[]) => Math.max(0, ...l.map((q) => q.w * q.h));
  return a.length < b.length || (a.length === b.length && maxA(a) >= maxA(b)) ? a : b;
}

const LOBBY_DEPTH_FT = 3.5;
/** v22: user ka box tight ho to arrival lobby 3.0 ft tak patli ho sakti hai (3.0 - 3.5 ft) - tab user ka diya size nahi badhta */
const LOBBY_MIN_FT = 3.0;
const lobbyDepthFor = (bl: number, sh: number) => (bl > 0 ? Math.min(LOBBY_DEPTH_FT, Math.max(LOBBY_MIN_FT, bl - sh)) : LOBBY_DEPTH_FT);
const OPP: Record<string, 'TOP' | 'BOTTOM' | 'LEFT' | 'RIGHT'> = { TOP: 'BOTTOM', BOTTOM: 'TOP', LEFT: 'RIGHT', RIGHT: 'LEFT' };

/** v24: stair ke exit ke samne LOBBY_DEPTH_FT ki landing (stair ki width tak). Canvas me jagah na ho to null. */
function lobbyFor(s: Rect, face: string | undefined, W: number, L: number): Rect | null {
  if (!face) return null;
  const D = LOBBY_DEPTH_FT;
  const r: Rect = face === 'TOP' ? { x: s.x, y: s.y - D, w: s.w, h: D }
    : face === 'BOTTOM' ? { x: s.x, y: s.y + s.h, w: s.w, h: D }
    : face === 'LEFT' ? { x: s.x - D, y: s.y, w: D, h: s.h }
    : { x: s.x + s.w, y: s.y, w: D, h: s.h };
  if (r.x < -0.01 || r.y < -0.01 || r.x + r.w > W + 0.01 || r.y + r.h > L + 0.01) return null;
  return { x: r2(Math.max(0, r.x)), y: r2(Math.max(0, r.y)), w: r2(r.w), h: r2(r.h) };
}
const touchFace = (r: Rect, f: 'TOP' | 'BOTTOM' | 'LEFT' | 'RIGHT', q: Rect, E = 0.05) => {
  const ox = Math.min(r.x + r.w, q.x + q.w) - Math.max(r.x, q.x), oy = Math.min(r.y + r.h, q.y + q.h) - Math.max(r.y, q.y);
  return (f === 'LEFT' && Math.abs(q.x + q.w - r.x) < E && oy > E) || (f === 'RIGHT' && Math.abs(q.x - (r.x + r.w)) < E && oy > E) ||
    (f === 'TOP' && Math.abs(q.y + q.h - r.y) < E && ox > E) || (f === 'BOTTOM' && Math.abs(q.y - (r.y + r.h)) < E && ox > E);
};

/** v23/v24: user box (boxW x boxL) ko stair + lobby (core C) ke around place karo. Core box ke andar kahin bhi ho sakta hai.
 *  Har position + 2 tarah ke split (bands / columns) ka score nikal kar best chuno. thin = < 3.5 ft ya < 12 sq.ft tukda (lobby me jud jata hai). */
function planBoxPieces(C: Rect, mumty: Rect[], W: number, L: number, bw: number, bl: number) {
  const boxW = Math.min(Math.max(bw, C.w), W), boxL = Math.min(Math.max(bl, C.h), L);
  const xr: [number, number] = [Math.max(0, C.x + C.w - boxW), Math.min(C.x, W - boxW)];
  const yr: [number, number] = [Math.max(0, C.y + C.h - boxL), Math.min(C.y, L - boxL)];
  if (xr[0] > xr[1] + 0.01 || yr[0] > yr[1] + 0.01) return null;
  const xs = uniqNum([xr[0], xr[1], (xr[0] + xr[1]) / 2]);
  const ys = uniqNum([yr[0], yr[1], (yr[0] + yr[1]) / 2]);
  const MIN = TOWER_MIN_ROOM_SIDE_FT;
  const faces = ['TOP', 'BOTTOM', 'LEFT', 'RIGHT'] as const;
  let best: { score: number; box: Rect; pieces: Array<{ r: Rect; thin: boolean }> } | null = null;
  for (const x0 of xs) for (const y0 of ys) for (const dec of ['bands', 'cols'] as const) {
    const B: Rect = { x: r2(x0), y: r2(y0), w: r2(boxW), h: r2(boxL) };
    const cx1 = C.x + C.w, cy1 = C.y + C.h, bx1 = B.x + B.w, by1 = B.y + B.h;
    const raw: Rect[] = dec === 'bands'
      ? [{ x: B.x, y: B.y, w: B.w, h: C.y - B.y }, { x: B.x, y: cy1, w: B.w, h: by1 - cy1 }, { x: B.x, y: C.y, w: C.x - B.x, h: C.h }, { x: cx1, y: C.y, w: bx1 - cx1, h: C.h }]
      : [{ x: B.x, y: B.y, w: C.x - B.x, h: B.h }, { x: cx1, y: B.y, w: bx1 - cx1, h: B.h }, { x: C.x, y: B.y, w: C.w, h: C.y - B.y }, { x: C.x, y: cy1, w: C.w, h: by1 - cy1 }];
    const pieces = raw.filter((q) => q.w > 0.2 && q.h > 0.2 && q.w * q.h > 0.5).map((q) => {
      const r = { x: r2(q.x), y: r2(q.y), w: r2(q.w), h: r2(q.h) };
      return { r, thin: !(Math.min(r.w, r.h) >= MIN && r.w * r.h >= TOWER_MIN_EXTRA_AREA_SQFT) };
    });
    const bigs = pieces.filter((q) => !q.thin), thins = pieces.filter((q) => q.thin);
    const terrace = freeRectsOf(W, L, [C, ...pieces.map((q) => q.r)]);
    const edges = (B.x < 0.01 ? 1 : 0) + (B.y < 0.01 ? 1 : 0) + (Math.abs(bx1 - W) < 0.01 ? 1 : 0) + (Math.abs(by1 - L) < 0.01 ? 1 : 0);
    const bigA = bigs.map((q) => q.r.w * q.r.h).sort((a, b) => b - a);
    // mumty (stair + lobby + patle tukde) ka koi darwaza-yogya face jo khuli terrace ki taraf ho
    const mem = [...mumty, ...thins.map((q) => q.r)];
    let doorFace = false;
    for (const m of mem) for (const f of faces) {
      if (m === mumty[0]) continue;                                   // stair ki apni wall par darwaza nahi (lobby / patle tukde par)
      const len = (f === 'TOP' || f === 'BOTTOM') ? m.w : m.h;
      const edge = (f === 'LEFT' && m.x < 0.05) || (f === 'RIGHT' && m.x + m.w > W - 0.05) || (f === 'TOP' && m.y < 0.05) || (f === 'BOTTOM' && m.y + m.h > L - 0.05);
      if (len < 3.6 || edge) continue;
      if ([...bigs.map((q) => q.r), ...mem.filter((x) => x !== m)].some((q) => touchFace(m, f, q))) continue;
      doorFace = true;
    }
    const score = (bigA[0] || 0) + 0.3 * bigA.slice(1).reduce((a, b) => a + b, 0) - 15 * Math.max(0, bigs.length - 1)
      - 0.6 * thins.reduce((a, q) => a + q.r.w * q.r.h, 0) - 3 * thins.length
      + 6 * edges - 4 * terrace.length - 8 * terrace.filter((q) => Math.min(q.w, q.h) < 3).length + (doorFace ? 40 : 0);
    if (!best || score > best.score + 1e-6) best = { score, box: B, pieces };
  }
  return best;
}

type TFace = 'TOP' | 'BOTTOM' | 'LEFT' | 'RIGHT';
interface BandSol { box: Rect; lobby: Rect; room: Rect | null; extra?: Rect[]; strips: Array<{ r: Rect; kind: 'TOILET' | 'UTILITY' }>; thins: Rect[]; score: number; grew: boolean }

/** v25: STAIR BAND planner (exit TOP wale frame me). Box ka ek chhor = [lobby (full width) + stair + bagal ki patti] (band),
 *  baaki poori width ka EK bada ROOM -> koi patli bekar patti nahi. Lobby box ke bahari chhor par = khuli terrace ki taraf darwaza. */
function solveBandTop(s: Rect, W: number, L: number, bw: number, bl: number, svc: boolean): BandSol | null {
  const D = lobbyDepthFor(bl, s.h);
  const boxW = Math.min(Math.max(bw, s.w), W), boxL = Math.max(bl, s.h + D);
  // room ke liye < 3.5 ft bachta ho to wo patti bekar jaati -> lobby ko gehra kar do (box stair ke neeche tak, lobby = box ka upri hissa)
  const freeH = boxL - s.h;
  const deepLobby = freeH - D < TOWER_MIN_ROOM_SIDE_FT;
  const lobbyY = deepLobby ? s.y + s.h - boxL : s.y - D;
  if (lobbyY < -0.01) return null;
  const Hb = deepLobby ? boxL : s.h + D;
  const lobbyD = deepLobby ? freeH : D;
  if (lobbyY + boxL > L + 0.01) return null;
  const xr: [number, number] = [Math.max(0, s.x + s.w - boxW), Math.min(s.x, W - boxW)];
  if (xr[0] > xr[1] + 0.01) return null;
  const MIN = TOWER_MIN_ROOM_SIDE_FT;
  const okR = (r: Rect) => Math.min(r.w, r.h) >= MIN && r.w * r.h >= TOWER_MIN_EXTRA_AREA_SQFT;
  let best: BandSol | null = null;
  for (const x0 of uniqNum([xr[0], xr[1], (xr[0] + xr[1]) / 2])) {
    const B: Rect = { x: r2(x0), y: r2(lobbyY), w: r2(boxW), h: r2(boxL) };
    const lobby: Rect = { x: B.x, y: B.y, w: B.w, h: r2(lobbyD) };
    const strips: Rect[] = [{ x: B.x, y: s.y, w: s.x - B.x, h: s.h }, { x: s.x + s.w, y: s.y, w: B.x + B.w - (s.x + s.w), h: s.h }]
      .filter((q) => q.w > 0.2).map((q) => ({ x: r2(q.x), y: r2(q.y), w: r2(q.w), h: r2(q.h) }));
    const restH = boxL - Hb;
    const roomR: Rect | null = restH > 0.2 ? { x: B.x, y: r2(s.y + s.h), w: B.w, h: r2(restH) } : null;
    const roomOk = !!roomR && okR(roomR);
    const thins: Rect[] = [];
    if (roomR && !roomOk) thins.push(roomR);
    const hostsToilet = !!roomR && roomOk && roomR.w * roomR.h >= 85 && Math.min(roomR.w, roomR.h) >= 8;
    const sv: Array<{ r: Rect; kind: 'TOILET' | 'UTILITY' }> = [];
    let toiletDone = hostsToilet;
    for (const q of [...strips].sort((a, b) => b.w * b.h - a.w * a.h)) {
      if (!svc || !okR(q)) { thins.push(q); continue; }
      const canToilet = !toiletDone && Math.min(q.w, q.h) >= MIN && Math.max(q.w, q.h) >= 5 && q.w * q.h <= 50;
      if (canToilet) toiletDone = true;
      sv.push({ r: q, kind: canToilet ? 'TOILET' : 'UTILITY' });
    }
    const room = roomOk ? roomR : null;
    const used: Rect[] = [s, lobby, ...(room ? [room] : []), ...thins, ...sv.map((q) => q.r)];
    const terrace = freeRectsOf(W, L, used);
    const edges = (B.x < 0.01 ? 1 : 0) + (B.y < 0.01 ? 1 : 0) + (Math.abs(B.x + B.w - W) < 0.01 ? 1 : 0) + (Math.abs(B.y + B.h - L) < 0.01 ? 1 : 0);
    const thinA = thins.reduce((a, q) => a + q.w * q.h, 0);
    const score = (room ? room.w * room.h : 0) + 0.8 * sv.reduce((a, q) => a + q.r.w * q.r.h, 0) - thinA - 3 * thins.length
      + 6 * edges - 4 * terrace.length - 8 * terrace.filter((q) => Math.min(q.w, q.h) < 3).length + (lobbyY > 0.05 ? 40 : 0);
    if (!best || score > best.score + 1e-6) best = { box: B, lobby, room, strips: sv, thins, score, grew: boxW > bw + 0.01 || boxL > bl + 0.01 };
  }
  return best;
}

/** v8: SIDE-BAND layout (arrival TOP frame). Lobby sirf stair ki chaudai jitni (stair ke arrival face ke samne, stair ka raasta khula),
 *  stair + lobby ke dono bagal poori gehraai ke COLUMNS: bada column = ROOM, chhota column = UTILITY (lobby ke paas) + TOILET (sabse last / door se door).
 *  Stair ke neeche bachi patti (tail) full-width ROOM. 1.5 ft tak ki bachi patti toilet / utility me merge. */
function solveBandSide(s: Rect, W: number, L: number, bw: number, bl: number, svc: boolean): BandSol | null {
  const D = lobbyDepthFor(bl, s.h), MIN = TOWER_MIN_ROOM_SIDE_FT;
  const boxW = Math.min(Math.max(bw, s.w), W), boxL = Math.max(bl, s.h + D);
  const lobbyY = s.y - D;
  if (lobbyY < -0.01) return null;
  // box ka upri chhor (B.y): lobby ke upar max 3 ft tak extra (cap) -> wo lobby ko gehra kar deta hai (patli bekar patti nahi)
  const yLo = Math.max(0, s.y + s.h - boxL);
  if (yLo > lobbyY + 0.01 || yLo + boxL > L + 0.01) return null;
  const ys: number[] = [];
  for (let y = lobbyY; y >= yLo - 1e-6; y -= 0.5) ys.push(r2(y));
  ys.push(r2(yLo));
  const xr: [number, number] = [Math.max(0, s.x + s.w - boxW), Math.min(s.x, W - boxW)];
  if (xr[0] > xr[1] + 0.01) return null;
  const okR = (r: Rect) => Math.min(r.w, r.h) >= MIN && r.w * r.h >= TOWER_MIN_EXTRA_AREA_SQFT;
  const xs: number[] = [];
  for (let x = xr[0]; x <= xr[1] + 1e-6; x += 0.5) xs.push(r2(x));
  xs.push(xr[0], xr[1]);
  let best: BandSol | null = null;
  for (const y0 of uniqNum(ys)) for (const x0 of uniqNum(xs)) {
    if (y0 + boxL > L + 0.01) continue;
    const tail = y0 + boxL - (s.y + s.h);
    if (tail < -0.01) continue;
    const cap = lobbyY - y0;
    const B: Rect = { x: r2(x0), y: r2(y0), w: r2(boxW), h: r2(boxL) };
    const deepen = cap <= 3.5;                        // chhota extra -> lobby gehra; bada extra -> lobby ke peeche alag full-width tukda (capR)
    const topY = deepen ? y0 : lobbyY;
    const lobby: Rect = { x: r2(s.x), y: r2(topY), w: r2(s.w), h: r2(s.y - topY) };
    const colH = s.y + s.h - topY;
    const capR: Rect | null = !deepen ? { x: r2(x0), y: r2(y0), w: r2(boxW), h: r2(cap) } : null;
    const cols: Rect[] = [{ x: B.x, y: topY, w: s.x - B.x, h: colH }, { x: s.x + s.w, y: topY, w: B.x + B.w - (s.x + s.w), h: colH }]
      .filter((q) => q.w > 0.2).map((q) => ({ x: r2(q.x), y: r2(q.y), w: r2(q.w), h: r2(q.h) }));
    const tailR: Rect | null = tail > 0.2 ? { x: B.x, y: r2(s.y + s.h), w: B.w, h: r2(tail) } : null;
    // ROOM = sabse bada (tail ya column); baaki -> services / patle
    const cand = [...cols.map((q) => ({ q, col: true })), ...(tailR ? [{ q: tailR, col: false }] : []), ...(capR ? [{ q: capR, col: false }] : [])]
      .filter((c) => Math.min(c.q.w, c.q.h) >= 6 && c.q.w * c.q.h >= 55).sort((a, b) => b.q.w * b.q.h - a.q.w * a.q.h);
    const room: Rect | null = cand.length ? cand[0].q : null;
    const extra: Rect[] = cand.slice(1).map((c) => c.q);                 // dusre bade tukde bhi ROOM
    const others: Rect[] = [...cols, ...(tailR ? [tailR] : []), ...(capR ? [capR] : [])].filter((q) => q !== room && !extra.includes(q));
    const thins: Rect[] = [];
    const sv: Array<{ r: Rect; kind: 'TOILET' | 'UTILITY' }> = [];
    let toiletDone = !!room && room.w * room.h >= 85 && Math.min(room.w, room.h) >= 8;   // bade room me toilet khud carve hota hai
    for (const q of [...others].sort((a, b) => b.w * b.h - a.w * a.h)) {
      if (!svc || !okR(q)) { thins.push(q); continue; }
      const vertical = q.h >= q.w;                     // lambi disha = stair->room ki gehraai (y) ya x
      const long = vertical ? q.h : q.w, shortS = vertical ? q.w : q.h;
      const nearLobby = vertical;                       // column (vertical): lobby upar -> UTILITY upar, TOILET neeche
      if (!toiletDone && shortS >= MIN && long >= 6.5 && q !== tailR && q !== capR) {
        const rem = long - 5;
        const tl = rem >= 3 ? 5 : long;                 // utility ke liye >=3 ft na bache to toilet poora (<=1.5 ft ho to merge)
        const ul = long - tl;
        const mkv = (a: number, b: number) => vertical ? { x: q.x, y: r2(q.y + a), w: q.w, h: r2(b - a) } : { x: r2(q.x + a), y: q.y, w: r2(b - a), h: q.h };
        if (ul >= 3) {
          sv.push({ r: mkv(0, ul), kind: 'UTILITY' });
          sv.push({ r: mkv(ul, long), kind: 'TOILET' });
        } else sv.push({ r: q, kind: 'TOILET' });
        toiletDone = true; void nearLobby;
      } else if (!toiletDone && shortS >= MIN && Math.max(q.w, q.h) >= 5 && q.w * q.h <= 50 && q !== tailR && q !== capR) { sv.push({ r: q, kind: 'TOILET' }); toiletDone = true; }
      else sv.push({ r: q, kind: 'UTILITY' });
    }
    const used: Rect[] = [s, lobby, ...(room ? [room] : []), ...extra, ...thins, ...sv.map((q) => q.r)];
    const terrace = freeRectsOf(W, L, used);
    const edges = (B.x < 0.01 ? 1 : 0) + (B.y < 0.01 ? 1 : 0) + (Math.abs(B.x + B.w - W) < 0.01 ? 1 : 0) + (Math.abs(B.y + B.h - L) < 0.01 ? 1 : 0);
    const thinA = thins.reduce((a, q) => a + q.w * q.h, 0);
    const hasT = toiletDone, hasU = sv.some((q) => q.kind === 'UTILITY');
    const score = (room ? room.w * room.h : 0) + 0.9 * extra.reduce((a, q) => a + q.w * q.h, 0) + 0.8 * sv.reduce((a, q) => a + q.r.w * q.r.h, 0) - 1.5 * thinA - 6 * thins.length
      + 6 * edges - 4 * terrace.length - 30 * terrace.filter((q) => Math.min(q.w, q.h) < 1.6).length - 8 * terrace.filter((q) => Math.min(q.w, q.h) < 3).length
      - (deepen ? 3 * cap : 0) + (svc && hasT ? 25 : 0) + (svc && hasU ? 25 : 0) + (y0 > 0.05 ? 40 : 0) + 10;
    if (!room && !sv.length) continue;
    const rkN = room && room.w * room.h >= 40 ? 1 : 0, rkB = best && best.room && best.room.w * best.room.h >= 40 ? 1 : 0;
    if (!best || rkN > rkB || (rkN === rkB && score > best.score + 1e-6)) best = { box: B, lobby, room, extra, strips: sv, thins, score, grew: boxW > bw + 0.01 || boxL > bl + 0.01 };
  }
  return best;
}

/** Stair ke exit face (aur fallback faces) ke hisab se band layout: frame ko transform karke solveBandTop chalao. */
function planBandLayout(s: Rect, W: number, L: number, bw: number, bl: number, faces: string[], svc: boolean) {
  const T: Record<TFace, { f: (r: Rect) => Rect; Wt: number; Lt: number; bwt: number; blt: number }> = {
    TOP: { f: (r) => r, Wt: W, Lt: L, bwt: bw, blt: bl },
    BOTTOM: { f: (r) => ({ x: r.x, y: L - r.y - r.h, w: r.w, h: r.h }), Wt: W, Lt: L, bwt: bw, blt: bl },
    LEFT: { f: (r) => ({ x: r.y, y: r.x, w: r.h, h: r.w }), Wt: L, Lt: W, bwt: bl, blt: bw },
    RIGHT: { f: (r) => { const t = { x: r.y, y: r.x, w: r.h, h: r.w }; return { x: t.x, y: W - t.y - t.h, w: t.w, h: t.h }; }, Wt: L, Lt: W, bwt: bl, blt: bw },
  };
  const inv = (face: TFace, r: Rect): Rect => {   // transform sab apne ulte hain (involution) - RIGHT ke liye flip phir transpose
    if (face === 'TOP') return r;
    if (face === 'BOTTOM') return { x: r.x, y: L - r.y - r.h, w: r.w, h: r.h };
    if (face === 'LEFT') return { x: r.y, y: r.x, w: r.h, h: r.w };
    const u = { x: r.x, y: W - r.y - r.h, w: r.w, h: r.h };
    return { x: u.y, y: u.x, w: u.h, h: u.w };
  };
  let best: (BandSol & { face: TFace }) | null = null;
  for (const face of faces as TFace[]) {
    const t = T[face]; if (!t) continue;
    const sols = [solveBandTop(t.f(s), t.Wt, t.Lt, t.bwt, t.blt, svc), solveBandSide(t.f(s), t.Wt, t.Lt, t.bwt, t.blt, svc)].filter(Boolean) as BandSol[];
    for (const sol of sols) {
    const back = (r: Rect) => { const o = inv(face, r); return { x: r2(o.x), y: r2(o.y), w: r2(o.w), h: r2(o.h) }; };
    const conv: BandSol & { face: TFace } = {
      face, score: sol.score, grew: sol.grew, box: back(sol.box), lobby: back(sol.lobby), room: sol.room ? back(sol.room) : null, extra: sol.extra ? sol.extra.map(back) : undefined,
      strips: sol.strips.map((q) => ({ r: back(q.r), kind: q.kind })), thins: sol.thins.map(back),
    };
    // user ka diya box na badhe wala (grew=false) pehle; usme se best score
    const rk = (x: BandSol) => (x.room && x.room.w * x.room.h >= 40 ? 1 : 0);   // ROOM (>= 40 sq.ft) wala layout pehle
    if (!best || (best.grew && !conv.grew) || (best.grew === conv.grew && (rk(conv) > rk(best) || (rk(conv) === rk(best) && conv.score > best.score + 1e-6)))) best = conv;
    }
  }
  return best;
}

function planTowerLayoutCore(inp: TowerLayoutInput): TowerLayout {
  const W = Math.max(1, inp.canvasW);
  const L = Math.max(1, inp.canvasL);
  const sw = Math.min(Math.max(0.1, inp.stair.w), W);
  const sh = Math.min(Math.max(0.1, inp.stair.h), L);
  const s: Rect = {
    x: clamp(inp.stair.x, 0, Math.max(0, W - sw)),
    y: clamp(inp.stair.y, 0, Math.max(0, L - sh)),
    w: sw, h: sh,
  };
  const stairArea = towerStairArea(s);
  const notes: string[] = [];

  const explicit = (inp.roomWidth ?? 0) > 0 && (inp.roomLength ?? 0) > 0;
  const areaAsked = (inp.towerArea ?? 0) > 0;
  const extraArea = explicit ? 0 : Math.max(0, (inp.towerArea ?? 0) - stairArea);

  const done = (room: Rect | null, placement: TowerPlacement | null): TowerLayout => {
    const roomArea = room ? towerStairArea(room) : 0;
    const x0 = Math.min(s.x, room ? room.x : s.x);
    const y0 = Math.min(s.y, room ? room.y : s.y);
    const x1 = Math.max(s.x + s.w, room ? room.x + room.w : s.x + s.w);
    const y1 = Math.max(s.y + s.h, room ? room.y + room.h : s.y + s.h);
    return {
      stair: s, room, placement, stairArea, roomArea, totalArea: r2(stairArea + roomArea),
      bounds: { x: r2(x0), y: r2(y0), w: r2(x1 - x0), h: r2(y1 - y0) }, notes,
    };
  };

  // ✅ Pehli riser ke samne landing: TOWER ROOM is rectangle ko kabhi nahi kaat sakta (user ka access block na ho)
  const ED = Math.max(0, inp.entryClearFt ?? 3.5);
  const clear: Rect | null = !inp.entryFace ? null
    : inp.entryFace === 'BOTTOM' ? { x: s.x, y: s.y + s.h, w: s.w, h: ED }
    : inp.entryFace === 'TOP' ? { x: s.x, y: s.y - ED, w: s.w, h: ED }
    : inp.entryFace === 'LEFT' ? { x: s.x - ED, y: s.y, w: ED, h: s.h }
    : { x: s.x + s.w, y: s.y, w: ED, h: s.h };
  const hitsClear = (r: Rect) => !!clear &&
    Math.min(r.x + r.w, clear.x + clear.w) - Math.max(r.x, clear.x) > 0.01 &&
    Math.min(r.y + r.h, clear.y + clear.h) - Math.max(r.y, clear.y) > 0.01;

  // ✅ v13: USER BOX (W x L) - stair se bada ho to stair ke 1 corner (bottom) se grow
  const bw = inp.boxW ?? 0, bl = inp.boxL ?? 0;
  if (!explicit && bw > 0 && bl > 0 && (bw > s.w + 0.5 || bl > s.h + 0.5)) {
    const boxW = Math.min(Math.max(bw, s.w), W), boxL = Math.min(Math.max(bl, s.h), L);
    // v23: box (W x L) ko stair ke around har sambhav position par try karo (stair box ke beech me bhi ho sakti hai):
    //   stair ke upar/neeche ki patti + bagal ki patti -> bada tukda = TOWER ROOM, patle tukde = mumty lobby, baaki roof = OPEN TERRACE
    const uTurn = /DOG_LEGGED|2_QUARTER/.test(String(inp.stairType || ''));
    // U / C stair: dono flight entry face se hi shuru aur khatam -> tower par arrival entry face par; (engine ka exitFace sirf entry ka ulta hota hai)
    const exitF = uTurn && inp.entryFace ? inp.entryFace : (inp.exitFace || (inp.entryFace ? OPP[inp.entryFace] : undefined));
    // v25: pehle STAIR BAND layout (stair + lobby ek chhor par, baaki ek bada ROOM) - nahi ban paya to neeche purana generic split
    {
      const boxA = boxW * boxL;
      const svc = boxA > 100 && boxA - stairArea >= 80;
      const faceOrder = Array.from(new Set([exitF, ...(uTurn ? [] : [inp.entryFace]), ...(exitF === 'LEFT' || exitF === 'RIGHT' ? ['TOP', 'BOTTOM'] : ['LEFT', 'RIGHT']), inp.entryFace, inp.exitFace].filter(Boolean) as string[]));
      // v8: U / C stair me arrival entry face par hi hai -> pehle sirf wahi face (lobby wahin); baaki faces tabhi jab uspar layout na bane
      const bs = (uTurn && exitF ? planBandLayout(s, W, L, boxW, boxL, [exitF], svc) : null) || planBandLayout(s, W, L, boxW, boxL, faceOrder, svc);
      if (bs) {
        const lay = done(bs.room, null);
        if (bs.room) lay.placement = (bs.room.y + bs.room.h <= s.y + 0.01) ? 'ABOVE' : (bs.room.y >= s.y + s.h - 0.01) ? 'BELOW' : (bs.room.x < s.x ? 'LEFT' : 'RIGHT');
        lay.thinRooms = [bs.lobby, ...bs.thins];
        lay.lobby = bs.lobby;
        if (bs.strips.length) lay.services = bs.strips;
        if (bs.extra && bs.extra.length) lay.extraRooms = bs.extra;
        lay.box = bs.box;
        lay.bounds = bs.box;
        lay.roomArea = r2(bs.room ? bs.room.w * bs.room.h : 0);
        lay.totalArea = r2(stairArea + lay.roomArea + (bs.extra || []).reduce((a, q) => a + q.w * q.h, 0) + [bs.lobby, ...bs.thins].reduce((a, q) => a + q.w * q.h, 0) + bs.strips.reduce((a, q) => a + q.r.w * q.r.h, 0));
        if (bw > 0 && bs.box.w > bw + 0.05) notes.push(`Tower width increased from ${r2(bw)} ft to ${r2(bs.box.w)} ft (inner): the stair is ${r2(s.w)} ft wide and the arrival lobby beside it needs at least ${r2(bs.box.w - s.w)} ft.`);
        if (bl > 0 && bs.box.h > bl + 0.05) notes.push(`Tower length increased from ${r2(bl)} ft to ${r2(bs.box.h)} ft (inner) to fit the stair and its lobby.`);
        notes.push(`Tower box ${r2(bs.box.w)} x ${r2(bs.box.h)} ft (${r2(bs.box.w * bs.box.h)} sq.ft): stair ${r2(s.w)} x ${r2(s.h)} + lobby ${bs.lobby.w} x ${bs.lobby.h}` +
          (bs.room ? ` + ROOM ${bs.room.w} x ${bs.room.h} ft` : '') + (bs.strips.length ? ` + ${bs.strips.map((q) => q.kind + ' ' + q.r.w + ' x ' + q.r.h).join(', ')}` : '') + '; baaki roof OPEN TERRACE.');
        return lay;
      }
    }
    // exit face ke samne jagah na ho (canvas ki wall) to entry face, phir bagal ke faces
    const lobbyOrder = Array.from(new Set([exitF, inp.entryFace, ...(exitF === 'LEFT' || exitF === 'RIGHT' ? ['TOP', 'BOTTOM'] : ['LEFT', 'RIGHT'])].filter(Boolean) as string[]));
    let lobby: Rect | null = null;
    // user ke box (boxW x boxL) ke andar fit hone wali lobby ko pehle chuno (user ka diya size na badhe); nahi to koi bhi jo canvas me aaye
    const fitsBox = (lb: Rect) => Math.max(s.x + s.w, lb.x + lb.w) - Math.min(s.x, lb.x) <= boxW + 0.01 && Math.max(s.y + s.h, lb.y + lb.h) - Math.min(s.y, lb.y) <= boxL + 0.01;
    for (const f of lobbyOrder) { const lb = lobbyFor(s, f, W, L); if (lb && fitsBox(lb)) { lobby = lb; break; } }
    if (!lobby) for (const f of lobbyOrder) { lobby = lobbyFor(s, f, W, L); if (lobby) break; }
    const C: Rect = lobby ? { x: Math.min(s.x, lobby.x), y: Math.min(s.y, lobby.y), w: r2(Math.max(s.x + s.w, lobby.x + lobby.w) - Math.min(s.x, lobby.x)), h: r2(Math.max(s.y + s.h, lobby.y + lobby.h) - Math.min(s.y, lobby.y)) } : s;
    const bp = planBoxPieces(C, lobby ? [s, lobby] : [s], W, L, boxW, boxL);
    if (bp) {
      const bigs = bp.pieces.filter((q) => !q.thin).map((q) => q.r).sort((a, b) => b.w * b.h - a.w * a.h);
      const thins = [...(lobby ? [lobby] : []), ...bp.pieces.filter((q) => q.thin).map((q) => q.r)];
      const lay = done(bigs[0] || null, null);
      if (bigs[0]) lay.placement = (bigs[0].y + bigs[0].h <= s.y + 0.01) ? 'ABOVE' : (bigs[0].y >= s.y + s.h - 0.01) ? 'BELOW' : (bigs[0].x < s.x ? 'LEFT' : 'RIGHT');
      if (bigs.length > 1) lay.extraRooms = bigs.slice(1);
      if (thins.length) lay.thinRooms = thins;
      if (lobby) lay.lobby = lobby;
      lay.box = bp.box;
      lay.bounds = bp.box;
      lay.roomArea = r2(bigs.reduce((a, q) => a + q.w * q.h, 0));
      lay.totalArea = r2(stairArea + lay.roomArea + thins.reduce((a, q) => a + q.w * q.h, 0));
      notes.push(`Tower box ${r2(boxW)} x ${r2(boxL)} ft: stair ${r2(s.w)} x ${r2(s.h)} ft` + (bigs[0] ? ` + ROOM ${bigs[0].w} x ${bigs[0].h} ft` : '') + (thins.length ? ` + mumty lobby (${thins.map((q) => q.w + ' x ' + q.h).join(', ')} ft)` : '') + '; baaki roof OPEN TERRACE.');
      return lay;
    }
    notes.push('The tower box did not fit with the stair - only the stair was kept (check the box size / entry landing).');
    return done(null, null);
  }

  if (!explicit && extraArea < TOWER_MIN_EXTRA_AREA_SQFT) {
    if (areaAsked) notes.push(`Tower area (${inp.towerArea} sq.ft) is not larger than the stair core (${stairArea} sq.ft) - the tower has only the stair.`);
    return done(null, null);
  }

  const space: Record<TowerPlacement, number> = {
    RIGHT: W - (s.x + s.w), LEFT: s.x, BELOW: L - (s.y + s.h), ABOVE: s.y,
  };
  const sides = (['RIGHT', 'LEFT'] as TowerPlacement[]).sort((a, b) => space[b] - space[a]);
  const ends = (['BELOW', 'ABOVE'] as TowerPlacement[]).sort((a, b) => space[b] - space[a]);
  const order = [...sides, ...ends];

  const place = (p: TowerPlacement, w: number, h: number): Rect | null => {
    let x: number, y: number;
    if (p === 'RIGHT' || p === 'LEFT') {
      x = p === 'RIGHT' ? s.x + s.w : s.x - w;
      y = s.y;
      if (y + h > L) y = L - h;
      const shared = Math.min(y + h, s.y + s.h) - Math.max(y, s.y);
      if (shared < Math.min(MIN_SHARED_EDGE_FT, s.h)) return null;
    } else {
      y = p === 'BELOW' ? s.y + s.h : s.y - h;
      x = s.x;
      if (x + w > W) x = W - w;
      const shared = Math.min(x + w, s.x + s.w) - Math.max(x, s.x);
      if (shared < Math.min(MIN_SHARED_EDGE_FT, s.w)) return null;
    }
    if (x < -0.01 || y < -0.01 || x + w > W + 0.01 || y + h > L + 0.01) return null;
    const out: Rect = { x: r2(Math.max(0, x)), y: r2(Math.max(0, y)), w: r2(w), h: r2(h) };
    if (hitsClear(out)) return null;   // entry landing block ho rahi hai -> is side/size ko reject
    return out;
  };

  for (const p of order) {
    const isSide = p === 'RIGHT' || p === 'LEFT';
    const sizes: Array<[number, number]> = explicit
      ? [[inp.roomWidth!, inp.roomLength!], [inp.roomLength!, inp.roomWidth!]]
      : isSide
        ? [[Math.max(TOWER_MIN_ROOM_SIDE_FT, extraArea / s.h), s.h]]
        : [[s.w, Math.max(TOWER_MIN_ROOM_SIDE_FT, extraArea / s.w)]];
    for (const [w, h] of sizes) {
      const rect = place(p, w, h);
      if (rect) {
        notes.push(`Tower room stair ke ${p} side me (${rect.w} x ${rect.h} ft).`);
        return done(rect, p);
      }
    }
  }

  notes.push('The tower room did not fit beside the stair within the upper floor footprint (' + ED + ' ft of landing must stay free in front of the first riser) - reduce the area / dimensions.');
  return done(null, null);
}


/** v19 TOWER ROOM RULE
 *   total (stair + room) 70..100 sq.ft  -> pura ek kamra (stair uske andar, beech me wall nahi)
 *   total > 100 aur (total - stair) >= 80 sq.ft -> mumty (stair core) alag + adjoining room alag (jo area diya wo plan)
 *   baaki (chhota extra) -> ek kamra (stair ke saath merge), chhoti patti alag room ki tarah nahi dikhti */
export function planTowerLayout(inp: TowerLayoutInput): TowerLayout {
  const lay = planTowerLayoutCore(inp);
  const stairA = lay.stairArea;
  const explicit = (inp.roomWidth ?? 0) > 0 && (inp.roomLength ?? 0) > 0;
  const boxA = (inp.boxW ?? 0) > 0 && (inp.boxL ?? 0) > 0 ? (inp.boxW as number) * (inp.boxL as number) : 0;
  const total = explicit ? stairA + (inp.roomWidth as number) * (inp.roomLength as number) : (boxA || (inp.towerArea ?? 0) || lay.totalArea);
  const extra = Math.max(0, total - stairA);
  const wantSeparate = total > 100 && extra >= 80;
  if (wantSeparate) {
    // room ka area >= ~80 hona chahiye: box wala ek-rectangle chhota nikla to area-path se (extra area) dobara try
    if ((lay.roomArea || 0) < extra * 0.9 && !explicit && !boxA) {
      const alt = planTowerLayoutCore({ ...inp, boxW: 0, boxL: 0, towerArea: total });
      if (alt.room && alt.roomArea > (lay.roomArea || 0)) { alt.mode = 'SEPARATE'; alt.notes.unshift(`Tower: total ${r2(total)} sq.ft, stair ke baad ${r2(extra)} sq.ft >= 80 -> mumty (stair) alag + adjoining room alag.`); return alt; }
    }
    lay.mode = 'SEPARATE';
    lay.notes.unshift(`Tower: total ${r2(total)} sq.ft, stair ke baad ${r2(extra)} sq.ft >= 80 -> mumty (stair) alag + adjoining room alag.`);
  } else {
    lay.mode = 'SINGLE';
    if (lay.room || (lay.extraRooms && lay.extraRooms.length) || (lay.thinRooms && lay.thinRooms.length)) lay.notes.unshift(`Tower: total ${r2(total)} sq.ft -> one single room with the stair (no wall in between).`);
  }
  return lay;
}

type Face = 'TOP' | 'BOTTOM' | 'LEFT' | 'RIGHT';
const TOWER_DOOR_W = 3;

/** v14: tower ke darwaze - stair ka darwaza open terrace ki taraf (exit/entry landing wali free side), TOWER ROOM ka darwaza uski sabse lambi free (terrace) wall par. */
export function planTowerDoors(layout: TowerLayout, canvasW: number, canvasL: number, entryFace?: string, exitFace?: string) {
  const s = layout.stair, room = layout.room;
  const E = 0.05;
  const overlapX = (a: Rect, b: Rect) => Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const overlapY = (a: Rect, b: Rect) => Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  const touchesRoom = (r: Rect, f: Face) => !!room && (
    (f === 'LEFT' && Math.abs(room.x + room.w - r.x) < E && overlapY(room, r) > E) ||
    (f === 'RIGHT' && Math.abs(room.x - (r.x + r.w)) < E && overlapY(room, r) > E) ||
    (f === 'TOP' && Math.abs(room.y + room.h - r.y) < E && overlapX(room, r) > E) ||
    (f === 'BOTTOM' && Math.abs(room.y - (r.y + r.h)) < E && overlapX(room, r) > E));
  const onEdge = (r: Rect, f: Face) =>
    (f === 'LEFT' && r.x < E) || (f === 'RIGHT' && r.x + r.w > canvasW - E) ||
    (f === 'TOP' && r.y < E) || (f === 'BOTTOM' && r.y + r.h > canvasL - E);
  const faceLen = (r: Rect, f: Face) => (f === 'TOP' || f === 'BOTTOM') ? r.w : r.h;
  const mk = (id: string, r: Rect, f: Face, nearEnd?: Face) => {
    const len = faceLen(r, f);
    let off = (len - TOWER_DOOR_W) / 2;
    // lambi wall (LEFT/RIGHT) par darwaza landing ke end ki taraf
    if ((f === 'LEFT' || f === 'RIGHT') && (nearEnd === 'TOP' || nearEnd === 'BOTTOM')) off = nearEnd === 'TOP' ? 0.4 : len - TOWER_DOOR_W - 0.4;
    if ((f === 'TOP' || f === 'BOTTOM') && (nearEnd === 'LEFT' || nearEnd === 'RIGHT')) off = nearEnd === 'LEFT' ? 0.4 : len - TOWER_DOOR_W - 0.4;
    off = Math.max(0.3, Math.min(Math.max(0.3, len - TOWER_DOOR_W - 0.3), off));
    return { id, wall: f, widthFeet: TOWER_DOOR_W, offsetFeet: r2(off), doorType: 'INTERNAL', renderSymbol: true, swingInside: false, hingeSide: 'END' };
  };
  const faces: Face[] = ['TOP', 'BOTTOM', 'LEFT', 'RIGHT'];
  const freeS = faces.filter((f) => !onEdge(s, f) && !touchesRoom(s, f));
  const pref = [exitFace, entryFace].filter(Boolean) as Face[];
  const sf = pref.find((f) => freeS.includes(f)) || freeS.sort((a, b) => faceLen(s, b) - faceLen(s, a))[0];
  const out: { stair: any | null; room: any | null } = { stair: null, room: null };
  if (sf) out.stair = mk('tower_stair_door', s, sf, (exitFace as Face) && (exitFace === 'TOP' || exitFace === 'BOTTOM') ? (exitFace as Face) : undefined);
  if (room) {
    const freeR = faces.filter((f) => !onEdge(room, f) && !touchesStair(room, s, f, E));
    const rf = freeR.sort((a, b) => faceLen(room, b) - faceLen(room, a))[0];
    if (rf) out.room = mk('tower_room_door', room, rf);
  }
  return out;
}
function touchesStair(r: Rect, s: Rect, f: Face, E: number) {
  const ox = Math.min(r.x + r.w, s.x + s.w) - Math.max(r.x, s.x), oy = Math.min(r.y + r.h, s.y + s.h) - Math.max(r.y, s.y);
  return (f === 'LEFT' && Math.abs(s.x + s.w - r.x) < E && oy > E) || (f === 'RIGHT' && Math.abs(s.x - (r.x + r.w)) < E && oy > E) ||
    (f === 'TOP' && Math.abs(s.y + s.h - r.y) < E && ox > E) || (f === 'BOTTOM' && Math.abs(s.y - (r.y + r.h)) < E && ox > E);
}

/** v20: tower box aur boundary wall ke beech < 3 ft ki patli patti (bekar - na khada ho sakte, na darwaza khul sakta) ko box ke kamron me jod do.
 *  Sirf un taraf jahan stair box ke us kinare par nahi hai (stair ka size kabhi nahi badalta). */
function snapTowerGaps(layout: TowerLayout, W: number, L: number): TowerLayout {
  if (!(W < 1e8 && L < 1e8)) return layout;
  const rs: Rect[] = [];
  const push = (r?: Rect | null) => { if (r) rs.push(r); };
  push(layout.room); (layout.extraRooms || []).forEach(push); (layout.thinRooms || []).forEach(push); (layout.services || []).forEach((q) => push(q.r)); push(layout.lobby);
  const all = [layout.stair, ...rs];
  const bx0 = Math.min(...all.map((r) => r.x)), by0 = Math.min(...all.map((r) => r.y));
  const bx1 = Math.max(...all.map((r) => r.x + r.w)), by1 = Math.max(...all.map((r) => r.y + r.h));
  const T = 0.02, MAXG = 3.0;
  const s = layout.stair;
  const gL = bx0 > T && bx0 < MAXG && Math.abs(s.x - bx0) > T ? bx0 : 0;
  const gR = W - bx1 > T && W - bx1 < MAXG && Math.abs(s.x + s.w - bx1) > T ? W - bx1 : 0;
  const gT = by0 > T && by0 < MAXG && Math.abs(s.y - by0) > T ? by0 : 0;
  const gB = L - by1 > T && L - by1 < MAXG && Math.abs(s.y + s.h - by1) > T ? L - by1 : 0;
  if (!gL && !gR && !gT && !gB) return layout;
  // tower poora roof hi ghere le to bahar koi khula roof bachta hi nahi -> purana layout rehne do (patti hi bahar ka raasta hai)
  const fullW = (bx0 - gL) < T && (bx1 + gR) > W - T, fullL = (by0 - gT) < T && (by1 + gB) > L - T;
  if (fullW && fullL) return layout;
  const memo = new Map<Rect, Rect>();
  const ex = (r: Rect): Rect => {
    if (memo.has(r)) return memo.get(r)!;
    let { x, y, w, h } = r;
    if (gL && Math.abs(r.x - bx0) < T) { x -= gL; w += gL; }
    if (gR && Math.abs(r.x + r.w - bx1) < T) w += gR;
    if (gT && Math.abs(r.y - by0) < T) { y -= gT; h += gT; }
    if (gB && Math.abs(r.y + r.h - by1) < T) h += gB;
    const o = { x: r2(x), y: r2(y), w: r2(w), h: r2(h) };
    memo.set(r, o); return o;
  };
  const out: TowerLayout = { ...layout };
  out.room = layout.room ? ex(layout.room) : layout.room;
  if (layout.extraRooms) out.extraRooms = layout.extraRooms.map(ex);
  if (layout.thinRooms) out.thinRooms = layout.thinRooms.map(ex);
  if (layout.services) out.services = layout.services.map((q) => ({ ...q, r: ex(q.r) }));
  if (layout.lobby) out.lobby = ex(layout.lobby);
  out.notes = [...(layout.notes || []), 'Tower rooms extended to the boundary wall (a gap under 3 ft beside the tower is unusable).'];
  return out;
}

export function buildTowerRooms(layout0: TowerLayout, canvasW?: number, canvasL?: number, entryFace?: string, exitFace?: string, ducts?: Rect[]): FloorRoom[] {
  const W = canvasW ?? 1e9, L = canvasL ?? 1e9;
  const layout = snapTowerGaps(layout0, W, L);
  const { stair, room } = layout;
  const E = 0.05;
  // v18: stair aur wall ke beech bachi patli patti (< 3.5 ft, poori stair-side jitni) me koi khada nahi ho sakta -> use STAIR ROOM me jod do
  //   (stair ka drawing apne original rect me hi rahta hai; room rect bada hota hai; alag 'MUMTY LOBBY' / darwaza nahi banta)
  let stairRoomRect: Rect = { x: stair.x, y: stair.y, w: stair.w, h: stair.h };
  const absorbed = new Set<Rect>();
  for (const t of layout.thinRooms || []) {
    if (layout.lobby && Math.abs(t.x - layout.lobby.x) < 0.02 && Math.abs(t.y - layout.lobby.y) < 0.02 && Math.abs(t.w - layout.lobby.w) < 0.02) continue;
    if (Math.min(t.w, t.h) >= 3.5) continue;
    const sx = stairRoomRect;
    const sameX = Math.abs(t.x - sx.x) < 0.06 && Math.abs(t.w - sx.w) < 0.06;
    const sameY = Math.abs(t.y - sx.y) < 0.06 && Math.abs(t.h - sx.h) < 0.06;
    if (sameX && Math.abs(t.y + t.h - sx.y) < 0.06) { stairRoomRect = { x: sx.x, y: t.y, w: sx.w, h: r2(sx.h + t.h) }; absorbed.add(t); }
    else if (sameX && Math.abs(sx.y + sx.h - t.y) < 0.06) { stairRoomRect = { x: sx.x, y: sx.y, w: sx.w, h: r2(sx.h + t.h) }; absorbed.add(t); }
    else if (sameY && Math.abs(t.x + t.w - sx.x) < 0.06) { stairRoomRect = { x: t.x, y: sx.y, w: r2(sx.w + t.w), h: sx.h }; absorbed.add(t); }
    else if (sameY && Math.abs(sx.x + sx.w - t.x) < 0.06) { stairRoomRect = { x: sx.x, y: sx.y, w: r2(sx.w + t.w), h: sx.h }; absorbed.add(t); }
  }
  const rooms: FloorRoom[] = [{
    id: 'tower_stair', name: 'STAIR TOWER / MUMTY', label: 'STAIR TOWER / MUMTY', roomType: 'stairs', type: 'stairs',
    x: stairRoomRect.x, y: stairRoomRect.y, w: stairRoomRect.w, h: stairRoomRect.h, selected: true, count: 1, areaMode: 'AUTO', areaPerRoom: layout.stairArea,
    ...(absorbed.size ? { stairDrawRect: { x: stair.x, y: stair.y, w: stair.w, h: stair.h } } : {}),
  } as FloorRoom];
  const mk = (id: string, name: string, r: Rect, extra: any = {}) => ({
    id, name, label: name, roomType: 'room', type: 'room', x: r.x, y: r.y, w: r.w, h: r.h,
    selected: true, count: 1, areaMode: 'MANUAL', areaPerRoom: r2(r.w * r.h), ...extra,
  } as FloorRoom);
  if (room) rooms.push(mk('tower_room', 'ROOM', room));
  (layout.extraRooms || []).forEach((ex, i) => rooms.push(mk(`tower_room_${i + 2}`, 'ROOM', ex)));
  (layout.thinRooms || []).forEach((t, i) => {
    if (absorbed.has(t)) return;
    const isLobby = !!layout.lobby && Math.abs(t.x - layout.lobby.x) < 0.02 && Math.abs(t.y - layout.lobby.y) < 0.02 && Math.abs(t.w - layout.lobby.w) < 0.02;
    rooms.push(mk(`tower_lobby_${i + 1}`, isLobby ? 'LOBBY' : 'MUMTY LOBBY', t, isLobby ? { isLobby: true } : { noLabel: true }));
  });

  (layout.services || []).forEach((sv, i) => rooms.push(sv.kind === 'TOILET'
    ? mk(`tower_wc_${i + 1}`, 'TOILET', sv.r, { roomType: 'toilet', type: 'toilet', service: true, serviceCore: true, ventilationRequired: true })
    : mk(`tower_util_${i + 1}`, 'UTILITY / WASH AREA', sv.r, { roomType: 'utility', type: 'utility', service: true })));

  // Groups: SINGLE = sab ek kamra; SEPARATE = stair + lobby = mumty, baaki rooms alag
  const single = layout.mode === 'SINGLE';
  const grpOf = (r: any) => single ? 'G0' : (r.id === 'tower_stair' || /^tower_lobby_/.test(String(r.id))) ? 'G0' : String(r.id);
  if (single && rooms.length > 1) for (const r of rooms) (r as any).mergeGroup = 'TOWER_ONE_ROOM';
  if (!single) for (const r of rooms) if (grpOf(r) === 'G0' && rooms.some((q) => q !== r && grpOf(q) === 'G0')) (r as any).mergeGroup = 'TOWER_MUMTY';

  type Face = 'TOP' | 'BOTTOM' | 'LEFT' | 'RIGHT';
  const ov = (a0: number, a1: number, b0: number, b1: number) => Math.min(a1, b1) - Math.max(a0, b0);
  const faceLen = (r: any, f: Face) => (f === 'TOP' || f === 'BOTTOM') ? r.w : r.h;
  const onEdge = (r: any, f: Face) => (f === 'LEFT' && r.x < E) || (f === 'RIGHT' && r.x + r.w > W - E) || (f === 'TOP' && r.y < E) || (f === 'BOTTOM' && r.y + r.h > L - E);
  const touching = (r: any, f: Face, pred: (q: any) => boolean) => rooms.some((q: any) => q !== r && pred(q) && (
    (f === 'LEFT' && Math.abs(q.x + q.w - r.x) < E && ov(q.y, q.y + q.h, r.y, r.y + r.h) > E) ||
    (f === 'RIGHT' && Math.abs(q.x - (r.x + r.w)) < E && ov(q.y, q.y + q.h, r.y, r.y + r.h) > E) ||
    (f === 'TOP' && Math.abs(q.y + q.h - r.y) < E && ov(q.x, q.x + q.w, r.x, r.x + r.w) > E) ||
    (f === 'BOTTOM' && Math.abs(q.y - (r.y + r.h)) < E && ov(q.x, q.x + q.w, r.x, r.x + r.w) > E)));
  const faces: Face[] = ['TOP', 'BOTTOM', 'LEFT', 'RIGHT'];
  const door = (id: string, r: any, f: Face, nearEnd?: Face) => {
    const len = faceLen(r, f);
    const DW = (r as any).roomType === 'toilet' ? 2.5 : TOWER_DOOR_W;
    let off = (len - DW) / 2;
    if ((f === 'LEFT' || f === 'RIGHT') && (nearEnd === 'TOP' || nearEnd === 'BOTTOM')) off = nearEnd === 'TOP' ? 0.4 : len - TOWER_DOOR_W - 0.4;
    if ((f === 'TOP' || f === 'BOTTOM') && (nearEnd === 'LEFT' || nearEnd === 'RIGHT')) off = nearEnd === 'LEFT' ? 0.4 : len - TOWER_DOOR_W - 0.4;
    off = Math.max(0.3, Math.min(Math.max(0.3, len - DW - 0.3), off));
    return { id, wall: f, widthFeet: DW, offsetFeet: r2(off), doorType: (r as any).roomType === 'toilet' ? 'TOILET' : 'INTERNAL', renderSymbol: true, swingInside: false, hingeSide: 'END' };
  };
  // v8: DOORS = connectivity graph. Har group (mumty = stair+lobby, har ROOM, UTILITY, TOILET) ko tree ke roop me OUTSIDE (khuli terrace) se jodo.
  //   stair ki apni wall par darwaza nahi; TOILET se hokar koi raasta nahi (toilet sirf leaf, darwaza usi ki wall par); services pehle lobby / utility se, terrace se aakhri me.
  const groups = Array.from(new Set(rooms.map(grpOf)));
  const dwOf = (r: any) => (r as any).roomType === 'toilet' ? 2.5 : TOWER_DOOR_W;
  const segOf = (r: any, f: Face, q: any): [number, number] | null => {
    let lo = 0, hi = 0;
    if (f === 'LEFT' && Math.abs(q.x + q.w - r.x) < E) { lo = Math.max(q.y, r.y); hi = Math.min(q.y + q.h, r.y + r.h); }
    else if (f === 'RIGHT' && Math.abs(q.x - (r.x + r.w)) < E) { lo = Math.max(q.y, r.y); hi = Math.min(q.y + q.h, r.y + r.h); }
    else if (f === 'TOP' && Math.abs(q.y + q.h - r.y) < E) { lo = Math.max(q.x, r.x); hi = Math.min(q.x + q.w, r.x + r.w); }
    else if (f === 'BOTTOM' && Math.abs(q.y - (r.y + r.h)) < E) { lo = Math.max(q.x, r.x); hi = Math.min(q.x + q.w, r.x + r.w); }
    else return null;
    return hi - lo > E ? [lo, hi] : null;
  };
  const mkDoor = (id: string, r: any, f: Face, lo: number, hi: number) => {
    const DW = dwOf(r), horiz = f === 'TOP' || f === 'BOTTOM', o0 = horiz ? r.x : r.y;
    const st = Math.min(Math.max((lo + hi) / 2 - DW / 2, lo + 0.15), Math.max(lo + 0.15, hi - DW - 0.15));
    return { id, wall: f, widthFeet: DW, offsetFeet: r2(Math.max(0.3, st - o0)), doorType: (r as any).roomType === 'toilet' ? 'TOILET' : 'INTERNAL', renderSymbol: true, swingInside: false, hingeSide: 'END' };
  };
  const outDepth = (r: any, f: Face) => f === 'TOP' ? r.y : f === 'BOTTOM' ? L - (r.y + r.h) : f === 'LEFT' ? r.x : W - (r.x + r.w);
  type DCand = { r: any; f: Face; ga: string; gb: string; lo: number; hi: number; score: number };
  const dcands: DCand[] = [];
  for (const r of rooms as any[]) for (const f of faces) {
    if (onEdge(r, f)) continue;
    const DW = dwOf(r), horiz = f === 'TOP' || f === 'BOTTOM', o0 = horiz ? r.x : r.y, len = faceLen(r, f);
    const nb = (rooms as any[]).filter((q) => q !== r && segOf(r, f, q));
    const isG0 = grpOf(r) === 'G0';
    if (!nb.length) {
      if (len < DW + (r.isLobby ? 0.3 : 0.6)) continue;
      if (outDepth(r, f) < 1.0) continue;                                         // v20: bahar 1 ft se kam jagah = darwaza boundary wall me khulega -> kabhi nahi
      const sc = Math.min(len, 6) - (outDepth(r, f) < 3.0 ? 50 : 0) + (isG0 ? 25 : /^tower_room/.test(String(r.id)) ? 10 : single ? 10 : -30) + (r.id === 'tower_stair' ? -60 : 0);
      dcands.push({ r, f, ga: grpOf(r), gb: 'OUT', lo: o0, hi: o0 + len, score: sc });
      continue;
    }
    for (const q of nb) {
      if (grpOf(q) === grpOf(r)) continue;
      const sg = segOf(r, f, q)!;
      if (sg[1] - sg[0] < DW + 0.35) continue;
      if (r.id === 'tower_stair' || q.id === 'tower_stair') continue;                 // stair ki wall par darwaza nahi
      if (q.roomType === 'toilet' && r.roomType !== 'toilet') continue;               // toilet ka darwaza usi ki wall par
      let sc = Math.min(sg[1] - sg[0], 6);
      if ((r as any).service && q.isLobby) sc += 20;
      if (r.roomType === 'toilet' && q.roomType === 'utility') sc += 8;
      if (r.isLobby && /^tower_room/.test(String(q.id))) sc += 6;
      dcands.push({ r, f, ga: grpOf(r), gb: grpOf(q), lo: sg[0], hi: sg[1], score: sc });
    }
  }
  const toiletGrp = new Set((rooms as any[]).filter((r) => r.roomType === 'toilet').map((r) => grpOf(r)));
  const conn = new Set<string>(['OUT']);
  const dcount: Record<string, number> = {};
  const allG = new Set(groups);
  for (let guard = 0; guard < 40 && conn.size < allG.size + 1; guard++) {
    let best: DCand | null = null;
    for (const c of dcands) {
      const ia = conn.has(c.ga), ib = conn.has(c.gb);
      if (ia === ib) continue;
      const via = ia ? c.ga : c.gb;                                                 // jis taraf se raasta aa raha hai
      if (via !== 'OUT' && toiletGrp.has(via)) continue;                            // toilet se hokar raasta nahi
      if (!best || c.score > best.score) best = c;
    }
    if (!best) {
      // fallback: kuch kamra baaki hai -> stair ki wall bhi chalegi (jaise sirf stair wala tower)
      for (const g of groups) {
        if (conn.has(g)) continue;
        for (const r of rooms as any[]) if (grpOf(r) === g) for (const f of faces) {
          const len = faceLen(r, f), DW = dwOf(r);
          if (onEdge(r, f) || len < DW + 0.6 || outDepth(r, f) < 1.0 || (rooms as any[]).some((q) => q !== r && segOf(r, f, q))) continue;
          const o0 = (f === 'TOP' || f === 'BOTTOM') ? r.x : r.y;
          if (!best || len > best.score) best = { r, f, ga: g, gb: 'OUT', lo: o0, hi: o0 + len, score: len };
        }
        if (best) break;
      }
      if (!best) break;
    }
    const n = (dcount[best.r.id] = (dcount[best.r.id] || 0) + 1);
    const id = single ? 'tower_room_door' : best.r.isLobby ? (n === 1 ? 'tower_stair_door' : `tower_stair_door_${n}`) : `${best.r.id}_door${n > 1 ? '_' + n : ''}`;
    (best.r.doors = best.r.doors || []).push(mkDoor(id, best.r, best.f, best.lo, best.hi));
    conn.add(best.ga); conn.add(best.gb);
  }

  // v18: tower poori width/length ghere (bagal ki dono wall boundary se lagi) to roof 2 hisso me bat jaata hai -> har hisse (terrace) se
  //   tower me jaane ke liye darwaza chahiye. Lobby (ya mumty group) ki us face par bhi darwaza; boundary (onEdge) wali wall par kabhi nahi.
  {
    const bx0 = Math.min(...(rooms as any[]).map((r) => r.x)), by0 = Math.min(...(rooms as any[]).map((r) => r.y));
    const bx1 = Math.max(...(rooms as any[]).map((r) => r.x + r.w)), by1 = Math.max(...(rooms as any[]).map((r) => r.y + r.h));
    const spanX = bx0 < E && bx1 > W - E, spanY = by0 < E && by1 > L - E;
    const need: Face[] = [...(spanX ? ['TOP', 'BOTTOM'] : []), ...(spanY ? ['LEFT', 'RIGHT'] : [])] as Face[];
    const onBox = (r: any, f: Face) => (f === 'TOP' && Math.abs(r.y - by0) < E) || (f === 'BOTTOM' && Math.abs(r.y + r.h - by1) < E) || (f === 'LEFT' && Math.abs(r.x - bx0) < E) || (f === 'RIGHT' && Math.abs(r.x + r.w - bx1) < E);
    for (const f of need) {
      if ((rooms as any[]).some((r) => onBox(r, f) && (r.doors || []).some((d: any) => d.wall === f))) continue;
      const cands = (rooms as any[]).filter((r) => onBox(r, f) && !onEdge(r, f) && r.id !== 'tower_stair' && !(rooms as any[]).some((q) => q !== r && segOf(r, f, q)) && outDepth(r, f) >= 1.0 && faceLen(r, f) >= dwOf(r) + (r.isLobby ? 0.3 : 0.6))
        .sort((a, b) => (Number(!!b.isLobby) - Number(!!a.isLobby)) || (faceLen(b, f) - faceLen(a, f)));
      const r = cands[0]; if (!r) continue;
      const o0 = (f === 'TOP' || f === 'BOTTOM') ? r.x : r.y;
      const n = (r.doors || []).length + 1;
      (r.doors = r.doors || []).push(mkDoor(single ? 'tower_room_door_' + (n + 1) : r.isLobby ? `tower_stair_door_${n + 1}` : `${r.id}_door_${n + 1}`, r, f, o0, o0 + faceLen(r, f)));
    }
  }

  // v25: service TOILET ki window: wo wall jo kisi kamre se nahi lagi (bahar / terrace ki taraf)
  for (const r of rooms as any[]) if (r.id && /^tower_wc_/.test(String(r.id))) {
    const fr = faces.filter((f) => !touching(r, f, () => true) && faceLen(r, f) >= 2.4).sort((a, b) => faceLen(r, b) - faceLen(r, a))[0];
    if (fr) r.windows = [{ id: `${r.id}_win`, wall: fr, offsetFeet: r2(Math.max(0.3, (faceLen(r, fr) - 2) / 2)), lengthFeet: 2, windowType: 'VENTILATOR' }];
  }

  // v24: bade ROOM me jagah ho to ek TOILET (sub-room, corner me, bahar ki wall par taaki window mile)
  const bigRoom: any = rooms.filter((r: any) => /^tower_room/.test(String(r.id))).sort((a: any, b: any) => b.w * b.h - a.w * a.h)[0];
  if (bigRoom && bigRoom.w * bigRoom.h >= 85 && Math.min(bigRoom.w, bigRoom.h) >= 8 && !rooms.some((r: any) => /^tower_wc_/.test(String(r.id || '')))) {
    const drs: any[] = bigRoom.doors || [];
    const sizes: Array<[number, number]> = [[4.5, 6.5], [6.5, 4.5], [4, 6], [6, 4], [3.5, 5], [5, 3.5]];   // v8: duct ke upar na aaye to chhoti size bhi try
    const dOv = (t: Rect) => (ducts || []).some((d) => Math.min(t.x + t.w, d.x + d.w) - Math.max(t.x, d.x) > 0.05 && Math.min(t.y + t.h, d.y + d.h) - Math.max(t.y, d.y) > 0.05);
    // v8: toilet ke darwaze ke samne (3 x 3 ft) khuli jagah chahiye - room ke andar, duct / deewar se bachi hui. Nahi to doosra corner / size / darwaza-wall.
    const doorClear = (t: Rect, f: Face): boolean => {
      const CD = 3.0, LW = 3.0;
      const horizWall = f === 'TOP' || f === 'BOTTOM';
      const mid = horizWall ? t.x + t.w / 2 : t.y + t.h / 2;
      const c: Rect = f === 'RIGHT' ? { x: t.x + t.w, y: mid - LW / 2, w: CD, h: LW }
        : f === 'LEFT' ? { x: t.x - CD, y: mid - LW / 2, w: CD, h: LW }
        : f === 'BOTTOM' ? { x: mid - LW / 2, y: t.y + t.h, w: LW, h: CD }
        : { x: mid - LW / 2, y: t.y - CD, w: LW, h: CD };
      if (c.x < bigRoom.x - 0.05 || c.y < bigRoom.y - 0.05 || c.x + c.w > bigRoom.x + bigRoom.w + 0.05 || c.y + c.h > bigRoom.y + bigRoom.h + 0.05) return false;
      if (dOv(c)) return false;
      return true;
    };
    let pick: { t: Rect; cx: 'L' | 'R'; cy: 'T' | 'B'; score: number; dFace: Face } | null = null;
    for (const [tw, th] of sizes) for (const cx of ['L', 'R'] as const) for (const cy of ['T', 'B'] as const) {
      const t: Rect = { x: r2(cx === 'L' ? bigRoom.x : bigRoom.x + bigRoom.w - tw), y: r2(cy === 'T' ? bigRoom.y : bigRoom.y + bigRoom.h - th), w: tw, h: th };
      if (t.w > bigRoom.w - 3.5 && t.h > bigRoom.h - 3.5) continue;            // room ka bacha hissa bahut chhota na ho
      if (dOv(t)) continue;                                                   // neeche ka DUCT tower par chhupna nahi chahiye
      let blocked = false;
      for (const dr of drs) {                                                 // room ke darwazon ka raasta na rukey
        const d0 = bigRoom[dr.wall === 'TOP' || dr.wall === 'BOTTOM' ? 'x' : 'y'] + dr.offsetFeet - 0.8, d1 = d0 + dr.widthFeet + 1.6;
        const faceY = dr.wall === 'TOP' ? bigRoom.y : dr.wall === 'BOTTOM' ? bigRoom.y + bigRoom.h : null;
        const faceX = dr.wall === 'LEFT' ? bigRoom.x : dr.wall === 'RIGHT' ? bigRoom.x + bigRoom.w : null;
        if (faceY !== null && (Math.abs(t.y - faceY) < 0.1 || Math.abs(t.y + t.h - faceY) < 0.1) && ov(t.x, t.x + t.w, d0, d1) > 0) blocked = true;
        if (faceX !== null && (Math.abs(t.x - faceX) < 0.1 || Math.abs(t.x + t.w - faceX) < 0.1) && ov(t.y, t.y + t.h, d0, d1) > 0) blocked = true;
      }
      if (blocked) continue;
      const extFaces = (['LEFT', 'RIGHT', 'TOP', 'BOTTOM'] as Face[]).filter((f) =>
        (f === 'LEFT' && cx === 'L' && onEdge(bigRoom, 'LEFT')) || (f === 'RIGHT' && cx === 'R' && onEdge(bigRoom, 'RIGHT')) ||
        (f === 'TOP' && cy === 'T' && onEdge(bigRoom, 'TOP')) || (f === 'BOTTOM' && cy === 'B' && onEdge(bigRoom, 'BOTTOM')));
      if (!extFaces.length) continue;                                          // bahar ki wall nahi -> ventilation nahi
      const vF: Face = cx === 'L' ? 'RIGHT' : 'LEFT', hF: Face = cy === 'T' ? 'BOTTOM' : 'TOP';
      const opts: Face[] = t.h >= t.w ? [vF, hF] : [hF, vF];
      const dOk = opts.find((f) => doorClear(t, f));
      if (!dOk) continue;                                                     // darwaze ke samne jagah nahi -> is jagah toilet nahi
      const score = extFaces.length * 5 + (tw === 4.5 ? 1 : 0) + (dOk === opts[0] ? 0.5 : 0);
      if (!pick || score > pick.score) pick = { t, cx, cy, score, dFace: dOk };
    }
    if (pick) {
      const { cx, cy } = pick;
      const t: Rect = { ...pick.t };
      // v8: toilet aur ROOM ki wall (stair / lobby ki wall) ke beech <= 2 ft ka bekar gap bache to wo toilet me hi mila do
      const gv = bigRoom.h - t.h, gh = bigRoom.w - t.w;
      if (gv > 0.05 && gv <= 2.0 && !(gh > 0.05 && gh <= 2.0)) { const t2 = { ...t, h: r2(bigRoom.h), y: r2(bigRoom.y) }; if (!dOv(t2) && doorClear(t2, pick.dFace)) { t.h = t2.h; t.y = t2.y; } }
      else if (gh > 0.05 && gh <= 2.0 && !(gv > 0.05 && gv <= 2.0)) { const t2 = { ...t, w: r2(bigRoom.w), x: r2(bigRoom.x) }; if (!dOv(t2) && doorClear(t2, pick.dFace)) { t.w = t2.w; t.x = t2.x; } }
      // toilet ka darwaza room ki taraf: lambi andar wali wall par
      const vertFace: Face = cx === 'L' ? 'RIGHT' : 'LEFT', horFace: Face = cy === 'T' ? 'BOTTOM' : 'TOP';
      const dFace: Face = pick.dFace;
      const dLen = (dFace === 'LEFT' || dFace === 'RIGHT') ? t.h : t.w;
      const exWall = (['LEFT', 'RIGHT', 'TOP', 'BOTTOM'] as Face[]).find((f) => f !== dFace && f !== (dFace === vertFace ? horFace : vertFace) && onEdge(bigRoom, f) &&
        ((f === 'LEFT' && cx === 'L') || (f === 'RIGHT' && cx === 'R') || (f === 'TOP' && cy === 'T') || (f === 'BOTTOM' && cy === 'B'))) as Face | undefined
        || (['LEFT', 'RIGHT', 'TOP', 'BOTTOM'] as Face[]).find((f) => onEdge(bigRoom, f) && ((f === 'LEFT' && cx === 'L') || (f === 'RIGHT' && cx === 'R') || (f === 'TOP' && cy === 'T') || (f === 'BOTTOM' && cy === 'B')))!;
      const wLen = (exWall === 'LEFT' || exWall === 'RIGHT') ? t.h : t.w;
      rooms.push({
        id: 'tower_toilet', name: 'TOILET', label: 'TOILET', roomType: 'toilet', type: 'toilet',
        x: t.x, y: t.y, w: t.w, h: t.h, selected: true, count: 1, areaMode: 'MANUAL', areaPerRoom: r2(t.w * t.h),
        attachedTo: bigRoom.id, subZoneOf: bigRoom.id, isSubRoom: true, serviceCore: true, ventilationRequired: true,
        doors: [{ id: 'tower_toilet_door', wall: dFace, widthFeet: 2.5, offsetFeet: r2(Math.max(0.3, (dLen - 2.5) / 2)), doorType: 'TOILET', renderSymbol: true, swingInside: true }],
        windows: [{ id: 'tower_toilet_win', wall: exWall, offsetFeet: r2(Math.max(0.3, (wLen - 2) / 2)), lengthFeet: 2, windowType: 'VENTILATOR' }],
      } as any);
    }
  }

  // v8: neeche ki floor ka DUCT (wet stack) tower par bhi dikhao. Khali jagah par = DUCT room; kisi ROOM ke andar poora aaye to uska sub-zone; adhura kate to chhod do
  (ducts || []).forEach((d, i) => {
    const ovA = (a: any, b: any) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
    if (!(d.w > 0.3 && d.h > 0.3) || (canvasW && (d.x < -0.05 || d.x + d.w > canvasW + 0.05)) || (canvasL && (d.y < -0.05 || d.y + d.h > canvasL + 0.05))) return;
    const hits = (rooms as any[]).filter((r) => !r.isSubRoom && ovA(r, d) > 0.05);
    const dd = { id: `tower_duct_${i + 1}`, name: 'DUCT', label: 'DUCT', roomType: 'duct', type: 'duct', x: r2(d.x), y: r2(d.y), w: r2(d.w), h: r2(d.h),
      selected: true, count: 1, areaMode: 'MANUAL', areaPerRoom: r2(d.w * d.h), ductContinuesFromGround: true } as any;
    if (!hits.length) { rooms.push(dd); return; }
    // duct kisi room / service ko (poora ya adhura) kaat-ta hai -> jo hissa room ke andar = us room ka DUCT sub-zone, jo bahar = khula DUCT. Duct kabhi chhupta nahi.
    const parts: Rect[] = [];
    for (const h of hits) {
      const x0 = Math.max(h.x, d.x), y0 = Math.max(h.y, d.y), x1 = Math.min(h.x + h.w, d.x + d.w), y1 = Math.min(h.y + h.h, d.y + d.h);
      if (x1 - x0 > 0.2 && y1 - y0 > 0.2) {
        const pr = { x: r2(x0), y: r2(y0), w: r2(x1 - x0), h: r2(y1 - y0) };
        parts.push(pr);
        rooms.push({ ...dd, id: `tower_duct_${i + 1}_in_${h.id}`, x: pr.x, y: pr.y, w: pr.w, h: pr.h, areaPerRoom: r2(pr.w * pr.h), attachedTo: h.id, subZoneOf: h.id, isSubRoom: true });
      }
    }
    freeRectsOf(d.w, d.h, parts.map((q) => ({ x: q.x - d.x, y: q.y - d.y, w: q.w, h: q.h })), 0.2).forEach((q, k) => {
      rooms.push({ ...dd, id: `tower_duct_${i + 1}_out_${k + 1}`, x: r2(d.x + q.x), y: r2(d.y + q.y), w: r2(q.w), h: r2(q.h), areaPerRoom: r2(q.w * q.h) });
    });
  });

  // OPEN TERRACE: roof ka jo hissa stair/rooms se khali hai
  if (canvasW && canvasL) {
    const used = rooms.filter((r: any) => !r.isSubRoom).map((r: any) => ({ x: r.x, y: r.y, w: r.w, h: r.h }));
    freeRectsOf(canvasW, canvasL, used, 0.05).forEach((t, i) => rooms.push({   // v15: patli (duct se bachi) patti bhi terrace - warna beech me gap + double wall aati thi
      id: `tower_terrace_${i + 1}`, name: 'OPEN TERRACE', label: 'OPEN TERRACE', roomType: 'room', type: 'room',
      x: t.x, y: t.y, w: t.w, h: t.h, selected: true, count: 1, areaMode: 'MANUAL', areaPerRoom: r2(t.w * t.h), isOpen: true,
      ...(Math.min(t.w, t.h) < 2.5 ? { noLabel: true } : {}),   // patli patti par label nahi
    } as any));
  }
  return rooms;
}
