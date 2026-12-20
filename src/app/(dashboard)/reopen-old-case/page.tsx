"use client";
import { useState, useEffect, useLayoutEffect, useMemo, useRef, useDeferredValue } from "react";
import { useRouter } from "next/navigation";
import { supabase } from "@/lib/supabase";
import { loadCaseInput } from "@/lib/caseInputSnapshot";
import { FolderOpen, History, RotateCcw, Search } from "lucide-react";
import HistoryModal from "../../components/HistoryModal";

// ✅ NEW: Construction Plan reopen handler (separate utility)
import { handleConstructionPlanReopen } from "./components/handleConstructionPlanReopen";
import { handleSubdivisionPlanReopen } from "./components/handleSubdivisionPlanReopen";
// ✅ NEW: fast list loading helpers
import {
  MIS_LIST_COLS,
  SERVICE_LIST_COLS,
  getListSelect,
  clearListSelectCache,
  fetchAllRows,
} from "./components/fastLoad";

const PAGE_SIZE = 80; // ek baar me itni rows render hoti hain, scroll karne par aur aati hain

// dd/mm/yyyy — display aur search dono me same (browser locale par depend nahi)
const formatDate = (v: any): string => {
  if (!v) return "-";
  const d = new Date(v);
  if (isNaN(d.getTime())) return "-";
  return `${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")}/${d.getFullYear()}`;
};
const isoDate = (v: any): string => {
  const d = new Date(v);
  return isNaN(d.getTime()) ? "" : d.toISOString().slice(0, 10);
};

// Lamba text 2 line me rukta hai (overlap nahi), poora text hover (title) par milta hai
const clampStyle: React.CSSProperties = {
  display: "-webkit-box",
  WebkitLineClamp: 2,
  WebkitBoxOrient: "vertical",
  overflow: "hidden",
  overflowWrap: "anywhere",
  lineHeight: 1.25,
  whiteSpace: "normal",
};

// Sorting helpers
const tsOf = (row: any): number => {
  const t = new Date(row.created_at || row.created_date || 0).getTime();
  return isNaN(t) ? 0 : t;
};
// "LNT/26-27/GAURAV/U001/C0766" -> 766 (last segment ke aakhri digits)
const refSeq = (ref: any): number => {
  const last = String(ref || "").split("/").pop() || "";
  const m = last.match(/(\d+)\s*$/);
  return m ? parseInt(m[1], 10) : 0;
};

// service_records row -> reopen ke liye normalized record (deed drafts + construction plans)
const normalizeServiceRow = (item: any) => {
  const buyerName =
    item.form_snapshot?.buyers?.[0]?.name || item.snap_buyer_name || item.customer_name || "Valued Client";
  return {
    id: item.id,
    uid: `service_records:${item.id}`,
    source_table: "service_records" as const,
    ref_no: item.ref_no,
    created_date: item.created_at || item.created_date,
    customer_name: buyerName,
    client_name: item.client_name,
    representative: item.representative,
    case_type: item.case_type || "DEED_DRAFT",
    fee: item.user_payment || item.fee_standard || 0,
    property_address: item.property_address,
    plot_area: item.plot_area,
    property_type: item.property_type,
    form_snapshot: item.form_snapshot,
    isDeedDraft: true,
    // ✅ Extra fields for construction plan reopen
    state_name: item.state_name,
    city_district: item.city_district,
    deed_type: item.deed_type,
    output_language: item.output_language,
    boundary_north: item.boundary_north,
    boundary_south: item.boundary_south,
    boundary_east: item.boundary_east,
    boundary_west: item.boundary_west,
    road_side: item.road_side,
    floor_details: item.floor_details,
    fee_mode: item.fee_mode,
    gateway_fee: item.gateway_fee,
    user_payment: item.user_payment,
  };
};

const withSearchIndex = (row: any) => {
  row._q = [
    row.ref_no, row.customer_name, row.client_name, row.representative, formatDate(row.created_date), isoDate(row.created_date),
  ]
    .map((x) => String(x || "").toLowerCase())
    .join("\u0001");
  return row;
};

