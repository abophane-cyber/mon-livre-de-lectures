// « Suite du chapitre » : la fiche déjà faite et la réponse de l'IA pour la suite sont réunies en une seule fiche.
// L'IA renvoie souvent des idées, notions, citations ou références déjà présentes (parfois un peu reformulées) :
// on les reconnaît pour ne pas les ajouter deux fois. Fonctions pures, testées dans tests/fusion.test.js.
import { normalize } from './util.js';

// Petits mots qui ne disent rien du sens (« la », « des », « est »…).
const VIDES = new Set('le la les l un une des du de d et ou a au aux en dans sur par pour avec sans ce cet cette ces son sa ses leur leurs qui que qu est sont se s ne pas plus il elle ils elles on y the of and to in'.split(' '));

const mots = (s) => normalize(s).split(' ').filter((m) => m.length > 1 && !VIDES.has(m));

/**
 * Deux textes disent-ils la même chose ? Identiques une fois nettoyés, l'un contenu dans l'autre,
 * ou au moins 70 % de mots importants en commun.
 */
export function similar(a, b) {
  const na = normalize(a);
  const nb = normalize(b);
  if (!na || !nb) return false;
  if (na === nb) return true;
  if (Math.min(na.length, nb.length) >= 12 && (na.includes(nb) || nb.includes(na))) return true;
  const ma = new Set(mots(a));
  const mb = new Set(mots(b));
  if (!ma.size || !mb.size) return false;
  // Mêmes mots importants (« L'Umwelt » et « Umwelt ») : c'est la même chose.
  if (ma.size === mb.size && [...ma].every((m) => mb.has(m))) return true;
  const communs = [...ma].filter((m) => mb.has(m)).length;
  return communs / Math.min(ma.size, mb.size) >= 0.7 && communs >= 2;
}

/**
 * Ajoute à `avant` les éléments de `apres` qui n'y sont pas déjà (comparés par `cle`, le titre ou le nom).
 * Un élément déjà là garde son texte ; s'il n'en avait pas, il prend celui de la suite.
 */
export function mergeItems(avant = [], apres = [], cle, texte) {
  const out = avant.map((x) => ({ ...x }));
  for (const item of apres) {
    const deja = out.find((x) => similar(x[cle], item[cle]));
    if (!deja) out.push({ ...item });
    else if (texte && !String(deja[texte] || '').trim() && item[texte]) deja[texte] = item[texte];
  }
  return out;
}

/** Références bibliographiques : les nouvelles, sans celles déjà présentes (même légèrement différentes). */
export function mergeBiblio(avant = [], apres = []) {
  const out = [...avant];
  for (const r of apres) if (r && !out.some((x) => similar(x, r))) out.push(r);
  return out;
}

/** « Résumé », « Idées clés »… : un nom de rubrique, pas un titre de partie ou de chapitre. */
export function isRubrique(s) {
  return /^(r[ée]sum[ée]|synth[èe]se|id[ée]es?( cl[ée]s)?|notions?( cl[ée]s)?|personnages|citations?|bibliographie|genre|chapitre|partie|accroche|[àa] retenir|pour qui)$/i
    .test(String(s || '').trim().replace(/[\s:：.]+$/, ''));
}

/**
 * Fiche complète du chapitre = fiche du début + réponse pour la suite.
 * - partie, titre du chapitre et genre : ceux déjà choisis (l'IA les renomme parfois) ;
 * - résumé, accroche, « à retenir », « pour qui » : ceux de la réponse, qui couvrent tout le chapitre ;
 * - idées clés, notions, citations : celles du début, plus les nouvelles qui n'y sont pas déjà.
 */
export function mergeSuite(avant, apres) {
  if (!avant) return apres;
  const garde = (k) => String(avant[k] || '').trim() || (isRubrique(apres[k]) ? '' : apres[k] || '');
  return {
    ...apres,
    partie: garde('partie'),
    chapitre: garde('chapitre'),
    genre: garde('genre'),
    resume: apres.resume?.length ? apres.resume : avant.resume || [],
    accroche: apres.accroche || avant.accroche || '',
    a_retenir: apres.a_retenir || avant.a_retenir || '',
    pour_qui: apres.pour_qui || avant.pour_qui || '',
    personnages_titre: avant.personnages?.length ? avant.personnages_titre : apres.personnages_titre,
    idees_cles: mergeItems(avant.idees_cles, apres.idees_cles, 'titre', 'texte'),
    personnages: mergeItems(avant.personnages, apres.personnages, 'nom', 'role'),
    citations: mergeItems(avant.citations, apres.citations, 'texte', 'commentaire'),
  };
}
