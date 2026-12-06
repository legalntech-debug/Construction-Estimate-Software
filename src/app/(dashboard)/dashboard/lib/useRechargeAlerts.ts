'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { supabase } from '@/lib/supabase';

/**
 * Admin alert for NEW wallet recharge requests.
 *  - realtime (postgres_changes) + a 30 s safety poll (mobile browsers drop sockets in the background)
 *  - sound, vibration, tab-title flash
 *  - REAL system notification (desktop: outside the browser window, Android: notification shade)
 *    through the service worker (public/sw.js), because `new Notification()` does not work on mobile
 * The browser only allows notifications after the user taps once -> `enable()` is wired to a button.
 */
export type AlertPermission = 'granted' | 'denied' | 'default' | 'unsupported';

const getPermission = (): AlertPermission =>
  typeof window === 'undefined' || !('Notification' in window) ? 'unsupported' : (Notification.permission as AlertPermission);

async function showSystemNotification(title: string, body: string, tag: string) {
  const opts: any = {
    body,
    icon: '/favicon.ico',
    badge: '/favicon.ico',
    tag,
    renotify: true,
    requireInteraction: true,
    vibrate: [250, 100, 250, 100, 400],
    data: { url: '/dashboard' },
  };
  try {
    if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.getRegistration() || await navigator.serviceWorker.register('/sw.js');
      await navigator.serviceWorker.ready;
      await (reg as ServiceWorkerRegistration).showNotification(title, opts);
      return;
    }
  } catch (e) {
    
  }
  try { new Notification(title, opts); } catch {}
}

let audioCtx: AudioContext | null = null;
function beep() {
  // plays /notification.mp3 if present, otherwise a short synthesized double beep
  try {
    const a = new Audio('/notification.mp3');
    a.volume = 0.8;
    a.play().catch(() => synth());
  } catch { synth(); }
  function synth() {
    try {
      audioCtx = audioCtx || new (window.AudioContext || (window as any).webkitAudioContext)();
      [0, 0.25].forEach((t) => {
        const o = audioCtx!.createOscillator(); const g = audioCtx!.createGain();
        o.frequency.value = 880; g.gain.value = 0.15;
        o.connect(g); g.connect(audioCtx!.destination);
        o.start(audioCtx!.currentTime + t); o.stop(audioCtx!.currentTime + t + 0.18);
      });
    } catch {}
  }
}