// ---------------------------------------------------------------------------
// Estimate-type services + Route Map: case type -> (input page, storage key, canonical estimate_type)
// "EXTENSION & RENOVATION" me "RENOVATION" bhi aata hai, isliye EXTENSION pehle check hota hai.
// ---------------------------------------------------------------------------
type EstimateKind = "NEW_CONSTRUCTION" | "RENOVATION" | "EXTENSION" | "REMAINING_WORK" | "ROUTE_MAP";

const ESTIMATE_REOPEN_TARGETS: Record<EstimateKind, { route: string; storageKey: string; estimateType: string }> = {
  NEW_CONSTRUCTION: { route: "/estimate", storageKey: "estimateData", estimateType: "NEW CONSTRUCTION" },
  RENOVATION: { route: "/renovation-estimate", storageKey: "renovationEstimateData", estimateType: "RENOVATION" },
  EXTENSION: { route: "/extension-estimate", storageKey: "extensionEstimateData", estimateType: "EXTENSION & RENOVATION" },
  REMAINING_WORK: { route: "/remaining-work-estimate", storageKey: "estimateData", estimateType: "REMAINING WORK" },
  ROUTE_MAP: { route: "/route-map", storageKey: "routeMapData", estimateType: "ROUTE MAP" },
};

// Har service ke input / preview storage keys: reopen se pehle sab saaf, taaki data mix na ho
const ALL_ESTIMATE_STORAGE_KEYS = [
  "estimateData", "estimatePreview",
  "renovationEstimateData", "renovationEstimatePreview", "RenovationEstimatePreview",
  "extensionEstimateData", "extensionEstimatePreview",
  "routeMapData", "routeMapPreview",
];

const resolveEstimateKind = (record: any): EstimateKind => {
  const raw = [record?.case_type, record?.estimate_type, record?.form_snapshot?.estimate_type]
    .map((x) => String(x || "").toUpperCase().replace(/[_\-]+/g, " ").trim())
    .filter(Boolean)
    .join(" | ");
  if (raw.includes("ROUTE")) return "ROUTE_MAP";
  if (raw.includes("EXTENSION")) return "EXTENSION";
  if (raw.includes("REMAINING")) return "REMAINING_WORK";
  if (raw.includes("RENOVATION")) return "RENOVATION";
  return "NEW_CONSTRUCTION";
};

