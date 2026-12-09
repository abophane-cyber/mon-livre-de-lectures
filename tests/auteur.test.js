import test from 'node:test';
import assert from 'node:assert/strict';
import { chercherAuteur, choisirPage, courteBio, premierAuteur } from '../src/auteur.js';

test('premier auteur, dans l\'ordre Prénom Nom', () => {
  assert.equal(premierAuteur('Ed Yong'), 'Ed Yong');
  assert.equal(premierAuteur('Camus, Albert'), 'Albert Camus');
  assert.equal(premierAuteur('Esther Duflo et Abhijit Banerjee'), 'Esther Duflo');
  assert.equal(premierAuteur('Albert Camus (1913-1960)'), 'Albert Camus');
});

test('courte présentation : 3 phrases au plus, « etc.) » ne coupe pas', () => {
  const t = 'Ed Yong est un journaliste britannique (New Scientist, Nature, etc.) et auteur d\'un blog. Ce blog est populaire. Il vit à Londres. Il aime les chiens.\nDeuxième paragraphe.';
  assert.equal(courteBio(t), 'Ed Yong est un journaliste britannique (New Scientist, Nature, etc.) et auteur d\'un blog. Ce blog est populaire. Il vit à Londres.');
  assert.equal(courteBio('Victor Hugo ( écouter) est un poète .'), 'Victor Hugo est un poète.');
});

const pages = [
  { title: 'The Atlantic', index: 5, description: 'magazine américain', extract: 'The Atlantic est un magazine.' },
  { title: 'Ed Yong', index: 1, description: '', extract: 'Ed Yong est un journaliste scientifique britannique.' },
  { title: 'Jean-Pierre Dupont', index: 2, description: 'homme politique français', extract: 'Jean-Pierre Dupont est un homme politique.' },
  { title: 'Dupont', index: 3, pageprops: { disambiguation: '' }, description: 'page d\'homonymie', extract: 'Dupont peut désigner…' },
];

test('la bonne page Wikipédia, ou aucune', () => {
  assert.equal(choisirPage(pages, 'Ed Yong', 'Un monde immense')?.title, 'Ed Yong');
  assert.equal(choisirPage(pages, 'Jean Dupont', 'Un livre'), null);
  assert.equal(choisirPage(pages, 'Dupont', 'Un livre'), null);
});

test('recherche : trouvé, pas trouvé, pas de connexion', async () => {
  const ok = await chercherAuteur('Ed Yong', 'Un monde immense', async () => ({ query: { pages } }));
  assert.equal(ok.bio, 'Ed Yong est un journaliste scientifique britannique.');
  assert.equal(ok.source, 'https://fr.wikipedia.org/wiki/Ed_Yong');
  assert.deepEqual(await chercherAuteur('Jean Dupont', '', async () => ({ query: { pages } })), { bio: '', source: '' });
  assert.equal(await chercherAuteur('Ed Yong', '', async () => null), null);
});