export function useRechargeAlerts(enabled: boolean, onChange: () => void) {
  const [permission, setPermission] = useState<AlertPermission>('default');
  const seen = useRef<Set<string>>(new Set());
  const primed = useRef(false);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const titleRef = useRef<string>('');

  useEffect(() => { setPermission(getPermission()); }, []);

  const announce = useCallback((rows: any[]) => {
    if (!rows.length) return;
    const total = rows.reduce((s, r) => s + Number(r.amount || 0), 0);
    const first = rows[0];
    const title = rows.length === 1 ? '💰 New Recharge Request' : `💰 ${rows.length} New Recharge Requests`;
    const body = rows.length === 1
      ? `${first.user_name || first.user_email || 'User'} — ₹${Number(first.amount || 0).toLocaleString('en-IN')}\nUTR: ${first.utr_no || '-'}`
      : `Total ₹${total.toLocaleString('en-IN')} — open the dashboard to approve`;
    beep();
    if (getPermission() === 'granted') showSystemNotification(title, body, `recharge-${first.id}`);
    try { navigator.vibrate?.([250, 100, 250]); } catch {}
    // flash the tab title until the admin comes back to the tab
    if (document.hidden) {
      titleRef.current = titleRef.current || document.title;
      document.title = `🔔 (${rows.length}) Recharge request`;
    }
  }, []);

  // restore the tab title when the admin looks at the page again
  useEffect(() => {
    const restore = () => { if (!document.hidden && titleRef.current) { document.title = titleRef.current; titleRef.current = ''; } };
    document.addEventListener('visibilitychange', restore);
    return () => document.removeEventListener('visibilitychange', restore);
  }, []);

  useEffect(() => {
    if (!enabled) return;
    let alive = true;

    const check = async (silentFirst: boolean) => {
      const { data } = await supabase
        .from('wallet_recharges').select('id, user_name, user_email, amount, utr_no, status')
        .eq('status', 'PENDING').order('created_at', { ascending: false }).limit(50);
      if (!alive || !data) return;
      const fresh = data.filter((r: any) => !seen.current.has(String(r.id)));
      data.forEach((r: any) => seen.current.add(String(r.id)));
      if (!primed.current) { primed.current = true; if (silentFirst) return; }
      if (fresh.length) { announce(fresh); onChangeRef.current(); }
    };

    check(true);                                   // remember what is already pending (no alert for old ones)
    const poll = setInterval(() => check(false), 30000);
    const onVisible = () => { if (!document.hidden) check(false); };
    document.addEventListener('visibilitychange', onVisible);

    const channel = supabase
      .channel('admin-recharge-alerts')
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'wallet_recharges' }, (payload: any) => {
        const row = payload.new;
        if (!row || String(row.status || '').toUpperCase() !== 'PENDING') return;
        if (seen.current.has(String(row.id))) return;
        seen.current.add(String(row.id));
        announce([row]);
        onChangeRef.current();
      })
      // approved / rejected by another admin or device -> refresh so nobody approves it a second time
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'wallet_recharges' }, () => onChangeRef.current())
      .subscribe();

    return () => {
      alive = false;
      clearInterval(poll);
      document.removeEventListener('visibilitychange', onVisible);
      supabase.removeChannel(channel);
    };
  }, [enabled, announce]);

  // ---- Case refund requests (same sound + system notification, plus a live pending count for the dashboard badge) ----
  const [caseRefundCount, setCaseRefundCount] = useState(0);
  const seenRefunds = useRef<Set<string>>(new Set());
  const refundPrimed = useRef(false);
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    const check = async () => {
      const { data } = await supabase
        .from('case_refund_requests').select('id, user_name, ref_no, amount')
        .eq('status', 'PENDING').order('created_at', { ascending: false }).limit(50);
      if (!alive || !data) return;
      setCaseRefundCount(data.length);
      const fresh = data.filter((r: any) => !seenRefunds.current.has(String(r.id)));
      data.forEach((r: any) => seenRefunds.current.add(String(r.id)));
      if (!refundPrimed.current) { refundPrimed.current = true; return; }
      if (fresh.length) {
        beep();
        const f: any = fresh[0];
        if (getPermission() === 'granted') {
          showSystemNotification(
            fresh.length === 1 ? '↩️ New Case Refund Request' : `↩️ ${fresh.length} New Case Refund Requests`,
            fresh.length === 1 ? `${f.user_name || 'User'} — ${f.ref_no} — ₹${Number(f.amount || 0).toLocaleString('en-IN')}` : 'Open Admin Dashboard > Case refunds',
            `caserefund-${f.id}`
          );
        }
        try { navigator.vibrate?.([250, 100, 250]); } catch {}
      }
    };
    check();
    const poll = setInterval(check, 30000);
    const onVisible = () => { if (!document.hidden) check(); };
    document.addEventListener('visibilitychange', onVisible);
    const channel = supabase
      .channel('admin-case-refund-alerts')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'case_refund_requests' }, () => check())
      .subscribe();
    return () => {
      alive = false;
      clearInterval(poll);
      document.removeEventListener('visibilitychange', onVisible);
      supabase.removeChannel(channel);
    };
  }, [enabled]);

  // register the service worker as early as possible
  useEffect(() => {
    if (enabled && 'serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
  }, [enabled]);

  const enable = useCallback(async () => {
    if (!('Notification' in window)) { alert('This browser does not support notifications.'); return; }
    const p = (await Notification.requestPermission()) as AlertPermission;
    setPermission(p);
    if (p === 'granted') {
      beep(); // also unlocks audio for later alerts
      showSystemNotification('✅ Recharge alerts ON', 'You will be notified when a user submits a recharge request.', 'recharge-test');
    } else if (p === 'denied') {
      alert('Notifications are blocked for this site. Click the lock icon in the address bar -> Notifications -> Allow, then reload.');
    }
  }, []);

  return { permission, enable, caseRefundCount };
}
