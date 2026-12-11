// Společné pomůcky pro HTTP funkce (odpovědi, CORS, API klíč PokéSkladu)
import { timingSafeEqual } from 'node:crypto';

export function cors(req) {
  const origin = req.headers.get('origin') || '*';
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, x-api-key',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin'
  };
}

export function json(req, status, body, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...cors(req), ...extraHeaders }
  });
}

/** Hlavička x-api-key musí odpovídat POKESKLAD_API_KEY (porovnání v konstantním čase). */
export function keyOk(req) {
  const expected = process.env.POKESKLAD_API_KEY || '';
  const got = req.headers.get('x-api-key') || '';
  if (!expected || expected.length < 16) return false;
  const a = Buffer.from(expected);
  const b = Buffer.from(got);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function nactiJson(req) {
  try { return await req.json(); } catch { return null; }
}

/** Obecná chyba serveru → 503 u zaneprázdněného zámku, jinak 500. */
export function chybaServeru(req, e) {
  if (e && e.kod === 'zamek') return json(req, 503, { ok: false, chyba: 'zaneprazdneno', zprava: e.message });
  console.error(e);
  return json(req, 500, { ok: false, chyba: 'server', zprava: String(e && e.message || e) });
}
