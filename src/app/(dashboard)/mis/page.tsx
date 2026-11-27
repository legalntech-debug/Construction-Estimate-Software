'use client';

import { useState, useMemo, useEffect, useLayoutEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { supabase } from '@/lib/supabase';
import { AlertCircle, Mail, MessageSquare } from 'lucide-react';

// Sub-components import karein
import MetricsBar from './components/MetricsBar';
import ActionMenu from './components/ActionMenu';
import AuthModal from './components/AuthModal';

interface MISRecord {
  id: string;
  ref_no: string;
  created_date: string;
  customer_name: string;
  client_name: string;
  client?: string;
  representative: string;
  case_type: string;
  fee_standard: number;
  status: 'Received' | 'Pending' | 'Waived';
  remark: string;
  client_plan_type?: 'BASIC' | 'PREMIUM';
  hours_elapsed?: number;
  account_status?: 'ACTIVE' | 'INACTIVE';
  mobile_no?: string;
  email_id?: string;
  estimates?: { user_id: string; }[];
  clients?: { mobile_no?: string; email_id?: string; };
  fee?: number;
  floor_details?: any;
  property_type?: string;
  property_address?: string;
  plot_area?: string;
  rate_per_sqft?: number;
  source_table?: 'mis_records' | 'service_records';
  record_category?: 'ESTIMATE' | 'SERVICE';
  // ✅ NEW: service_records ke fee columns
  user_payment?: number;
  user_service_fee?: number;
  // ✅ NEW
  uid?: string;                       // `${source_table}:${id}` — dono tables ki id takrane par bhi unique
  raw_status?: string;                // DB me jo status tha (reopen logic ke liye)
  twin?: { table: 'mis_records' | 'service_records'; id: string }; // same ref_no ki doosri table wali row
}

type EffStatus = 'PENDING' | 'RECEIVED' | 'WAIVED';

// ✅ FIX (status filter): DB me status NULL/blank/FINALIZED ho to dropdown "PENDING" dikhata tha,
// par filter/metrics usse Pending nahi maante the. Ab ek hi rule har jagah: RECEIVED / WAIVED ke alawa sab = PENDING.
const getEffectiveStatus = (s?: string | null): EffStatus => {
  const v = String(s || '').trim().toUpperCase();
  if (v === 'RECEIVED') return 'RECEIVED';
  if (v === 'WAIVED') return 'WAIVED';
  return 'PENDING';
};

const PAGE_SIZE = 80;           // ek baar me itni rows render hoti hain, scroll karne par aur aati hain
const DB_PAGE = 1000;           // Supabase ek request me max 1000 rows deta hai

// service_records me form_snapshot (bhari JSON) hota hai — MIS ko uski zaroorat nahi, isliye sirf zaroori columns mangwate hain
const SERVICE_WANTED_COLS = [
  'id', 'ref_no', 'user_id', 'created_at', 'created_date', 'case_type', 'customer_name', 'client_name',
  'representative', 'user_payment', 'user_service_fee', 'fee_standard', 'fee', 'status', 'property_type',
  'property_address', 'plot_area', 'mobile_no', 'email_id', 'remark',
];
const SERVICE_COLS_CACHE_KEY = 'mis_service_cols_v1';
let serviceSelectMemo: string | null = null;

async function getServiceSelect(): Promise<string> {
  if (serviceSelectMemo) return serviceSelectMemo;
  try {
    const cached = localStorage.getItem(SERVICE_COLS_CACHE_KEY);
    if (cached) return (serviceSelectMemo = cached);
  } catch {}
  try {
    const { data, error } = await supabase.from('service_records').select('*').limit(1);
    if (error || !data || data.length === 0) return '*';
    const keys = Object.keys(data[0] as any);
    const cols = SERVICE_WANTED_COLS.filter(c => keys.includes(c));
    if (!cols.includes('id') || !cols.includes('ref_no')) return '*';
    let sel = cols.join(',');
    // Buyer ka naam seedha JSON se (poora form_snapshot download kiye bina)
    if (keys.includes('form_snapshot')) sel += ',snap_buyer_name:form_snapshot->buyers->0->>name';
    serviceSelectMemo = sel;
    try { localStorage.setItem(SERVICE_COLS_CACHE_KEY, sel); } catch {}
    return sel;
  } catch {
    return '*';
  }
}

function clearServiceSelectCache() {
  serviceSelectMemo = null;
  try { localStorage.removeItem(SERVICE_COLS_CACHE_KEY); } catch {}
}

// 1000 se zyada rows hon to bhi sab aayen (pehle silently 1000 pe ruk jata tha)
async function fetchAllRows(table: 'mis_records' | 'service_records', select: string, ownerId: string | null): Promise<any[]> {
  const out: any[] = [];
  let from = 0;
  for (;;) {
    let q: any = supabase.from(table).select(select).order('id', { ascending: true }).range(from, from + DB_PAGE - 1);
    if (ownerId) q = q.eq('user_id', ownerId);
    const { data, error } = await q;
    if (error) throw error;
    out.push(...(data || []));
    if (!data || data.length < DB_PAGE) break;
    from += DB_PAGE;
  }
  return out;
}

// Row ko 2 line me hi dikhao (overlap nahi), poora text hover (title) par milta hai
const clampStyle: React.CSSProperties = {
  display: '-webkit-box',
  WebkitLineClamp: 2,
  WebkitBoxOrient: 'vertical',
  overflow: 'hidden',
  overflowWrap: 'anywhere',
  lineHeight: 1.25,
  whiteSpace: 'normal',
};

export default function MISPage() {
  const router = useRouter();
  const [records, setRecords] = useState<MISRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);   // cache dikh raha hai, background me fresh data aa raha hai
  const [busy, setBusy] = useState(false);               // broadcast ke dauran (table blank nahi hota)
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);

  // Page ko screen ki height me fit karne ke liye (table ke andar scroll)
  const rootRef = useRef<HTMLDivElement>(null);
  const [fitHeight, setFitHeight] = useState<number | undefined>(undefined);

  // Filter States
  const [filterRefNo, setFilterRefNo] = useState('');
  const [filterDate, setFilterDate] = useState('');
  const [filterClient, setFilterClient] = useState('');
  const [filterRepresentative, setFilterRepresentative] = useState('');
  const [filterCaseType, setFilterCaseType] = useState('ALL');
  const [filterStatus, setFilterStatus] = useState('ALL');

  const [activeMenuId, setActiveMenuId] = useState<string | null>(null);
  const [isAuthModalOpen, setIsAuthModalOpen] = useState(false);
  const [confirmPassword, setConfirmPassword] = useState('');
  const [recordToDelete, setRecordToDelete] = useState<string | null>(null);
  const [authError, setAuthError] = useState('');
  const [walletBalance, setWalletBalance] = useState<number>(100);
  const [userPlanType, setUserPlanType] = useState<string>('BASIC PLAN');
  const [userRole, setUserRole] = useState<string>('user');

  // ========== Fit to screen ==========
  useLayoutEffect(() => {
    const calc = () => {
      const el = rootRef.current;
      if (!el) return;
      const top = el.getBoundingClientRect().top;
      setFitHeight(Math.max(420, Math.floor(window.innerHeight - top - 16)));
    };
    calc();
    const t = setTimeout(calc, 300); // layout settle hone ke baad ek baar aur
    window.addEventListener('resize', calc);
    return () => {
      clearTimeout(t);
      window.removeEventListener('resize', calc);
    };
  }, []);

  // ========== Data Fetching ==========
  // Speed: (1) pichhla data cache se turant dikhao, (2) profile + columns parallel, (3) dono tables parallel,
  // (4) service_records se bhari form_snapshot download nahi hota, (5) same ref_no ki 2 rows ko 1 karke dikhate hain
  useEffect(() => {
    let alive = true;

    const buildRecords = (misData: any[], serviceData: any[]): MISRecord[] => {
      // 3. Estimate / MIS records
      const estimates: any[] = (misData || []).map((item: any) => ({
        ...item,
        uid: `mis_records:${item.id}`,
        source_table: 'mis_records' as const,
        record_category: 'ESTIMATE' as const,
        created_date: item.created_date || item.created_at,
        case_type: item.case_type || 'Estimate Case',
        fee_standard: item.fee_standard ?? item.fee ?? 0,
        raw_status: item.status,
        status: getEffectiveStatus(item.status),
        mobile_no: item.mobile_no || '',
        email_id: item.email_id || '',
      }));

      // ✅ FIX (double entry): deed draft ki ek hi ref_no mis_records AUR service_records, dono me hoti hai.
      // Pehle dono table jod diye jaate the, isliye ek draft 2 line me dikhta tha. Ab ref_no same ho to mis_records wali
      // row hi dikhate hain (usi me status hota hai) aur doosri ko `twin` ke roop me jod dete hain.
      const misByRef = new Map<string, any>();
      estimates.forEach((r) => {
        const k = String(r.ref_no || '').trim().toUpperCase();
        if (k) misByRef.set(k, r);
      });

      const services: any[] = [];
      (serviceData || []).forEach((item: any) => {
        let extractedBuyerName = item.customer_name || item.snap_buyer_name;
        if (!extractedBuyerName && item.form_snapshot) {
          try {
            const snapshot = typeof item.form_snapshot === 'string' ? JSON.parse(item.form_snapshot) : item.form_snapshot;
            if (snapshot?.buyers && Array.isArray(snapshot.buyers) && snapshot.buyers.length > 0) {
              extractedBuyerName = snapshot.buyers[0]?.name;
            }
          } catch (e) {
            console.error('Error parsing form_snapshot for buyer name', e);
          }
        }

        const fee = item.user_payment ?? item.user_service_fee ?? item.fee_standard ?? item.fee ?? 0;
        const createdDate = item.created_date || item.created_at;

        const key = String(item.ref_no || '').trim().toUpperCase();
        const twin = key ? misByRef.get(key) : undefined;
        if (twin) {
          twin.twin = { table: 'service_records', id: item.id };
          if (!twin.fee_standard && fee) twin.fee_standard = fee;
          if (!twin.created_date && createdDate) twin.created_date = createdDate;
          return; // duplicate line nahi banani
        }

        services.push({
          ...item,
          uid: `service_records:${item.id}`,
          customer_name: extractedBuyerName || item.buyer_name || item.buyer || item.client_name || 'N/A',
          source_table: 'service_records' as const,
          record_category: 'SERVICE' as const,
          created_date: createdDate || new Date().toISOString(),
          case_type: item.case_type || 'DEED_DRAFT',
          fee_standard: fee,
          raw_status: item.status,
          status: getEffectiveStatus(item.status),
          mobile_no: item.mobile_no || '',
          email_id: item.email_id || '',
        });
      });

      const combined = [...estimates, ...services];
      combined.sort((x, y) => new Date(y.created_date).getTime() - new Date(x.created_date).getTime());
      return combined as MISRecord[];
    };

    const load = async () => {
      try {
        // getSession() local hai (network call nahi) — getUser() se kaafi tez
        const { data: { session } } = await supabase.auth.getSession();
        const user = session?.user;
        if (!user) { if (alive) setLoading(false); return; }

        const cacheKey = `mis_cache_v2_${user.id}`;

        // 1. Cache se turant dikhao
        try {
          const raw = sessionStorage.getItem(cacheKey);
          if (raw) {
            const cached = JSON.parse(raw);
            if (alive && Array.isArray(cached?.records) && cached.records.length > 0) {
              setRecords(cached.records);
              setLoading(false);
              if (cached.profile) {
                setWalletBalance(cached.profile.wallet_balance || 0);
                setUserPlanType(cached.profile.plan_type || 'BASIC PLAN');
                setUserRole(cached.profile.role || 'user');
              }
            }
          }
        } catch {}

        if (alive) setRefreshing(true);

        // 2. Profile + service columns parallel
        const [profileRes, serviceSelect] = await Promise.all([
          supabase.from('profiles').select('wallet_balance, role, plan_type').eq('id', user.id).single(),
          getServiceSelect(),
        ]);
        const profile: any = profileRes.data;
        if (profile && alive) {
          setWalletBalance(profile.wallet_balance || 0);
          setUserPlanType(profile.plan_type || 'BASIC PLAN');
          setUserRole(profile.role || 'user');
        }
        const isAdmin = profile?.role === 'admin';
        const ownerId = isAdmin ? null : user.id;

        // 3. Dono tables parallel
        const fetchService = async () => {
          try {
            return await fetchAllRows('service_records', serviceSelect, ownerId);
          } catch (e) {
            if (serviceSelect !== '*') {
              clearServiceSelectCache();
              return await fetchAllRows('service_records', '*', ownerId);
            }
            throw e;
          }
        };
        const [misData, serviceData] = await Promise.all([
          fetchAllRows('mis_records', '*', ownerId),
          fetchService(),
        ]);

        if (!alive) return;
        const combined = buildRecords(misData, serviceData);
        setRecords(combined);

        try {
          sessionStorage.setItem(cacheKey, JSON.stringify({
            records: combined,
            profile: profile ? { wallet_balance: profile.wallet_balance, plan_type: profile.plan_type, role: profile.role } : null,
            ts: Date.now(),
          }));
        } catch {}
      } catch (err) {
        console.error(err);
      } finally {
        if (alive) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    };

    load();
    return () => { alive = false; };
  }, []);

  // ========== Create Entry ==========
  const handleCreateClick = () => {
    if (walletBalance < 100) {
      alert("Access Denied: Wallet balance is less than ₹100. Please recharge first.");
      return;
    }
    router.push('/estimate');
  };

  // ========== Case Type Normalizer ==========
  // DB me "CONSTRUCTION_PLAN" hai, dropdown me "CONSTRUCTION PLAN" — dono ko match karne ke liye
  const normalizeCaseType = (val: string) =>
    (val || "").toUpperCase().replace(/_/g, ' ').replace(/\s+/g, ' ').trim();

  // ========== Filtered Records ==========
  const filteredRecords = useMemo(() => {
    return records.filter(rec => {
      const matchRef = (rec.ref_no || "").toLowerCase().includes(filterRefNo.toLowerCase());

      let formattedDateStr = "";
      if (rec.created_date) {
        const d = new Date(rec.created_date);
        const day = String(d.getDate()).padStart(2, '0');
        const month = String(d.getMonth() + 1).padStart(2, '0');
        const year = d.getFullYear();
        formattedDateStr = `${day}/${month}/${year} ${year}-${month}-${day}`.toLowerCase();
      }
      const matchDate = formattedDateStr.includes(filterDate.toLowerCase());

      const matchClient = (rec.client_name || "").toLowerCase().includes(filterClient.toLowerCase());
      const matchRep = (rec.representative || "").toLowerCase().includes(filterRepresentative.toLowerCase());

      // ✅ FIX: exact match + normalization
      const matchCase =
        filterCaseType === 'ALL' ||
        normalizeCaseType(rec.case_type || "") === normalizeCaseType(filterCaseType);

      // ✅ FIX: blank/NULL status wali rows ko bhi Pending filter me lo (dropdown me wo PENDING hi dikhti hain)
      const matchStatus =
        filterStatus === 'ALL' ||
        getEffectiveStatus(rec.status) === filterStatus.toUpperCase();

      return matchRef && matchDate && matchClient && matchRep && matchCase && matchStatus;
    });
  }, [records, filterRefNo, filterDate, filterClient, filterRepresentative, filterCaseType, filterStatus]);

  // Sirf screen ke hisse ki rows render hoti hain (bade data par page tez rehta hai)
  useEffect(() => {
    setVisibleCount(PAGE_SIZE);
  }, [filterRefNo, filterDate, filterClient, filterRepresentative, filterCaseType, filterStatus]);

  const visibleRecords = useMemo(() => filteredRecords.slice(0, visibleCount), [filteredRecords, visibleCount]);

  const handleBodyScroll = (e: React.UIEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    if (el.scrollTop + el.clientHeight >= el.scrollHeight - 300) {
      setVisibleCount((c) => (c < filteredRecords.length ? c + PAGE_SIZE : c));
    }
  };

  // ========== Metrics ==========
  const metrics = useMemo(() => {
    return filteredRecords.reduce((acc, curr) => {
      const currentStatus = getEffectiveStatus(curr.status);
      const fee = (curr.fee_standard || 0);

      acc.total += fee;
      acc.count += 1;
      if (currentStatus === 'RECEIVED') acc.received += fee;
      if (currentStatus === 'PENDING') acc.pending += fee;
      if (currentStatus === 'WAIVED') acc.waived += fee;

      return acc;
    }, { total: 0, received: 0, pending: 0, waived: 0, count: 0 });
  }, [filteredRecords]);

  // ========== Update Status ==========
  const updateStatus = async (uid: string, newStatus: string) => {
    try {
      setActiveMenuId(null);

      const { data: { user } } = await supabase.auth.getUser();
      if (!user) {
        alert("⚠️ CRITICAL SECURITY WARNING: Session expired. Action blocked.");
        return;
      }

      const exactUppercaseStatus = newStatus.toUpperCase();

      if (exactUppercaseStatus === 'WAIVED') {
        const verifyWaived = confirm("WARNING: Are you sure you want to mark this consulting fee as WAIVED? This will immediately affect revenue metrics.");
        if (!verifyWaived) return;
      }

      const targetRecord = records.find(r => r.uid === uid);
      if (!targetRecord) return;
      const targetTable = targetRecord.source_table || 'mis_records';

      const { data, error } = await supabase
        .from(targetTable)
        .update({ status: exactUppercaseStatus })
        .eq('id', targetRecord.id)
        .select();

      if (error) throw error;

      if (!data || data.length === 0) {
        alert("⚠️ DATABASE WRITE FAILED: Row match query executed but 0 records updated in DB ledger. Please check RLS or connection state.");
        return;
      }

      setRecords(prev =>
        prev.map(r =>
          r.uid === uid ? { ...r, status: exactUppercaseStatus as any, raw_status: exactUppercaseStatus } : r
        )
      );
    } catch (error: any) {
      alert("Error processing mutation status updates: " + error.message);
    }
  };

  // ========== Reopen ==========
  const handleReopen = async (record: any) => {
    try {
      let parsedFloorDetails = record.floor_details;
      if (typeof record.floor_details === 'string') {
        try {
          parsedFloorDetails = JSON.parse(record.floor_details);
        } catch (e) {
          parsedFloorDetails = {};
        }
      }

      const currentStatus = String(record.raw_status ?? record.status ?? "").trim().toUpperCase();
      const isPaidAlready = currentStatus === "RECEIVED" || currentStatus === "PAID" || currentStatus === "SUCCESS";

      const reopenData = {
        id: record.id,
        ref_no: record.ref_no,
        customer_name: record.customer_name || "",
        client_name: record.client_name || "",
        representative: record.representative || "",
        case_type: record.case_type || "",
        estimate_type: record.case_type || "",
        property_type: record.property_type || "HOUSE",
        total_value: record.fee_standard || record.fee || 0,
        fee_standard: record.fee_standard || record.fee || 0,
        property_address: record.property_address || "",
        plot_area: record.plot_area || "",
        floor_details: parsedFloorDetails,
        rate_per_sqft: record.rate_per_sqft || 0,
        mobile_no: record.mobile_no || record.clients?.mobile_no || "",
        email_id: record.email_id || record.clients?.email_id || "",
        status: currentStatus,
        isAlreadyPaid: isPaidAlready,
        is_paid: isPaidAlready,
        name: record.customer_name || "",
        address: record.property_address || "",
        client: record.client_name || ""
      };

      const caseTypeUpper = (record.case_type || "").trim().toUpperCase();

      if (caseTypeUpper.includes("RENOVATION")) {
        localStorage.setItem("renovationEstimatePreview", JSON.stringify(reopenData));
        window.location.href = "/renovation-estimate";
      } else {
        localStorage.setItem("estimatePreview", JSON.stringify(reopenData));
        window.location.href = "/estimate";
      }
    } catch (err: any) {
      alert("Failed to reopen case: " + err.message);
    }
  };

  // ========== Archive (Delete) ==========
  const handleArchive = (id: string) => {
    setRecordToDelete(id);
    setConfirmPassword('');
    setAuthError('');
    setIsAuthModalOpen(true);
  };

  const executeSecureDelete = async () => {
    if (!recordToDelete) return;
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user || !user.email) {
        setAuthError("User session not found.");
        return;
      }

      const { error: authErrorCheck } = await supabase.auth.signInWithPassword({
        email: user.email,
        password: confirmPassword,
      });

      if (authErrorCheck) {
        setAuthError("Incorrect password. Deletion aborted.");
        return;
      }

      // ✅ FIX: Dynamic table resolution (mis_records ya service_records)
      const targetRecord = records.find(r => r.uid === recordToDelete);
      if (!targetRecord) throw new Error("Record not found.");
      const targetTable = targetRecord.source_table || 'mis_records';

      const { error: deleteError } = await supabase
        .from(targetTable)
        .delete()
        .eq('id', targetRecord.id);

      if (deleteError) throw deleteError;

      // Same ref_no ki doosri table wali row bhi hatao, warna wo MIS me dobara dikhne lagti hai
      if (targetRecord.twin) {
        const { error: twinError } = await supabase
          .from(targetRecord.twin.table)
          .delete()
          .eq('id', targetRecord.twin.id);
        if (twinError) console.error('Twin record delete failed:', twinError);
      }

      setRecords(prev => prev.filter(r => r.uid !== recordToDelete));
      setIsAuthModalOpen(false);
      setRecordToDelete(null);
      setConfirmPassword('');
      alert("Record permanently deleted.");
    } catch (err: any) {
      setAuthError(err.message || "Deletion failed.");
    }
  };

  // ========== WhatsApp Broadcast ==========
  const triggerWhatsAppBroadcast = async () => {
    try {
      setBusy(true);

      const { data: { user } } = await supabase.auth.getUser();
      let loggedInUserName = "Admin / Executive";
      let loggedInUserMobile = "";

      if (user) {
        const { data: userProfile } = await supabase
          .from('profiles')
          .select('full_name, mobile')
          .eq('id', user.id)
          .maybeSingle();

        if (userProfile) {
          loggedInUserName = userProfile.full_name || "Admin";
          loggedInUserMobile = userProfile.mobile || "";
        } else {
          loggedInUserName = user.user_metadata?.full_name || user.email?.split('@')[0] || "Admin";
        }
      }

      let targetRecords = filteredRecords.filter(r => {
        const s = String(r.status || "").trim().toUpperCase();
        return s === 'PENDING' || s === 'FINALIZED';
      });

      if (targetRecords.length === 0) {
        targetRecords = records.filter(r => {
          const s = String(r.status || "").trim().toUpperCase();
          return s === 'PENDING' || s === 'FINALIZED';
        });
      }

      if (targetRecords.length === 0) {
        alert("⚠️ No pending or finalized cases found based on the current filter/view!");
        setBusy(false);
        return;
      }

      const groupedMap: { [key: string]: any[] } = {};

      targetRecords.forEach(record => {
        const clientGroupKey = record.client_name || record.customer_name || record.client || "Valued Client";
        const repName = record.representative || "General";
        const groupKey = `${clientGroupKey}_|_${repName}`;

        if (!groupedMap[groupKey]) groupedMap[groupKey] = [];
        groupedMap[groupKey].push(record);
      });

      let broadcastCount = 0;
      let emailFallbackCount = 0;

      for (const groupKey of Object.keys(groupedMap)) {
        const [clientName, repName] = groupKey.split('_|_');
        const recordsGroup = groupedMap[groupKey];

        let targetMobile = "";
        let targetEmail = "";

        for (const rec of recordsGroup) {
          if (rec.mobile_no) targetMobile = rec.mobile_no;
          if (rec.email_id) targetEmail = rec.email_id;
          if (targetMobile && targetEmail) break;

          if (rec.clients?.mobile_no) targetMobile = rec.clients.mobile_no;
          if (rec.clients?.email_id) targetEmail = rec.clients.email_id;
        }

        if ((!targetMobile || !targetEmail) && clientName !== "Valued Client") {
          try {
            const { data: clientDbData } = await supabase
              .from('clients')
              .select('mobile_no, email_id')
              .ilike('client_name', `%${clientName}%`)
              .maybeSingle();

            if (clientDbData) {
              if (!targetMobile && clientDbData.mobile_no) targetMobile = clientDbData.mobile_no;
              if (!targetEmail && clientDbData.email_id) targetEmail = clientDbData.email_id;
            }
          } catch (e) {}
        }

        if (!targetMobile && repName && repName !== "General") {
          try {
            const { data: repClientData } = await supabase
              .from('clients')
              .select('mobile_no, email_id')
              .ilike('representative_name', `%${repName}%`)
              .maybeSingle();

            if (repClientData) {
              if (repClientData.mobile_no) targetMobile = repClientData.mobile_no;
              if (repClientData.email_id && !targetEmail) targetEmail = repClientData.email_id;
            } else {
              const { data: repProfileData } = await supabase
                .from('profiles')
                .select('mobile, email')
                .ilike('full_name', `%${repName}%`)
                .maybeSingle();

              if (repProfileData) {
                if (repProfileData.mobile) targetMobile = repProfileData.mobile;
                if (repProfileData.email && !targetEmail) targetEmail = repProfileData.email;
              }
            }
          } catch (e) {}
        }

        let totalPendingFee = 0;
        recordsGroup.forEach(rec => {
          const fee = parseFloat(rec.fee_standard || rec.fee || 0);
          if (!isNaN(fee)) totalPendingFee += fee;
        });

        let message = `Hello ${clientName} ${repName},\n\n`;
        message += `Here is the summary of your Pending Cases list (${repName}):\n\n`;
        message += `REF NO | DATE | CUSTOMER | TYPE | FEE | STATUS\n`;
        message += `--------------------------------------------------\n`;

        recordsGroup.forEach((rec, index) => {
          const ref = rec.ref_no || 'N/A';
          const date = rec.created_date ? new Date(rec.created_date).toLocaleDateString('en-GB') : 'N/A';
          const customer = rec.customer_name || 'N/A';
          const type = rec.case_type || 'Standard';
          const fee = rec.fee_standard || rec.fee || 0;
          const status = rec.status || 'Pending';
          message += `${index + 1}. ${ref} | ${date} | ${customer} | ${type} | ₹${fee} | ${status}\n`;
        });

        message += `--------------------------------------------------\n`;
        message += `Total Pending Cases: ${recordsGroup.length}\n`;
        message += `Total Pending Amount: ₹${totalPendingFee.toLocaleString('en-IN')}\n\n`;
        message += `Please review and clear the dues at your earliest convenience.\n\n`;
        message += `Thanks & Regards,\n`;
        message += `${loggedInUserName}`;
        if (loggedInUserMobile) message += `\n📞 ${loggedInUserMobile}`;

        const cleanMobile = String(targetMobile || "").replace(/\D/g, '');

        if (cleanMobile.length >= 10) {
          const encodedMessage = encodeURIComponent(message);
          const whatsappUrl = `https://wa.me/91${cleanMobile}?text=${encodedMessage}`;
          window.open(whatsappUrl, '_blank');
          broadcastCount++;
        } else if (targetEmail && targetEmail.includes('@')) {
          const emailSubject = encodeURIComponent(`Pending Cases Summary - ${clientName}`);
          const emailBody = encodeURIComponent(message);
          const mailtoUrl = `mailto:${targetEmail}?subject=${emailSubject}&body=${emailBody}`;
          window.open(mailtoUrl, '_blank');
          emailFallbackCount++;
        }
      }

      if (broadcastCount > 0 || emailFallbackCount > 0) {
        alert(`✅ Broadcast sent successfully!\n- WhatsApp opened: ${broadcastCount}\n- Email fallback opened: ${emailFallbackCount}`);
      } else {
        alert("⚠️ Could not send broadcast. Please ensure valid mobile numbers or email IDs are saved in the database.");
      }
    } catch (error: any) {
      alert("An error occurred while generating the broadcast.");
    } finally {
      setBusy(false);
    }
  };

  // ========== Email Broadcast ==========
  const triggerEmailBroadcast = async () => {
    try {
      setBusy(true);

      const { data: { user } } = await supabase.auth.getUser();
      let loggedInUserName = "Admin / Executive";
      let loggedInUserEmail = "";
      let loggedInUserMobile = "";

      if (user) {
        const { data: userProfile } = await supabase
          .from('profiles')
          .select('full_name, mobile, email')
          .eq('id', user.id)
          .maybeSingle();

        if (userProfile) {
          loggedInUserName = userProfile.full_name || "Admin";
          loggedInUserEmail = userProfile.email || user.email || "";
          loggedInUserMobile = userProfile.mobile || "";
        } else {
          loggedInUserName = user.user_metadata?.full_name || user.email?.split('@')[0] || "Admin";
          loggedInUserEmail = user.email || "";
        }
      }

      let targetRecords = filteredRecords.filter(r => {
        const s = String(r.status || "").trim().toUpperCase();
        return s === 'PENDING' || s === 'FINALIZED';
      });

      if (targetRecords.length === 0) {
        targetRecords = records.filter(r => {
          const s = String(r.status || "").trim().toUpperCase();
          return s === 'PENDING' || s === 'FINALIZED';
        });
      }

      if (targetRecords.length === 0) {
        alert("⚠️ No pending or finalized cases found based on the current filter/view!");
        setBusy(false);
        return;
      }

      const groupedMap: { [key: string]: any[] } = {};

      targetRecords.forEach(record => {
        const clientGroupKey = record.client_name || record.customer_name || record.client || "Valued Client";
        const repName = record.representative || "General";
        const groupKey = `${clientGroupKey}_|_${repName}`;

        if (!groupedMap[groupKey]) groupedMap[groupKey] = [];
        groupedMap[groupKey].push(record);
      });

      let emailCount = 0;

      for (const groupKey of Object.keys(groupedMap)) {
        const [clientName, repName] = groupKey.split('_|_');
        const recordsGroup = groupedMap[groupKey];

        let targetEmail = "";

        for (const rec of recordsGroup) {
          if (rec.email_id) { targetEmail = rec.email_id; break; }
          if (rec.clients?.email_id) { targetEmail = rec.clients.email_id; break; }
        }

        if (!targetEmail && clientName !== "Valued Client") {
          try {
            const { data: clientDbData } = await supabase
              .from('clients')
              .select('email_id')
              .ilike('client_name', `%${clientName}%`)
              .maybeSingle();

            if (clientDbData?.email_id) targetEmail = clientDbData.email_id;
          } catch (e) {}
        }

        if (!targetEmail || !targetEmail.includes('@')) continue;

        let totalPendingFee = 0;
        recordsGroup.forEach(rec => {
          const fee = parseFloat(rec.fee_standard || rec.fee || 0);
          if (!isNaN(fee)) totalPendingFee += fee;
        });

        let emailBody = `Hello ${clientName},\n\n`;
        emailBody += `Here is the summary of your Pending Cases (Representative: ${repName}):\n\n`;
        emailBody += `REF NO | DATE | CUSTOMER | TYPE | FEE | STATUS\n`;
        emailBody += `--------------------------------------------------\n`;

        recordsGroup.forEach((rec, index) => {
          const ref = rec.ref_no || 'N/A';
          const date = rec.created_date ? new Date(rec.created_date).toLocaleDateString('en-GB') : 'N/A';
          const customer = rec.customer_name || 'N/A';
          const type = rec.case_type || 'Standard';
          const fee = rec.fee_standard || rec.fee || 0;
          const status = rec.status || 'Pending';
          emailBody += `${index + 1}. ${ref} | ${date} | ${customer} | ${type} | ₹${fee} | ${status}\n`;
        });

        emailBody += `--------------------------------------------------\n`;
        emailBody += `Total Pending Cases: ${recordsGroup.length}\n`;
        emailBody += `Total Pending Amount: ₹${totalPendingFee.toLocaleString('en-IN')}\n\n`;
        emailBody += `Please review and clear the dues at your earliest convenience.\n\n`;
        emailBody += `Thanks & Regards,\n`;
        emailBody += `${loggedInUserName}`;
        if (loggedInUserMobile) emailBody += `\n📞 ${loggedInUserMobile}`;
        if (loggedInUserEmail) emailBody += `\n✉️ ${loggedInUserEmail}`;

        const emailSubject = `Pending Cases Summary - ${clientName} (${repName})`;

        const choice = window.prompt(
          `Recipient Email: ${targetEmail}\n\nChoose your preferred email client:\nType 'gmail' for Google Gmail\nType 'outlook' for Microsoft Outlook\n(Click 'Cancel' to skip)`,
          'gmail'
        );

        if (!choice) continue;

        let emailUrl = "";
        const lowerChoice = choice.trim().toLowerCase();

        if (lowerChoice.includes('gmail')) {
          emailUrl = `https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(targetEmail)}&su=${encodeURIComponent(emailSubject)}&body=${encodeURIComponent(emailBody)}`;
        } else {
          emailUrl = `https://outlook.office.com/mail/deeplink/compose?to=${encodeURIComponent(targetEmail)}&subject=${encodeURIComponent(emailSubject)}&body=${encodeURIComponent(emailBody)}`;
        }

        window.open(emailUrl, '_blank');
        emailCount++;
      }

      if (emailCount > 0) {
        alert(`✅ Email composer opened successfully for ${emailCount} recipient(s)!`);
      } else {
        alert("⚠️ No valid emails found to broadcast.");
      }
    } catch (error: any) {
      alert("An error occurred while generating the email broadcast.");
    } finally {
      setBusy(false);
    }
  };

  // ========== Excel Download ==========
  const downloadExcel = () => {
    if (filteredRecords.length === 0) {
      alert("⚠️ No records available to export. Please adjust your filters.");
      return;
    }

    const headers = [
      "Ref No", "Date", "Customer Name", "Client", "Representative",
      "Case Type", "Fee Standard", "Status", "Remark", "Mobile No", "Email ID",
    ];

    const rows = filteredRecords.map((rec) => {
      const cleanName = (rec.customer_name || "")
        .split(/s\/o|d\/o|w\/o/i)[0]
        .replace(/[,.-]+$/, "")
        .trim();

      const dateStr = rec.created_date
        ? new Date(rec.created_date).toLocaleDateString("en-GB")
        : "";

      return [
        rec.ref_no || "",
        dateStr,
        cleanName,
        rec.client_name || "",
        rec.representative || "",
        rec.case_type || "",
        rec.fee_standard || 0,
        (rec.status || "PENDING").toUpperCase(),
        rec.remark || "",
        rec.mobile_no || "",
        rec.email_id || "",
      ];
    });

    const totals = filteredRecords.reduce(
      (acc, curr) => {
        const fee = curr.fee_standard || 0;
        const status = (curr.status || "").toUpperCase();
        acc.total += fee;
        if (status === "RECEIVED") acc.received += fee;
        if (status === "PENDING") acc.pending += fee;
        if (status === "WAIVED") acc.waived += fee;
        return acc;
      },
      { total: 0, received: 0, pending: 0, waived: 0 }
    );

    const escapeCSV = (val: any) => {
      const str = String(val ?? "");
      if (str.includes(",") || str.includes('"') || str.includes("\n")) {
        return `"${str.replace(/"/g, '""')}"`;
      }
      return str;
    };

    let csv = "\uFEFF";
    csv += headers.map(escapeCSV).join(",") + "\n";
    rows.forEach((row) => {
      csv += row.map(escapeCSV).join(",") + "\n";
    });

    csv += "\n";
    csv += `"SUMMARY","","","","","","","","","",""\n`;
    csv += `"Total Records","${filteredRecords.length}","","","","","","","","",""\n`;
    csv += `"Total Value Stream","${totals.total}","","","","","","","","",""\n`;
    csv += `"Collections Realized","${totals.received}","","","","","","","","",""\n`;
    csv += `"Outstanding Escrow","${totals.pending}","","","","","","","","",""\n`;
    csv += `"Waived Revenue","${totals.waived}","","","","","","","","",""\n`;

    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    const today = new Date().toISOString().split("T")[0];
    link.href = url;
    link.download = `MIS_Report_${today}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };


  const hasMore = visibleRecords.length < filteredRecords.length;

  // ========== JSX ==========
  return (
    <div
      ref={rootRef}
      style={fitHeight ? { height: fitHeight } : undefined}
      className="flex flex-col gap-3 max-w-[1600px] mx-auto p-2 bg-slate-50 overflow-hidden"
    >

      {/* Header Panel */}
      <div className="shrink-0 flex flex-col md:flex-row items-center justify-between gap-3 bg-white px-5 py-3 rounded border border-slate-200 shadow-xs">
        <h1 className="text-sm font-black tracking-wider text-slate-800 uppercase">
          MIS Analytics Engine
          {refreshing && <span className="ml-3 text-[10px] font-semibold normal-case text-slate-400">updating…</span>}
        </h1>
        <div className="flex flex-wrap items-center justify-center gap-2 w-full md:w-auto">
          {(userPlanType === 'PREMIUM PLAN' || userRole === 'admin') && (
            <>
              <button onClick={triggerWhatsAppBroadcast} disabled={loading || busy} className="bg-green-600 hover:bg-green-700 disabled:opacity-60 text-white px-3 py-2 rounded-md font-medium text-xs flex items-center gap-1.5 flex-1 md:flex-initial justify-center">
                💬 <span className="hidden sm:inline">WHATSAPP</span> BROADCAST
              </button>
              <button onClick={triggerEmailBroadcast} disabled={loading || busy} className="bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white px-3 py-2 rounded-md font-medium text-xs flex items-center gap-1.5 flex-1 md:flex-initial justify-center">
                ✉️ <span className="hidden sm:inline">EMAIL</span> BROADCAST
              </button>
              <button onClick={downloadExcel} disabled={loading || busy} className="bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 text-white px-3 py-2 rounded-md font-medium text-xs flex items-center gap-1.5 flex-1 md:flex-initial justify-center">
                📊 <span className="hidden sm:inline">DOWNLOAD</span> EXCEL
              </button>
            </>
          )}

          <button onClick={handleCreateClick} className="bg-blue-950 hover:bg-slate-900 text-white text-[10px] font-bold uppercase px-3 py-2 rounded transition-all tracking-wider flex-1 md:flex-initial justify-center">
            + Create Entry
          </button>
        </div>
      </div>

      <div className="shrink-0">
        <MetricsBar metrics={metrics} />
      </div>

      {/* ========== MOBILE VIEW (apne andar scroll hota hai) ========== */}
      <div className="md:hidden flex-1 min-h-0 overflow-y-auto space-y-3" onScroll={handleBodyScroll}>
        <div className="bg-white border border-slate-200 rounded-lg p-3 shadow-xs space-y-2">
          <div className="text-[10px] font-black text-slate-400 uppercase tracking-wider">Quick Filters (Mobile)</div>

          <div className="grid grid-cols-2 gap-2">
            <input
              type="text"
              value={filterRefNo}
              onChange={e => setFilterRefNo(e.target.value)}
              placeholder="Search Ref No..."
              className="bg-slate-50 border border-slate-200 rounded px-2.5 py-1.5 text-xs text-slate-800 uppercase font-bold focus:outline-none focus:border-blue-500"
            />
            <input
              type="text"
              value={filterClient}
              onChange={e => setFilterClient(e.target.value)}
              placeholder="Client Name..."
              className="bg-slate-50 border border-slate-200 rounded px-2.5 py-1.5 text-xs text-slate-800 uppercase font-bold focus:outline-none focus:border-blue-500"
            />
          </div>

          <div className="grid grid-cols-2 gap-2">
            <select
              value={filterCaseType}
              onChange={e => setFilterCaseType(e.target.value)}
              className="bg-slate-50 border border-slate-200 rounded px-2 py-1.5 text-xs text-slate-800 uppercase font-bold focus:outline-none focus:border-blue-500"
            >
              <option value="ALL">All Case Types</option>
              <option value="NEW CONSTRUCTION">New Construction</option>
              <option value="RENOVATION">Renovation</option>
              <option value="ROUTE MAP">Route Map</option>
              <option value="CONSTRUCTION PLAN">Construction Plan</option>
              <option value="DEED_DRAFT">Deed Drafting</option>
            </select>

            <select
              value={filterStatus}
              onChange={e => setFilterStatus(e.target.value)}
              className="bg-slate-50 border border-slate-200 rounded px-2 py-1.5 text-xs text-slate-800 uppercase font-bold focus:outline-none focus:border-blue-500"
            >
              <option value="ALL">All Status</option>
              <option value="PENDING">Pending</option>
              <option value="RECEIVED">Received</option>
              <option value="WAIVED">Waived</option>
            </select>
          </div>
        </div>

        {loading ? (
          <div className="bg-white p-4 rounded text-center text-slate-400 text-xs">Syncing active engine tables...</div>
        ) : filteredRecords.length === 0 ? (
          <div className="bg-white p-6 rounded text-center text-slate-400 text-xs flex flex-col items-center gap-1">
            <AlertCircle size={16} /><span>No logs match current search fields.</span>
          </div>
        ) : (
          visibleRecords.map((rec) => {
            const cleanName = (rec.customer_name || "").split(/s\/o|d\/o|w\/o/i)[0].replace(/[,.-]+$/, "").trim().toUpperCase();
            const effStatus = getEffectiveStatus(rec.status);
            return (
              <div key={rec.uid} className="bg-white border border-slate-200 rounded-lg p-3.5 shadow-xs space-y-2.5">
                <div className="flex items-center justify-between text-[11px] border-b border-slate-100 pb-2">
                  <span className="font-mono font-bold text-blue-700 break-all">{rec.ref_no}</span>
                  <span className="text-slate-500 shrink-0 ml-2">{rec.created_date ? new Date(rec.created_date).toLocaleDateString('en-GB') : "-"}</span>
                </div>

                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-black text-slate-900 uppercase break-words min-w-0">{cleanName}</span>
                    <span className="text-xs font-black text-slate-900 shrink-0">₹{(rec.fee_standard || 0).toLocaleString('en-IN')}</span>
                  </div>

                  <div className="grid grid-cols-2 gap-1 text-[11px] text-slate-600 font-medium">
                    <div className="break-words"><span className="text-slate-400">Client:</span> {rec.client_name ? rec.client_name.toUpperCase() : "N/A"}</div>
                    <div className="break-words"><span className="text-slate-400">Rep:</span> {rec.representative ? rec.representative.toUpperCase() : "N/A"}</div>
                  </div>

                  <div className="text-[11px] text-slate-500 font-medium">
                    <span className="text-slate-400">Type:</span> {rec.case_type ? rec.case_type.toUpperCase() : "N/A"}
                  </div>
                </div>

                <div className="flex items-center justify-between pt-2 border-t border-slate-100 gap-2">
                  <select
                    value={effStatus}
                    onChange={(e) => updateStatus(String(rec.uid), e.target.value)}
                    className={`px-2 py-1 rounded font-black uppercase text-[10px] cursor-pointer outline-none border flex-1 ${
                      effStatus === 'RECEIVED' ? 'bg-emerald-100 text-emerald-600 border-emerald-200' :
                      effStatus === 'WAIVED' ? 'bg-slate-100 text-slate-600 border-slate-200' :
                      'bg-red-100 text-red-600 border-red-200'
                    }`}
                  >
                    <option value="PENDING" className="text-red-600 font-bold bg-white">PENDING</option>
                    <option value="RECEIVED" className="text-emerald-600 font-bold bg-white">RECEIVED</option>
                    <option value="WAIVED" className="text-slate-600 font-bold bg-white">WAIVED</option>
                  </select>

                  <div className="flex items-center gap-1">
                    {rec.mobile_no && <a href={`https://wa.me/91${rec.mobile_no}`} target="_blank" className="p-1.5 bg-emerald-50 text-emerald-600 rounded border border-emerald-200"><MessageSquare size={14} /></a>}
                    {rec.email_id && <a href={`mailto:${rec.email_id}`} className="p-1.5 bg-blue-50 text-blue-600 rounded border border-blue-200"><Mail size={14} /></a>}

                    <button
                      onClick={() => setActiveMenuId(activeMenuId === rec.uid ? null : (rec.uid as string))}
                      className="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-slate-800 text-[10px] font-bold rounded border border-slate-300"
                    >
                      Actions ▾
                    </button>
                  </div>
                </div>

                {activeMenuId === rec.uid && (
                  <div className="flex gap-2 pt-2 border-t border-dashed border-slate-200">
                    <button onClick={() => handleReopen(rec)} className="flex-1 bg-blue-50 hover:bg-blue-100 text-blue-700 py-1.5 rounded text-[10px] font-bold border border-blue-200">
                      Reopen / Edit
                    </button>
                    <button onClick={() => handleArchive(rec.uid as string)} className="flex-1 bg-red-50 hover:bg-red-100 text-red-700 py-1.5 rounded text-[10px] font-bold border border-red-200">
                      Delete
                    </button>
                  </div>
                )}
              </div>
            );
          })
        )}
        {hasMore && (
          <button onClick={() => setVisibleCount(c => c + PAGE_SIZE)} className="w-full py-2 text-xs font-bold text-blue-700 bg-white border border-slate-200 rounded">
            Show more ({filteredRecords.length - visibleRecords.length} left)
          </button>
        )}
      </div>

      {/* ========== DESKTOP VIEW — screen me fit, table ke andar hi scroll, header sticky ========== */}
      <div
        className="hidden md:block flex-1 min-h-0 bg-white border border-slate-300 rounded shadow-xs overflow-auto"
        onScroll={handleBodyScroll}
      >
        <table className="w-full text-left border-collapse table-fixed min-w-[1300px]">
          <thead>
            <tr className="bg-blue-950 text-white text-[11px] font-extrabold tracking-wider uppercase border-b border-blue-900">
              <th className="sticky top-0 z-20 bg-blue-950 p-2 border-r border-blue-900 w-[14%] text-center">
                <input
                  type="text"
                  value={filterRefNo}
                  onChange={e => setFilterRefNo(e.target.value)}
                  placeholder="REF NO"
                  className="w-full bg-transparent placeholder-blue-200/60 text-white uppercase text-[11px] font-black focus:outline-none tracking-wider text-center"
                />
              </th>

              <th className="sticky top-0 z-20 bg-blue-950 p-2 border-r border-blue-900 w-[10%] text-center">
                <input
                  type="text"
                  value={filterDate}
                  onChange={e => setFilterDate(e.target.value)}
                  placeholder="DATE (DD/MM)"
                  className="w-full bg-transparent placeholder-blue-200/60 text-white uppercase text-[11px] font-black focus:outline-none tracking-wider text-center"
                />
              </th>

              <th className="sticky top-0 z-20 bg-blue-950 p-3 border-r border-blue-900 w-[16%] text-center">CUSTOMER NAME</th>

              <th className="sticky top-0 z-20 bg-blue-950 p-2 border-r border-blue-900 w-[13%] text-center">
                <input
                  type="text"
                  value={filterClient}
                  onChange={e => setFilterClient(e.target.value)}
                  placeholder="CLIENT"
                  className="w-full bg-transparent placeholder-blue-200/60 text-white uppercase text-[10px] font-black focus:outline-none tracking-wider text-center"
                />
              </th>

              <th className="sticky top-0 z-20 bg-blue-950 p-2 border-r border-blue-900 w-[13%] text-center">
                <input
                  type="text"
                  value={filterRepresentative}
                  onChange={e => setFilterRepresentative(e.target.value)}
                  placeholder="REPRESENTATIVE"
                  className="w-full bg-transparent placeholder-blue-200/60 text-white uppercase text-[11px] font-black focus:outline-none tracking-wider text-center"
                />
              </th>

              <th className="sticky top-0 z-20 bg-blue-950 p-2 border-r border-blue-900 w-[12%] text-center">
                <select
                  value={filterCaseType}
                  onChange={e => setFilterCaseType(e.target.value)}
                  className="w-full bg-transparent text-white font-black text-[11px] uppercase focus:outline-none cursor-pointer text-center border-none"
                  style={{ textAlignLast: 'center' }}
                >
                  <option value="ALL" className="text-slate-900 font-bold">CASE TYPE</option>
                  <option value="NEW CONSTRUCTION" className="text-slate-900 font-bold">NEW CONSTRUCTION</option>
                  <option value="RENOVATION" className="text-slate-900 font-bold">RENOVATION</option>
                  <option value="ROUTE MAP" className="text-slate-900 font-bold">ROUTE MAP</option>
                  <option value="CONSTRUCTION PLAN" className="text-slate-900 font-bold">CONSTRUCTION PLAN</option>
                  <option value="DEED_DRAFT" className="text-slate-900 font-bold">DEED_DRAFT</option>
                </select>
              </th>

              <th className="sticky top-0 z-20 bg-blue-950 p-3 border-r border-blue-900 w-[9%] text-center">FEE STANDARD</th>

              <th className="sticky top-0 z-20 bg-blue-950 p-2 border-r border-blue-900 w-[12%] text-center">
                <select
                  value={filterStatus}
                  onChange={e => setFilterStatus(e.target.value)}
                  className="w-full bg-transparent text-white font-black text-[11px] uppercase focus:outline-none cursor-pointer text-center border-none"
                >
                  <option value="ALL" className="text-slate-900 font-bold">STATUS</option>
                  <option value="PENDING" className="text-slate-900 font-bold">PENDING</option>
                  <option value="RECEIVED" className="text-slate-900 font-bold">RECEIVED</option>
                  <option value="WAIVED" className="text-slate-900 font-bold">WAIVED</option>
                </select>
              </th>

              <th className="sticky top-0 z-20 bg-blue-950 p-3 w-[10%] text-center">ACTIONS</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200 text-slate-700 text-[11px] font-bold bg-white">
            {loading ? (
              <tr><td colSpan={9} className="text-center py-6 text-slate-400">Syncing active engine tables...</td></tr>
            ) : filteredRecords.length === 0 ? (
              <tr>
                <td colSpan={9} className="text-center py-7 text-slate-400 font-medium">
                  <div className="flex flex-col items-center gap-1 justify-center"><AlertCircle size={16} /><span>No logs match current search fields.</span></div>
                </td>
              </tr>
            ) : (
              visibleRecords.map((rec) => {
                const cleanName = (rec.customer_name || "").split(/s\/o|d\/o|w\/o/i)[0].replace(/[,.-]+$/, "").trim().toUpperCase();
                const clientText = rec.client_name ? rec.client_name.toUpperCase() : "N/A";
                const repText = rec.representative ? rec.representative.toUpperCase() : "N/A";
                const caseText = rec.case_type ? rec.case_type.toUpperCase() : "N/A";
                const effStatus = getEffectiveStatus(rec.status);
                return (
                  <tr key={rec.uid} className="border-b hover:bg-slate-50 transition-all text-[11px] font-bold uppercase align-middle">
                    {/* ✅ FIX (overlap): nowrap hata kar 2-line clamp — lamba text ab agle column par nahi chadhta */}
                    <td className="px-2 py-1.5 font-mono text-blue-700"><div style={{ ...clampStyle, overflowWrap: 'anywhere' }} title={rec.ref_no}>{rec.ref_no}</div></td>
                    <td className="px-2 py-1.5 text-slate-500 text-center">{rec.created_date ? new Date(rec.created_date).toLocaleDateString('en-GB') : "-"}</td>
                    <td className="px-2 py-1.5 text-slate-900">
                      <div className="flex flex-col">
                        <div style={clampStyle} title={cleanName}>{cleanName}</div>
                        {(rec.mobile_no || rec.email_id) && (
                          <div className="flex gap-2 mt-0.5">
                            {rec.mobile_no && <a href={`https://wa.me/91${rec.mobile_no}`} target="_blank" className="text-emerald-600"><MessageSquare size={12} /></a>}
                            {rec.email_id && <a href={`mailto:${rec.email_id}`} className="text-blue-600"><Mail size={12} /></a>}
                          </div>
                        )}
                      </div>
                    </td>
                    <td className="px-2 py-1.5 text-slate-800 text-center"><div style={clampStyle} title={clientText}>{clientText}</div></td>
                    <td className="px-2 py-1.5 text-slate-600 text-center"><div style={clampStyle} title={repText}>{repText}</div></td>
                    <td className="px-2 py-1.5 text-slate-900 text-center"><div style={clampStyle} title={caseText}>{caseText}</div></td>
                    <td className="px-2 py-1.5 text-center">₹{(rec.fee_standard || 0).toLocaleString('en-IN')}</td>
                    <td className="px-2 py-1.5 text-center">
                      <select
                        value={effStatus}
                        onChange={(e) => updateStatus(String(rec.uid), e.target.value)}
                        className={`px-2 py-1.5 rounded font-black uppercase text-[10px] cursor-pointer outline-none border ${
                          effStatus === 'RECEIVED' ? 'bg-emerald-100 text-emerald-600 border-emerald-200' :
                          effStatus === 'WAIVED' ? 'bg-slate-100 text-slate-600 border-slate-200' :
                          'bg-red-100 text-red-600 border-red-200'
                        }`}
                      >
                        <option value="PENDING" className="text-red-600 font-bold bg-white">PENDING</option>
                        <option value="RECEIVED" className="text-emerald-600 font-bold bg-white">RECEIVED</option>
                        <option value="WAIVED" className="text-slate-600 font-bold bg-white">WAIVED</option>
                      </select>
                    </td>

                    <ActionMenu
                      rec={rec}
                      activeMenuId={activeMenuId}
                      setActiveMenuId={setActiveMenuId}
                      handleReopen={handleReopen}
                      handleArchive={handleArchive}
                    />
                  </tr>
                );
              })
            )}
            {!loading && hasMore && (
              <tr>
                <td colSpan={9} className="text-center py-2 text-[11px] text-slate-400 font-medium normal-case">
                  Showing {visibleRecords.length} of {filteredRecords.length} — scroll karein, baaki apne aap load hongi
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {/* ========== AuthModal — actual props match ========== */}
      <AuthModal
        isOpen={isAuthModalOpen}
        setIsOpen={setIsAuthModalOpen}
        confirmPassword={confirmPassword}
        setConfirmPassword={setConfirmPassword}
        authError={authError}
        executeSecureDelete={executeSecureDelete}
      />
    </div>
  );
}
