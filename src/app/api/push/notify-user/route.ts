// Path: app/api/push/notify-user/route.ts
// Admin-only: sends a push notification to ONE user (all of that user's registered devices).
import { NextResponse } from 'next/server';
import webpush from 'web-push';
import { createClient } from '@supabase/supabase-js';

export const runtime = 'nodejs';

export async function POST(req: Request) {
  try {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
    const vapidPub = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
    const vapidPriv = process.env.VAPID_PRIVATE_KEY;
    if (!url || !key || !vapidPub || !vapidPriv) {
      return NextResponse.json({ ok: false, error: 'Server env vars missing' }, { status: 500 });
    }
    const admin = createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } });

    // 1) caller must be logged in
    const m = (req.headers.get('authorization') || '').match(/^Bearer\s+(.+)$/i);
    if (!m) return NextResponse.json({ ok: false, error: 'Unauthorized' }, { status: 401 });
    const { data: u, error: authErr } = await admin.auth.getUser(m[1].trim());
    if (authErr || !u?.user) return NextResponse.json({ ok: false, error: 'Unauthorized' }, { status: 401 });

    // 2) caller must be admin
    const { data: me } = await admin.from('profiles').select('role').eq('id', u.user.id).maybeSingle();
    const isAdmin = me?.role?.toLowerCase() === 'admin' || (u.user.email || '').toLowerCase() === 'legalntech@gmail.com';
    if (!isAdmin) return NextResponse.json({ ok: false, error: 'Forbidden' }, { status: 403 });

    // 3) input
    const body = await req.json().catch(() => ({}));
    const userId = String(body?.userId || '').trim();
    const title = String(body?.title || '').slice(0, 120);
    const text = String(body?.body || '').slice(0, 300);
    const link = typeof body?.url === 'string' && body.url.startsWith('/') ? body.url : '/dashboard';
    if (!userId || !title || !text) return NextResponse.json({ ok: false, error: 'userId, title, body required' }, { status: 400 });

    // 4) that user's devices
    const { data: subs, error } = await admin.from('push_subscriptions').select('id, subscription').eq('user_id', userId);
    if (error) throw error;
    if (!subs?.length) return NextResponse.json({ ok: true, sent: 0, note: 'user has no push-enabled device' });

    webpush.setVapidDetails(process.env.VAPID_SUBJECT || 'mailto:admin@yourcompany.com', vapidPub, vapidPriv);
    const payload = JSON.stringify({ title, body: text, url: link, icon: '/icon-192x192.png', tag: 'wallet-recharge' });

    let sent = 0;
    const dead: any[] = [];
    await Promise.all(subs.map(async (s: any) => {
      try { await webpush.sendNotification(s.subscription, payload); sent++; }
      catch (e: any) { if (e?.statusCode === 404 || e?.statusCode === 410) dead.push(s.id); }
    }));
    if (dead.length) await admin.from('push_subscriptions').delete().in('id', dead); // expired devices

    return NextResponse.json({ ok: true, sent });
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: e?.message || 'failed' }, { status: 500 });
  }
}
