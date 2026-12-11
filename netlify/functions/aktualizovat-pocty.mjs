// POST /.netlify/functions/aktualizovat-pocty   (x-api-key)
// { synchronizovanoDo, pocty: { "<sklad>:<cardId>": volnyPocet } } → { ok } | 409 { chyba: 'nesynchronizovano' }
// Zapíše poslané počty (ostatní karty beze změny) a provede přepočet (pravidlo C).
import { json, cors, keyOk, nactiJson, chybaServeru } from './_lib/http.mjs';
import { sZamkem, prepocitej, jeSynchronizovano, validujPocty } from './_lib/stav.mjs';

export default async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(req) });
  if (!keyOk(req)) return json(req, 401, { ok: false, chyba: 'neplatny_klic' });
  if (req.method !== 'POST') return json(req, 405, { ok: false, chyba: 'pouzij_post' });
  const v = await nactiJson(req);
  if (!v || !Number.isInteger(v.synchronizovanoDo) || v.synchronizovanoDo < 0) return json(req, 400, { ok: false, chyba: 'neplatny_vstup', zprava: 'synchronizovanoDo musí být celé číslo ≥ 0.' });
  const ch = validujPocty(v.pocty);
  if (ch) return json(req, 400, { ok: false, chyba: 'neplatny_vstup', zprava: ch });
  try {
    const r = await sZamkem(async (ctx) => {
      if (!jeSynchronizovano(ctx.stav, v.synchronizovanoDo)) return { nesynchronizovano: true };
      Object.assign(ctx.stav.pocty, v.pocty);
      const zrusene = prepocitej(ctx);
      ctx.ulozit = true;
      return { ok: true, zrusene };
    });
    if (r.nesynchronizovano) return json(req, 409, { ok: false, chyba: 'nesynchronizovano' });
    return json(req, 200, { ok: true, zrusene: r.zrusene });
  } catch (e) { return chybaServeru(req, e); }
};