export default function ReopenOldCase() {
  const [cases, setCases] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [searchQuery, setSearchQuery] = useState<string>("");
  const deferredQuery = useDeferredValue(searchQuery);
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [openingUid, setOpeningUid] = useState<string | null>(null);
  // Action menu `fixed` hai taaki table ke andar scroll hone par kate nahi
  const [menu, setMenu] = useState<{ uid: string; left: number; top?: number; bottom?: number } | null>(null);
  const [showHistory, setShowHistory] = useState<string | null>(null);

  const router = useRouter();

  // ========== Fit to screen ==========
  const rootRef = useRef<HTMLDivElement>(null);
  const [fitHeight, setFitHeight] = useState<number | undefined>(undefined);
  useLayoutEffect(() => {
    const calc = () => {
      const el = rootRef.current;
      if (!el) return;
      const top = el.getBoundingClientRect().top;
      const bottomGap = window.innerWidth < 768 ? 80 : 16; // mobile me neeche nav ke liye jagah
      setFitHeight(Math.max(420, Math.floor(window.innerHeight - top - bottomGap)));
    };
    calc();
    const t = setTimeout(calc, 300);
    window.addEventListener("resize", calc);
    return () => {
      clearTimeout(t);
      window.removeEventListener("resize", calc);
    };
  }, []);

  // ========== Data (fast) ==========
  // 1) cache se turant dikhao  2) profile + columns parallel  3) dono tables parallel, sirf zaroori columns
  // 4) same ref_no ki 2 rows ko 1 karo  5) poora record (form_snapshot etc.) sirf "Reopen" dabane par
  useEffect(() => {
    let alive = true;

    const build = (misData: any[], serviceData: any[]) => {
      const services = (serviceData || []).map((item) => withSearchIndex(normalizeServiceRow(item)));
      const serviceRefs = new Set(services.map((s) => String(s.ref_no || "").trim().toUpperCase()).filter(Boolean));

      // ✅ FIX (double entry): deed / construction plan ki ref_no dono tables me hoti hai.
      // service_records wali row me form_snapshot hota hai (reopen usi se chalta hai), isliye wahi rakhte hain.
      const mis = (misData || [])
        .filter((row) => !serviceRefs.has(String(row.ref_no || "").trim().toUpperCase()))
        .map((row) =>
          withSearchIndex({
            ...row,
            uid: `mis_records:${row.id}`,
            source_table: "mis_records" as const,
            created_date: row.created_date || row.created_at,
          })
        );

      // ✅ Sabse naya case sabse upar: pehle poora timestamp (created_at — created_date kabhi sirf date hoti hai),
      // same time par ref no. ka last number bada ho wo upar (jaise ...C0766 > ...C0765)
      return [...mis, ...services].sort((a, b) => {
        const diff = tsOf(b) - tsOf(a);
        if (diff !== 0) return diff;
        const seqDiff = refSeq(b.ref_no) - refSeq(a.ref_no);
        if (seqDiff !== 0) return seqDiff;
        return String(b.ref_no || "").localeCompare(String(a.ref_no || ""));
      });
    };

    const load = async () => {
      try {
        // getSession() local hai (network call nahi) — getUser() se tez
        const { data: { session } } = await supabase.auth.getSession();
        const user = session?.user;
        if (!user) { if (alive) setLoading(false); return; }

        const cacheKey = `reopen_cache_v2_${user.id}`;
        try {
          const raw = sessionStorage.getItem(cacheKey);
          if (raw) {
            const cached = JSON.parse(raw);
            if (alive && Array.isArray(cached) && cached.length > 0) {
              setCases(cached);
              setLoading(false);
            }
          }
        } catch {}
        if (alive) setRefreshing(true);

        const [profileRes, misSelect, serviceSelect] = await Promise.all([
          supabase.from("profiles").select("role").eq("id", user.id).maybeSingle(),
          getListSelect("mis_records", MIS_LIST_COLS),
          getListSelect("service_records", SERVICE_LIST_COLS),
        ]);
        const isAdmin = String((profileRes.data as any)?.role || "").toLowerCase() === "admin";

        const fetchMis = async (): Promise<any[]> => {
          const run = async (sel: string) => {
            if (isAdmin) return fetchAllRows("mis_records", sel);

            // ✅ No embedded join: mis_records <-> estimates ka foreign key hata diya gaya hai.
            //    User ki MIS rows = unki user_id wali rows + wo rows jinki ref_no unke estimates ki hai.
            const [own, myEstimates] = await Promise.all([
              fetchAllRows("mis_records", sel, (q) => q.eq("user_id", user.id)),
              fetchAllRows("estimates", "ref_no", (q) => q.eq("user_id", user.id), "ref_no").catch(() => [] as any[]),
            ]);
            const myRefs = (myEstimates || []).map((e: any) => e.ref_no).filter(Boolean) as string[];

            // chunked taaki .in() ka URL chhota rahe — chunks parallel chalte hain
            const chunks: string[][] = [];
            for (let i = 0; i < myRefs.length; i += 100) chunks.push(myRefs.slice(i, i + 100));
            const chunkResults = await Promise.all(
              chunks.map((c) =>
                fetchAllRows("mis_records", sel, (q) => q.in("ref_no", c)).catch((err) => {
                  
                  return [] as any[];
                })
              )
            );

            const byRef = new Map<string, any>();
            [own, ...chunkResults].forEach((rows) => rows.forEach((row: any) => byRef.set(row.ref_no || `id:${row.id}`, row)));
            return Array.from(byRef.values());
          };
          try {
            return await run(misSelect);
          } catch (e) {
            if (misSelect !== "*") { clearListSelectCache("mis_records"); return await run("*"); }
            
            return [];
          }
        };

        const fetchService = async (): Promise<any[]> => {
          const run = (sel: string) => fetchAllRows("service_records", sel, isAdmin ? undefined : (q) => q.eq("user_id", user.id));
          try {
            return await run(serviceSelect);
          } catch (e) {
            if (serviceSelect !== "*") {
              clearListSelectCache("service_records");
              try { return await run("*"); } catch (e2) {  return []; }
            }
            
            return [];
          }
        };

        const [misData, serviceData] = await Promise.all([fetchMis(), fetchService()]);
        if (!alive) return;

        const combined = build(misData, serviceData);
        setCases(combined);
        try { sessionStorage.setItem(cacheKey, JSON.stringify(combined)); } catch {}
      } catch (err) {
        
      } finally {
        if (alive) { setLoading(false); setRefreshing(false); }
      }
    };

    load();
    return () => { alive = false; };
  }, []);

  const handleReopen = (record: any) => {
    const caseTypeUpper = (record.case_type || "").toUpperCase();

    // ============================================================
    // ✅ NEW: CONSTRUCTION_PLAN — delegate to separate utility
    // ============================================================
    if (
      caseTypeUpper.includes("CONSTRUCTION_PLAN") ||
      caseTypeUpper === "CONSTRUCTION PLAN"
    ) {
      handleConstructionPlanReopen({ record, router });
      return;
    }

    // ============================================================
    // SUBDIVISION_PLAN — refill the subdivision input form
    // ============================================================
    if (caseTypeUpper.includes("SUBDIVISION_PLAN") || caseTypeUpper === "SUBDIVISION PLAN" || caseTypeUpper === "LAYOUT PLAN") {
      handleSubdivisionPlanReopen({ record, router });
      return;
    }

    // ============================================================
    // 1. Deed Draft Reopen Logic (UNTOUCHED)
    // ============================================================
    if (record.isDeedDraft || caseTypeUpper.includes("DEED")) {
      if (record.form_snapshot) {
        localStorage.setItem("deedDraftData", JSON.stringify(record.form_snapshot));
      } else {
        const fallbackData = {
          refNo: record.ref_no,
          clientName: record.client_name,
          propertyAddress: record.property_address,
          plotArea: record.plot_area,
          buyers: [{ name: record.customer_name, details: "" }],
          stateName: record.state_name,
          cityName: record.city_district,
          deedType: record.deed_type || "SALE DEED",
          outputLanguage: record.output_language || "HINDI"
        };
        localStorage.setItem("deedDraftData", JSON.stringify(fallbackData));
      }
      router.push("/deed-drafting");
      return;
    }

    // ============================================================
    // 1b. Construction Certificate reopen -> back to the certificate input form
    //     (without this a certificate row would fall through to /estimate below)
    // ============================================================
    if (caseTypeUpper.includes("CERTIFICATE")) {
      const certData = {
        ref_no: record.ref_no,
        id: null, // mis_records.id is not the certificates uuid; the preview finds the record by ref_no
        customer_name: record.customer_name,
        client_name: record.client_name,
        representative: record.representative,
        property_address: record.property_address || "",
        plot_area: record.plot_area || "",
        financial_institution: record.bank_name || undefined,
        floor_details: typeof record.floor_details === 'string' ? JSON.parse(record.floor_details || '{}') : record.floor_details,
        total_builtup_area: record.total_builtup_area,
        fee_amount: record.fee_standard,
        certificate_type: "CONSTRUCTION CERTIFICATE",
      };
      localStorage.removeItem("certificateData");
      localStorage.setItem("certificatePreview", JSON.stringify(certData));
      router.push("/construction-certificate");
      return;
    }

    // ============================================================
    // 2. Estimate-type services + Route Map: har case apne HI input page par reopen hota hai
    //    (case type / estimate_type se decide hota hai, kabhi default /estimate par nahi girta)
    // ============================================================
    const isPaidAlready = (record.status || "").toUpperCase() === "RECEIVED";
    const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
    const validId = uuidRegex.test(record.id) ? record.id : null;

    const kind = resolveEstimateKind(record);
    const target = ESTIMATE_REOPEN_TARGETS[kind];

    let floorDetails: any = record.floor_details;
    if (typeof floorDetails === "string") {
      try { floorDetails = JSON.parse(floorDetails || "{}"); } catch { floorDetails = {}; }
    }
    const snap = record.form_snapshot && typeof record.form_snapshot === "object" ? record.form_snapshot : {};

    const reopenData: any = {
      ...(kind === "ROUTE_MAP" ? snap : {}),
      ref_no: record.ref_no,
      id: validId,
      customer_name: record.customer_name,
      client_name: record.client_name,
      representative: record.representative,
      case_type: target.estimateType,
      estimate_type: target.estimateType, // input page isi se confirm karta hai ki ye data uski service ka hai
      total_value: record.fee,
      property_address: record.property_address || "",
      plot_area: record.plot_area || "",
      property_type: record.property_type || "HOUSE",
      floor_details: floorDetails,
      rate_per_sqft: record.rate_per_sqft,
      isAlreadyPaid: isPaidAlready,
      isReopenedCase: true,
    };
    if (kind === "EXTENSION" && floorDetails && typeof floorDetails === "object") {
      reopenData.selected_floors = snap.selected_floors || Object.keys(floorDetails);
      if (record._input_snapshot?.floor_modes) {
        reopenData.floor_modes = record._input_snapshot.floor_modes;
        if (record._input_snapshot.selected_floors) reopenData.selected_floors = record._input_snapshot.selected_floors;
      } else if (snap.floor_modes) reopenData.floor_modes = snap.floor_modes;
      else {
        // Saved floor details carry which part (proposed / existing) was filled -> restore the same mode per floor
        const modes: Record<string, string> = {};
        Object.entries(floorDetails as Record<string, any>).forEach(([f, d]) => {
          const hasP = Number(d?.proposed?.area || 0) > 0;
          const hasE = Number(d?.existing?.area || 0) > 0;
          modes[f] = hasP && hasE ? "BOTH" : hasE ? "EXISTING" : hasP ? "PROPOSED" : "BOTH";
        });
        reopenData.floor_modes = modes;
      }
    }
    if (kind === "REMAINING_WORK" && floorDetails && typeof floorDetails === "object") {
      // Restore exactly the items that were chosen for each floor (not the full default list)
      const cleanFloors: Record<string, any> = {};
      const perFloor: Record<string, string[]> = {};
      Object.entries(floorDetails as Record<string, any>).forEach(([f, d]) => {
        const { items, ...rest } = d || {};
        cleanFloors[f] = rest;
        if (Array.isArray(items)) perFloor[f] = items;
      });
      reopenData.floor_details = cleanFloors;
      reopenData.selected_floors = Object.keys(cleanFloors);
      const savedInput = record._input_snapshot;
      if (savedInput?.floor_wise_items && Object.keys(savedInput.floor_wise_items).length > 0) {
        reopenData.floor_wise_items = savedInput.floor_wise_items;
        reopenData.selected_items = savedInput.selected_items || Object.values(savedInput.floor_wise_items as Record<string, string[]>)[0] || [];
      } else if (Object.keys(perFloor).length > 0) {
        reopenData.floor_wise_items = perFloor;
        reopenData.selected_items = perFloor[Object.keys(perFloor)[0]];
      }
    }

    // Kisi dusri service ka purana data input page par na aaye
    ALL_ESTIMATE_STORAGE_KEYS.forEach((k) => localStorage.removeItem(k));
    localStorage.setItem(target.storageKey, JSON.stringify(reopenData));
    router.push(target.route);
  };

  // ✅ Reopen dabane par hi poora record (form_snapshot, floor_details, ...) laate hain
  const openCase = async (row: any) => {
    if (openingUid) return;
    setMenu(null);
    setOpeningUid(row.uid);
    try {
      const table = row.source_table || "mis_records";
      const { data, error } = await supabase.from(table).select("*").eq("id", row.id).maybeSingle();
      if (error || !data) throw error || new Error("Record not found");
      const refNo = String((data as any).ref_no || "").trim();
      if (refNo) {
        const { data: rf } = await supabase
          .from("case_refund_requests")
          .select("status")
          .ilike("ref_no", refNo)
          .in("status", ["PENDING", "APPROVED"])
          .limit(1);
        if (rf && rf.length > 0) {
          alert(`Is case (${refNo}) par refund request ${rf[0].status === "APPROVED" ? "approve ho chuki hai" : "pending hai"}, isliye ise reopen nahi kiya ja sakta.`);
          return;
        }
      }
      const full =
        table === "service_records"
          ? normalizeServiceRow(data)
          : { ...data, created_date: (data as any).created_date || (data as any).created_at };
      const inputSnap = await loadCaseInput((full as any).ref_no);
      handleReopen(inputSnap ? { ...full, _input_snapshot: inputSnap } : full);
    } catch (e: any) {
      alert("Case load nahi ho paya: " + (e?.message || e));
    } finally {
      setOpeningUid(null);
    }
  };

  const filteredCases = useMemo(() => {
    const query = deferredQuery.trim().toLowerCase();
    if (!query) return cases;
    return cases.filter((row) => (row._q || "").includes(query));
  }, [cases, deferredQuery]);

  useEffect(() => {
    setVisibleCount(PAGE_SIZE);
  }, [deferredQuery]);

  const visibleCases = useMemo(() => filteredCases.slice(0, visibleCount), [filteredCases, visibleCount]);
  const hasMore = visibleCases.length < filteredCases.length;

  const handleBodyScroll = (e: React.UIEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    if (el.scrollTop + el.clientHeight >= el.scrollHeight - 300) {
      setVisibleCount((c) => (c < filteredCases.length ? c + PAGE_SIZE : c));
    }
  };

  // Action menu: scroll / resize / bahar click par band
  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    window.addEventListener("resize", close);
    window.addEventListener("scroll", close, true);
    document.addEventListener("click", close);
    return () => {
      window.removeEventListener("resize", close);
      window.removeEventListener("scroll", close, true);
      document.removeEventListener("click", close);
    };
  }, [menu]);

  const openMenu = (e: React.MouseEvent<HTMLButtonElement>, uid: string) => {
    e.stopPropagation();
    if (menu?.uid === uid) { setMenu(null); return; }
    const r = e.currentTarget.getBoundingClientRect();
    const openUp = window.innerHeight - r.bottom < 110;
    setMenu(
      openUp
        ? { uid, left: r.left + r.width / 2, bottom: window.innerHeight - r.top + 4 }
        : { uid, left: r.left + r.width / 2, top: r.bottom + 4 }
    );
  };

  const menuRow = menu ? cases.find((c) => c.uid === menu.uid) : null;

  return (
    <div
      ref={rootRef}
      style={fitHeight ? { height: fitHeight } : undefined}
      className="flex flex-col gap-3 p-4 md:p-6 bg-slate-50 overflow-hidden"
    >
      {/* Header */}
      <div className="shrink-0 bg-white p-3 md:p-4 rounded-lg border-l-4 border-blue-950 shadow-sm flex items-center justify-between">
        <div>
          <h1 className="text-base md:text-lg font-black text-slate-800 uppercase tracking-wider">Reopen Old Case</h1>
          <p className="text-[10px] text-slate-400 font-bold uppercase tracking-widest">
            Manage archived records & retrieval logs · Double-click a case to reopen it
            {refreshing && <span className="ml-2 normal-case font-semibold">· updating…</span>}
          </p>
        </div>
        <FolderOpen className="text-blue-950 shrink-0" size={24} />
      </div>

      {/* Search Bar */}
      <div className="shrink-0 relative">
        <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-slate-400">
          <Search size={16} />
        </div>
        <input
          type="text"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder="Search by Ref No, Customer Name, Client, Rep or Date (dd/mm/yyyy)..."
          className="w-full pl-9 pr-24 py-2.5 bg-white border border-slate-200 rounded-lg text-xs font-semibold text-slate-700 shadow-sm focus:outline-none focus:border-blue-900 transition-all"
        />
        <div className="absolute inset-y-0 right-0 pr-3 flex items-center gap-3 text-[10px] font-bold text-slate-400">
          {!loading && <span>{filteredCases.length} cases</span>}
          {searchQuery && (
            <button onClick={() => setSearchQuery("")} className="hover:text-slate-600">
              CLEAR
            </button>
          )}
        </div>
      </div>

      {/* MOBILE VIEW (CARDS) — apne andar scroll */}
      <div className="md:hidden flex-1 min-h-0 overflow-y-auto space-y-3" onScroll={handleBodyScroll}>
        {loading ? (
          <div className="bg-white p-6 text-center rounded-lg border border-slate-200 text-xs text-slate-400 font-bold">
            Loading cases...
          </div>
        ) : filteredCases.length === 0 ? (
          <div className="bg-white p-6 text-center rounded-lg border border-slate-200 text-xs text-slate-400 font-bold">
            No matching records found.
          </div>
        ) : (
          visibleCases.map((row, index) => (
            <div key={row.uid} onDoubleClick={() => openCase(row)} title="Double tap to reopen" className="bg-white border border-slate-200 rounded-lg p-4 shadow-sm relative select-none">
              <div className="flex justify-between items-start mb-2">
                <span className="text-[10px] font-black bg-blue-100 text-blue-950 px-2 py-0.5 rounded">
                  #{index + 1}
                </span>
                <span className="text-[10px] font-bold text-slate-400">{formatDate(row.created_date)}</span>
              </div>

              <div className="space-y-1 mb-3">
                <div className="text-xs font-mono font-bold text-blue-700 break-all">{row.ref_no}</div>
                <div className="text-xs font-bold text-slate-800 break-words">
                  Customer: <span className="font-normal text-slate-600">{row.customer_name}</span>
                </div>
                <div className="text-[11px] text-slate-600 break-words">
                  Client: <span className="font-semibold">{row.client_name || "N/A"}</span> | Rep: <span className="font-semibold">{row.representative || "N/A"}</span>
                </div>
                <div className="text-[10px] uppercase font-bold text-slate-500 pt-1">
                  Type: <span className="bg-slate-100 px-2 py-0.5 rounded text-blue-900">{row.case_type}</span>
                </div>
              </div>

              <div className="flex items-center justify-between pt-2 border-t border-slate-100">
                <button
                  onClick={() => openCase(row)}
                  disabled={!!openingUid}
                  className="flex items-center gap-1.5 bg-blue-950 text-white px-3 py-1.5 rounded text-[10px] font-bold uppercase hover:bg-slate-800 disabled:opacity-60"
                >
                  <RotateCcw size={12} /> {openingUid === row.uid ? "Opening..." : "Reopen"}
                </button>
                <button
                  onClick={() => setShowHistory(row.ref_no)}
                  className="flex items-center gap-1.5 bg-slate-100 text-slate-700 px-3 py-1.5 rounded text-[10px] font-bold uppercase hover:bg-slate-200 border border-slate-200"
                >
                  <History size={12} /> History
                </button>
              </div>
            </div>
          ))
        )}
        {hasMore && (
          <button onClick={() => setVisibleCount((c) => c + PAGE_SIZE)} className="w-full py-2 text-xs font-bold text-blue-700 bg-white border border-slate-200 rounded">
            Show more ({filteredCases.length - visibleCases.length} left)
          </button>
        )}
      </div>

      {/* DESKTOP VIEW (TABLE) — screen me fit, andar scroll, header sticky */}
      <div
        className="hidden md:block flex-1 min-h-0 bg-white border border-slate-200 rounded-lg shadow-sm overflow-auto"
        onScroll={handleBodyScroll}
      >
        <table className="w-full border-collapse table-fixed min-w-[1000px]">
          <thead className="text-white text-[10px] uppercase font-black">
            <tr>
              <th className="sticky top-0 z-20 bg-blue-950 px-3 py-3 w-[60px] text-center border-r border-blue-800">SR. NO</th>
              <th className="sticky top-0 z-20 bg-blue-950 px-3 py-3 w-[220px] text-left border-r border-blue-800">REF NO</th>
              <th className="sticky top-0 z-20 bg-blue-950 px-3 py-3 w-[100px] text-center border-r border-blue-800">DATE</th>
              <th className="sticky top-0 z-20 bg-blue-950 px-3 py-3 text-left border-r border-blue-800">CUSTOMER NAME</th>
              <th className="sticky top-0 z-20 bg-blue-950 px-3 py-3 text-center border-r border-blue-800">CLIENT NAME</th>
              <th className="sticky top-0 z-20 bg-blue-950 px-3 py-3 text-center border-r border-blue-800">REPRESENTATIVE</th>
              <th className="sticky top-0 z-20 bg-blue-950 px-3 py-3 w-[150px] text-center border-r border-blue-800">CASE TYPE</th>
              <th className="sticky top-0 z-20 bg-blue-950 px-3 py-3 w-[120px] text-center">ACTION</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 text-[11px] font-bold text-slate-600">
            {loading ? (
              <tr>
                <td colSpan={8} className="p-8 text-center text-slate-400 font-bold">Loading cases...</td>
              </tr>
            ) : filteredCases.length === 0 ? (
              <tr>
                <td colSpan={8} className="p-8 text-center text-slate-400 font-bold">
                  No matching records found.
                </td>
              </tr>
            ) : (
              visibleCases.map((row, index) => (
                <tr key={row.uid} onDoubleClick={() => { if (!openingUid) openCase(row); }} title="Double-click to reopen this case" className="hover:bg-blue-50 transition-colors align-middle cursor-pointer select-none">
                  <td className="px-3 py-2 text-center">{index + 1}</td>
                  {/* ✅ FIX (overlap): har cell 2-line clamp me — lamba text agle column par nahi chadhta */}
                  <td className="px-3 py-2 text-blue-700 font-mono"><div style={clampStyle} title={row.ref_no}>{row.ref_no}</div></td>
                  <td className="px-3 py-2 text-center">{formatDate(row.created_date)}</td>
                  <td className="px-3 py-2"><div style={clampStyle} title={row.customer_name}>{row.customer_name}</div></td>
                  <td className="px-3 py-2 text-center"><div style={clampStyle} title={row.client_name || "N/A"}>{row.client_name || "N/A"}</div></td>
                  <td className="px-3 py-2 text-center"><div style={clampStyle} title={row.representative || "N/A"}>{row.representative || "N/A"}</div></td>
                  <td className="px-3 py-2 text-center"><div style={clampStyle} title={row.case_type}>{row.case_type}</div></td>

                  <td className="px-2 py-2 text-center">
                    <button
                      onClick={(e) => openMenu(e, row.uid)}
                      disabled={openingUid === row.uid}
                      className="bg-blue-950 text-white px-4 py-1.5 rounded-full text-[9px] font-bold uppercase hover:bg-slate-800 transition-all flex items-center gap-1 mx-auto disabled:opacity-60"
                    >
                      {openingUid === row.uid ? "Opening..." : "Action ▼"}
                    </button>
                  </td>
                </tr>
              ))
            )}
            {!loading && hasMore && (
              <tr>
                <td colSpan={8} className="py-2 text-center text-[11px] text-slate-400 font-medium normal-case">
                  Showing {visibleCases.length} of {filteredCases.length} — scroll karein, baaki apne aap load hongi
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {/* Action menu (fixed — table scroll me kat nahi sakta) */}
      {menu && menuRow && (
        <div
          style={{ position: "fixed", top: menu.top, bottom: menu.bottom, left: menu.left, transform: "translateX(-50%)" }}
          className="w-36 bg-white border border-slate-200 shadow-2xl rounded-lg z-[9999] overflow-hidden"
        >
          <button onClick={() => openCase(menuRow)} className="flex items-center gap-2 w-full px-4 py-2 hover:bg-slate-50 text-left text-[10px] font-bold text-slate-700 border-b">
            <RotateCcw size={12} /> REOPEN CASE
          </button>
          <button
            onClick={() => { setShowHistory(menuRow.ref_no); setMenu(null); }}
            className="flex items-center gap-2 w-full px-4 py-2 hover:bg-slate-50 text-left text-[10px] font-bold text-slate-700"
          >
            <History size={12} /> HISTORY
          </button>
        </div>
      )}

      {/* HistoryModal */}
      {showHistory && (
        <HistoryModal refNo={showHistory} onClose={() => setShowHistory(null)} />
      )}
    </div>
  );
}
