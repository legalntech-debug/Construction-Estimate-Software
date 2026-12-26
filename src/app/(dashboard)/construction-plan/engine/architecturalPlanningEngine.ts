import { resolveDoorConflicts } from './doorResolver';
import { createPlotGeometry } from './plotEngine';
import { calculateBuildableGeometry, calculateBuildableFootprint } from './geometryEngine';
import { calculateSetbacks } from './setbackRules';
import { generateFloorOpenings, findSharedBoundary } from './openingPlanner';
import { calculateElevationProfile } from './elevationEngine';
import {
  buildSectionContext,
  buildSectionModel,
  DEFAULT_SECTION_CUTS,
  type SectionModel,
} from './sectionEngine';
import { generateWallsFromRooms, generateStructuralColumns } from './cad/cadGeometry';
import { planWingRooms, findWings } from './lWingPlanner';
import { makeRoom } from './roomPlanner';
import { buildPlotShapeFit, extendRoomsToPolygon, scanInterval, PlotShapeFit, completeQuadSides, quadFromDims, polygonArea, rectForArea, makeRectFit, lShapeFromDims, makeLFloorFit } from './plotShapeFit';
import { PlotDimensions, PlotShape, FloorRoom, PlanningMode, ParkingMode, VastuAssessment, VastuDirection } from './planningTypes';
import { toFiniteNumber, cleanFloorName } from './planningInput';
import { getRoadOrientation } from './roadOrientation';
import { validateConstructionPlan } from './validationEngine';
import { assessVastuForRoom } from './vastuRules';
import {
  generateArchitecturalFloorPlan,
  roomProgramForFloor,
  extractStairPositionFromResult,
  extractGroundWetStack,
  setGroundWetStack,
  resetGroundParts,
  type GroundWetStack,
  getInheritedGroundStairSpec,
} from './roomPlanner';
import { adaptStairToFloorHeight, getStairDrawingHints, solveStairDrawPlan } from './stairPlanner';
import { planTowerLayout, buildTowerRooms } from './towerPlanner';
import { scorePlan } from './planningScore';

// ✅ Import from layoutFormulas.ts (single source of truth)
import {
  n,
  clean,
  canonical,
  getExternalWallThicknessFt,
} from './layoutFormulas';

// ✅ Backward compat: `num` is now just an alias for `n`
const num = n;

export interface DynamicFloorRequest {
  floorName: string;
  width: number;
  length: number;
  bhk?: string;
  selectedRooms?: any;
  planningMode?: PlanningMode | string;
  planningSettings?: Record<string, any>;
  roadSide?: string;
  hasParking?: boolean;
  planningArea?: number;
  parkingMode?: ParkingMode;
  groundFloorProgram?: string[];
  groundStairPosition?: { x: number; y: number; w?: number; h?: number; spec?: any; corner?: string; entryFace?: string; exitFace?: string; flightDirection?: string; staircaseType?: string };
  groundStairRelativeOffset?: { dx: number; dy: number };
  /** Ground par final hui stair ka spec — upar ki floors aur tower isi ko reuse karte hain (same riser/tread count) */
  groundStairSpec?: any;
  /** v13: ground ka duct/attached-toilet stack (upper floors same x,y par) */
  groundWetStack?: GroundWetStack | null;
  /** v13: floor ka W/L user ne khud diya (tower box ke liye) */
  userDims?: boolean;
  /** v20: bedroom wali upper floor selected hai? (false => stair sirf ground ke angle se) */
  hasUpperFloor?: boolean;
  /** v24: is floor ke upar koi floor / tower hai? false => stair is floor par nahi aati (top floor), user ka diya size hi rahta hai */
  stairContinues?: boolean;
  /** v30: L-shape - wing ke door wali core-wall (stair wahan nahi) */
  avoidStairWalls?: Array<{ wall: 'LEFT' | 'RIGHT' | 'TOP' | 'BOTTOM'; a: number; b: number }>;
  /** v8: neeche ki floor ke DUCT rects - tower par bhi dikhte hain */
  towerDucts?: Array<{ x: number; y: number; w: number; h: number }>;
  /** v30: stair variant force (conflict-ladder) */
  stairOverride?: any;
  towerBox?: { w: number; l: number } | null;
}

export interface GeneratedFloorPlan {
  floorName: string;
  width: number;
  length: number;
  clearWidth: number;
  clearLength: number;
  area: number;
  outerArea: number;
  buildableArea: number;
  originX: number;
  originY: number;
  rooms: FloorRoom[];
  requestedProgram?: string[];
  walls: any[];
  columns: any[];
  openings: any[];
  dimensions: any[];
  staircase: any | null;
  warnings: string[];
  errors: string[];
  connectivity: { connected: boolean; unreachableRooms: string[] };
  vastuScore: number;
  vastuAssessments: VastuAssessment[];
  planningScore: ReturnType<typeof scorePlan>;
  furnitureChecks: any[];
  orientation: ReturnType<typeof getRoadOrientation>;
}

export interface GeneratedConstructionPlan {
  plotGeometry: any;
  setbackRules: any;
  buildableGeometry: any;
  plotArea: number;
  selectedFloors: string[];
  floors: Record<string, GeneratedFloorPlan>;
  floorData: Record<string, any>;
  floorRooms: Record<string, FloorRoom[]>;
  elevation: any[];
  section: SectionModel[];
  orientation: ReturnType<typeof getRoadOrientation>;
  generatedAt: string;
}

// ============================================================================
// LOCAL HELPERS
// ============================================================================

function typeOf(r: any): string {
  const s = `${r.type || ''} ${r.name || ''}`.toLowerCase();
  if (s.includes('parking')) return 'parking';
  if (s.includes('stair')) return 'stairs';
  if (s.includes('duct')) return 'duct';
  if (s.includes('kitchen')) return 'kitchen';
  if (s.includes('bath') || s.includes('toilet')) return 'bathroom';
  if (s.includes('living') || s.includes('hall') || s.includes('drawing')) return 'hall';
  if (s.includes('dining')) return 'dining';
  if (s.includes('master')) return 'master-bedroom';
  if (s.includes('bedroom') || s.includes('bed')) return 'bedroom';
  if (s.includes('passage')) return 'passage';
  if (s.includes('balcony')) return 'balcony';
  return 'room';
}

function touches(a: any, b: any): boolean {
  const ax=num(a.x), ay=num(a.y), aw=num(a.w), ah=num(a.h), bx=num(b.x), by=num(b.y), bw=num(b.w), bh=num(b.h);
  const xo=Math.min(ax+aw,bx+bw)-Math.max(ax,bx), yo=Math.min(ay+ah,by+bh)-Math.max(ay,by);
  return ((Math.abs(ay+ah-by)<.08 || Math.abs(by+bh-ay)<.08) && xo>.5) || ((Math.abs(ax+aw-bx)<.08 || Math.abs(bx+bw-ax)<.08) && yo>.5);
}

// ============================================================================
// normalizeSelectedRooms — preserve RAW key (not canonical)
// ============================================================================
function normalizeSelectedRooms(selectedRooms: any): any {
  if (!selectedRooms) return undefined;
  if (Array.isArray(selectedRooms)) return selectedRooms;
  if (typeof selectedRooms === 'object') {
    return Object.entries(selectedRooms).filter(([_, v]: any) => {
      if (v && typeof v === 'object') return v.selected !== false;
      return Boolean(v);
    }).map(([k, v]: any) => ({
        key: k,
        canonicalKey: canonical(k),
        count: v && typeof v === 'object' ? (v.count ?? 1) : 1,
        areaPerRoom: v?.areaMode === 'MANUAL' ? Number(v?.areaPerRoom) : undefined,
        width: v?.width ? Number(v.width) : (v?.w ? Number(v.w) : undefined),
        length: v?.length ? Number(v.length) : (v?.h ? Number(v.h) : undefined),
        position: v?.position,
        inheritedX: v?.inheritedX,
        inheritedY: v?.inheritedY,
        inheritedFrom: v?.inheritedFrom,
    }));
  }
  return undefined;
}

// ============================================================================
// ✅ generateTowerPlan
//  - Tower ka stair core = upar ki floor ki stair ka EXACT rect (same x, y, w, h) -> stair ke theek upar
//  - Canvas = upar ki floor ka clear size (tower ke apne chhote W/H se clamp nahi hota)
//  - User tower area / dimension zyada de to stair ke bagal me alag TOWER ROOM box (towerPlanner.ts)
// ============================================================================
function generateTowerPlan(
  canvasW: number,
  canvasL: number,
  floorName: string,
  floorToFloorHeight = 10,
  groundStairPosition?: { x: number; y: number; w?: number; h?: number; spec?: any; corner?: string; entryFace?: string; exitFace?: string; flightDirection?: string; staircaseType?: string },
  groundStairSpec?: any,
  towerOpts?: { towerArea?: number; roomWidth?: number; roomLength?: number; boxW?: number; boxL?: number; entryFace?: any; ducts?: Array<{ x: number; y: number; w: number; h: number }> },
) {
  const W = Math.max(1, canvasW), H = Math.max(1, canvasL);

  const stairW0 = groundStairPosition?.w && groundStairPosition.w > 0
    ? Number(groundStairPosition.w)
    : Math.min(6, Math.max(5, W * 0.55));
  const stairH0 = groundStairPosition?.h && groundStairPosition.h > 0
    ? Number(groundStairPosition.h)
    : Math.min(Math.max(8.5, H * 0.75), 12);
  const hasPos = !!groundStairPosition && Number.isFinite(groundStairPosition.x) && Number.isFinite(groundStairPosition.y);

  const layout = planTowerLayout({
    stair: {
      x: hasPos ? Number(groundStairPosition!.x) : Math.max(0, W - stairW0),
      y: hasPos ? Number(groundStairPosition!.y) : 0,
      w: stairW0, h: stairH0,
    },
    canvasW: W, canvasL: H,
    towerArea: towerOpts?.towerArea,
    roomWidth: towerOpts?.roomWidth,
    roomLength: towerOpts?.roomLength,
    boxW: towerOpts?.boxW,
    boxL: towerOpts?.boxL,
    entryFace: (towerOpts?.entryFace || groundStairPosition?.entryFace) as any,
    exitFace: groundStairPosition?.exitFace as any,
    stairType: String((groundStairSpec ?? groundStairPosition?.spec)?.staircaseType || groundStairPosition?.staircaseType || ''),
  });
  const rooms: FloorRoom[] = buildTowerRooms(layout, W, H, (towerOpts?.entryFace || groundStairPosition?.entryFace) as any, groundStairPosition?.exitFace, towerOpts?.ducts);
  const { stair: st } = layout;

  // ✅ Tower stair = ground wali stair ka SAME spec (type, flight width, tread, riser COUNT).
  const inheritedSpec = groundStairSpec ?? groundStairPosition?.spec ?? getInheritedGroundStairSpec(W, floorToFloorHeight);
  const stair = inheritedSpec
    ? adaptStairToFloorHeight(inheritedSpec, floorToFloorHeight)
    : generateArchitecturalFloorPlan({
        floorName,
        width: st.w,
        length: st.h,
        bhk: '1 RK',
        selectedRooms: ['STAIRCASE'],
        planningMode: 'AUTO',
        roadSide: '1 SIDE ROAD (SOUTH)',
        hasParking: false,
        floorToFloorHeightFeet: floorToFloorHeight,
      }).staircase;
  if (!inheritedSpec && typeof console !== 'undefined') {
    
  }

  // Renderer ke liye: spec room par DIRECT (renderer rm.staircaseSpec padhta hai) + stairMeta
  const towerStairRoom: any = rooms.find((r: any) => r.id === 'tower_stair');
  if (towerStairRoom) {
    towerStairRoom.staircaseSpec = stair;
    towerStairRoom.staircaseType = (stair as any).staircaseType;
    towerStairRoom.stairMeta = {
      staircaseType: (stair as any).staircaseType,
      staircaseSpec: stair,
      absX: st.x, absY: st.y, w: st.w, h: st.h,
      corner: groundStairPosition?.corner,
      entryFace: groundStairPosition?.entryFace,
      exitFace: groundStairPosition?.exitFace,
      flightDirection: groundStairPosition?.flightDirection,
      renderHints: {
        drawFromSpec: true,
        riserCount: (stair as any).riserCount,
        flight1Treads: (stair as any).flight1?.treads,
        flight2Treads: (stair as any).flight2?.treads,
        middleTreads: (stair as any).middleTreads,
        treadInches: (stair as any).treadInches,
        actualRiserInches: (stair as any).actualRiserInches,
        drawPlan: (stair as any).drawPlan,
      },
      stairDrawing: getStairDrawingHints('TOWER'),
      source: 'TOWER_INHERITED_FROM_GROUND',
    };
  }

  if (typeof console !== 'undefined') {
    
  }

  return { rooms, stair, layout };
}

