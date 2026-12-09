import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractIsbn, fromBnf, isbn13to10, fromOpenLibrary, parseBnf, lookupBook, mergeNotices, normalizeIsbn } from '../src/booklookup.js';

test('ISBN 10 et 13, avec ou sans tirets', () => {
  assert.equal(normalizeIsbn('2070360024'), '9782070360024');
  assert.equal(normalizeIsbn('978-2-07-036002-4'), '9782070360024');
  assert.equal(normalizeIsbn('0-8044-2957-X'), '9780804429573');
  assert.equal(normalizeIsbn('9782070360025'), '');
});

test('ISBN trouvé dans un lien', () => {
  assert.deepEqual(extractIsbn('https://www.amazon.fr/L%C3%A9tranger-Albert-Camus/dp/2070360024/ref=sr_1_1'), { isbn: '9782070360024' });
  assert.deepEqual(extractIsbn('https://www.amazon.fr/gp/product/2070360024?tag=x'), { isbn: '9782070360024' });
  assert.deepEqual(extractIsbn('https://www.decitre.fr/livres/l-etranger-9782070360024.html'), { isbn: '9782070360024' });
  assert.deepEqual(extractIsbn(''), { isbn: '' });
  assert.match(extractIsbn('https://www.amazon.fr/dp/B0CXYZ1234').error, /Kindle/);
  assert.match(extractIsbn('https://www.fnac.com/a123456/livre').error, /ne contient pas/);
  assert.match(extractIsbn('12345').error, /pas un ISBN/);
});

test('ISBN-13 vers ISBN-10', () => {
  assert.equal(isbn13to10('978-2-07-036002-4'), '2070360024');
  assert.equal(isbn13to10('9780306406157'), '0306406152');
  assert.equal(isbn13to10('9791020924704'), '');
});

test('Notice Open Library', () => {
  const n = fromOpenLibrary({
    publishers: ['Gallimard'], publish_date: '1984', series: ['Collection Folio No. 2'], number_of_pages: 185,
    isbn_10: ['2070360024'], by_statement: "Albert Camus ; traduit de l'anglais par Jean Dupont.",
  });
  assert.deepEqual(n, {
    editeur: 'Gallimard', collection: 'Folio No. 2', edition: 'Folio No. 2, 1984', pages: '185',
    traduction: "traduit de l'anglais par Jean Dupont", isbn: '9782070360024',
  });
  assert.equal(fromOpenLibrary({ contributions: ['Marie Martin (Translator)'] }).traduction, 'traduit par Marie Martin');
});

test('Fusion : la première source gagne, collection dans l’édition', () => {
  assert.deepEqual(mergeNotices({ editeur: 'A' }, { editeur: 'B', edition: 'B, 2020', collection: 'Points' }), {
    editeur: 'A', edition: 'Points, 2020', collection: 'Points',
  });
});

test('Recherche par ISBN et par titre (réseau simulé)', async () => {
  const calls = [];
  const fake = async (url) => {
    calls.push(url);
    if (url.includes('openlibrary.org/isbn/9782070360024')) return { publishers: ['Gallimard'], number_of_pages: 185 };
    if (url.includes('googleapis') && url.includes('intitle')) {
      return { items: [{ volumeInfo: { publisher: 'Gallimard', publishedDate: '1972-01-01', industryIdentifiers: [{ type: 'ISBN_13', identifier: '9782070360024' }] } }] };
    }
    return null;
  };
  const a = await lookupBook({ query: '2070360024' }, fake);
  assert.equal(a.notice.editeur, 'Gallimard');
  assert.equal(a.notice.isbn, '9782070360024');
  const b = await lookupBook({ title: "L'étranger", author: 'Camus' }, fake);
  assert.equal(b.byTitle, true);
  assert.equal(b.notice.pages, '185');
  assert.equal(b.notice.edition, 'Gallimard, 1972');
  assert.match((await lookupBook({}, fake)).error, /titre/);
});

test('Notices BnF (Dublin Core) : deux notices combinées', async () => {
  const xml = `<srw:records><srw:record><dc:title>Riches ensemble !</dc:title><dc:publisher>Seuil</dc:publisher>
    <dc:description>Collection : Documents</dc:description><dc:identifier>ISBN 9782021611014</dc:identifier></srw:record>
    <srw:record><dc:title>Riches ensemble !</dc:title><dc:publisher>Seuil (Paris cedex 19)</dc:publisher><dc:date>2026</dc:date>
    <dc:identifier>ISBN 9782021611014</dc:identifier><dc:format>1 volume 219 p ; 21 cm</dc:format></srw:record></srw:records>`;
  const r = await lookupBook({ query: '978-2021611014' }, async (url) => (url.includes('bnf.fr') ? xml : null));
  assert.deepEqual(r.notice, { title: 'Riches ensemble !', editeur: 'Seuil', collection: 'Documents', edition: 'Documents, 2026', pubDate: '2026', pages: '219', isbn: '9782021611014' });
  const [sapiens] = parseBnf(`<srw:record><dc:title>Sapiens / Yuval Noah Harari ; traduit de l'anglais par Pierre-Emmanuel Dauzat</dc:title></srw:record>`);
  assert.equal(fromBnf(sapiens).traduction, "traduit de l'anglais par Pierre-Emmanuel Dauzat");
  const [other] = parseBnf(`<srw:record><dc:contributor>Dauzat, Pierre-Emmanuel (1958-....). Traducteur</dc:contributor></srw:record>`);
  assert.equal(fromBnf(other).traduction, 'traduit par Pierre-Emmanuel Dauzat');
  // Titre (sans sous-titre ni mention d'auteur) et auteur remis dans l'ordre « Prénom Nom ».
  const [yong] = parseBnf(`<srw:record><dc:title>Un monde immense : comment les animaux perçoivent le monde / Ed Yong ; traduit de l'anglais (États-Unis) par Corinne Smith</dc:title>
    <dc:creator>Yong, Ed. Auteur du texte / Autrice du texte</dc:creator></srw:record>`);
  assert.equal(fromBnf(yong).title, 'Un monde immense');
  assert.equal(fromBnf(yong).author, 'Ed Yong');
  const [yong2] = parseBnf(`<srw:record><dc:title>Un monde immense : comment les animaux perçoivent le monde (Nouvelle éd.)</dc:title><dc:creator>Yong, Ed (Auteur du texte)</dc:creator></srw:record>`);
  assert.deepEqual([fromBnf(yong2).title, fromBnf(yong2).author], ['Un monde immense', 'Ed Yong']);
  const [camus] = parseBnf(`<srw:record><dc:creator>Camus, Albert (1913-1960). Auteur du texte</dc:creator></srw:record>`);
  assert.equal(fromBnf(camus).author, 'Albert Camus');
});
