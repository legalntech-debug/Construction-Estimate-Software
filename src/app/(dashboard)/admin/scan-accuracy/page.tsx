"use client";
import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/lib/supabase";
import { FIELD_KEYS } from "@/lib/docScan/learning";

type Row = {
  id: string;
  created_at: string;
  doc_type: string | null;
  source: string | null;
  fields: Record<string, { auto: string; final: string }>;
  changed_count: number;
  total_count: number;
  words: [string, string][];
};

const LABEL: Record<string, string> = {
  name: "Customer name", plot: "Plot / house no.", colony: "Colony", survey: "Survey no.", village: "Village", tehsil: "Tehsil",
  district: "District", phNo: "PH no.", area: "Plot area", east: "East", west: "West", north: "North", south: "South",
};

export default function ScanAccuracyPage() {
  const [rows, setRows] = useState<Row[]>([]);
  const [state, setState] = useState<"loading" | "denied" | "error" | "ready">("loading");
  const [filter, setFilter] = useState<string>("ALL");

  useEffect(() => {
    (async () => {
      try {
        const { data: isAdmin } = await supabase.rpc("scan_is_admin");
        if (!isAdmin) return setState("denied");
        const { data, error } = await supabase.from("scan_feedback").select("*").order("created_at", { ascending: false }).limit(2000);
        if (error) throw error;
        setRows((data as Row[]) || []);
        setState("ready");
      } catch {
        setState("error");
      }
    })();
  }, []);

  const shown = useMemo(() => rows.filter((r) => filter === "ALL" || r.source === filter || r.doc_type === filter), [rows, filter]);

  const stats = useMemo(() => {
    const perField = FIELD_KEYS.map((k) => {
      let seen = 0, ok = 0;
      for (const r of shown) {
        const f = r.fields?.[k];
        if (!f || (!f.auto && !f.final)) continue; // field absent in the deed and still empty: not counted
        seen++;
        if (f.auto === f.final) ok++;
      }
      return { k, seen, ok, pct: seen ? Math.round((ok * 100) / seen) : null };
    });
    const perfect = shown.filter((r) => r.changed_count === 0).length;
    const words = new Map<string, number>();
    for (const r of shown) for (const [a, b] of r.words || []) words.set(`${a} → ${b}`, (words.get(`${a} → ${b}`) || 0) + 1);
    return { perField, perfect, words: [...words.entries()].sort((a, b) => b[1] - a[1]).slice(0, 25) };
  }, [shown]);

  const downloadCsv = () => {
    const esc = (v: string) => `"${(v || "").replace(/"/g, '""')}"`;
    const lines = ["date,doc_type,source,field,scanner_said,user_used"];
    for (const r of shown) for (const k of FIELD_KEYS) {
      const f = r.fields?.[k];
      if (f && f.auto !== f.final) lines.push([r.created_at.slice(0, 10), r.doc_type || "", r.source || "", k, esc(f.auto), esc(f.final)].join(","));
    }
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([lines.join("\n")], { type: "text/csv" }));
    a.download = "scan-corrections.csv";
    a.click();
  };

  if (state === "loading") return <div className="p-6 text-sm">Loading…</div>;
  if (state === "denied") return <div className="p-6 text-sm text-red-700 font-bold">Admin only.</div>;
  if (state === "error") return <div className="p-6 text-sm text-red-700">Could not load. Run supabase_scan_learning.sql in Supabase → SQL Editor once.</div>;

  return (
    <div className="p-4 max-w-5xl mx-auto text-sm">
      <h1 className="text-lg font-bold mb-1">Scan accuracy</h1>
      <p className="text-xs text-gray-600 mb-3">Built from scans the user confirmed with “Help the scanner learn” ticked. Accuracy = field left unchanged by the user.</p>

      <div className="flex flex-wrap gap-2 items-center mb-3">
        <select value={filter} onChange={(e) => setFilter(e.target.value)} className="border p-1 text-xs">
          {["ALL", "OFFLINE", "AI", "SALE", "GIFT", "RELEASE", "KHASRA"].map((o) => <option key={o}>{o}</option>)}
        </select>
        <span className="text-xs">{shown.length} scans · {shown.length ? Math.round((stats.perfect * 100) / shown.length) : 0}% needed no correction at all</span>
        <button onClick={downloadCsv} className="ml-auto border border-black px-3 py-1 text-xs font-bold">Download corrections (CSV)</button>
      </div>

      <table className="w-full border text-xs mb-6">
        <thead className="bg-gray-100"><tr><th className="p-1 text-left">Field</th><th className="p-1">Scans</th><th className="p-1">Correct</th><th className="p-1">Accuracy</th></tr></thead>
        <tbody>
          {stats.perField.map((f) => (
            <tr key={f.k} className="border-t">
              <td className="p-1">{LABEL[f.k]}</td><td className="p-1 text-center">{f.seen}</td><td className="p-1 text-center">{f.ok}</td>
              <td className={`p-1 text-center font-bold ${f.pct == null ? "" : f.pct >= 90 ? "text-green-700" : f.pct >= 70 ? "text-amber-600" : "text-red-700"}`}>{f.pct == null ? "–" : `${f.pct}%`}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <h2 className="font-bold mb-1">Most repeated spelling fixes</h2>
      <p className="text-xs text-gray-600 mb-2">A fix seen twice is applied automatically to every later scan.</p>
      <ul className="text-xs mb-6 columns-2">{stats.words.length ? stats.words.map(([w, n]) => <li key={w}>{w} <b>×{n}</b></li>) : <li>None yet.</li>}</ul>

      <h2 className="font-bold mb-1">Latest corrections</h2>
      <div className="overflow-auto max-h-96 border">
        <table className="w-full text-xs">
          <thead className="bg-gray-100 sticky top-0"><tr><th className="p-1 text-left">Date</th><th className="p-1 text-left">Field</th><th className="p-1 text-left">Scanner said</th><th className="p-1 text-left">User used</th></tr></thead>
          <tbody>
            {shown.slice(0, 80).flatMap((r) => FIELD_KEYS.filter((k) => r.fields?.[k] && r.fields[k].auto !== r.fields[k].final).map((k) => (
              <tr key={r.id + k} className="border-t">
                <td className="p-1 whitespace-nowrap">{r.created_at.slice(0, 10)}</td><td className="p-1">{LABEL[k]}</td>
                <td className="p-1 text-red-700">{r.fields[k].auto || "—"}</td><td className="p-1 text-green-700">{r.fields[k].final || "—"}</td>
              </tr>
            )))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
