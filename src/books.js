// Tri et recherche des fiches.
import { authorSortKey, normalize, yearOf } from './util.js';
import { chapterIndex, chapterOf, partsOf } from './fiches.js';
import { NOTICE_FIELDS } from './notice.js';

export const SORTS = {
  perso: 'Mon ordre',
  ajout: "Date d'ajout",
  auteur: 'Auteur',
  parution: 'Date de parution',
  theme: 'Thème',
};

const byTitle = (a, b) => a.title.localeCompare(b.title, 'fr', { sensitivity: 'base' });

export function sortBooks(books, orderIds, mode) {
  const list = [...books];
  if (mode === 'ajout') return list.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  if (mode === 'auteur') {
    return list.sort((a, b) => authorSortKey(a.author).localeCompare(authorSortKey(b.author), 'fr') || byTitle(a, b));
  }
  if (mode === 'theme') {
    // Par premier thème (ordre alphabétique), les livres sans thème à la fin.
    const first = (b) => themesOf(b)[0] || '';
    return list.sort((a, b) => {
      const ta = first(a);
      const tb = first(b);
      if (!ta !== !tb) return ta ? -1 : 1;
      return ta.localeCompare(tb, 'fr', { sensitivity: 'base' }) || byTitle(a, b);
    });
  }
  if (mode === 'parution') {
    return list.sort((a, b) => {
      const ya = yearOf(a.pubDate);
      const yb = yearOf(b.pubDate);
      if (ya === null && yb === null) return byTitle(a, b);
      if (ya === null) return 1;
      if (yb === null) return -1;
      return ya - yb || byTitle(a, b);
    });
  }
  const pos = new Map(orderIds.map((id, i) => [id, i]));
  return list.sort((a, b) => (pos.get(a.id) ?? 1e9) - (pos.get(b.id) ?? 1e9));
}

// --- Thèmes ---

const cleanTheme = (t) => String(t ?? '').replace(/\s+/g, ' ').trim();

/** Lit les thèmes tapés (séparés par des virgules ou des points-virgules), sans doublon. */
export function parseThemes(text) {
  const seen = new Set();
  return String(text ?? '')
    .split(/[,;]/)
    .map(cleanTheme)
    .filter((t) => t && !seen.has(normalize(t)) && seen.add(normalize(t)));
}

/** Thèmes d'un livre : ceux choisis par l'utilisateur, puis le genre de ses fiches (Essai, Roman…). */
export function themesOf(book) {
  const seen = new Set();
  const genres = partsOf(book).map((p) => p.fiche?.genre);
  return [...(Array.isArray(book.themes) ? book.themes : []), ...genres]
    .map(cleanTheme)
    .filter((t) => t && !seen.has(normalize(t)) && seen.add(normalize(t)))
    .map((t) => t[0].toUpperCase() + t.slice(1));
}

/** Tous les thèmes utilisés, par ordre alphabétique (le premier écrit l'emporte pour l'orthographe). */
export function allThemes(books) {
  const byKey = new Map();
  for (const b of books) for (const t of themesOf(b)) if (!byKey.has(normalize(t))) byKey.set(normalize(t), t);
  return [...byKey.values()].sort((a, b) => a.localeCompare(b, 'fr', { sensitivity: 'base' }));
}

export const hasTheme = (book, theme) => themesOf(book).some((t) => normalize(t) === normalize(theme));

// --- Recherche dans tout le contenu ---

/** Chaque caractère « plié » (minuscule, sans accent) : même longueur que le texte d'origine. */
function fold(text) {
  let out = '';
  for (const c of text) {
    const f = c.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()[0] || ' ';
    out += /[a-z0-9]/.test(f) ? f : ' ';
    if (c.length === 2) out += ' '; // caractère sur deux unités (emoji…) : garder les positions
  }
  return out;
}

/** Les endroits d'un livre où chercher : { where, fi, text }. */
function places(book) {
  const out = [];
  const add = (where, text, fi) => {
    const t = String(text ?? '').trim();
    if (t) out.push({ where, text: t, fi });
  };
  add('Titre', book.title);
  add('Auteur', book.author);
  for (const t of themesOf(book)) add('Thème', t);
  for (const [k, l] of NOTICE_FIELDS) add(l, book[k]);
  for (const r of book.bibliographie || []) add('Bibliographie', r);
  const parts = partsOf(book);
  parts.forEach((p, i) => {
    const f = p.fiche;
    if (!f) return;
    const ch = chapterOf(f, chapterIndex(parts, i), parts.length);
    const where = parts.length > 1 ? [ch.label, ch.titre].filter(Boolean).join(' — ') || `Fiche ${i + 1}` : 'Fiche';
    add(where, f.partie, p.id);
    add(where, f.chapitre, p.id);
    add(where, f.accroche, p.id);
    for (const x of f.resume || []) add(where, x, p.id);
    for (const x of f.idees_cles || []) add(where, `${x.titre}. ${x.texte || ''}`, p.id);
    for (const x of f.personnages || []) add(where, `${x.nom}${x.role ? ` — ${x.role}` : ''}`, p.id);
    for (const x of f.citations || []) add(where, `« ${x.texte} » ${x.commentaire || ''}`, p.id);
    add(where, f.a_retenir, p.id);
    add(where, f.pour_qui, p.id);
    for (const r of p.bibliographie || []) add(where, r, p.id);
  });
  for (const sec of book.resumeGeneral?.sections || []) {
    add('Résumé général', sec.titre);
    for (const x of sec.paragraphes || []) add('Résumé général', x);
  }
  for (const x of book.resumeGeneral?.idees || []) add('Résumé général', `${x.titre}. ${x.texte || ''}`);
  return out;
}