// ============================================================================
// generateDynamicFloorPlan
// ============================================================================
// v22: MIN SIZE se chhoti sub-room (jaise 7' x 0.8' ki dressing) kisi kaam ki nahi -> aage / bagal ke DUCT me merge, nahi to ATTACHED TOILET / bade DRESSING me,
// kuch bhi na mile to hata do (jagah bedroom me mil jati hai). Merge sirf tab jab dono ki ek poori edge match kare (rectangle hi rahe).
function mergeTinyRooms(roomsIn: any[]): any[] {
  const rooms = roomsIn.slice();
  const tiny = (r: any) => {
    if (!r.isSubRoom) return false;
    const w = num(r.w), h = num(r.h), m = Math.min(w, h), a = w * h, n = String(r.name || '');
    if (/DRESSING/.test(n)) return m < 3.4 || a < 18;
    if (/DUCT/.test(n)) return false;
    return m < 2.5 || a < 10;
  };
  const near = (a: number, b: number) => Math.abs(a - b) < 0.15;
  const share = (t: any, d: any): 'V' | 'H' | null => {
    if (near(t.x, d.x) && near(t.w, d.w) && (near(t.y + t.h, d.y) || near(d.y + d.h, t.y))) return 'V';
    if (near(t.y, d.y) && near(t.h, d.h) && (near(t.x + t.w, d.x) || near(d.x + d.w, t.x))) return 'H';
    return null;
  };
  for (let guard = 0; guard < 8; guard++) {
    const d = rooms.find(tiny);
    if (!d) break;
    const pri = (t: any) => /DUCT/.test(t.name) ? 0 : /ATTACHED TOILET/.test(t.name) ? 1 : /DRESSING/.test(t.name) && !tiny(t) ? 2 : 9;
    const cands = rooms.filter((t) => t !== d && (t.attachedTo === d.attachedTo || t.subZoneOf === d.subZoneOf || /DUCT/.test(t.name)) && pri(t) < 9 && share(t, d))
      .sort((a, b) => pri(a) - pri(b));
    let merged = false;
    for (const t of cands) {
      const dir = share(t, d)!;
      // toilet ka darwaza usi taraf ho jaha dressing thi to toilet me merge mat karo (darwaza beech me aa jayega)
      if (/TOILET/.test(t.name)) {
        const td = (t.doors || []).find((q: any) => q.doorType === 'TOILET') || (t.doors || [])[0];
        const dressBelow = near(t.y + t.h, d.y) || near(t.x + t.w, d.x);
        if (td && ((dir === 'V' && td.wall === (dressBelow ? 'BOTTOM' : 'TOP')) || (dir === 'H' && td.wall === (dressBelow ? 'RIGHT' : 'LEFT')))) continue;
      }
      // duct itna bada na ho jaye (> 4.5 ft) - phir bekaar; us case me dressing hat kar jagah bedroom me
      if (/DUCT/.test(t.name) && (dir === 'V' ? t.h + d.h : t.w + d.w) > 4.5) continue;
      const x0 = Math.min(t.x, d.x), y0 = Math.min(t.y, d.y);
      const x1 = Math.max(t.x + t.w, d.x + d.w), y1 = Math.max(t.y + t.h, d.y + d.h);
      t.x = Number(x0.toFixed(3)); t.y = Number(y0.toFixed(3)); t.w = Number((x1 - x0).toFixed(3)); t.h = Number((y1 - y0).toFixed(3));
      t.areaPerRoom = Number((t.w * t.h).toFixed(2));
      t.mergedFrom = [...(t.mergedFrom || []), d.name];
      merged = true; break;
    }
    rooms.splice(rooms.indexOf(d), 1);   // merge ho ya na ho, chhoti sub-room hat jati hai
    void merged;
  }
  return rooms;
}

// v22: upper floor par stair hai? (living me embedded ya alag STAIRCASE / mumty room)
function planHasStair(p: GeneratedFloorPlan | null | undefined): boolean {
  if (!p || !Array.isArray(p.rooms)) return false;
  return (p.rooms as any[]).some((r) => !!r.embeddedStair || typeOf(r) === 'stairs');
}

/**
 * v22: Public entry. Pehle normal plan; agar upper floor par stair hi nahi bani (user ka floor-box itna chhota ki neeche wali stair
 * uske bahar thi -> floor poori khali) to floor ka frame stair tak badha ke dobara banao (stair + duct har floor par continue).
 */
const UPPER_STAIR_MEMO = new Map<string, any>();

export function generateDynamicFloorPlan(request: DynamicFloorRequest, maxFootprint: { width: number; length: number; originX: number; originY: number }): GeneratedFloorPlan {
  const nm = cleanFloorName(request.floorName);
  const upper = !nm.includes('GROUND') && !nm.includes('TOWER') && !nm.includes('MUMTY');
  // v24: top floor jo poore floor se chhoti (half / partial) ho -> user ka size + rooms, stair nahi (upar koi floor / tower nahi)
  if (upper && request.stairContinues === false && request.groundStairPosition) {
    const rw = Math.min(Math.max(1, Number(request.width) || maxFootprint.width), maxFootprint.width);
    const rl = Math.min(Math.max(1, Number(request.length) || maxFootprint.length), maxFootprint.length);
    const partial = rw < maxFootprint.width - 0.5 || rl < maxFootprint.length - 0.5;
    if (partial) {
      try {
        const cp = generateDynamicFloorPlanCore(request, maxFootprint, true);
        if ((cp.rooms as any[]).some((r) => typeOf(r) !== 'stairs')) return cp;
      } catch (e) { /* normal raasta */ }
    }
  }
  const plan = generateDynamicFloorPlanCore(request, maxFootprint, false);
  if (upper && request.groundStairPosition && !planHasStair(plan)) {
    try {
      const alt = generateDynamicFloorPlanCore(request, maxFootprint, true);
      const hasRooms = (alt.rooms as any[]).some((r) => typeOf(r) !== 'stairs');
      if (request.stairContinues === false ? hasRooms : (planHasStair(alt) && hasRooms)) return alt;
    } catch (e) { /* purana plan */ }
  }
  return plan;
}

