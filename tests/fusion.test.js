import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mergeBiblio, mergeItems, mergeSuite, similar } from '../src/fusion.js';
import { applyNotice } from '../src/notice.js';

test('similar : même idée écrite autrement, mais pas deux idées différentes', () => {
  assert.ok(similar('La dette publique', 'Dette publique'));
  assert.ok(similar('Écholocalisation', 'L’écholocalisation'));
  assert.ok(similar('Le coût des aides aux entreprises', 'Coût des aides publiques aux entreprises'));
  assert.ok(!similar('La dette publique', 'Les inégalités de patrimoine'));
  assert.ok(!similar('Lucie Castets, Où sont passés nos milliards, Seuil, 2025', 'Lucie Castets, Un autre livre, Seuil, 2024'));
});

test('mergeItems : les nouvelles idées sont ajoutées, les doublons non', () => {
  const avant = [{ titre: 'Dette publique', texte: 'Elle fait peur.' }, { titre: 'Austérité', texte: '' }];
  const apres = [{ titre: 'La dette publique', texte: 'Autre phrase.' }, { titre: 'Austérité', texte: 'Baisser les dépenses.' }, { titre: 'Niches fiscales', texte: 'Coûteuses.' }];
  assert.deepEqual(mergeItems(avant, apres, 'titre', 'texte'), [
    { titre: 'Dette publique', texte: 'Elle fait peur.' },
    { titre: 'Austérité', texte: 'Baisser les dépenses.' },
    { titre: 'Niches fiscales', texte: 'Coûteuses.' },
  ]);
});

test('mergeSuite : titres gardés, résumé de la réponse, rien en double', () => {
  const avant = {
    partie: 'Première partie', chapitre: 'Introduction – Le seul véritable voyage', genre: 'Essai', accroche: 'A',
    resume: ['Début.'], idees_cles: [{ titre: 'Umwelt', texte: 'x' }], personnages_titre: 'Notions clés',
    personnages: [{ nom: 'Umwelt', role: 'monde perçu' }], citations: [{ texte: 'Une citation', commentaire: '' }], a_retenir: '', pour_qui: '',
  };
  const apres = {
    partie: 'RÉSUMÉ', chapitre: 'Résumé', genre: 'Science', accroche: 'B', resume: ['Début.', 'Suite.'],
    idees_cles: [{ titre: "L'Umwelt", texte: 'y' }, { titre: 'Odorat', texte: 'z' }], personnages_titre: 'Personnages',
    personnages: [{ nom: 'Umwelt', role: '' }, { nom: 'Jakob von Uexküll', role: 'biologiste' }],
    citations: [{ texte: 'Une citation', commentaire: '' }], a_retenir: 'R', pour_qui: 'P',
  };
  const f = mergeSuite(avant, apres);
  assert.equal(f.partie, 'Première partie');
  assert.equal(f.chapitre, 'Introduction – Le seul véritable voyage');
  assert.equal(f.genre, 'Essai');
  assert.deepEqual(f.resume, ['Début.', 'Suite.']);
  assert.deepEqual(f.idees_cles.map((i) => i.titre), ['Umwelt', 'Odorat']);
  assert.deepEqual(f.personnages.map((p) => p.nom), ['Umwelt', 'Jakob von Uexküll']);
  assert.equal(f.personnages_titre, 'Notions clés');
  assert.equal(f.citations.length, 1);
  // Titres vides au début : ceux de la réponse sont pris, sauf un nom de rubrique (« Résumé »).
  assert.equal(mergeSuite({ ...avant, chapitre: '' }, apres).chapitre, '');
  assert.equal(mergeSuite({ ...avant, partie: '' }, apres).partie, '');
  assert.equal(mergeSuite({ ...avant, chapitre: '' }, { ...apres, chapitre: 'Chapitre 2 : La vue' }).chapitre, 'Chapitre 2 : La vue');
});

test('bibliographie : une référence déjà là, même écrite autrement, n’est pas rajoutée', () => {
  const avant = ['Lucie Castets, Où sont passés nos milliards, Seuil, 2025.'];
  const apres = ['Lucie Castets, « Où sont passés nos milliards », Seuil, 2025', 'Anne-Laure Delatte, L’État droit dans le mur, Points, 2025.'];
  assert.equal(mergeBiblio(avant, apres).length, 2);
  const { patch, changed } = applyNotice({ bibliographie: avant }, {}, apres);
  assert.equal(changed, 1);
  assert.equal(patch.bibliographie.length, 2);
});

test('fiches déjà enregistrées : « Résumé » comme partie ou chapitre est retiré à l’affichage', async () => {
  const { fixHeaders } = await import('../src/fiches.js');
  const f = fixHeaders({ partie: 'RÉSUMÉ', chapitre: 'Résumé', genre: 'Essai' });
  assert.equal(f.partie, '');
  assert.equal(f.chapitre, '');
  assert.equal(fixHeaders({ partie: '', chapitre: 'Résumé des débats', genre: '' }).chapitre, 'Résumé des débats');
});

test('compte rendu de la suite ajoutée', async () => {
  const { suiteReport } = await import('../src/fusion.js');
  const avant = { idees_cles: [{ titre: 'Umwelt' }], personnages: [{ nom: 'Umwelt' }], citations: [] };
  const reponse = { idees_cles: [{ titre: "L'Umwelt" }, { titre: 'Odorat' }, { titre: 'Vue' }], personnages: [{ nom: 'Umwelt' }], citations: [] };
  const fusion = { idees_cles: [{ titre: 'Umwelt' }, { titre: 'Odorat' }, { titre: 'Vue' }], personnages: [{ nom: 'Umwelt' }], personnages_titre: 'Notions clés', citations: [] };
  assert.equal(suiteReport(avant, reponse, fusion, { ajout: 1, deja: 1 }),
    'Résumé mis à jour pour tout le chapitre. Ajouté : 2 idées clés, 1 référence. Déjà là, non répété : 1 idée clé, 1 notion, 1 référence.');
});

test('« aucune référence » n\'est pas une référence', async () => {
  const { vraiesReferences } = await import('../src/fusion.js');
  const { flatten } = await import('../src/fiches.js');
  const junk = ['Aucune.', '(aucune référence)', 'Aucune référence bibliographique dans ce passage.', 'Les captures ne contiennent pas de bibliographie.', 'Pas de références dans ce chapitre', 'Néant', '—', 'Il n’y a pas de note ni de source citée.'];
  const ok = ['Jakob von Uexküll, Milieu animal et milieu humain, Rivages, 2010.', 'Thomas Nagel, « What Is It Like to Be a Bat? », The Philosophical Review, 1974.', 'Anne-Laure Delatte, « Faut-il abandonner l\'euro ? », Esprit, 2014.'];
  assert.deepEqual(vraiesReferences([...junk, ...ok]), ok);
  // Fiches déjà enregistrées : la ligne « aucune » n'apparaît plus.
  const book = { id: 'b', bibliographie: ['Aucune.'], fiches: [{ id: 'p', fiche: { resume: ['x'] }, bibliographie: ['Aucune référence.'] }] };
  const fb = flatten(book, book.fiches[0]);
  assert.deepEqual(fb.bibliographie, []);
  assert.deepEqual(fb.bibliographieGenerale, []);
});
