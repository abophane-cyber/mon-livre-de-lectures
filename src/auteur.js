// « À propos de l'auteur » : une courte présentation de l'auteur, prise sur Wikipédia (en français).
// Seul le nom de l'auteur est envoyé à Wikipédia ; aucune fiche ni aucun texte du livre.
// Le texte de Wikipédia est sous licence CC BY-SA : la source (lien vers l'article) est gardée et affichée.
import { normalize } from './util.js';

const WP = 'https://fr.wikipedia.org';

/** Le premier auteur : « Ed Yong et John Doe » → « Ed Yong » ; « Camus, Albert » → « Albert Camus ». */
export function premierAuteur(author) {
  let a = String(author || '').split(/\s*(?:;|&|\bet\b|\band\b|\s\/\s)\s*/i)[0].trim();
  // « Nom, Prénom » (une seule virgule, deux morceaux courts) → « Prénom Nom ».
  const m = a.match(/^([^,]{2,40}),\s*([^,]{2,40})$/);
  if (m) a = `${m[2]} ${m[1]}`;
  return a.replace(/\([^)]*\)/g, '').replace(/\s+/g, ' ').trim();
}

// Mots qui montrent qu'une page parle d'un auteur (et pas d'un homonyme footballeur, d'un lieu…).
const METIERS = /(écrivain|écrivaine|auteur|autrice|romanci|essayiste|journaliste|philosophe|historien|sociologue|économiste|anthropologue|psycholog|psychiatre|psychanalyste|politolog|chercheu|scientifique|biologiste|physicien|chimiste|mathématicien|neuro|médecin|professeur|universitaire|poète|poétesse|dramaturge|scénariste|biograph|linguiste|géographe|ethnolog|théologien|conférenci|vulgarisat|éditorialiste|chroniqueu|enseignant|ingénieur|entrepreneu|homme politique|femme politique|militant|astronaute|explorat|naturaliste|ornitholog|primatolog|zoolog|botaniste|archéolog|juriste|avocat|magistrat|diplomate|moine|prêtre|rabbin|imam|religieu|artiste|peintre|musicien|chanteu|cinéaste|réalisat|acteur|actrice|sportif|alpiniste|navigat|cuisinier|chef cuisinier|photographe|dessinat|illustrat|bédéiste|blogueu|youtubeu|coach)/i;

/** Garde le début de la présentation : le premier paragraphe, au plus 3 phrases et environ 450 caractères. */
export function courteBio(texte) {
  const para = String(texte || '').split(/\n+/)[0]
    // « ( écouter) », prononciations et parenthèses vides laissées par l'extraction.
    .replace(/\(\s*(?:écouter|prononciation[^)]*|\/[^)]*\/)\s*\)/gi, '')
    .replace(/\(\s*[;,]?\s*\)/g, '')
    .replace(/\s+([,.;:])/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
  // Fin de phrase : un point suivi d'un espace et d'une majuscule (« etc.) et » ne coupe pas).
  const phrases = para.split(/(?<=[.!?])\s+(?=[A-ZÀ-ÖØ-Þ«"“])/);
  let out = '';
  for (const p of phrases.slice(0, 3)) {
    if (out && (out + ' ' + p).length > 450) break;
    out = out ? `${out} ${p}` : p;
  }
  return out.trim();
}

/**
 * Choisit, parmi les pages trouvées, celle qui parle de l'auteur : son titre est le nom de l'auteur
 * (ou le contient), ce n'est pas une page d'homonymie, et elle le présente comme auteur, chercheur…
 * ou cite le titre du livre.
 */
export function choisirPage(pages, author, title = '') {
  const nom = normalize(premierAuteur(author));
  const mots = nom.split(' ').filter((w) => w.length > 1);
  if (!mots.length) return null;
  const livre = normalize(title);
  let best = null;
  for (const p of pages || []) {
    if (p.pageprops && 'disambiguation' in p.pageprops) continue;
    const t = normalize(String(p.title || '').replace(/\([^)]*\)/g, ''));
    const texte = `${p.description || ''} ${p.extract || ''}`;
    // Le titre de la page contient le nom tel quel (« Jean Dupont » ≠ « Jean-Pierre Dupont »).
    // Nom d'un seul mot (« Dupont ») : seulement une page à ce nom exact.
    if (!p.extract || !` ${t} `.includes(` ${nom} `) || (mots.length < 2 && t !== nom)) continue;
    // Le nom de famille doit aussi être au début de la présentation (« Ed Yong est un journaliste… »).
    if (!normalize(p.extract.slice(0, 200)).includes(mots[mots.length - 1])) continue;
    let score = 0;
    if (t === nom) score += 2;
    if (METIERS.test(texte)) score += 2;
    if (livre.length > 3 && normalize(p.extract).includes(livre)) score += 2;
    if (/^(film|album|chanson|série|ville|commune|rivière|navire|groupe|entreprise|club|personnage)/i.test(p.description || '')) score -= 3;
    if (score >= 2 && (!best || score > best.score || (score === best.score && (p.index || 99) < (best.p.index || 99)))) best = { p, score };
  }
  return best ? best.p : null;
}

async function defaultFetchJson(url) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 12000);
  try {
    const res = await fetch(url, { signal: ctrl.signal, referrerPolicy: 'no-referrer', credentials: 'omit' });
    return res.ok ? await res.json() : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Cherche l'auteur sur Wikipédia. Renvoie { bio, source } (source : lien vers l'article),
 * { bio: '', source: '' } si Wikipédia n'a pas de page pour cet auteur, ou null si la recherche
 * n'a pas pu se faire (pas de connexion…).
 */
export async function chercherAuteur(author, title = '', fetchJson = defaultFetchJson) {
  const nom = premierAuteur(author);
  if (normalize(nom).length < 3) return null;
  const url = `${WP}/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(nom)}&gsrlimit=6`
    + '&prop=extracts%7Cdescription%7Cpageprops&ppprop=disambiguation&exintro=1&explaintext=1&exsentences=4&exlimit=6'
    + '&redirects=1&format=json&formatversion=2&origin=*';
  const data = await fetchJson(url);
  if (!data) return null;
  const page = choisirPage(data?.query?.pages, author, title);
  const bio = page ? courteBio(page.extract) : '';
  if (!bio) return { bio: '', source: '' };
  return { bio, source: `${WP}/wiki/${encodeURIComponent(page.title.replace(/ /g, '_'))}` };
}