function generateDynamicFloorPlanCore(request: DynamicFloorRequest, maxFootprint: { width: number; length: number; originX: number; originY: number }, forceStairFrame: boolean): GeneratedFloorPlan {
  const floorName = cleanFloorName(request.floorName);
  const requestedW = Math.max(1, num(request.width, maxFootprint.width));
  const requestedL = Math.max(1, num(request.length, maxFootprint.length));
  let outerW = Math.min(requestedW, Math.max(1, maxFootprint.width));
  let outerL = Math.min(requestedL, Math.max(1, maxFootprint.length));

  const wall = 4 / 12;
  const isGround = floorName.includes('GROUND');
  const isTower = floorName.includes('TOWER') || floorName.includes('MUMTY');

  // ==========================================================================
  // v22: STAIR CORE (stair ka duct / headroom) HAMESHA upar ki floor par rahe
  //   Stair neeche ki floors se upar tak chalti hai. User ne is floor ka size itna chhota diya (jaise 23 x 12, poora area room me)
  //   ki neeche wali stair ki jagah (x, y, w, h) us box ke BAHAR padti hai -> pehle planner poori floor khali chhod deta tha
  //   (na room, na stair). Ab floor ka frame stair tak badha dete hain: user ke area me room(s) jaise the waise banenge aur stair
  //   (lobby ke saath) neeche wahi x,y par aayegi. Technical drawing me stair har floor par continue dikhti hai.
  // ==========================================================================
  let stairFrameNote = '';
  let cropStair = false; let planExtW = 0, planExtL = 0;
  {
    const gsp: any = request.groundStairPosition;
    if (forceStairFrame && !isGround && !isTower && gsp && !(request as any).hasOutline) {
      const sx = Number(gsp.x), sy = Number(gsp.y), sw = Number(gsp.w), sh = Number(gsp.h);
      if ([sx, sy, sw, sh].every((v) => Number.isFinite(v)) && sw > 0.5 && sh > 0.5 && sx >= -0.01 && sy >= -0.01) {
        const cW = Math.max(1, outerW - 2 * wall), cL = Math.max(1, outerL - 2 * wall);
        const maxCW = Math.max(1, maxFootprint.width - 2 * wall), maxCL = Math.max(1, maxFootprint.length - 2 * wall);
        const needW = Math.max(cW, sx + sw), needL = Math.max(cL, sy + sh);
        const cropCase = request.stairContinues === false;   // v24: top floor (half / partial) - stair box ke andar ho tab bhi is floor par nahi
        if (cropCase && needW <= maxCW + 0.05 && needL <= maxCL + 0.05) {
          cropStair = true; planExtW = needW; planExtL = needL;
          stairFrameNote = `Top floor: there is no floor / tower above, so no stair was placed on this floor; the floor size stays as you entered it: ${outerW.toFixed(1)}' x ${outerL.toFixed(1)}'.`;
        } else if ((needW > cW + 0.05 || needL > cL + 0.05) && needW <= maxCW + 0.05 && needL <= maxCL + 0.05) {
          const nOW = Math.min(Math.max(1, maxFootprint.width), needW + 2 * wall);
          const nOL = Math.min(Math.max(1, maxFootprint.length), needL + 2 * wall);
          if (request.stairContinues === false) {
            // v24: top floor (upar koi floor / tower nahi) -> stair yahan nahi aati; floor ka size user ka hi rahe, rooms usi box me
            cropStair = true; planExtW = needW; planExtL = needL;
            stairFrameNote = `Top floor: there is no floor / tower above, so no stair was placed on this floor; the floor size stays as you entered it: ${outerW.toFixed(1)}' x ${outerL.toFixed(1)}'.`;
          } else
          stairFrameNote = `This floor was ${outerW.toFixed(1)}' x ${outerL.toFixed(1)}', but the stair below (${sw.toFixed(1)}' x ${sh.toFixed(1)}', x=${sx.toFixed(1)}, y=${sy.toFixed(1)}) falls outside that box. The stair must continue on every floor, so the floor frame was changed to ${nOW.toFixed(1)}' x ${nOL.toFixed(1)}': rooms stay inside your area as they were, and the stair (with lobby) stays at the same x,y.`;
          if (!cropStair) { outerW = nOW; outerL = nOL; }
        }
      }
    }
  }
  const clearW = Math.max(1, outerW - 2 * wall);
  const clearL = Math.max(1, outerL - 2 * wall);
  const floorArea = outerW * outerL;
  // Tower ka canvas = upar ki floor ka clear size (stair ke theek upar aane ke liye); baaki floors me same as clear.
  const layoutW = isTower ? Math.max(clearW, maxFootprint.width - 2 * wall) : clearW;
  const layoutL = isTower ? Math.max(clearL, maxFootprint.length - 2 * wall) : clearL;

  const hasParking = request.hasParking === true
    ? true
    : request.hasParking === false
    ? false
    : isGround;

  const orientation = getRoadOrientation(request.roadSide || '1 SIDE ROAD (SOUTH)');
  const requestedProgram = isTower
    ? ['OPEN TERRACE', 'TOWER', 'STAIRCASE']
    : roomProgramForFloor(
        normalizeSelectedRooms(request.selectedRooms),
        request.bhk || 'AUTO',
        num(request.planningArea, clearW * clearL),
        isGround,
        String(request.planningMode || 'AUTO'),
        clearW,
        clearL
      );
  const warnings: string[] = [];
  const errors: string[] = [];

  let rooms: FloorRoom[];
  let staircase: any = null;
  let furnitureChecks: any[] = [];

  if (isTower) {
    const ps: any = request.planningSettings || {};
    const tower = generateTowerPlan(
      layoutW,
      layoutL,
      floorName,
      num(ps.floorToFloorHeightFeet, 10),
      request.groundStairPosition,
      request.groundStairSpec,
      {
        // Sirf jab user ne tower area / room dimension khud diya ho (default 10x10 se extra room na bane)
        towerArea: num(ps.towerArea, 0),
        ducts: (request as any).towerDucts,
        roomWidth: num(ps.towerRoomWidth, 0),
        roomLength: num(ps.towerRoomLength, 0),
        // v13: user ne tower floor ka W x L khud diya ho to wahi box (default 10x10 hardcode nahi)
        // tower area (sq.ft) se W x L auto-fill hota hai -> wo bhi box hai (stair ki width uske andar, bahar nahi)
        boxW: ((request as any).userDims || (num(ps.towerArea, 0) > 0 && Math.abs(requestedW * requestedL - num(ps.towerArea, 0)) <= 0.2 * num(ps.towerArea, 0))) ? Math.max(4, requestedW - 2 * (4 / 12)) : 0, // v8: user size = external to external (built-up) -> andar ka clear box = size - 2 x 4" wall
        boxL: ((request as any).userDims || (num(ps.towerArea, 0) > 0 && Math.abs(requestedW * requestedL - num(ps.towerArea, 0)) <= 0.2 * num(ps.towerArea, 0))) ? Math.max(4, requestedL - 2 * (4 / 12)) : 0,
      },
    );
    rooms = tower.rooms;
    staircase = tower.stair;
    warnings.push(...tower.layout.notes);
    warnings.push('Tower/Mumty is planned as dynamic open terrace plus vertical stair headroom core; final authority/structural checks remain required.');
  } else {
    if (typeof console !== 'undefined') {
      
    }

    setGroundWetStack(isGround ? null : (request.groundWetStack || null));
    const smart = (() => { try { return generateArchitecturalFloorPlan({
      floorName,
      width: cropStair ? planExtW : clearW,
      length: cropStair ? planExtL : clearL,
      bhk: request.bhk || 'AUTO',
      selectedRooms: normalizeSelectedRooms(request.selectedRooms),
      planningMode: request.planningMode || 'AUTO',
      roadSide: request.roadSide,
      hasParking,
      floorToFloorHeightFeet: num(request.planningSettings?.floorToFloorHeightFeet, 10),
      planningArea: cropStair ? planExtW * planExtL : num((request as any).planningArea, clearW * clearL),
      parkingMode: String(request.planningSettings?.parkingMode || request.parkingMode || 'CAR').toUpperCase() as ParkingMode,
      groundFloorProgram: isGround ? undefined : request.groundFloorProgram,
      groundStairPosition: isGround ? undefined : request.groundStairPosition,
      groundStairRelativeOffset: isGround ? undefined : request.groundStairRelativeOffset,
      groundStairSpec: isGround ? undefined : (request.groundStairSpec ?? request.groundStairPosition?.spec),
      hasUpperFloor: request.hasUpperFloor,
      avoidStairWalls: isGround ? request.avoidStairWalls : undefined,
      stairOverride: isGround ? request.stairOverride : undefined,
      towerBox: isGround ? (request as any).towerBox : undefined,
    }); } finally { setGroundWetStack(null); } })();
    rooms = smart.rooms;
    if (cropStair) {
      // v24: stair + lobby hatao, user ke box (clearW x clearL) ke bahar ka sab hatao / clip karo; passage sirf tab jab uski length bachti ho
      const removed = new Set<string>();
      const kept: any[] = [];
      for (const r0 of rooms as any[]) {
        const r: any = r0;
        const isStair = !!r.embeddedStair || typeOf(r) === 'stairs';
        const isLiving = /LIVING|HALL|LOUNGE|LOBBY/i.test(String(r.name || '')) && !r.isSubRoom;
        if (num(r.y) >= clearL - 0.05 || num(r.x) >= clearW - 0.05) { removed.add(String(r.id)); continue; }
        if (isStair && !isLiving) { removed.add(String(r.id)); continue; }
        const nr: any = { ...r };
        nr.w = Number(Math.min(num(r.w), clearW - num(r.x)).toFixed(3));
        nr.h = Number(Math.min(num(r.h), clearL - num(r.y)).toFixed(3));
        if (isLiving) {
          delete nr.embeddedStair;
          if (Math.min(nr.w, nr.h) >= 3.5 && nr.w * nr.h >= 24) { nr.name = 'PASSAGE'; nr.label = 'PASSAGE'; nr.roomType = 'passage'; nr.type = 'passage'; delete nr.upperFloorLiving; }
          else { removed.add(String(r.id)); continue; }
        }
        nr.areaPerRoom = Number((nr.w * nr.h).toFixed(2));
        kept.push(nr);
      }
      rooms = kept.filter((r: any) => !(r.attachedTo && removed.has(String(r.attachedTo))) && !(r.subZoneOf && removed.has(String(r.subZoneOf))));
      // passage tabhi jab wo kam se kam 2 rooms ko jode (dead-end patti ka koi matlab nahi)
      {
        const adj = (a: any, b: any) => {
          const xo = Math.min(num(a.x) + num(a.w), num(b.x) + num(b.w)) - Math.max(num(a.x), num(b.x));
          const yo = Math.min(num(a.y) + num(a.h), num(b.y) + num(b.h)) - Math.max(num(a.y), num(b.y));
          return (xo > 1 && (Math.abs(num(a.y) + num(a.h) - num(b.y)) < 0.1 || Math.abs(num(b.y) + num(b.h) - num(a.y)) < 0.1)) ||
                 (yo > 1 && (Math.abs(num(a.x) + num(a.w) - num(b.x)) < 0.1 || Math.abs(num(b.x) + num(b.w) - num(a.x)) < 0.1));
        };
        rooms = (rooms as any[]).filter((r: any) => r.name !== 'PASSAGE' ||
          (rooms as any[]).filter((o: any) => o !== r && !o.isSubRoom && !o.subZoneOf && o.name !== 'PASSAGE' && adj(r, o)).length >= 2);
      }
      staircase = null;
      for (const k of ['STAIRCASE', 'LIVING ROOM']) { const i = requestedProgram.indexOf(k); if (i >= 0) requestedProgram.splice(i, 1); }
      if (!(rooms as any[]).some((r: any) => r.name === 'PASSAGE')) { /* passage ki length nahi bachi -> koi passage nahi */ }
    }
    // v23: upper floor chhoti thi -> planner ne attached toilet hataya / bedroom -> hall/pooja kiya; validation ko bhi wahi program do
    const adapt: any = (smart as any).adaptations;
    if (adapt) {
      const lastI = (a: string[], f: (x: string) => boolean) => { for (let i = a.length - 1; i >= 0; i--) if (f(String(a[i]).toUpperCase())) return i; return -1; };
      for (let i = 0; i < (adapt.droppedAttached || 0); i++) { const k = lastI(requestedProgram, (x) => x.includes('ATTACHED')); if (k >= 0) requestedProgram.splice(k, 1); }
      for (const c of (adapt.converted || [])) {
        const k = lastI(requestedProgram, (x) => x.includes('BEDROOM'));
        if (k < 0) continue;
        if (!c.to) requestedProgram.splice(k, 1); else requestedProgram[k] = canonical(c.to);
      }
    }
    if (stairFrameNote) warnings.push(stairFrameNote);
    warnings.push(...smart.warnings);
    errors.push(...smart.errors);
    staircase = smart.staircase;
    furnitureChecks = smart.furnitureChecks;

    if (typeof console !== 'undefined') {
      
    }

    if (typeof console !== 'undefined') {
      
    }
  }

  if (!isTower) { try { rooms = mergeTinyRooms(rooms as any[]) as FloorRoom[]; } catch (e) { /* as-is */ } }

  // ✅ doors aur windows explicitly preserve karo
  rooms = rooms.map((r, i) => ({
    ...r,
    id: r.id || `room_${i}`,
    x: Number(Math.max(0, Math.min(num(r.x), layoutW - .01)).toFixed(3)),
    y: Number(Math.max(0, Math.min(num(r.y), layoutL - .01)).toFixed(3)),
    w: Number(Math.max(.1, Math.min(num(r.w), layoutW - num(r.x))).toFixed(3)),
    h: Number(Math.max(.1, Math.min(num(r.h), layoutL - num(r.y))).toFixed(3)),
    areaPerRoom: Number((Math.max(.1, num(r.w)) * Math.max(.1, num(r.h))).toFixed(2)),
    doors: Array.isArray(r.doors) ? [...r.doors] : [],
    windows: Array.isArray(r.windows) ? [...r.windows] : [],
  }));

  // ✅ FIX: Tower floor ke liye TOWER block + STAIR dono preserve karo
  if (isTower) {
    // ✅ Sirf OPEN TERRACE, TOWER, aur STAIRS ko rakho — baaki sab hataao
    rooms = rooms.filter((r) => {
      const name = String(r.name || '').toUpperCase();
      return String(r.id || '').startsWith('tower_') ||
             name.includes('TERRACE') ||
             name.includes('TOWER') ||
             name.includes('STAIR') ||
             name.includes('MUMTY');
    });

    if (typeof console !== 'undefined') {
      
    }
  }

  let opened = generateFloorOpenings(rooms as any, orientation.mainRoad, layoutW, layoutL) as any[];
  // v14: tower me darwaze sirf towerPlanner ke (stair + TOWER ROOM) - openingPlanner ke extra/ghalat darwaze hatao
  if (isTower) {
    const own = new Map<string, any[]>((rooms as any[]).map((r: any) => [String(r.id), r.doors || []]));
    opened = opened.map((r: any) => ({ ...r, doors: own.has(String(r.id)) ? [...own.get(String(r.id))!] : (r.doors || []), ...(r.isOpen ? { windows: [] } : {}) }));
  }

  // v19: plan + openings ban jaane ke baad koi door kisi doosre door / stair se cross na kare (position -> hinge -> swing side)
  if (!isTower) { try { opened = resolveDoorConflicts(opened as any[], layoutW, layoutL) as any[]; } catch (e) {  } }

  if (typeof console !== 'undefined') {
    
  }

  const openingWarnings: string[] = [];
  const uniqueOpenings = new Set<string>();
  for (const r of opened) {
    for (const d of (r.doors || [])) {
      const key = `${r.id}|D|${d.wall}|${num(d.offsetFeet).toFixed(2)}|${num(d.widthFeet).toFixed(2)}`;
      if (uniqueOpenings.has(key)) openingWarnings.push(`${r.name}: duplicate door opening suppressed.`);
      uniqueOpenings.add(key);
    }
  }
  warnings.push(...openingWarnings);

  const blueprintRooms = opened.map((r: any, i: number) => ({
    id: r.id || `bp_${i}`,
    name: r.name || 'ROOM',
    sourceKey: canonical(r.name || 'ROOM').toLowerCase().replace(/\s+/g, '_'),
    index: i + 1,
    x: num(r.x), y: num(r.y), w: num(r.w), h: num(r.h),
    area: `${(num(r.w) * num(r.h)).toFixed(0)} SQ FT`,
    formattedDimension: `${num(r.w).toFixed(2)}' X ${num(r.h).toFixed(2)}'`,
    hasDoor: Array.isArray(r.doors) && r.doors.length > 0,
    hasWindow: Array.isArray(r.windows) && r.windows.length > 0,
    doorSide: r.doors?.[0]?.wall,
    isStairs: typeOf(r) === 'stairs',
    isParking: typeOf(r) === 'parking',
  }));

  const walls = generateWallsFromRooms(blueprintRooms, layoutW, layoutL);
  const columns = generateStructuralColumns(blueprintRooms);

  const planScore = scorePlan(opened as FloorRoom[]);

  const provisionalFloorData: Record<string, any> = {
    [floorName]: {
      width: outerW,
      length: outerL,
      clearWidth: isTower ? layoutW : clearW,   // tower: OPEN TERRACE poore roof (layoutW x layoutL) par hai
      clearLength: isTower ? layoutL : clearL,
      area: floorArea,
      outerArea: floorArea,
      buildableArea: clearW * clearL,
      rooms: opened,
      requestedProgram,
      staircase,
      orientation,
      outerWallThickness: wall,
      innerWallThickness: 4 / 12,
    },
  };

  const validation = validateConstructionPlan(
    floorArea,
    [floorName],
    provisionalFloorData,
    { [floorName]: opened as any },
    { [floorName]: opened as any },
    orientation.mainRoad,
  );
  warnings.push(...validation.warnings.map((x: any) => typeof x === 'string' ? x : x.message));
  errors.push(...validation.errors.map((x: any) => typeof x === 'string' ? x : x.message));

  if (requestedW > maxFootprint.width + .01 || requestedL > maxFootprint.length + .01) {
    warnings.push(`Requested ${requestedW.toFixed(2)} × ${requestedL.toFixed(2)} ft exceeds the available buildable footprint and was clamped.`);
  }
  if (isGround && floorArea > 750 && !(opened as any[]).some((r: any) => r.isWingRoom) && (opened.filter(r => canonical(r.name || '') === 'ATTACHED TOILET').length < 1 || opened.filter(r => canonical(r.name || '') === 'COMMON TOILET').length !== 1) && String(request.planningMode || 'AUTO').toUpperCase() === 'AUTO') {
    errors.push('Ground AUTO > 750 SQ.FT requires exactly one attached toilet and one common toilet.');
  }

  const vastuAssessments: VastuAssessment[] = opened
    .filter((r: any) => ['KITCHEN','MASTER BEDROOM','POOJA ROOM','STAIRCASE'].some(k => canonical(r.name || '').includes(k)))
    .map((r: any) => {
      const cx = num(r.x) + num(r.w) / 2;
      const cy = num(r.y) + num(r.h) / 2;
      const horizontal = cx < clearW / 2 ? orientation.leftCardinal : orientation.rightCardinal;
      const vertical = cy < clearL / 2 ? orientation.topCardinal : orientation.bottomCardinal;
      const pair = new Set([horizontal, vertical]);
      let zone: VastuDirection = 'CENTER';
      if (pair.has('NORTH') && pair.has('EAST')) zone='NE';
      else if (pair.has('NORTH') && pair.has('WEST')) zone='NW';
      else if (pair.has('SOUTH') && pair.has('EAST')) zone='SE';
      else if (pair.has('SOUTH') && pair.has('WEST')) zone='SW';
      else if (pair.has('NORTH')) zone='N'; else if (pair.has('SOUTH')) zone='S'; else if (pair.has('EAST')) zone='E'; else if (pair.has('WEST')) zone='W';
      return assessVastuForRoom(canonical(r.name || 'ROOM'), zone);
    });
  const good = vastuAssessments.filter(a => a.status === 'GOOD').length;
  const vastuScore = vastuAssessments.length ? Math.round(good / vastuAssessments.length * 100) : 100;
  for (const a of vastuAssessments) if (a.status !== 'GOOD') warnings.push(a.note);

  const unreachableRooms = validation.errors.filter((e: any) => String(e.message).toLowerCase().includes('not reachable')).map((e: any) => e.roomKey || e.message);

  return {
    floorName,
    width: Number(outerW.toFixed(2)), length: Number(outerL.toFixed(2)),
    // v14: tower ke rooms upar ki floor ke clear canvas (layoutW x layoutL) me hain -> renderer ko wahi clear size do (pehle 9.33 milta tha aur stair 9.33 me dobara solve/clamp hoke boundary wall se door dikhti thi)
    clearWidth: Number((isTower ? layoutW : clearW).toFixed(2)), clearLength: Number((isTower ? layoutL : clearL).toFixed(2)),
    area: Number(floorArea.toFixed(2)), outerArea: Number(floorArea.toFixed(2)),
    buildableArea: Number((clearW * clearL).toFixed(2)),
    originX: Number((maxFootprint.originX + Math.max(0, (maxFootprint.width - outerW) / 2)).toFixed(2)),
    originY: Number((maxFootprint.originY + Math.max(0, (maxFootprint.length - outerL) / 2)).toFixed(2)),
    rooms: opened as FloorRoom[], requestedProgram, walls, columns,
    openings: opened.flatMap((r: any) => [...(r.doors || []), ...(r.windows || [])]),
    dimensions: [], staircase,
    warnings: Array.from(new Set(warnings)), errors: Array.from(new Set(errors)),
    connectivity: { connected: unreachableRooms.length === 0, unreachableRooms },
    vastuScore, vastuAssessments, planningScore: planScore, furnitureChecks,
    orientation,
  };
}

