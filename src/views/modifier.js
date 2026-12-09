// Vue « Modifier » : retoucher à la main le texte d'une fiche (#/modifier/<livre>?f=<fiche>) et la notice du livre.
import { getBook, liveBooks, saveBook } from '../db.js';
import { allThemes, parseThemes } from '../books.js';
import { checkCitations, stripQuotes } from '../prompt.js';
import { NOTICE_FIELDS } from '../fichea4.js';
import { partsOf, withPart } from '../fiches.js';
import { esc } from '../util.js';
import { chercherAuteur } from '../auteur.js';
import { remplirHtml, wireRemplir } from './remplir.js';
import { couvertureHtml, wireCouverture } from './couverture.js';
import { $, $$, toast } from '../ui.js';

const LISTS = {
  idees_cles: { titre: 'Idées clés', a: ['titre', 'Titre'], b: ['texte', 'Explication'] },
  personnages: { titre: 'Personnages ou notions', a: ['nom', 'Nom'], b: ['role', 'Rôle / explication'] },
  citations: { titre: 'Citations', a: ['texte', 'Citation (mot pour mot)'], b: ['commentaire', 'Commentaire'] },
};

const emptyFiche = () => ({
  partie: '', chapitre: '', genre: '', accroche: '', resume: [], idees_cles: [], personnages_titre: 'Personnages',
  personnages: [], citations: [], a_retenir: '', pour_qui: '',
});

function row(listName, item = {}) {
  const L = LISTS[listName];
  return `<div class="ligne" data-list="${listName}">
    <label>${L.a[1]}<textarea rows="${listName === 'citations' ? 3 : 1}" data-f="${L.a[0]}">${esc(item[L.a[0]])}</textarea></label>
    <label>${L.b[1]}<textarea rows="2" data-f="${L.b[0]}">${esc(item[L.b[0]])}</textarea></label>
    <button type="button" class="lien danger" data-retirer>Retirer</button>
  </div>`;
}

