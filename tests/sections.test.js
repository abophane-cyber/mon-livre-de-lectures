import test from 'node:test';
import assert from 'node:assert/strict';
import { chapterIndex, sectionInfo, withPartsAfter } from '../src/fiches.js';
import { buildDecoupagePrompt, buildSectionPrompt, parseAnswer, parseDecoupage } from '../src/prompt.js';

const f = (chapitre, section = '') => ({ fiche: { chapitre, section, resume: ['x'] } });

test('sections d\'un long chapitre : rangées ensemble, le numéro de chapitre ne change pas', () => {
  const parts = [
    f('Introduction : Le voyage'),
    f('Le monde des odeurs'),
    f('Le monde des sons', 'Les chauves-souris (p. 45-55)'),
    f('Le monde des sons', 'Les papillons de nuit'),
    { prevu: { mode: 'decoupage', chapitre: 'Le monde des sons', section: 'Les dauphins' } },
    f('Le monde des couleurs'),
  ];
  assert.deepEqual(parts.map((_, i) => chapterIndex(parts, i)), [0, 0, 1, 1, 1, 2]);
  assert.equal(sectionInfo(parts, 1), null);
  assert.deepEqual(sectionInfo(parts, 2), { n: 1, total: 3, titre: 'Les chauves-souris (p. 45-55)', first: true });
  assert.deepEqual(sectionInfo(parts, 4), { n: 3, total: 3, titre: 'Les dauphins', first: false });
  assert.equal(sectionInfo(parts, 5), null);
});

test('une fiche sans section suivie d\'une section du même chapitre devient la section 1', () => {
  const parts = [f('Chapitre 3 : La crise'), f('Chapitre 3 : La crise', 'La panique')];
  assert.equal(sectionInfo(parts, 0).n, 1);
  assert.equal(sectionInfo(parts, 1).n, 2);
  // Deux fiches du même titre sans section : deux fiches séparées (comme avant).
  assert.equal(sectionInfo([f('A'), f('A')], 1), null);
});

test('nouvelles sections placées juste après la fiche choisie, dans l\'ordre des dates', () => {
  const book = { id: 'b', fiches: [{ id: 'a', createdAt: 1000 }, { id: 'c', createdAt: 2000 }] };
  const out = withPartsAfter(book, 'a', [{ id: 'x', createdAt: 9 }, { id: 'y', createdAt: 9 }]);
  assert.deepEqual(out.fiches.map((p) => p.id), ['a', 'x', 'y', 'c']);
  const dates = out.fiches.map((p) => p.createdAt);
  assert.deepEqual([...dates].sort((m, n) => m - n), dates);
});

test('lecture du découpage', () => {
  const d = parseDecoupage(`Voici le découpage :

**PARTIE :** Première partie. Les sens
**CHAPITRE :** Chapitre 3 : Le monde des sons
**SECTIONS :**
1. **Les chauves-souris** (p. 45-55)
2. Les papillons de nuit (p. 56-66)
3) « Les dauphins »`);
  assert.equal(d.ok, true);
  assert.equal(d.partie, 'Première partie. Les sens');
  assert.equal(d.chapitre, 'Chapitre 3 : Le monde des sons');
  assert.deepEqual(d.sections, ['Les chauves-souris (p. 45-55)', 'Les papillons de nuit (p. 56-66)', 'Les dauphins']);
  assert.equal(parseDecoupage('## RÉSUMÉ\nUn résumé au lieu du découpage.').ok, false);
  assert.equal(parseDecoupage('PARTIE : [titre exact de la partie du livre, ou rien]\nCHAPITRE : X\n1. A\n2. B').partie, '');
});

test('demandes de découpage et de section', () => {
  const dec = buildDecoupagePrompt({ title: 'Un monde immense' });
  assert.match(dec, /TERMINÉ/);
  assert.match(dec, /SECTIONS :/);
  const sec = buildSectionPrompt({ length: 'moyen' }, { chapitre: 'Chapitre 3 : Le monde des sons', partie: '', section: 'Les dauphins', n: 3, total: 3 });
  assert.match(sec, /SECTION 3 sur 3 : « Les dauphins »/);
  assert.match(sec, /^CHAPITRE : Chapitre 3 : Le monde des sons\nSECTION : Les dauphins$/m);
});

test('ligne SECTION de la réponse, même collée aux autres', () => {
  const r = parseAnswer('PARTIE : CHAPITRE : Chapitre 3 : Le monde des sons SECTION : Les dauphins GENRE : Essai\n\n## RÉSUMÉ\nLes dauphins voient avec les sons, comme les chauves-souris.\n\n## IDÉES CLÉS\n- **Écho** : x');
  assert.equal(r.fiche.chapitre, 'Chapitre 3 : Le monde des sons');
  assert.equal(r.fiche.section, 'Les dauphins');
  assert.equal(r.fiche.genre, 'Essai');
});

test('découpage copié depuis ChatGPT avec des puces au lieu des numéros', () => {
  const d = parseDecoupage(`* PARTIE : 
* CHAPITRE : Chapitre 2 : Le monde des sons
* SECTIONS :
* Les chauves-souris (p. 45-55)
* Les papillons de nuit (p. 56-66)
* Les dauphins (p. 67-78)`);
  assert.equal(d.ok, true);
  assert.equal(d.chapitre, 'Chapitre 2 : Le monde des sons');
  assert.deepEqual(d.sections, ['Les chauves-souris (p. 45-55)', 'Les papillons de nuit (p. 56-66)', 'Les dauphins (p. 67-78)']);
  const e = parseDecoupage('PARTIE :\nCHAPITRE : X\nSECTIONS :\n\n- Un\n- Deux');
  assert.deepEqual(e.sections, ['Un', 'Deux']);
  // Numéros échappés (« 1\. ») ou après une puce (« * 1. »).
  assert.deepEqual(parseDecoupage('CHAPITRE : X\n1\. Un\n2\. Deux').sections, ['Un', 'Deux']);
  assert.deepEqual(parseDecoupage('CHAPITRE : X\n* 1. Un\n* 2. Deux').sections, ['Un', 'Deux']);
});
