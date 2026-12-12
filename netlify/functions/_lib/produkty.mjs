// Zveřejněný products.json (ten, který vidí zákazníci) – čte se z webu, ne z GitHubu.
let _test = null;
/** Jen pro testy – podstrčí obsah products.json. */
export function _nastavTestProdukty(d) { _test = d; }

export async function nactiProdukty(siteUrl) {
  if (_test) return _test;
  const r = await fetch(`${siteUrl}/products.json?v=${Date.now()}`, { headers: { 'Cache-Control': 'no-cache' } });
  if (!r.ok) throw new Error(`products.json: HTTP ${r.status}`);
  return r.json();
}

/** receptId produktů, které jsou na webu a nejsou stažené (aktivni !== false) */
export async function aktivniRecepty(siteUrl) {
  const data = await nactiProdukty(siteUrl);
  const ids = new Set();
  for (const g of Object.keys(data)) {
    if (!Array.isArray(data[g])) continue;
    for (const p of data[g]) if (p && p.receptId && p.aktivni !== false) ids.add(String(p.receptId));
  }
  return ids;
}