/** Petits mots ignorés par la recherche (« impôts locaux de l'État » → impôts, locaux, État). */
const MOTS_VIDES = new Set('a au aux ce d de des du en et il l la le les ou par pour qu que qui sa se ses sur un une'.split(' '));

/**
 * Racine d'un mot cherché, pour trouver aussi le singulier, le pluriel et le féminin :
 * « impots » → « impot », « locaux » / « locale » / « local » → « loca ».
 */
export function stem(word) {
  if (word.length <= 3) return word;
  return word.replace(/[sx]$/, '').replace(/(au|ale|al)$/, 'a');
}

/** Les mots cherchés (racines, sans les petits mots). */
export function searchTerms(query) {
  const words = normalize(query).split(' ').filter(Boolean);
  const pleins = words.filter((w) => !MOTS_VIDES.has(w));
  return [...new Set((pleins.length ? pleins : words).map(stem))];
}

/** Positions des mots du texte (plié) qui commencent par `term` : [{ start, end }]. */
function occurrences(folded, term) {
  const out = [];
  const re = new RegExp(`(?:^| )(${term})[a-z0-9]*`, 'g');
  for (let m; (m = re.exec(folded)); ) {
    const start = m.index + (m[0].startsWith(' ') ? 1 : 0);
    out.push({ start, end: m.index + m[0].length });
  }
  return out;
}

/**
 * Extrait autour des mots trouvés : { before, match, after, parts }. `parts` découpe l'extrait en
 * morceaux [{ text, mark }] où chaque mot cherché est surligné.
 */
function snippet(text, occ, radius = 90) {
  const first = occ[0];
  let a = Math.max(0, first.start - radius);
  let b = Math.min(text.length, first.end + radius * 1.6);
  if (a > 0) a = text.indexOf(' ', a) + 1 || a;
  if (b < text.length) b = text.lastIndexOf(' ', b) > first.end ? text.lastIndexOf(' ', b) : b;
  const parts = [];
  let pos = a;
  for (const o of occ) {
    if (o.start < pos || o.end > b) continue;
    if (o.start > pos) parts.push({ text: text.slice(pos, o.start), mark: false });
    parts.push({ text: text.slice(o.start, o.end), mark: true });
    pos = o.end;
  }
  if (pos < b) parts.push({ text: text.slice(pos, b), mark: false });
  if (a > 0) parts.unshift({ text: '…', mark: false });
  if (b < text.length) parts.push({ text: '…', mark: false });
  return {
    before: (a > 0 ? '…' : '') + text.slice(a, first.start),
    match: text.slice(first.start, first.end),
    after: text.slice(first.end, b) + (b < text.length ? '…' : ''),
    parts,
  };
}

/**
 * Cherche dans tout le livre (titre, auteur, thèmes, informations, contenu des fiches, résumé général).
 * Tous les mots tapés doivent s'y trouver (pas forcément au même endroit), sans tenir compte des
 * accents, des majuscules, ni du pluriel (« impôts locaux » trouve « impôt local »). Un mot trouve
 * aussi les mots qui commencent pareil (« économ » trouve « économie »).
 * Renvoie null, ou { hits, total } : les passages les plus intéressants, un par chapitre, en premier
 * ceux qui contiennent le plus de mots cherchés, rapprochés ; total = nombre de chapitres trouvés.
 * Chaque passage : { where, fi, before, match, after, parts, mots } (mots = nombre de mots cherchés présents).
 */
export function searchBook(book, query, maxHits = 5) {
  const terms = searchTerms(query);
  if (!terms.length) return { hits: [], total: 0 };
  const list = places(book).map((p, ordre) => {
    const folded = fold(p.text);
    const occ = terms.map((t) => occurrences(folded, t));
    return { ...p, ordre, occ };
  });
  if (!terms.every((_, k) => list.some((p) => p.occ[k].length))) return null;
  const best = new Map();
  for (const p of list) {
    if (p.where === 'Titre' || p.where === 'Auteur') continue;
    const presents = p.occ.filter((o) => o.length);
    if (!presents.length) continue;
    // Mots rapprochés : écart entre les premières apparitions des mots cherchés.
    const firsts = presents.map((o) => o[0].start);
    const ecart = Math.max(...firsts) - Math.min(...firsts);
    const score = presents.length * 1000 - Math.min(ecart, 999);
    const key = p.fi || p.where;
    if (!best.has(key) || best.get(key).score < score) best.set(key, { p, score, mots: presents.length });
  }
  const ranked = [...best.values()].sort((x, y) => y.score - x.score || x.p.ordre - y.p.ordre);
  const hits = ranked.slice(0, maxHits).map(({ p, mots }) => {
    const occ = p.occ.flat().sort((x, y) => x.start - y.start);
    // L'extrait commence au premier mot cherché du passage ; tous les mots cherchés y sont surlignés.
    return { where: p.where, fi: p.fi, mots, ...snippet(p.text, occ) };
  });
  return { hits, total: ranked.length };
}

export function filterBooks(books, query) {
  if (!normalize(query)) return books;
  return books.filter((b) => searchBook(b, query));
}
