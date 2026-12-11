// GET /.netlify/functions/web-objednavky?od=<poradi>   (x-api-key)
// → { posledniPoradi, objednavky: [ objednávky s poradi > od ], recepty: { receptId: stav } }
import { json, cors, keyOk, chybaServeru } from './_lib/http.mjs';
import { store, nactiStav } from './_lib/stav.mjs';

const MAX_NAJEDNOU = 500;

export default async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(req) });
  if (!keyOk(req)) return json(req, 401, { ok: false, chyba: 'neplatny_klic' });
  if (req.method !== 'GET') return json(req, 405, { ok: false, chyba: 'pouzij_get' });
  const od = Number.parseInt(new URL(req.url).searchParams.get('od') || '0', 10);
  if (!Number.isInteger(od) || od < 0) return json(req, 400, { ok: false, chyba: 'neplatny_vstup', zprava: 'od musí být celé číslo ≥ 0.' });
  try {
    const s = store();
    const stav = await nactiStav(s);
    const { blobs } = await s.list({ prefix: 'objednavky/' });
    const klice = blobs.map(b => b.key)
      .filter(k => Number.parseInt(k.slice('objednavky/'.length), 10) > od)
      .sort()
      .slice(0, MAX_NAJEDNOU);
    const objednavky = [];
    for (const k of klice) {
      const o = await s.get(k, { type: 'json' });
      if (o) objednavky.push(o);
    }
    objednavky.sort((a, b) => a.poradi - b.poradi);
    const recepty = {};
    for (const [id, r] of Object.entries(stav.recepty)) recepty[id] = r.stav;
    return json(req, 200, { posledniPoradi: stav.posledniPoradi, objednavky, recepty });
  } catch (e) { return chybaServeru(req, e); }
};
