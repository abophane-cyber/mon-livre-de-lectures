import test from 'node:test';
import assert from 'node:assert/strict';
import { lectureUtile } from '../src/scan.js';

test('code lu : ISBN ou lien de librairie, sinon rien', () => {
  assert.equal(lectureUtile('9782070360024'), '9782070360024');
  assert.equal(lectureUtile('2070360024'), '9782070360024');
  // Code-barres d'un autre produit (pas un livre) : ignoré.
  assert.equal(lectureUtile('3017620422003'), '');
  assert.equal(lectureUtile('https://www.amazon.fr/dp/2070360024'), '9782070360024');
  assert.equal(lectureUtile('https://www.editeur.fr/livre/un-monde-immense'), 'https://www.editeur.fr/livre/un-monde-immense');
  assert.equal(lectureUtile('Bonjour'), '');
});
