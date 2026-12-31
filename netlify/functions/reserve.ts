import type { Config, Context } from "@netlify/functions";
import { createClient } from "@supabase/supabase-js";

const supabase = createClient(
    process.env.SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession:false, autoRefreshToken: false}},
);

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

interface Body {
    roundId?: unknown;
    number?: unknown;
    firstName?: unknown;
    email?: unknown;
    token?: unknown;
    website?: unknown;
}

const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
    });

async function verifyTurnstile(token: string, ip?: string): Promise<boolean> {
  const form = new URLSearchParams({
    secret: process.env.TURNSTILE_SECRET_KEY!,
    response: token,
  });
  if (ip) form.set('remoteip', ip);

  const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
    method: 'POST',
    body: form,
  });
  if (!res.ok) return false;

  const data = (await res.json()) as { success: boolean; 'error-codes'?: string[] };
  if (!data.success) console.warn('Turnstile rejected token', data['error-codes']);
  return data.success;
}

export default async (req: Request, context: Context) => {
  if (req.method !== 'POST') {
    return json({ ok: false, code: 'invalid_input' }, 405);
  }

  let body: Body;
  try {
    body = await req.json();
  } catch {
    return json({ ok: false, code: 'invalid_input' }, 400);
  }

  // Honeypot filled in: pretend it worked so the bot moves on.
  if (typeof body.website === 'string' && body.website.trim() !== '') {
    return json({ ok: true, number: Number(body.number) || 0 });
  }

  const roundId = Number(body.roundId);
  const number = Number(body.number);
  const firstName = typeof body.firstName === 'string' ? body.firstName.trim() : '';
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  const token = typeof body.token === 'string' ? body.token : '';

  const valid =
    Number.isInteger(roundId) && roundId > 0 &&
    Number.isInteger(number) && number >= 1 && number <= 100 &&
    firstName.length >= 1 && firstName.length <= 40 &&
    email.length <= 254 && EMAIL_RE.test(email);

  if (!valid) return json({ ok: false, code: 'invalid_input' }, 400);

  if (!token || !(await verifyTurnstile(token, context.ip))) {
    return json({ ok: false, code: 'captcha_failed' }, 403);
  }

  const { data, error } = await supabase.rpc('reserve_guess', {
    p_round_id: roundId,
    p_first_name: firstName,
    p_email: email,
    p_number: number,
  });

  if (error) {
    console.error('reserve_guess failed', error);
    return json({ ok: false, code: 'server_error' }, 500);
  }

  const result = data as { ok: boolean; code?: string; number?: number };
  return json(result, result.ok ? 200 : 409);
};

export const config: Config = {
  path: '/api/reserve',
  // 10 requests per minute per IP. Remove this block if your plan rejects it.
  rateLimit: {
    windowLimit: 10,
    windowSize: 60,
    aggregateBy: ['ip', 'domain'],
  },
};