// GET /.netlify/functions/dostupnost   (veřejné, bez klíče)
// → { [receptId]: true | false }  – true jen pro recept ve stavu 'vystaveno', který je zároveň
//   v products.json a nemá aktivni: false (smazaný nebo stažený produkt = nedostupný).
// CDN odpověď drží 60 s (Netlify-CDN-Cache-Control), prohlížeč si ji neukládá.
// O skutečné dostupnosti vždy rozhoduje rezervace při objednávce.
import { store, nactiStav } from './_lib/stav.mjs';
import { aktivniRecepty } from './_lib/produkty.mjs';

export default async (req, context) => {
  if (req.method !== 'GET') return new Response('Method not allowed', { status: 405 });
  try {
    const siteUrl = context?.site?.url || process.env.URL || 'https://voltimpactcards.com';
    const [stav, naWebu] = await Promise.all([nactiStav(store()), aktivniRecepty(siteUrl).catch(() => null)]);
    const out = {};
    for (const [id, r] of Object.entries(stav.recepty)) {
      // když products.json nejde načíst, rozhoduje jen sklad (a pak objednávka)
      out[id] = r.stav === 'vystaveno' && (!naWebu || naWebu.has(id));
    }
    return new Response(JSON.stringify(out), {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'public, max-age=0',
        'Netlify-CDN-Cache-Control': 'public, s-maxage=60'
      }
    });
  } catch (e) {
    console.error(e);
    return new Response(JSON.stringify({}), { status: 503, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });
  }
};
