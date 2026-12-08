import { test } from 'node:test';
import assert from 'node:assert/strict';
import { allThemes, filterBooks, hasTheme, parseThemes, searchBook, sortBooks, themesOf } from '../src/books.js';

const bovary = {
  id: 'b1', title: 'Madame Bovary', author: 'Gustave Flaubert', themes: ['Roman réaliste'],
  fiches: [{ id: 'p1', fiche: { genre: 'Roman', resume: ['Emma rêve d’une vie romanesque ; son mariage la plonge dans l’ennui.'],
    idees_cles: [{ titre: 'La dette', texte: 'Lheureux ruine Emma peu à peu.' }] } }],
};
const riches = {
  id: 'b2', title: 'Riches ensemble !', author: 'Anne-Laure Delatte', themes: ['Économie'],
  fiches: [{ id: 'p2', fiche: { genre: 'Essai', resume: ["L'État a soutenu les entreprises sans contrepartie."] } }],
};

test('Recherche dans le contenu des fiches, sans accents ni majuscules', () => {
  const r = searchBook(bovary, 'ENNUI');
  assert.equal(r.hits.length, 1);
  assert.equal(r.hits[0].fi, 'p1');
  assert.equal(r.hits[0].match, 'ennui');
  assert.ok(searchBook(riches, 'etat entreprises'));
  assert.equal(searchBook(riches, 'ennui'), null);
  // Tous les mots doivent être dans le livre.
  assert.equal(searchBook(bovary, 'dette publique'), null);
  assert.deepEqual(filterBooks([bovary, riches], 'économie').map((b) => b.id), ['b2']);
  assert.deepEqual(filterBooks([bovary, riches], '').map((b) => b.id), ['b1', 'b2']);
});

test('Thèmes : saisie, genre des fiches, filtre et tri', () => {
  assert.deepEqual(parseThemes('Économie, histoire ; économie,  '), ['Économie', 'histoire']);
  assert.deepEqual(themesOf(bovary), ['Roman réaliste', 'Roman']);
  assert.deepEqual(allThemes([bovary, riches]), ['Économie', 'Essai', 'Roman', 'Roman réaliste']);
  assert.ok(hasTheme(riches, 'economie'));
  assert.ok(!hasTheme(bovary, 'Économie'));
  const sans = { id: 'b3', title: 'Sans thème', fiches: [] };
  assert.deepEqual(sortBooks([sans, bovary, riches], [], 'theme').map((b) => b.id), ['b2', 'b1', 'b3']);
});

test('Recherche par mots clés : singulier/pluriel, petits mots ignorés, meilleurs passages en premier', async () => {
  const { stem, searchTerms } = await import('../src/books.js');
  assert.equal(stem('locaux'), stem('local'));
  assert.equal(stem('locale'), stem('local'));
  assert.equal(stem('impots'), 'impot');
  assert.deepEqual(searchTerms("Les impôts locaux de l'État"), ['impot', 'loca', 'etat']);
  const livre = {
    id: 'b3', title: 'Riches ensemble !',
    fiches: [
      { id: 'c1', fiche: { chapitre: 'Chapitre 1. La dette', resume: ['Les impôts nationaux ont baissé.', 'Rien sur la fiscalité.'] } },
      { id: 'c2', fiche: { chapitre: 'Chapitre 2. Les communes', resume: ['Les maires parlent de leur budget.', "L'impôt local pèse sur les ménages modestes."] } },
      { id: 'c3', fiche: { chapitre: 'Chapitre 3. Autre', resume: ['Les collectivités locales empruntent.'] } },
    ],
  };
  const r = searchBook(livre, 'impots locaux');
  assert.equal(r.total, 3);
  // Le chapitre 2 contient les deux mots, rapprochés : il vient en premier.
  assert.equal(r.hits[0].fi, 'c2');
  assert.equal(r.hits[0].mots, 2);
  assert.deepEqual(r.hits[0].parts.filter((x) => x.mark).map((x) => x.text), ['impôt', 'local']);
  // Un mot ne trouve que les mots qui commencent par lui (« ta » ne trouve pas « État »).
  assert.equal(searchBook({ id: 'x', title: 'T', fiches: [{ id: 'p', fiche: { resume: ["L'État."] } }] }, 'ta'), null);
  assert.equal(searchBook(livre, 'impots retraites'), null);
});