export async function renderModifier(view, params) {
  const book = await getBook(params.id);
  if (!book) {
    view.innerHTML = '<section class="page"><p>Cette fiche n\'existe plus.</p><a class="btn" href="#/">Retour au livre</a></section>';
    return;
  }
  const parts = partsOf(book);
  const known = allThemes(await liveBooks());
  // ?notice=1 : seulement le titre, l'auteur et les informations du livre (aucune fiche).
  const part = params.notice ? null : parts.find((p) => p.id === params.f) || (params.f ? null : parts.find((p) => p.fiche)) || null;
  if (params.f && !part && !params.notice) {
    view.innerHTML = '<section class="page"><p>Cette fiche n’existe plus.</p><a class="btn" href="#/">Retour au livre</a></section>';
    return;
  }
  // Sans fiche terminée : seuls le titre, l'auteur et la notice du livre sont modifiables.
  const withFiche = !!part?.fiche;
  const f = { ...emptyFiche(), ...(part?.fiche || {}) };
  const num = parts.length > 1 && part ? ` ${parts.indexOf(part) + 1} sur ${parts.length}` : '';

  // Une fiche : seulement le texte de ce chapitre. Le titre, l'auteur, la couverture et la notice
  // du livre se modifient à part (#/modifier/<livre>?notice=1) : la page reste courte et simple.
  const ficheHtml = () => `<h1>Modifier la fiche${esc(num)}</h1>
    <p class="petit">${esc(book.title)}${book.author ? ` — ${esc(book.author)}` : ''} ·
      <a href="#/modifier/${esc(book.id)}?notice=1">Titre, auteur, couverture du livre…</a></p>
    <div class="champs">
      <label class="bloc">Titre du chapitre
        <span class="petit">(par exemple « Introduction : Un monde à découvrir » ou « Chapitre 3 : La crise »)</span>
        <input name="chapitre" value="${esc(f.chapitre)}" autocomplete="off"></label>
      <label class="bloc">Section du chapitre <span class="petit">(facultatif : pour un long chapitre fait en plusieurs fiches, par exemple « Les premiers signes (p. 45-55) ». Les fiches qui se suivent avec le même titre de chapitre se rangent ensemble.)</span>
        <input name="section" value="${esc(f.section || '')}" autocomplete="off"></label>
    </div>
    <label class="bloc">Accroche (une phrase)<textarea name="accroche" rows="2">${esc(f.accroche)}</textarea></label>
    <label class="bloc">Résumé <span class="petit">(une ligne vide entre les paragraphes)</span>
      <textarea name="resume" rows="10">${esc(f.resume.join('\n\n'))}</textarea></label>
    ${Object.entries(LISTS)
      .map(
        ([name, L]) => `<fieldset class="liste">
          <legend>${L.titre}</legend>
          ${name === 'personnages'
            ? `<label class="petit">Titre de la rubrique
                <select name="personnages_titre">
                  ${['Personnages', 'Notions clés'].map((t) => `<option${t === f.personnages_titre ? ' selected' : ''}>${t}</option>`).join('')}
                </select></label>`
            : ''}
          <div class="lignes" data-lignes="${name}">${f[name].map((it) => row(name, it)).join('')}</div>
          <button type="button" class="btn" data-ajouter="${name}">+ Ajouter</button>
        </fieldset>`,
      )
      .join('')}
    <label class="bloc">À retenir<textarea name="a_retenir" rows="4">${esc(f.a_retenir)}</textarea></label>
    <label class="bloc">Pour qui ?<textarea name="pour_qui" rows="3">${esc(f.pour_qui)}</textarea></label>
    <details class="plus-champs">
      <summary>Plus de réglages (partie du livre, genre, bibliographie du chapitre)</summary>
      <div class="champs">
        <label>Partie du livre <span class="petit">(facultatif, par exemple « Première partie. Les origines »)</span><input name="partie" list="parties-livre" value="${esc(f.partie)}" autocomplete="off"></label>
        <datalist id="parties-livre">${[...new Set(parts.map((p) => p.fiche?.partie).filter(Boolean))].map((t) => `<option value="${esc(t)}">`).join('')}</datalist>
        <label>Genre<input name="genre" value="${esc(f.genre)}"></label>
      </div>
      <label class="bloc">Bibliographie de ce chapitre <span class="petit">(une référence par ligne ; au verso de la fiche A4)</span>
        <textarea name="bibliographieChapitre" rows="5">${esc((part.bibliographie || []).join('\n'))}</textarea></label>
    </details>`;

  // Informations du livre (sans fiche terminée, ou « Informations du livre ») : titre, auteur, notice, couverture.
  const bookHtml = () => `<h1>Informations du livre « ${esc(book.title)} »</h1>
    ${parts.length > 1 ? '<p class="petit">Le titre, l’auteur, la date et la notice sont communs à toutes les fiches de ce livre.</p>' : ''}
    <div class="champs">
      <label>Titre<input name="title" required value="${esc(book.title)}"></label>
      <label>Auteur<input name="author" value="${esc(book.author)}"></label>
      <label>Date de parution<input name="pubDate" value="${esc(book.pubDate)}"></label>
      <label class="bloc">Thèmes <span class="petit">(séparés par des virgules, par exemple « Économie, Histoire » ; pour trier et retrouver vos livres)</span>
        <input name="themes" value="${esc((book.themes || []).join(', '))}" autocomplete="off">
        ${known.length ? `<span class="themes-choix" aria-label="Thèmes déjà utilisés">${known
          .map((t) => `<button type="button" class="theme" data-ajout-theme="${esc(t)}">+ ${esc(t)}</button>`)
          .join('')}</span>` : ''}</label>
    </div>
    <fieldset>
      <legend>Informations sur le livre <span class="petit">(page de présentation, pas dans les fiches ; facultatif)</span></legend>
      ${remplirHtml()}
      ${couvertureHtml()}
      <label class="bloc">À propos de l'auteur <span class="petit">(2 ou 3 phrases, sous le titre du livre et dans le PDF ; laissez vide si vous n'en voulez pas)</span>
        <textarea name="auteurBio" rows="4">${esc(book.auteurBio || '')}</textarea></label>
      <p class="rangee"><button type="button" class="btn" id="chercher-auteur">Chercher l'auteur sur Wikipédia</button></p>
      <div class="champs">
        ${NOTICE_FIELDS.map(([k, l]) => `<label>${l}<input name="${k}" value="${esc(book[k])}"${k === 'isbn' ? ' inputmode="numeric"' : ''}></label>`).join('')}
      </div>
      ${part ? `<label class="bloc">Bibliographie de ce chapitre <span class="petit">(une référence par ligne ; au verso de la fiche A4 de ce chapitre)</span>
        <textarea name="bibliographieChapitre" rows="5">${esc((part.bibliographie || []).join('\n'))}</textarea></label>` : ''}
      ${!part || book.bibliographie?.length
        ? `<label class="bloc">${part ? 'Bibliographie générale du livre' : 'Bibliographie'} <span class="petit">(une référence par ligne${part ? ' ; pour la mettre dans ce chapitre, déplacez les lignes dans le cadre au-dessus' : ''})</span>
        <textarea name="bibliographie" rows="5">${esc((book.bibliographie || []).join('\n'))}</textarea></label>`
        : ''}
    </fieldset>`;

  const back = '#/?ch=' + book.id + (part ? '&fi=' + part.id : '');
  view.innerHTML = `<form class="page modifier" id="form">
    ${withFiche ? ficheHtml() : bookHtml()}
    <div class="rangee collante">
      <a class="btn" href="${esc(back)}">Annuler</a>
      <button class="btn primaire" type="submit">Enregistrer</button>
    </div>
  </form>`;

  const form = $('#form', view);

  if (!withFiche) {
    // --- Couverture ---
    const couv = wireCouverture(form, {
      initial: book.cover ? { cover: book.cover, coverRatio: book.coverRatio } : null,
      isbn: () => form.elements.isbn.value,
      label: () => ({ title: form.elements.title.value || book.title, author: form.elements.author.value }),
    });
    form.elements.title.addEventListener('input', () => couv.refresh());
    form.elements.author.addEventListener('input', () => couv.refresh());

    wireRemplir(form, {
      field: (k) => form.elements[k],
      context: () => ({ title: form.elements.title.value, author: form.elements.author.value }),
      // Après « Remplir automatiquement » : chercher aussi la couverture s'il n'y en a pas.
      onChange: () => !couv.get() && couv.search(true),
    });
    // Entrée dans la case « lien ou ISBN » : lancer la recherche, pas enregistrer le formulaire.
    $('#remplir-source', form).addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        $('#remplir-btn', form).click();
      }
    });
    form.couv = couv;
  }
  form.addEventListener('click', (e) => {
    const th = e.target.closest('[data-ajout-theme]');
    if (th) {
      e.preventDefault();
      const input = form.elements.themes;
      input.value = parseThemes(`${input.value}, ${th.dataset.ajoutTheme}`).join(', ');
      return;
    }
    const add = e.target.closest('[data-ajouter]');
    if (add) {
      const name = add.dataset.ajouter;
      $(`[data-lignes="${name}"]`, form).insertAdjacentHTML('beforeend', row(name));
      $(`[data-lignes="${name}"] .ligne:last-child textarea`, form).focus();
    }
    const rm = e.target.closest('[data-retirer]');
    if (rm) rm.closest('.ligne').remove();
  });

  // « À propos de l'auteur » : la source Wikipédia n'est gardée que si le texte vient de Wikipédia.
  let bioWiki = book.auteurBioSource ? { bio: book.auteurBio || '', source: book.auteurBioSource } : null;
  $('#chercher-auteur', form)?.addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    const author = form.elements.author.value.trim();
    if (!author) {
      toast("Indiquez d'abord l'auteur.", 'erreur');
      return;
    }
    btn.disabled = true;
    btn.textContent = 'Recherche…';
    const r = await chercherAuteur(author, form.elements.title.value).catch(() => null);
    btn.disabled = false;
    btn.textContent = "Chercher l'auteur sur Wikipédia";
    if (!r) return toast('Wikipédia ne répond pas. Vérifiez la connexion et réessayez.', 'erreur', 6000);
    if (!r.bio) return toast(`Pas de page Wikipédia trouvée pour « ${author} ». Vous pouvez écrire la présentation vous-même.`, 'attention', 7000);
    form.elements.auteurBio.value = r.bio;
    bioWiki = r;
    toast('Présentation trouvée ✓ Vérifiez que c’est le bon auteur, puis enregistrez.', 'ok', 6000);
  });
  /** Champs « auteur » à enregistrer avec le livre. */
  function auteurFields() {
    const bio = form.elements.auteurBio?.value.trim() ?? book.auteurBio ?? '';
    const author = form.elements.author.value.trim();
    const source = bioWiki && bio === bioWiki.bio ? bioWiki.source : '';
    // Auteur changé, et la présentation est encore celle de Wikipédia pour l'ancien auteur : on l'enlève,
    // une nouvelle recherche se fera à l'ouverture du livre.
    if (author !== (book.author || '') && source && source === book.auteurBioSource) {
      return { auteurBio: '', auteurBioSource: '', auteurBioCherche: '' };
    }
    return { auteurBio: bio, auteurBioSource: source, auteurBioCherche: book.auteurBioCherche || author };
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const val = (n) => form.elements[n].value.trim();
    // Liste « une référence par ligne » (undefined si le cadre n'est pas affiché).
    const lines = (n) => form.elements[n]?.value.split('\n').map((s) => s.trim()).filter(Boolean);
    const chap = part ? { bibliographie: lines('bibliographieChapitre') ?? part.bibliographie ?? [] } : {};
    if (!withFiche) {
      const couv = form.couv;
      const bookFields = {
        ...book,
        title: val('title') || book.title,
        author: val('author'),
        pubDate: val('pubDate'),
        themes: parseThemes(val('themes')),
        ...Object.fromEntries(NOTICE_FIELDS.map(([k]) => [k, val(k)])),
        bibliographie: lines('bibliographie') ?? book.bibliographie ?? [],
        ...auteurFields(),
        cover: couv.get()?.cover || '',
        coverRatio: couv.get()?.coverRatio || 0,
      };
      await saveBook(part ? withPart(bookFields, { ...part, ...chap }) : bookFields);
      toast('Modifications enregistrées ✓', 'ok');
      location.hash = back;
      return;
    }
    const fiche = {
      genre: val('genre'),
      partie: val('partie'),
      chapitre: val('chapitre'),
      section: val('section'),
      accroche: val('accroche'),
      resume: val('resume').split(/\n\s*\n/).map((s) => s.trim()).filter(Boolean),
      personnages_titre: val('personnages_titre'),
      a_retenir: val('a_retenir'),
      pour_qui: val('pour_qui'),
    };
    for (const [name, L] of Object.entries(LISTS)) {
      fiche[name] = $$(`[data-lignes="${name}"] .ligne`, form)
        .map((li) => ({
          [L.a[0]]: $(`[data-f="${L.a[0]}"]`, li).value.trim(),
          [L.b[0]]: $(`[data-f="${L.b[0]}"]`, li).value.trim(),
        }))
        .filter((x) => x[L.a[0]] || x[L.b[0]]);
    }
    fiche.citations = fiche.citations.map((c) => ({ ...c, texte: stripQuotes(c.texte) }));
    checkCitations(fiche, part.passages);
    await saveBook(withPart(book, { ...part, ...chap, fiche, ficheEditedByHand: true }));
    toast('Modifications enregistrées ✓', 'ok');
    location.hash = back;
  });
}
