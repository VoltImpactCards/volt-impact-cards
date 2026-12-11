// POST /.netlify/functions/zmenit-stav   (x-api-key)
// { objednavkaId, receptId, stav: 'odeslano' | 'storno' } → { ok }
// Odesláno: recept → 'prodano'. Storno: počty se vrátí, recept → 'vystaveno' (pravidlo D).
import { json, cors, keyOk, nactiJson, chybaServeru } from './_lib/http.mjs';
import { sZamkem, zmenStav } from './_lib/stav.mjs';

export default async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(req) });
  if (!keyOk(req)) return json(req, 401, { ok: false, chyba: 'neplatny_klic' });
  if (req.method !== 'POST') return json(req, 405, { ok: false, chyba: 'pouzij_post' });
  const v = await nactiJson(req);
  const objednavkaId = String(v?.objednavkaId ?? '').trim();
  const receptId = String(v?.receptId ?? '').trim();
  const stav = String(v?.stav ?? '');
  if (!objednavkaId || !receptId || !['odeslano', 'storno'].includes(stav)) {
    return json(req, 400, { ok: false, chyba: 'neplatny_vstup', zprava: "Je potřeba objednavkaId, receptId a stav 'odeslano' | 'storno'." });
  }
  try {
    const r = await sZamkem(async (ctx) => zmenStav(ctx, { objednavkaId, receptId, stav }));
    if (!r.ok) return json(req, r.status || 409, { ok: false, chyba: r.chyba, stav: r.stav });
    return json(req, 200, { ok: true });
  } catch (e) { return chybaServeru(req, e); }
};