// ============================================================================
// v12: irregular plot -> plan ko plot polygon se jodo
//   plan core-rect me bana hota hai (core-frame). Yahan rooms ko floor ke INNER frame me shift karke
//   core ke bahar ki jagah (wedge) kinare ke kamron me jodte hain, aur outline (outer/inner polygon) attach karte hain.
// ============================================================================
// v13: irregular plot -> stair core ke kinare par ho aur bahar slanted wall ho to stair aur wall ke beech khali patti na rahe.
//   stair ka footprint (landing/middle) us wedge ki min chaudai jitna badhate hain (drawPlan dobara solve), taaki stair wall se chipki dikhe.
function snapStairToWedge(plan: any, fit: PlotShapeFit): void {
  const L: any = (plan.rooms as any[]).find((r: any) => r.embeddedStair && !r.isSubRoom);
  if (!L) return;
  const e = L.embeddedStair;
  const core = fit.core;
  const sx = (L.x || 0) + (e.relX ?? 0), sy = (L.y || 0) + (e.relY ?? 0);
  const side = Math.abs(sx - core.x) < 0.3 ? 'L' : (Math.abs(sx + e.w - (core.x + core.w)) < 0.3 ? 'R' : '');
  if (!side) return;
  let g = Infinity;
  for (let k = 0; k <= 8; k++) {
    const y = sy + 0.05 + ((e.h - 0.1) * k) / 8;
    const it = scanInterval(fit.inner, y);
    if (!it) { g = 0; break; }
    g = Math.min(g, side === 'L' ? core.x - it[0] : it[1] - (core.x + core.w));
  }
  // v29: stair ke samne chadhne / utarne ke liye >= 3 ft khuli jagah (polygon ke andar) - wedge snap ye jagah na khaye
  const CLEAR = 3.0;
  if (g >= 0.4 && (e.entryFace === 'BOTTOM' || e.entryFace === 'TOP')) {
    for (let k = 1; k <= 6; k++) {
      const y = e.entryFace === 'BOTTOM' ? sy + e.h + (CLEAR * k) / 6 : sy - (CLEAR * k) / 6;
      const it = scanInterval(fit.inner, y);
      if (!it) { g = 0; break; }
      g = Math.min(g, Math.max(0, side === 'L' ? core.x - it[0] : it[1] - (core.x + core.w)));
    }
  } else if (g >= 0.4 && ((e.entryFace === 'LEFT' && side === 'L') || (e.entryFace === 'RIGHT' && side === 'R'))) {
    g = Math.max(0, g - CLEAR);
  }
  if (!(g >= 0.4)) return;
  g = Math.floor(Math.min(g, 3.5) * 4) / 4;
  const spec: any = e.staircaseSpec;
  if (!spec || !(Number(spec.riserCount) > 0)) return;
  const rotated = e.entryFace === 'LEFT' || e.entryFace === 'RIGHT';
  const newW = e.w + g;
  const crossBox = rotated ? e.h : newW;
  const runBox = rotated ? newW : e.h;
  const solved = solveStairDrawPlan(spec, crossBox, runBox);
  if (!solved || solved.plan.shortTreads !== 0) return;
  e.w = Number(newW.toFixed(3));
  if (side === 'L') { e.relX = Number((e.relX - g).toFixed(3)); if (typeof e.absX === 'number') e.absX = Number((e.absX - g).toFixed(3)); }
  e.staircaseSpec = { ...spec, ...solved.spec, drawPlan: solved.plan };
  if (e.renderHints) e.renderHints = { ...e.renderHints, drawPlan: solved.plan };
  e.snappedToWedge = { side, gapFt: g };
}

