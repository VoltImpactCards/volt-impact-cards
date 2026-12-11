// GitHub Git Data API – zápis více souborů jedním commitem (blobs → tree → commit → update ref)
export const REPO = process.env.GITHUB_REPO || 'VoltImpactCards/volt-impact-cards';
export const BRANCH = process.env.GITHUB_BRANCH || 'main';

let _testGh = null;
/** Jen pro testy – podstrčí falešné GitHub API. */
export function _nastavTestGh(fn) { _testGh = fn; }

export async function gh(path, init = {}) {
  if (_testGh) return _testGh(path, init);
  const res = await fetch(`https://api.github.com/repos/${REPO}/${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${process.env.GITHUB_TOKEN}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'pokesklad-import',
      ...(init.body ? { 'Content-Type': 'application/json' } : {})
    }
  });
  const text = await res.text();
  let data;
  try { data = text ? JSON.parse(text) : {}; } catch { data = { raw: text }; }
  if (!res.ok) {
    const err = new Error(`GitHub ${res.status}: ${data?.message || text}`);
    err.status = res.status;
    throw err;
  }
  return data;
}

export async function hlavaVetve() {
  const ref = await gh(`git/ref/heads/${BRANCH}`);
  const headSha = ref.object.sha;
  const headCommit = await gh(`git/commits/${headSha}`);
  return { headSha, treeSha: headCommit.tree.sha };
}

export async function nactiSoubor(path, ref) {
  const f = await gh(`contents/${path}?ref=${ref}`);
  return Buffer.from(f.content, 'base64').toString('utf8');
}

export async function vytvorBlob(b64) {
  const b = await gh('git/blobs', { method: 'POST', body: JSON.stringify({ content: b64, encoding: 'base64' }) });
  return b.sha;
}

/** Vytvoří commit se zadanými soubory ({ path, sha } blobů) a posune větev (bez force). */
export async function commitniSoubory({ headSha, treeSha, soubory, zprava }) {
  const tree = soubory.length
    ? (await gh('git/trees', {
        method: 'POST',
        body: JSON.stringify({ base_tree: treeSha, tree: soubory.map(f => ({ path: f.path, mode: '100644', type: 'blob', sha: f.sha })) })
      })).sha
    : treeSha; // prázdný commit (jen kvůli spuštění deploye)
  const commit = await gh('git/commits', { method: 'POST', body: JSON.stringify({ message: zprava, tree, parents: [headSha] }) });
  await gh(`git/refs/heads/${BRANCH}`, { method: 'PATCH', body: JSON.stringify({ sha: commit.sha, force: false }) });
  return commit.sha;
}

/** Stejný algoritmus jako build.mjs (aby sedělo /karta/<slug>/) */
export function slugify(s) {
  return String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

/** Slugy všech produktů jako v build.mjs (slug, slug-2, …) → Map(produkt → slug) */
export function slugyProduktu(data) {
  const seen = new Set();
  const mapa = new Map();
  for (const g of Object.keys(data)) {
    if (!Array.isArray(data[g])) continue;
    for (const p of data[g]) {
      if (!p?.title || !Array.isArray(p.imgs) || !p.imgs.length) continue;
      const base = slugify(p.title);
      if (!base) continue;
      let s = base, n = 2;
      while (seen.has(s)) s = `${base}-${n++}`;
      seen.add(s);
      mapa.set(p, s);
    }
  }
  return mapa;
}