function applyShapeFitToPlan(plan: any, fit: PlotShapeFit, originX: number, originY: number, avoidService = false, wingFloor: 'GROUND' | 'UPPER' | null = null): void {
  const dx = fit.core.x, dy = fit.core.y;
  const mv = (o: any) => { if (o && typeof o.x === 'number') { o.x = Number((o.x + dx).toFixed(3)); o.y = Number((o.y + dy).toFixed(3)); } };
  for (const r of plan.rooms as any[]) mv(r);
  for (const w of (plan.walls || []) as any[]) {
    if (w?.start && w?.end) { mv(w.start); mv(w.end); }
    else if (typeof w?.x1 === 'number') { w.x1 += dx; w.x2 += dx; w.y1 += dy; w.y2 += dy; }
  }
  for (const c of (plan.columns || []) as any[]) mv(c);
  const wall = fit.wall;
  const ext = extendRoomsToPolygon(plan.rooms as any[], fit.inner, fit.core, { avoidService });
  // jis wall par wedge juda hai wo ab andar ki line hai -> us par khidki/bahari opening nahi
  const sideWall: Record<string, string> = { L: 'LEFT', R: 'RIGHT', T: 'TOP', B: 'BOTTOM' };
  for (const r of plan.rooms as any[]) {
    for (const e of (r.extensions || [])) {
      const w = sideWall[e.side];
      r.windows = (r.windows || []).filter((q: any) => q.wall !== w);
    }
  }
  // v29: L-shape - wing me rooms (bedroom / toilet / study / passage); wing ke extension hatao; stair core me hi rahe
  if (wingFloor) {
    try {
      const wr = planWingRooms(plan, fit, wingFloor === 'GROUND');
      if (wr.wings.length) {
        const inWing = (x: number, y: number) => wr.wings.some((w) => x >= w.x - 0.3 && x <= w.x + w.w + 0.3 && y >= w.y - 0.3 && y <= w.y + w.h + 0.3);
        for (const r of plan.rooms as any[]) {
          if (!Array.isArray(r.extensions)) continue;
          r.extensions = r.extensions.filter((e: any) => {
            const pts: any[] = e.points || [];
            if (!pts.length) return true;
            const cx = pts.reduce((a, p) => a + p.x, 0) / pts.length, cy = pts.reduce((a, p) => a + p.y, 0) / pts.length;
            return !inWing(cx, cy);
          });
          if (!r.extensions.length) delete r.extensions;
        }
        ext.extWalls = (ext.extWalls || []).filter((l: number[]) => !(inWing(l[0], l[1]) && inWing(l[2], l[3])));
        plan.warnings = [...(plan.warnings || []), `L-shape: wing me ${wr.added.join(', ')} banaye gaye.`];
      }
    } catch (e) {  }
    // v31: extension jahan tak koi bhi habitable room ka rasta (>= 3.2 ft khuli shared edge) nahi pahunchta (wet stack / services ne edge band kar di)
    // use banda kamra na bana kar khula court (unbuilt) rakho - warna bandh, bina darwaze ka hissa banta hai
    try {
      const core = fit.core;
      const svcRx = /TOILET|BATH|WC|DUCT|SHAFT|DRESSING|STAIR/i;
      const courts: Array<{ x0: number; y0: number; x1: number; y1: number }> = [];
      for (const r of plan.rooms as any[]) {
        if (!Array.isArray(r.extensions)) continue;
        const keep: any[] = [];
        for (const e of r.extensions) {
          const pts: any[] = e.points || [];
          if (!pts.length) { keep.push(e); continue; }
          const xs = pts.map((p: any) => p.x), ys = pts.map((p: any) => p.y);
          const bx0 = Math.min(...xs), bx1 = Math.max(...xs), by0 = Math.min(...ys), by1 = Math.max(...ys);
          const vertical = e.side === 'L' || e.side === 'R';
          const depth = vertical ? bx1 - bx0 : by1 - by0;
          if (depth < 3) { keep.push(e); continue; }
          const a = vertical ? by0 : bx0, b = vertical ? by1 : bx1;
          const edge = e.side === 'L' ? core.x : e.side === 'R' ? core.x + core.w : e.side === 'T' ? core.y : core.y + core.h;
          // is edge par ke services (blocked intervals)
          const blocked: Array<[number, number]> = [];
          for (const q of plan.rooms as any[]) {
            if (!svcRx.test(String(q.name || ''))) continue;
            const onEdge = e.side === 'L' ? Math.abs(q.x - edge) < 0.2 : e.side === 'R' ? Math.abs(q.x + q.w - edge) < 0.2 : e.side === 'T' ? Math.abs(q.y - edge) < 0.2 : Math.abs(q.y + q.h - edge) < 0.2;
            if (onEdge) blocked.push(vertical ? [q.y, q.y + q.h] : [q.x, q.x + q.w]);
          }
          // polygon jahan sach me edge se aage jaata hai (wing ke saamne) wahi hissa gino
          const tr = fit.inner.map((p) => ({ x: p.y, y: p.x }));
          const extendsAt = (t: number) => {
            if (e.side === 'L') { const it = scanInterval(fit.inner, t); return !!it && it[0] < edge - 0.3; }
            if (e.side === 'R') { const it = scanInterval(fit.inner, t); return !!it && it[1] > edge + 0.3; }
            const it = scanInterval(tr, t);
            return !!it && (e.side === 'T' ? it[0] < edge - 0.3 : it[1] > edge + 0.3);
          };
          let bestFree = 0, run = 0, firstT = Infinity, lastT = -Infinity;
          for (let t = a; t <= b + 1e-6; t += 0.25) {
            const tt = Math.min(t, b);
            const isBlocked = blocked.some(([s0, s1]) => tt > s0 + 0.02 && tt < s1 - 0.02);
            const ext2 = extendsAt(tt);
            if (ext2) { firstT = Math.min(firstT, tt); lastT = Math.max(lastT, tt + 0.25); }
            if (ext2 && !isBlocked) { run += 0.25; bestFree = Math.max(bestFree, run); } else run = 0;
          }
          if (bestFree >= 3.2) keep.push(e);
          else if (isFinite(firstT)) {
            // court = wing ka asli hissa (polygon ke andar), seam / degenerate points nahi
            courts.push(vertical ? { x0: bx0, y0: firstT, x1: bx1, y1: Math.min(lastT, by1 + 0.01) } : { x0: firstT, y0: by0, x1: Math.min(lastT, bx1 + 0.01), y1: by1 });
          }
        }
        r.extensions = keep.length ? keep : undefined;
        if (!r.extensions) delete r.extensions;
      }
      if (courts.length) {
        // overlapping / touching courts ko ek rectangle me jodo
        const merged: typeof courts = [];
        for (const c of courts) {
          const m = merged.find((q) => c.x0 <= q.x1 + 0.1 && c.x1 >= q.x0 - 0.1 && c.y0 <= q.y1 + 0.1 && c.y1 >= q.y0 - 0.1);
          if (m) { m.x0 = Math.min(m.x0, c.x0); m.y0 = Math.min(m.y0, c.y0); m.x1 = Math.max(m.x1, c.x1); m.y1 = Math.max(m.y1, c.y1); } else merged.push({ ...c });
        }
        const inCourt = (x: number, y: number) => merged.some((c) => x >= c.x0 - 0.05 && x <= c.x1 + 0.05 && y >= c.y0 - 0.05 && y <= c.y1 + 0.05);
        ext.extWalls = (ext.extWalls || []).filter((l: number[]) => !(inCourt(l[0], l[1]) && inCourt(l[2], l[3]) && Math.hypot(l[2] - l[0], l[3] - l[1]) > 0.5 && !(Math.abs(l[0] - core.x) < 0.05 && Math.abs(l[2] - core.x) < 0.05)));
        merged.forEach((c, i) => {
          const w = Number((c.x1 - c.x0).toFixed(2)), h = Number((c.y1 - c.y0).toFixed(2));
          if (w < 4 || h < 4) return;
          const court: any = makeRoom('OPEN COURT', 300 + i, Number(c.x0.toFixed(2)), Number(c.y0.toFixed(2)), w, h, { isOpen: true, isCourt: true, doors: [], windows: [], furniture: [] });
          (plan.rooms as any[]).push(court);
        });
        plan.warnings = [...(plan.warnings || []), `L-shape: this part of the wing could not be attached to any room (wet stack / services), so it was kept as an OPEN COURT.`];
      }
    } catch (e) { /* optional */ }

    // v31: toilet / duct / dressing core ki jis edge par hain, wahan polygon aage (wing / extension) tak jaata ho
    // to us room ki partition wall chahiye (pehle core edge ko bahar ki wall maan kar skip hoti thi)
    try {
      const core = fit.core, inner = fit.inner;
      const svc = /TOILET|BATH|WC|DUCT|SHAFT|DRESSING/i;
      const transposed = inner.map((p) => ({ x: p.y, y: p.x }));
      const walls: number[][] = ext.extWalls || (ext.extWalls = []);
      const spanWhere = (a: number, b: number, ok: (t: number) => boolean) => {
        const out: Array<[number, number]> = [];
        let start: number | null = null;
        for (let t = a; t <= b + 1e-6; t += 0.25) {
          const good = ok(Math.min(t, b));
          if (good && start === null) start = t;
          if (!good && start !== null) { out.push([start, t]); start = null; }
        }
        if (start !== null) out.push([start, b]);
        return out.filter((s) => s[1] - s[0] > 0.4);
      };
      for (const r of plan.rooms as any[]) {
        if (!svc.test(String(r.name || ''))) continue;
        const L = Math.abs(r.x - core.x) < 0.2, R = Math.abs(r.x + r.w - (core.x + core.w)) < 0.2;
        const T = Math.abs(r.y - core.y) < 0.2, B = Math.abs(r.y + r.h - (core.y + core.h)) < 0.2;
        if (L) for (const [a, b] of spanWhere(r.y + 0.05, r.y + r.h - 0.05, (y) => { const it = scanInterval(inner, y); return !!it && it[0] < core.x - 0.3; })) walls.push([core.x, a, core.x, b]);
        if (R) for (const [a, b] of spanWhere(r.y + 0.05, r.y + r.h - 0.05, (y) => { const it = scanInterval(inner, y); return !!it && it[1] > core.x + core.w + 0.3; })) walls.push([core.x + core.w, a, core.x + core.w, b]);
        if (T) for (const [a, b] of spanWhere(r.x + 0.05, r.x + r.w - 0.05, (x) => { const it = scanInterval(transposed, x); return !!it && it[0] < core.y - 0.3; })) walls.push([a, core.y, b, core.y]);
        if (B) for (const [a, b] of spanWhere(r.x + 0.05, r.x + r.w - 0.05, (x) => { const it = scanInterval(transposed, x); return !!it && it[1] > core.y + core.h + 0.3; })) walls.push([a, core.y + core.h, b, core.y + core.h]);
      }
    } catch (e) { /* optional */ }
  } else {
    try { snapStairToWedge(plan, fit); } catch (e) { /* stair snap optional */ }
  }
  const polyArea = (p: any[]) => Math.abs(p.reduce((s: number, a: any, i: number) => { const b = p[(i + 1) % p.length]; return s + a.x * b.y - b.x * a.y; }, 0)) / 2;
  plan.area = Number(polyArea(fit.outer).toFixed(2)); plan.outerArea = plan.area;
  plan.buildableArea = Number(polyArea(fit.inner).toFixed(2));
  plan.width = Number(fit.width.toFixed(2)); plan.length = Number(fit.length.toFixed(2));
  plan.clearWidth = Number((fit.width - 2 * wall).toFixed(2)); plan.clearLength = Number((fit.length - 2 * wall).toFixed(2));
  plan.originX = originX; plan.originY = originY;
  plan.outline = {
    outer: fit.outer, inner: fit.inner, core: fit.core, wall,
    extWalls: ext.extWalls, shape: 'POLYGON',
  };
  plan.warnings = Array.from(new Set([...(plan.warnings || []), `Irregular plot: planning plot ke shape (polygon) ke hisaab se; core ${fit.core.w.toFixed(1)} x ${fit.core.h.toFixed(1)} ft + side wedges kamron me joda gaya.`]));
}

// ============================================================================
// generateCompleteConstructionPlan
// ============================================================================
export function generateCompleteConstructionPlan(payload: any): GeneratedConstructionPlan {
  resetGroundParts();
  const raw = payload?.plotDimensions || payload?.dimensions || {};
  const shape = (payload?.plotShape || payload?.plot_shape || 'RECTANGULAR') as PlotShape;
  // v23: irregular plot -> 3 sides se 4th auto + chaaro sides asli length
  const isIrrShape = !/^(RECTANGLE|RECTANGULAR|SQUARE)$/i.test(String(shape)) && !String(shape).toUpperCase().includes('L-SHAPE');
  // v27: L-SHAPE -> asli 6-vertex polygon (bounding box = A x D)
  const lShapeGeo = /L-SHAPE/i.test(String(shape)) && !(Array.isArray(payload?.plotVertices) && payload.plotVertices.length >= 3) ? lShapeFromDims(raw, String(shape)) : null;
  const qs = isIrrShape ? completeQuadSides(num(raw.A ?? raw.width ?? raw.a, 0), num(raw.B, 0), num(raw.C ?? raw.length ?? raw.c, 0), num(raw.D, 0)) : null;
  const A = Math.max(1, lShapeGeo ? lShapeGeo.W : qs && qs.A > 0 ? qs.A : num(raw.A ?? raw.width ?? raw.a, 30));
  const C = Math.max(1, lShapeGeo ? lShapeGeo.H : qs && qs.C > 0 ? qs.C : num(raw.C ?? raw.length ?? raw.c, 50));
  const dimB = lShapeGeo ? A : qs && qs.B > 0 ? qs.B : num(raw.B, A);
  const dimD = lShapeGeo ? C : qs && qs.D > 0 ? qs.D : num(raw.D, C);
  const dimensions: PlotDimensions = { ...raw, A, B: dimB, C, D: dimD, E: num(raw.E, 0), F: num(raw.F, 0), width: A, length: C, area: A * C };
  const plotGeometry = createPlotGeometry(dimensions, shape, lShapeGeo ? lShapeGeo.poly : payload?.plotVertices);
  if (lShapeGeo) { (plotGeometry as any).area = Number(lShapeGeo.area.toFixed(2)); (dimensions as any).area = Number(lShapeGeo.area.toFixed(2)); }
  // v23: polygon ka asli area (shoelace) - avg-formula nahi
  if (isIrrShape && !(Array.isArray(payload?.plotVertices) && payload.plotVertices.length >= 3) && !(payload?.plotAngles && Object.values(payload.plotAngles).some((v: any) => Number(v)))) {
    try { const pa = Math.abs(polygonArea(quadFromDims(A, dimB, C, dimD, payload?.plotSlant?.B, null))); if (pa > 1) { (plotGeometry as any).area = Number(pa.toFixed(2)); (dimensions as any).area = Number(pa.toFixed(2)); } } catch (e) { /* ignore */ }
  }
  const setbacks = calculateSetbacks(plotGeometry.area, 20, false, payload?.setbackInputs || payload?.setbacks, payload?.coverageType || 'AS_PER_NORMS');
  const buildableGeometry = calculateBuildableGeometry(dimensions, shape, setbacks, payload?.plotVertices);
  const fallback = calculateBuildableFootprint(dimensions, setbacks);
  const maxFootprint = { width: Math.max(.1, fallback.width || A), length: Math.max(.1, fallback.length || C), originX: num(fallback.originX), originY: num(fallback.originY) };
  // v12: irregular / trapezoid / custom plot -> polygon fit (rectangle plots ke liye null => purana raasta)
  let shapeFit: PlotShapeFit | null = null;
  try {
    shapeFit = buildPlotShapeFit({
      dims: { A, B: dimB, C, D: dimD },
      shape: String(shape),
      vertices: lShapeGeo ? lShapeGeo.poly : (Array.isArray(payload?.plotVertices) ? payload.plotVertices : null),
      slantB: payload?.plotSlant?.B,
      angles: payload?.plotAngles || null,
      setbacks: { front: setbacks.frontSetback, rear: setbacks.rearSetback, left: setbacks.leftSetback, right: setbacks.rightSetback },
      wall: 4 / 12,
      roadBottom: !!lShapeGeo,
    });
  } catch (e) { shapeFit = null; }
  const selectedFloors: string[] = (payload?.selectedFloors || payload?.selected_floors || Object.keys(payload?.floorData || {})).map(cleanFloorName).filter((v: string, i: number, arr: string[]) => v && arr.indexOf(v) === i);
  if (!selectedFloors.length) selectedFloors.push('GROUND FLOOR');
  const floorDataInput = payload?.floorData || payload?.floor_details || {};
  const floorRoomsInput = payload?.floorRooms || payload?.room_details || {};
  const floorBhk = payload?.floorBhkConfig || {};
  const settings = payload?.floorSettings || payload?.floor_settings || {};
  const orientation = getRoadOrientation(payload?.roadFacingOption || payload?.road_side || '1 SIDE ROAD (SOUTH)');

  let groundStairPos: { x: number; y: number; w?: number; h?: number; spec?: any; corner?: string; entryFace?: string; exitFace?: string; flightDirection?: string; staircaseType?: string } | null = payload?.groundStairPosition || null;
  let groundStairOffset: { dx: number; dy: number } | null = payload?.groundStairRelativeOffset || null;
  let groundFloorProgram: string[] = payload?.groundFloorProgram || [];

  const groundKey = selectedFloors.find(f => f.includes('GROUND'));

  // v6: ground floor isi call me REAL settings ke saath generate hota hai; stair uske
  // asli result se nikalte hain (stale parent values ignore). Pre-pass sirf tab jab ground select nahi.
  if (groundKey) {
    groundStairPos = null; groundStairOffset = null; groundFloorProgram = [];
  } else if (typeof console !== 'undefined') {
    
  }

  let groundWet: GroundWetStack | null = null;
  const floors: Record<string, GeneratedFloorPlan> = {};
  const generatedFloorData: Record<string, any> = {};
  const generatedFloorRooms: Record<string, FloorRoom[]> = {};

  // ==========================================================================
  // v22: ROOF (tower / terrace) frame
  //   Pehle tower floor ka frame poora plot (maxFootprint) tha -> upar ki floor chhoti ho tab bhi roof plot jitna aata tha.
  //   Ab: roof = TOP main floor ka size + (jahan plot me jagah ho wahan) max 3 ft projection (right / front taraf, kyunki floors top-left se anchor hain).
  //   Irregular plot: roof = plot polygon (outline) ki bounding box, projection 0.
  // ==========================================================================
  const ROOF_PROJECTION_FT = 3;
  const isTowerName = (n: string) => n.toUpperCase().includes('TOWER') || n.toUpperCase().includes('MUMTY');
  const floorRank = (n: string): number => {
    const u = n.toUpperCase();
    if (u.includes('GROUND')) return 1;
    const words = ['FIRST', 'SECOND', 'THIRD', 'FOURTH', 'FIFTH', 'SIXTH', 'SEVENTH', 'EIGHTH', 'NINTH', 'TENTH'];
    const wi = words.findIndex((w) => u.includes(w));
    if (wi >= 0) return wi + 2;
    const m = u.match(/(\d+)/);
    return m ? parseInt(m[1], 10) + 1 : 50;
  };
  const mainFloorNames = selectedFloors.filter((f) => !f.toUpperCase().includes('BASEMENT') && !isTowerName(f));
  const topMainName: string | undefined = mainFloorNames.slice().sort((a, b) => floorRank(b) - floorRank(a))[0];
  const topIn: any = topMainName ? (floorDataInput[topMainName] || floorDataInput[topMainName.toUpperCase()] || {}) : {};
  const topW = shapeFit ? shapeFit.width : Math.min(Math.max(1, num(topIn.width, maxFootprint.width)), maxFootprint.width);
  const topL = shapeFit ? shapeFit.length : Math.min(Math.max(1, num(topIn.length, maxFootprint.length)), maxFootprint.length);
  const roofExtW = shapeFit ? 0 : Math.min(ROOF_PROJECTION_FT, Math.max(0, maxFootprint.width - topW));
  const roofExtL = shapeFit ? 0 : Math.min(ROOF_PROJECTION_FT, Math.max(0, maxFootprint.length - topL));
  const roofW = Number((topW + roofExtW).toFixed(2));
  const roofL = Number((topL + roofExtL).toFixed(2));

  // ground pehle, tower sabse last (tower ko top floor ka final plan + stair chahiye)
  const orderKey = (f: string) => (f.includes('GROUND') ? 0 : isTowerName(f) ? 2 : 1);
  const floorOrder = [...selectedFloors].sort((a, b) => orderKey(a) - orderKey(b));
  for (const floorName of floorOrder) {
    const input = floorDataInput[floorName] || floorDataInput[floorName.toUpperCase()] || {};
    let width = Math.max(1, num(input.width, maxFootprint.width));
    let length = Math.max(1, num(input.length, maxFootprint.length));
    const isGround = floorName.includes('GROUND');
    const isTowerF = floorName.toUpperCase().includes('TOWER') || floorName.toUpperCase().includes('MUMTY');
    const useFit = !!shapeFit && !isTowerF;
    // v26: irregular plot par user ne is floor ka SPECIFIC area / dims diya (userRect) -> floor RECTANGULAR banao (plot ke core ke andar)
    let floorFit: PlotShapeFit | null = shapeFit;
    let rectNote = '';
    if (useFit && shapeFit && (input as any).userRect) {
      const wl = shapeFit.wall;
      const coreOW = shapeFit.core.w + 2 * wl, coreOL = shapeFit.core.h + 2 * wl;
      const reqW = num(input.width, 0), reqL = num(input.length, 0), reqA = num(input.area, reqW * reqL);
      let rw = reqW, rl = reqL;
      if (!(rw > 0 && rl > 0) || Math.abs(rw * rl - reqA) > 1) { const d = rectForArea(reqA, coreOW, coreOL); rw = d.w; rl = d.l; }
      const tooBig = rw > coreOW + 0.01 || rl > coreOL + 0.01;
      rw = Math.min(rw, coreOW); rl = Math.min(rl, coreOL);
      if (rw > 2 * wl + 4 && rl > 2 * wl + 4) {
        floorFit = makeRectFit(shapeFit, rw, rl, !!lShapeGeo);
        rectNote = tooBig
          ? `The specific area was larger than the biggest rectangle inside the plot (${coreOW.toFixed(1)}' x ${coreOL.toFixed(1)}'): the rectangular floor was limited to ${floorFit.width.toFixed(1)}' x ${floorFit.length.toFixed(1)}'.`
          : `Rectangular floor according to the specific area: ${floorFit.width.toFixed(1)}' x ${floorFit.length.toFixed(1)}'.`;
      }
    }
    // v33: L plot - is floor ke liye user ne APNA L-shape (A, D, E, F) diya
    if (useFit && shapeFit && lShapeGeo && (input as any).userL && (input as any).lDims) {
      try {
        const ld = (input as any).lDims;
        const lg = lShapeFromDims({ A: ld.A, D: ld.D, E: ld.E, F: ld.F }, String(shape));
        const lf = lg ? makeLFloorFit(shapeFit, lg) : null;
        if (lf && lg) { floorFit = lf; rectNote = `This floor's own L-shape (${lg.W}' x ${lg.H}', notch ${lg.notchW}' x ${lg.notchH}') was applied.`; }
        else rectNote = `The floor's L-shape did not fit inside the plot (or the dimensions are invalid) - the full plot shape was used.`;
      } catch (e) { /* plot shape */ }
    }
    let planFootprint = maxFootprint;
    if (useFit && floorFit) {
      width = floorFit.core.w + 2 * floorFit.wall;
      length = floorFit.core.h + 2 * floorFit.wall;
      planFootprint = { width, length, originX: maxFootprint.originX, originY: maxFootprint.originY };
    }

    // v22: tower = roof frame (top floor + projection), stair = TOP floor ki final stair (ground ki nahi)
    let towerStairPos: typeof groundStairPos = null;
    let roofWUse = roofW, roofLUse = roofL;
    let projR = roofExtW, projB = roofExtL;
    if (isTowerF) {
      const topP: any = topMainName ? floors[topMainName] : null;
      if (shapeFit && topP && Number(topP.width) > 0 && Number(topP.length) > 0) { roofWUse = Number(topP.width); roofLUse = Number(topP.length); }   // v26: top floor rectangular ho sakti hai
      else if (shapeFit) { roofWUse = shapeFit.width; roofLUse = shapeFit.length; }
      // v22: top floor ka frame stair tak badha ho (user ka chhota box) to roof bhi us se chhota na rahe (tower stair usi x,y par aaye)
      if (!shapeFit) {
        const tp: any = topMainName ? floors[topMainName] : null;
        if (tp && Number(tp.width) > 0 && Number(tp.length) > 0) {
          roofWUse = Math.min(Math.max(1, maxFootprint.width), Math.max(roofW, Number(tp.width)));
          roofLUse = Math.min(Math.max(1, maxFootprint.length), Math.max(roofL, Number(tp.length)));
          projR = Math.max(0, Number((roofWUse - Number(tp.width)).toFixed(2)));
          projB = Math.max(0, Number((roofLUse - Number(tp.length)).toFixed(2)));
        }
      }
      planFootprint = shapeFit
        ? { width: roofWUse, length: roofLUse, originX: maxFootprint.originX, originY: maxFootprint.originY }
        : { width: roofWUse, length: roofLUse, originX: maxFootprint.originX, originY: maxFootprint.originY };
      try {
        const topPlan: any = topMainName ? floors[topMainName] : null;
        const si: any = topPlan ? extractStairPositionFromResult(topPlan) : null;
        if (si) towerStairPos = { x: si.x, y: si.y, w: si.w, h: si.h, spec: si.spec, corner: si.corner, entryFace: si.entryFace, exitFace: si.exitFace, flightDirection: si.flightDirection, staircaseType: si.staircaseType };
      } catch (e) { towerStairPos = null; }
    }

    // v30: L-shape ground - wing ke door wali wall par stair na aaye
    let avoidWalls: Array<{ wall: 'LEFT' | 'RIGHT' | 'TOP' | 'BOTTOM'; a: number; b: number }> | undefined;
    if (isGround && lShapeGeo && floorFit) {
      try {
        avoidWalls = findWings(floorFit).map((w) => {
          const a = w.u0 - (w.side === 'LEFT' || w.side === 'RIGHT' ? floorFit!.core.y : floorFit!.core.x);
          return { wall: w.side, a: Number(a.toFixed(2)), b: Number((a + w.uLen).toFixed(2)) };
        });
      } catch (e) { avoidWalls = undefined; }
    }
    const genPlan = (avoid: typeof avoidWalls, stairOv?: any) => generateDynamicFloorPlan({
      floorName, width, length,
      bhk: floorBhk[floorName] || 'AUTO',
      selectedRooms: floorRoomsInput[floorName] ?? floorRoomsInput[floorName.toUpperCase()],
      planningMode: payload?.planningMode || 'AUTO',
      planningSettings: settings[floorName] || {},
      roadSide: payload?.roadFacingOption || payload?.road_side || '1 SIDE ROAD (SOUTH)',
      hasParking: isGround,
      planningArea: useFit ? Math.max(1, (width - 2 * (4 / 12)) * (length - 2 * (4 / 12))) : Math.max(1, num(input.area, width * length)),
      groundFloorProgram: isGround ? undefined : groundFloorProgram,
      groundStairPosition: isGround ? undefined : (isTowerF && towerStairPos ? { ...towerStairPos } : (groundStairPos ? { ...groundStairPos } : undefined)),
      groundStairRelativeOffset: isGround ? undefined : (groundStairOffset || undefined),
      groundWetStack: isGround ? undefined : groundWet,
      userDims: !!input.userDims,
      stairContinues: isGround || isTowerF ? undefined : selectedFloors.some((f) => isTowerName(f) || (!f.toUpperCase().includes('BASEMENT') && floorRank(f) > floorRank(floorName))),
      avoidStairWalls: avoid,
      stairOverride: stairOv,
      towerBox: isGround ? (() => { try {
        const tn = selectedFloors.find((f) => isTowerName(f)); if (!tn) return undefined;
        const ti: any = floorDataInput[tn] || floorDataInput[tn.toUpperCase()] || {};
        const tw = num(ti.width, 0), tl = num(ti.length, 0);
        return ti.userDims && tw > 0 && tl > 0 ? { w: Math.max(4, tw - 2 * (4 / 12)), l: Math.max(4, tl - 2 * (4 / 12)) } : undefined;
      } catch (e) { return undefined; } })() : undefined,
      towerDucts: isTowerF ? (() => { try { const tp: any = topMainName ? floors[topMainName] : null; return ((tp?.rooms || []) as any[]).filter((r) => String(r.name || '').toUpperCase() === 'DUCT').map((r) => ({ x: Number(r.x), y: Number(r.y), w: Number(r.w), h: Number(r.h) })); } catch (e) { return []; } })() : undefined,
      hasUpperFloor: selectedFloors.some(f => !f.includes('GROUND') && !f.includes('BASEMENT') && !f.includes('TOWER') && !f.includes('MUMTY')),
    }, planFootprint);

    let plan = genPlan(avoidWalls);
    // v30: L-shape ground - koi door stair ke footprint par khule (stair ke neeche / usi par) to alag stair variant (type / side / flip) try karo
    if (isGround && avoidWalls && avoidWalls.length) {
      const doorsOnStair = (p: any): number => {
        const si: any = extractStairPositionFromResult(p);
        if (!si) return 0;
        let c = 0;
        for (const r of (p.rooms || []) as any[]) for (const d of r.doors || []) {
          const horiz = d.wall === 'TOP' || d.wall === 'BOTTOM';
          const d0 = (horiz ? r.x : r.y) + (d.offsetFeet || 0), d1 = d0 + (d.widthFeet || 3);
          const wp = d.wall === 'LEFT' ? r.x : d.wall === 'RIGHT' ? r.x + r.w : d.wall === 'TOP' ? r.y : r.y + r.h;
          const [s0, s1] = horiz ? [si.x, si.x + si.w] : [si.y, si.y + si.h];
          const onEdge = horiz ? (Math.abs(wp - si.y) <= 0.3 || Math.abs(wp - (si.y + si.h)) <= 0.3) : (Math.abs(wp - si.x) <= 0.3 || Math.abs(wp - (si.x + si.w)) <= 0.3);
          if (onEdge && Math.min(d1, s1) - Math.max(d0, s0) > 0.3) c++;
        }
        return c;
      };
      const onAvoidWall = (p: any): boolean => {
        const si: any = extractStairPositionFromResult(p);
        if (!si) return false;
        const Wc = Number((p as any).clearWidth) || width, Hc = Number((p as any).clearLength) || length;
        return avoidWalls!.some((aw) => {
          const abut = aw.wall === 'LEFT' ? si.x <= 0.8 : aw.wall === 'RIGHT' ? si.x + si.w >= Wc - 0.8 : aw.wall === 'TOP' ? si.y <= 0.8 : si.y + si.h >= Hc - 0.8;
          if (!abut) return false;
          const s0 = aw.wall === 'LEFT' || aw.wall === 'RIGHT' ? si.y : si.x, s1 = s0 + (aw.wall === 'LEFT' || aw.wall === 'RIGHT' ? si.h : si.w);
          return Math.min(aw.b, s1) - Math.max(aw.a, s0) > 0.5;
        });
      };
      const errCount = (p: any) => ((p?.validation?.errors || p?.errors || []) as string[]).filter((e) => !/STAIRCASE/.test(String(e))).length;
      const baseErr = errCount(plan), baseOnStair = doorsOnStair(plan);
      if (baseOnStair > 0) {
        const types = ['DOG_LEGGED', '2_QUARTER_LANDING', 'L_SHAPED', '2_QUARTER_WINDER'];
        let pickA: any = null, pickB: any = null;
        outer: for (const rotated of [true, false]) for (const type of types) for (const faceFlip of [false, true]) for (const cornerX of [undefined, 'LEFT', 'RIGHT']) {
          const ov = { rotated, type, faceFlip, cornerX };
          let p: any; try { p = genPlan(avoidWalls, ov); } catch (e) { continue; }
          const pErr = errCount(p), pOn = doorsOnStair(p);
          if (pOn > 0 || pErr > baseErr) continue;
          if (!onAvoidWall(p)) { pickA = ov; break outer; }
          if (!pickB) pickB = ov;
        }
        const win = pickA || pickB;
        plan = genPlan(avoidWalls, win || undefined);     // winner LAST - stair cache (upar ki floors / tower) isi ka rahe
      }
    }

    // v8: UPPER-FLOOR-AWARE STAIR - ground par jo stair chuni gayi wo upar ki REAL floor (uska size + rooms) me bedroom ko chhota (depth < ~10 ft) kar de
    // to stair ke alag variants (90 deg rotate / C-U-L-dog-legged type / flip / corner) try karo; ground + upper dono ka total best wala rakho.
    if (isGround && !shapeFit && !avoidWalls) {
      try {
        const upName = floorOrder.find((f) => !f.includes('GROUND') && !f.toUpperCase().includes('BASEMENT') && !isTowerName(f));
        if (upName) {
          const uIn: any = floorDataInput[upName] || floorDataInput[upName.toUpperCase()] || {};
          const uW = Math.max(1, num(uIn.width, maxFootprint.width)), uL = Math.max(1, num(uIn.length, maxFootprint.length));
          const uRooms = floorRoomsInput[upName] ?? floorRoomsInput[upName.toUpperCase()];
          const cont = selectedFloors.some((f) => isTowerName(f) || (!f.toUpperCase().includes('BASEMENT') && floorRank(f) > floorRank(upName)));
          const simUpper = (gp: any): any => {
            const si: any = extractStairPositionFromResult(gp);
            if (!si) return null;
            return generateDynamicFloorPlan({
              floorName: upName, width: uW, length: uL,
              bhk: floorBhk[upName] || 'AUTO', selectedRooms: uRooms,
              planningMode: payload?.planningMode || 'AUTO', planningSettings: settings[upName] || {},
              roadSide: payload?.roadFacingOption || payload?.road_side || '1 SIDE ROAD (SOUTH)',
              hasParking: false, planningArea: Math.max(1, num(uIn.area, uW * uL)),
              groundFloorProgram: (gp.rooms || []).map((r: any) => String(r.name || '').toLowerCase().replace(/\s+/g, '_')),
              groundStairPosition: { x: si.x, y: si.y, w: si.w, h: si.h, spec: si.spec, corner: si.corner, entryFace: si.entryFace, exitFace: si.exitFace, flightDirection: si.flightDirection, staircaseType: si.staircaseType } as any,
              groundStairRelativeOffset: si.relativeOffset || undefined,
              groundWetStack: extractGroundWetStack(gp.rooms as any[]),
              userDims: !!uIn.userDims, stairContinues: cont, hasUpperFloor: true,
            } as any, maxFootprint);
          };
          const qualityOf = (g: any, u: any) => {
            const bad = (w: string[]) => (w || []).filter((x) => /UNUSABLE|OVERLAP|exceeds/i.test(x)).length;
            const real = (e: string[]) => (e || []).filter((x) => !/STAIRCASE|Requested room missing/i.test(String(x))).length;
            const beds = ((u?.rooms || []) as any[]).filter((r) => /BEDROOM/i.test(String(r.name)) && !r.isSubRoom && !r.subZoneOf);
            let uq = 0, minS = 99;
            for (const b of beds) {
              const sh = Math.min(Number(b.w) || 0, Number(b.h) || 0); minS = Math.min(minS, sh);
              uq += Math.min(sh, 12) * 30 + Math.min((Number(b.w) || 0) * (Number(b.h) || 0), 220) / 5 - (sh < 9 ? (9 - sh) * 80 : 0);
            }
            uq -= real(u?.errors) * 300 + bad(u?.warnings) * 400 + ((u?.furnitureChecks || []) as any[]).filter((f) => !f.ok).length * 150;
            const gKey = ((g?.rooms || []) as any[]).filter((r) => /PARKING|KITCHEN|LIVING/.test(String(r.name).toUpperCase()) && !r.isSubRoom);
            const gMin = gKey.length ? Math.min(...gKey.map((r) => Math.min(Number(r.w) || 0, Number(r.h) || 0))) : 8;
            const gq = Math.min(gMin, 10) * 12 - real(g?.errors) * 300 - bad(g?.warnings) * 400 - ((g?.furnitureChecks || []) as any[]).filter((f) => !f.ok).length * 150;
            return { q: uq + gq, minS: beds.length ? minS : 99, gq };
          };
          const mkey = JSON.stringify([width, length, uW, uL, uRooms, floorBhk[upName], floorRoomsInput[floorName], settings[floorName], settings[upName], payload?.roadFacingOption, cont]);
          let pick: any = UPPER_STAIR_MEMO.get(mkey);
          if (pick === undefined) {
            pick = null;
            const u0 = simUpper(plan);
            if (u0) {
              const base = qualityOf(plan, u0);
              if (base.minS < 10.5) {
                let best = { q: base.q, ov: null as any, minS: base.minS, gq: base.gq };
                const tryOv = (ov: any) => {
                  let g: any, u: any;
                  try { g = genPlan(avoidWalls, ov); u = simUpper(g); } catch (e) { return; }
                  if (!u) return;
                  const r = qualityOf(g, u);
                  if (r.gq < base.gq - 120) return;                    // ground ka kharaab hona manzoor nahi
                  if (r.q > best.q + 25) best = { q: r.q, ov, minS: r.minS, gq: r.gq };
                };
                const types = ['DOG_LEGGED', '2_QUARTER_LANDING', 'L_SHAPED', '2_QUARTER_WINDER'];
                for (const rotated of [true, false]) for (const type of types) tryOv({ rotated, type });
                if (best.minS < 10.5) {
                  const top = best.ov ? [best.ov] : [];
                  for (const rotated of [true, false]) for (const type of ['2_QUARTER_WINDER', 'DOG_LEGGED']) for (const faceFlip of [false, true]) for (const cornerX of [undefined, 'LEFT', 'RIGHT']) {
                    if (!faceFlip && !cornerX) continue;
                    tryOv({ rotated, type, faceFlip, cornerX });
                  }
                  void top;
                }
                pick = best.ov;
              }
            }
            UPPER_STAIR_MEMO.set(mkey, pick);
          }
          if (pick) plan = genPlan(avoidWalls, pick);     // winner LAST
        }
      } catch (e) { /* purana ground plan */ }
    }

    floors[floorName] = plan;

    if (isGround) {
      try {
        const si: any = extractStairPositionFromResult(plan as any);
        if (si) {
          groundStairPos = { x: si.x, y: si.y, w: si.w, h: si.h, spec: si.spec, corner: si.corner, entryFace: si.entryFace, exitFace: si.exitFace, flightDirection: si.flightDirection, staircaseType: si.staircaseType };
          groundStairOffset = si.relativeOffset;
        }
        groundWet = extractGroundWetStack(plan.rooms as any[]);
        groundFloorProgram = plan.rooms.map((r: any) => String(r.name || '').toLowerCase().replace(/\s+/g, '_'));
      } catch (e) {  }
    }

    if (useFit && floorFit) {
      try { applyShapeFitToPlan(plan as any, floorFit, maxFootprint.originX, maxFootprint.originY, !!lShapeGeo, lShapeGeo && floorFit ? (isGround ? 'GROUND' : 'UPPER') : null); if (rectNote) (plan as any).warnings = [...((plan as any).warnings || []), rectNote]; }
      catch (e) {  }
    }

    if (typeof console !== 'undefined') {
      
      if (!isGround) {
        const stair = plan.rooms.find((r: any) => String(r.name || '').toUpperCase().includes('STAIR'));
        if (stair) {
          
        }
      }
    }

    generatedFloorRooms[floorName] = plan.rooms;
    // v22: tower ka area / size = jo tower plan me actually bana (user ka diya box feasible ho to wahi; stair + lobby ke liye chhota ho to asli size) -> area statement plan se match
    let towerActual: { w: number; l: number; area: number } | null = null;
    if (isTowerF) {
      try {
        const tr = (plan.rooms as any[]).filter((r) => { const n = String(r.name || '').toUpperCase(); return !n.includes('TERRACE') && !n.includes('DUCT') && !r.isSubRoom && !r.subZoneOf; });
        if (tr.length) {
          const x0 = Math.min(...tr.map((r) => r.x)), y0 = Math.min(...tr.map((r) => r.y));
          const x1 = Math.max(...tr.map((r) => r.x + r.w)), y1 = Math.max(...tr.map((r) => r.y + r.h));
          const snap = (v: number, ask: number) => (ask > 0 && Math.abs(v - ask) < 0.03 ? ask : v);
          const ew = snap(Number((x1 - x0 + 2 * (4 / 12)).toFixed(2)), num(input.width, 0)), el = snap(Number((y1 - y0 + 2 * (4 / 12)).toFixed(2)), num(input.length, 0));
          towerActual = { w: ew, l: el, area: Number((ew * el).toFixed(2)) };
          const askedA = num(input.area, 0);
          if (askedA > 0 && Math.abs(askedA - towerActual.area) > 1) (plan.warnings as string[]).push(`Tower built as ${ew}' x ${el}' (${towerActual.area} sq.ft) - the entered ${num(input.width, 0)}' x ${num(input.length, 0)}' (${askedA} sq.ft) ${towerActual.area > askedA ? 'is too small for the stair with its arrival lobby' : 'is larger than the stair tower needs'}; the area statement uses the built size.`);
        }
      } catch (e) { towerActual = null; }
    }
    generatedFloorData[floorName] = {
      width: plan.width, length: plan.length, clearWidth: plan.clearWidth, clearLength: plan.clearLength,
      area: towerActual ? towerActual.area : plan.area, outerArea: plan.outerArea, buildableArea: plan.buildableArea,
      ...(towerActual ? { towerExternal: { width: towerActual.w, length: towerActual.l }, enteredArea: num(input.area, 0) } : {}),
      originX: plan.originX, originY: plan.originY, rooms: plan.rooms, walls: plan.walls, columns: plan.columns,
      // v22: tower/roof -> irregular plot me top floor ki outline (actual polygon) use hoti hai
      outline: (plan as any).outline || (isTowerF && shapeFit ? ((floors[topMainName as string] as any)?.outline || undefined) : undefined),
      ...(isTowerF ? { roofWidth: roofWUse, roofLength: roofLUse, roofProjection: { right: projR, bottom: projB } } : {}),
      openings: plan.openings, staircase: plan.staircase, staircaseConfig: plan.staircase,
      outerWallThickness: getExternalWallThicknessFt(), innerWallThickness: 4 / 12,
      connectivity: plan.connectivity, orientation: plan.orientation,
      planningScore: plan.planningScore, furnitureChecks: plan.furnitureChecks,
      validation: { errors: plan.errors, warnings: plan.warnings, isValid: plan.errors.length === 0 },
      requestedProgram: (plan as any).requestedProgram || plan.rooms.map((r: any) => r.name),
    };
  }

  if (typeof console !== 'undefined') {
    
    
    
    
    
    
    
    
    
    
    for (const floorName of selectedFloors) {
      const p = floors[floorName];
      
    }
    
  }

  const elevation = calculateElevationProfile(selectedFloors, num(payload?.floorToFloorHeightFeet, 10));

  // ✅ SECTION: build context first (from generated data), then build one SectionModel per cut.
  const sectionContext = buildSectionContext(
    selectedFloors,
    generatedFloorData,
    generatedFloorRooms,
    shapeFit ? shapeFit.width : maxFootprint.width,
    shapeFit ? shapeFit.length : maxFootprint.length,
  );

  const cutsInput: any[] =
    Array.isArray(payload?.sectionCuts) && payload.sectionCuts.length > 0
      ? payload.sectionCuts
      : DEFAULT_SECTION_CUTS;

  const section: SectionModel[] = cutsInput.map((cut) =>
    buildSectionModel(sectionContext, cut),
  );

  return {
    plotGeometry,
    setbackRules: setbacks,
    buildableGeometry,
    plotArea: plotGeometry.area,
    selectedFloors,
    floors,
    floorData: generatedFloorData,
    floorRooms: generatedFloorRooms,
    elevation,
    section,
    orientation,
    generatedAt: new Date().toISOString(),
  };
}

export function generateAutoRoomsForFloor(
  buildW: number,
  buildL: number,
  facing = '1 SIDE ROAD (SOUTH)',
  bhkConfig = 'AUTO',
  userRooms: any = [],
  setbacks: any = { front:0, rear:0,left:0,right:0 }
) {
  return generateDynamicFloorPlan({
    floorName: 'GROUND FLOOR',
    width: buildW,
    length: buildL,
    bhk: bhkConfig,
    selectedRooms: userRooms,
    planningMode: 'AUTO',
    roadSide: facing,
    hasParking: true,
    planningArea: buildW * buildL,
  }, {
    width: Math.max(.1, num(buildW)),
    length: Math.max(.1, num(buildL)),
    originX: num(setbacks.left),
    originY: num(setbacks.front),
  }).rooms;
}