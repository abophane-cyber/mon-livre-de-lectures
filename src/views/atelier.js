// Vue « Nouvelle fiche » / « Compléter une fiche » : passages → demande pour Claude → réponse.
// Avec { livreSeul: true } (menu « Nouveau livre ») : seulement l'écran du livre, sans fiche.
// Un livre peut avoir plusieurs fiches (une par chapitre) : #/livre/<livre>?f=<fiche> ou ?f=nouvelle.
import { findBookByKey, getBook, saveBook } from '../db.js';
import { parseClippings } from '../clippings.js';
import { LANGUES, LONGUEURS, MOT_FIN, buildCapturesReminder, buildContinuationPrompt, buildDecoupagePrompt, buildFixPrompt, buildNoticePrompt, buildPrompt, checkCitations, parseAnswer, parseDecoupage } from '../prompt.js';
import { applyNotice } from '../notice.js';
import { mergeSuite, suiteReport } from '../fusion.js';
import { canPaste, copyText, openExternal, pasteText } from '../download.js';
import { NOTICE_FIELDS } from '../fichea4.js';
import { flatten, newPart, partsOf, withPart, withPartsAfter } from '../fiches.js';
import { renderSection } from './section.js';
import { bookKey, esc, joinPassages, mergePassages, pluralize, splitPassages } from '../util.js';
import { remplirHtml, wireRemplir } from './remplir.js';
import { couvertureHtml, wireCouverture } from './couverture.js';
import { $, clearDraft, currentIa, loadDraft, readFileText, saveDraft, toast } from '../ui.js';

// Livres trouvés dans le dernier My Clippings.txt importé. Gardés pendant la session, même si
// le téléphone recharge la page en revenant de Claude.
const CLIP_KEY = 'mll:clippings';
let clippingsBooks = (() => {
  try {
    return JSON.parse(sessionStorage.getItem(CLIP_KEY) || '[]');
  } catch {
    return [];
  }
})();
function rememberClippings(list) {
  clippingsBooks = list;
  try {
    sessionStorage.setItem(CLIP_KEY, JSON.stringify(list));
  } catch {
    /* fichier trop gros pour être mémorisé : on le garde seulement en mémoire */
  }
}

// La page est découpée en 4 écrans. L'écran affiché est retenu pendant la session, pour
// retomber au bon endroit quand le téléphone recharge la page en revenant de l'IA.
const ETAPES = ['Le livre', 'Le texte', 'La demande', 'La réponse'];
const ETAPE_KEY = 'mll:etape:';
function savedStep(key) {
  try {
    return Number(sessionStorage.getItem(ETAPE_KEY + key)) || 0;
  } catch {
    return 0;
  }
}
function saveStep(key, n) {
  try {
    if (n) sessionStorage.setItem(ETAPE_KEY + key, String(n));
    else sessionStorage.removeItem(ETAPE_KEY + key);
  } catch {
    /* rien */
  }
}

export async function renderAtelier(view, params) {
  let book = params.id ? await getBook(params.id) : null;
  if (params.id && !book) {
    view.innerHTML = '<section class="page"><p>Cette fiche n\'existe plus.</p><a class="btn" href="#/">Retour au livre</a></section>';
    return;
  }
  const parts = book ? partsOf(book) : [];
  // La fiche à compléter ; aucune quand on ajoute une nouvelle fiche (autre chapitre) au livre.
  let part = book && params.f !== 'nouvelle' ? parts.find((p) => p.id === params.f) || (params.f ? null : parts[0]) || null : null;
  if (book && params.f && params.f !== 'nouvelle' && !part) {
    view.innerHTML = '<section class="page"><p>Cette fiche n’existe plus.</p><a class="btn" href="#/">Retour au livre</a></section>';
    return;
  }
  const adding = !!book && !part;
  // Section prévue d'un long chapitre découpé par l'IA : écran « section n sur N ».
  if (part?.prevu?.mode === 'decoupage' && !part.fiche && !params.normal) return renderSection(view, { book, part });
  // « Ajouter une section après celle-ci » : la nouvelle fiche est une section du même chapitre.
  const apres = adding && params.apres ? parts.find((p) => p.id === params.apres && p.fiche?.chapitre) || null : null;
  const keyOf = () => (book ? `${book.id}:${part ? part.id : 'nouvelle'}` : 'nouveau');
  let draftKey = keyOf();
  const draft = loadDraft(draftKey) || {};
  const lastPart = parts[parts.length - 1];
  const v = {
    title: draft.title ?? book?.title ?? '',
    author: draft.author ?? book?.author ?? '',
    pubDate: draft.pubDate ?? book?.pubDate ?? '',
    lang: draft.lang ?? book?.lang ?? 'français',
    length: draft.length ?? book?.length ?? 'moyen',
    captures: draft.captures ?? part?.captures ?? lastPart?.captures ?? false,
    plusieurs: draft.plusieurs ?? false,
    decoupe: draft.decoupe ?? false,
    passages: draft.passages ?? joinPassages(part?.passages),
    answer: draft.answer ?? '',
    ...Object.fromEntries(NOTICE_FIELDS.map(([k]) => [k, draft[k] ?? book?.[k] ?? ''])),
  };
  const hasNotice = NOTICE_FIELDS.some(([k]) => v[k]);
  const ia = currentIa();
  const livreSeul = !!params.livreSeul;
  // « Ajouter la suite (nouvelles captures) » : la page va droit à la demande « suite du chapitre ».
  const suiteMode = !!params.suite && !!part?.fiche;
  // Long chapitre : l'IA le découpe en sections (seulement pour une nouvelle fiche avec captures).
  const canDecoupe = !livreSeul && !suiteMode && !apres && !part?.fiche && !part?.prevu;
  const prevu = part?.prevu || (apres ? { chapitre: apres.fiche.chapitre } : null);
  const plusieursHtml = (id) => `<ol class="petit instructions" id="${id}" ${v.captures && v.plusieurs ? '' : 'hidden'}>
        <li>Touchez le bouton ci-dessous : la demande est copiée et ${esc(ia.label)} s'ouvre.</li>
        <li>Joignez vos <strong>10 premières captures</strong>, collez la demande dans le même message, et envoyez. ${esc(ia.label)} répond « Reçu ».</li>
        <li>Joignez les <strong>10 captures suivantes</strong> et envoyez, sans rien écrire. Recommencez jusqu'à la dernière capture.</li>
        <li>Écrivez <strong>${MOT_FIN}</strong> et envoyez : ${esc(ia.label)} rédige ${id === 'aide-plusieurs-suite' ? 'la fiche de tout le chapitre' : 'le résumé de tout'}.</li>
      </ol>`;
  const suiteHtml = `<div class="notice-seule${suiteMode ? ' suite-principale' : ''}" id="bloc-suite">
      ${suiteMode
        ? `<ol class="petit instructions" id="aide-suite" ${v.plusieurs ? 'hidden' : ''}>
            <li>Touchez le bouton ci-dessous : la demande (avec le résumé déjà fait) est copiée et ${esc(ia.label)} s'ouvre.</li>
            <li>Dans <strong>une nouvelle conversation</strong>, joignez les captures de la suite (10 au plus), collez la demande dans le même message, et envoyez.</li>
            <li>Copiez la réponse, puis « J'ai la réponse » plus bas.</li>
          </ol>
          <label class="case-simple"><input type="checkbox" id="f-plusieurs-suite"${v.plusieurs ? ' checked' : ''}>
            <span><strong>Plus de 10 captures</strong> : je les enverrai en plusieurs messages, dans la même conversation</span></label>
          ${plusieursHtml('aide-plusieurs-suite')}
          <p class="petit">La suite s'ajoute à cette fiche : même titre, et les idées, notions et références déjà là ne sont pas répétées.</p>`
        : `<p class="petit"><strong>La suite du chapitre, avec d'autres captures ?</strong> Touchez ce bouton : la demande contient le résumé déjà fait. Dans <strong>une nouvelle conversation</strong> ${esc(ia.label)}, joignez les captures suivantes, collez la demande dans le même message, envoyez, puis recollez la réponse à l'étape 4. La suite s'ajoute à cette fiche, sans répéter les idées, notions et références déjà là.</p>`}
      <button class="btn${suiteMode ? ' primaire' : ''}" id="copier-suite">${suiteMode ? `Copier la demande et ouvrir ${esc(ia.label)}` : 'Copier la demande « suite du chapitre »'}</button>
    </div>`;

  view.innerHTML = `<section class="page atelier">
    <h1>${livreSeul ? 'Nouveau livre' : prevu ? `Nouvelle section — « ${esc(book.title)} »` : adding ? `Nouvelle fiche pour « ${esc(book.title)} »` : suiteMode ? `Ajouter la suite — « ${esc(book.title)} »` : book ? `Refaire le résumé — « ${esc(book.title)} »` : 'Nouvelle fiche'}</h1>
    ${livreSeul ? '<p class="petit">Ajoutez le livre à votre bibliothèque. Vous écrirez ensuite ses fiches (une par chapitre si vous voulez) avec « Nouvelle fiche ».</p>' : ''}
    ${part?.fiche?.chapitre ? `<p class="meta">${esc(part.fiche.chapitre)}</p>` : ''}
    ${prevu ? `<p class="meta">${esc(prevu.chapitre || '')}${prevu.section ? ` — ${esc(prevu.section)}` : ''}</p>
      <p class="petit">Cette fiche est une section de ce chapitre${apres ? ', placée juste après la fiche que vous avez choisie' : ''}. Joignez les captures de ce passage seulement. ${esc(ia.label)} lui donnera un titre court si elle n'en a pas.</p>` : ''}
    ${adding && parts.length && !apres ? `<p class="petit">Ce livre a déjà ${pluralize(parts.length, 'fiche', 'fiches')}. Donnez le texte d'un autre chapitre (ou joignez ses captures) : il aura sa propre fiche, à la suite des autres.</p>` : ''}
    ${part?.fiche && !suiteMode ? '<p class="petit">Ajoutez du texte à la fin si vous voulez, puis refaites le résumé : la nouvelle réponse remplacera cette fiche (les autres fiches du livre ne changent pas).</p>' : ''}

    <ol class="etapes-nav" aria-label="Étapes"${livreSeul ? ' hidden' : ''}>
      ${ETAPES.map((t, i) => `<li><button type="button" data-aller="${i + 1}"><span class="pastille">${i + 1}</span><span class="etapes-nom">${t}</span></button></li>`).join('')}
    </ol>

    <div class="etape" data-etape="1">
      <h2><span class="pastille">1</span> Le livre</h2>
      <div class="champs">
        <label>Titre du livre<input id="f-title" required value="${esc(v.title)}" autocomplete="off"></label>
        <label>Auteur<input id="f-author" value="${esc(v.author)}" autocomplete="off"></label>
        <label>Date de parution<input id="f-pubDate" value="${esc(v.pubDate)}" placeholder="par exemple 1857" autocomplete="off"></label>
      </div>
      <details class="notice"${hasNotice || livreSeul ? ' open' : ''}>
        <summary>Informations sur le livre (facultatif, communes à toutes ses fiches) : éditeur, ISBN, date de lecture…</summary>
        ${remplirHtml()}
        ${couvertureHtml()}
        <div class="champs">
          ${NOTICE_FIELDS.map(([k, l]) => `<label>${l}<input id="f-${k}" value="${esc(v[k])}" autocomplete="off"${k === 'isbn' ? ' inputmode="numeric"' : ''}></label>`).join('')}
        </div>
        <button class="btn primaire" id="ajouter-notice" type="button"${livreSeul ? ' hidden' : ''}>Enregistrer les informations du livre</button>
        <p class="petit"${livreSeul ? ' hidden' : ''}>Enregistre seulement ces informations, sans créer de fiche. Elles apparaîtront sur la page de présentation du livre dans les PDF. Vous les retrouvez aussi sous le livre : bouton « Informations du livre ».</p>
      </details>
      <div class="etape-suite"><span></span>${livreSeul
        ? '<button class="btn primaire" type="button" id="enregistrer-livre">Enregistrer le livre</button>'
        : '<button class="btn primaire" type="button" data-aller="2">Suivant : le texte →</button>'}</div>
    </div>

    <div class="etape" data-etape="2">
      <h2><span class="pastille">2</span> Le texte à résumer</h2>
      <div class="import">
        <label class="btn" for="fichier-clippings">Importer My Clippings.txt</label>
        <input type="file" id="fichier-clippings" accept=".txt,text/plain" hidden>
        <select id="choix-livre" ${clippingsBooks.length ? '' : 'hidden'} aria-label="Choisir un livre">
          <option value="">— Choisissez un livre (${clippingsBooks.length}) —</option>
          ${clippingsBooks
            .map((b, i) => `<option value="${i}">${esc(b.title)}${b.author ? ' — ' + esc(b.author) : ''} (${b.passages.length})</option>`)
            .join('')}
        </select>
      </div>
      <label class="langue">Langue du résumé
        <select id="f-lang">${LANGUES.map((l) => `<option${l === v.lang ? ' selected' : ''}>${l}</option>`).join('')}</select>
      </label>
      <fieldset class="segment">
        <legend>Longueur</legend>
        ${Object.entries(LONGUEURS)
          .map(
            ([k, L]) => `<label><input type="radio" name="f-length" value="${k}"${k === v.length ? ' checked' : ''}><span>${L.label}</span></label>`,
          )
          .join('')}
      </fieldset>
      <label class="case-simple captures"><input type="checkbox" id="f-captures"${v.captures ? ' checked' : ''}>
        <span>J'ai des <strong>captures d'écran</strong> du texte à résumer (je les joindrai dans ${esc(ia.label)})</span></label>
      <p class="petit" id="aide-captures" ${v.captures ? '' : 'hidden'}>${esc(ia.label)} résumera <strong>tout le texte visible</strong> sur vos captures, surligné ou non. Ajoutez aussi, si vous voulez, une capture de la page d'informations du livre (éditeur, ISBN) ou de la bibliographie du chapitre : elles iront au verso de la fiche A4 de ce chapitre.</p>
      <label class="case-simple" id="case-plusieurs" ${v.captures ? '' : 'hidden'}><input type="checkbox" id="f-plusieurs"${v.plusieurs ? ' checked' : ''}>
        <span><strong>Plus de 10 captures</strong> : je les enverrai en plusieurs messages, dans la même conversation (${esc(ia.label)} en accepte 10 par message)</span></label>
      ${canDecoupe ? `<label class="case-simple" id="case-decoupe" ${v.captures ? '' : 'hidden'}><input type="checkbox" id="f-decoupe"${v.decoupe ? ' checked' : ''}>
        <span><strong>Chapitre long</strong> (plus de 15 pages) : ${esc(ia.label)} le découpe en sections, puis fait une fiche par section</span></label>` : ''}
      <button class="lien" id="montrer-passages" type="button" ${v.captures && !v.passages.trim() ? '' : 'hidden'}>+ Ajouter aussi du texte copié-collé</button>
      <label class="bloc" id="bloc-passages" ${v.captures && !v.passages.trim() ? 'hidden' : ''}>Le texte à résumer <span class="petit" id="compte"></span>
        <textarea id="f-passages" rows="12" placeholder="Collez ici le texte à résumer : un extrait, un chapitre, vos passages préférés…">${esc(v.passages)}</textarea>
      </label>
      <button class="lien" id="enregistrer">Enregistrer pour plus tard</button>
      <div class="etape-suite"><button class="btn" type="button" data-aller="1">← Le livre</button><button class="btn primaire" type="button" data-aller="3">Suivant : la demande →</button></div>
    </div>

    <div class="etape" data-etape="3">
      <h2><span class="pastille">3</span> ${suiteMode ? 'Demander la suite' : 'Demander le résumé'} à ${esc(ia.label)}</h2>
      ${suiteMode ? `${suiteHtml}
      <details class="plus-champs">
        <summary>Refaire tout le résumé à la place (la fiche sera remplacée)</summary>` : ''}
      <p class="petit" id="aide-sans-captures" ${v.captures ? 'hidden' : ''}>L'appli copie une demande complète (avec vos règles et votre texte) et ouvre ${esc(ia.label)}. Là-bas, collez-la (appui long puis « Coller » sur le téléphone, Ctrl+V sur l'ordinateur) et envoyez.</p>
      <ol class="petit instructions" id="aide-avec-captures" ${v.captures && !v.plusieurs ? '' : 'hidden'}>
        <li>Touchez le bouton ci-dessous : la demande est copiée et ${esc(ia.label)} s'ouvre.</li>
        <li>Dans ${esc(ia.label)}, touchez <strong>+</strong> (ou l'icône photo), puis choisissez vos captures d'écran.</li>
        <li><strong>Avant d'envoyer</strong>, collez la demande dans la zone de message (appui long puis « Coller »). Les captures et la demande doivent partir <strong>dans le même message</strong>.</li>
        <li>Envoyez une seule fois.</li>
      </ol>
      ${plusieursHtml('aide-plusieurs')}
      ${canDecoupe ? `<ol class="petit instructions" id="aide-decoupe" ${v.captures && v.decoupe ? '' : 'hidden'}>
        <li>Touchez le bouton ci-dessous : la demande de découpage est copiée et ${esc(ia.label)} s'ouvre.</li>
        <li>Joignez vos <strong>10 premières captures</strong>, collez la demande dans le même message, et envoyez. ${esc(ia.label)} répond « Reçu ».</li>
        <li>Envoyez les <strong>captures suivantes</strong>, 10 par 10, sans rien écrire, jusqu'à la dernière page du chapitre.</li>
        <li>Écrivez <strong>${MOT_FIN}</strong> et envoyez : ${esc(ia.label)} répond par <strong>le découpage</strong> (la liste des sections). Copiez-le et collez-le à l'étape 4.</li>
        <li><strong>Gardez cette conversation</strong> : la fiche de chaque section y sera demandée ensuite, une par une.</li>
      </ol>` : ''}
      <button class="btn${suiteMode ? '' : ' primaire'}" id="copier">${suiteMode ? 'Copier la demande « refaire tout le résumé »' : `Copier la demande et ouvrir ${esc(ia.label)}`}</button>
      <div class="rappel-captures" id="bloc-rappel" ${v.captures ? '' : 'hidden'}>
        <p class="petit"><strong>${esc(ia.label)} n'a pas compris quoi faire des captures</strong> (il les décrit, ou pose une question) ? Touchez ce bouton, puis dans la même conversation, joignez à nouveau vos captures, collez ce message et envoyez.</p>
        <button class="btn" id="copier-rappel">Copier le message pour les captures</button>
      </div>
      ${suiteMode ? '</details>' : ''}
      ${part?.fiche
        ? `${suiteMode ? '' : suiteHtml}
          <div class="notice-seule">
            <p class="petit"><strong>Seulement la notice et la bibliographie ?</strong> Sans refaire le résumé : touchez ce bouton, joignez dans ${esc(ia.label)} vos captures de la page d'informations du livre (éditeur, ISBN…) ou de la bibliographie, collez, envoyez, puis recollez la réponse à l'étape 4.</p>
            <button class="btn" id="copier-notice">Copier la demande « notice et bibliographie »</button>
          </div>`
        : ''}
      <div id="secours" hidden>
        <p class="petit">La copie automatique n'a pas marché : sélectionnez tout le texte ci-dessous et copiez-le.</p>
        <textarea id="demande" rows="8" readonly></textarea>
      </div>
      <div class="etape-suite"><button class="btn" type="button" data-aller="2">← Le texte</button><button class="btn" type="button" data-aller="4">J'ai la réponse →</button></div>
    </div>

    <div class="etape" data-etape="4">
      <h2><span class="pastille">4</span> Coller la réponse de ${esc(ia.label)}</h2>
      <p class="petit">Dans ${esc(ia.label)}, copiez toute la réponse avec le bouton <strong>Copier</strong> (les deux petits carrés sous la réponse), revenez ici et collez-la. Une phrase en plus avant ou après ne gêne pas.</p>
      <textarea id="f-answer" rows="8" placeholder="Collez ici la réponse de ${esc(ia.label)}">${esc(v.answer)}</textarea>
      <div class="rangee">
        ${canPaste() ? '<button class="btn" id="coller">Coller</button>' : ''}
        <button class="btn primaire" id="ajouter">Ajouter à mon livre</button>
      </div>
      <div id="erreurs" class="erreurs" hidden></div>
      <div class="etape-suite"><button class="btn" type="button" data-aller="3">← La demande</button><span></span></div>
    </div>
  </section>`;

  const el = {
    title: $('#f-title', view),
    author: $('#f-author', view),
    pubDate: $('#f-pubDate', view),
    lang: $('#f-lang', view),
    passages: $('#f-passages', view),
    answer: $('#f-answer', view),
  };
  const readForm = () => ({
    title: el.title.value.trim(),
    author: el.author.value.trim(),
    pubDate: el.pubDate.value.trim(),
    lang: el.lang.value,
    length: $('input[name="f-length"]:checked', view)?.value || 'moyen',
    passages: el.passages.value,
    answer: el.answer.value,
    captures: $('#f-captures', view).checked,
    plusieurs: $('#f-captures', view).checked && $('#f-plusieurs', view).checked,
    decoupe: $('#f-captures', view).checked && !!$('#f-decoupe', view)?.checked,
    ...Object.fromEntries(NOTICE_FIELDS.map(([k]) => [k, $(`#f-${k}`, view).value.trim()])),
  });
  const updateCount = () => {
    const mots = el.passages.value.trim() ? el.passages.value.trim().split(/\s+/).length : 0;
    $('#compte', view).textContent = mots ? `(${pluralize(mots.toLocaleString('fr-FR'), 'mot', 'mots')})` : '';
  };
  updateCount();
  const couv = wireCouverture(view, {
    initial: book?.cover ? { cover: book.cover, coverRatio: book.coverRatio } : null,
    isbn: () => $('#f-isbn', view).value,
    label: () => ({ title: el.title.value, author: el.author.value }),
    saveWord: 'Enregistrer les informations du livre',
    onChange: () => updateNoticeBtn(),
  });
  el.title.addEventListener('input', () => couv.refresh());
  el.author.addEventListener('input', () => couv.refresh());
  wireRemplir(view, {
    field: (k) => $(`#f-${k}`, view),
    context: () => ({ title: el.title.value, author: el.author.value }),
    onChange: () => {
      saveDraft(draftKey, readForm());
      updateNoticeBtn();
      // Après « Remplir automatiquement » : chercher aussi la couverture s'il n'y en a pas.
      if (!couv.get()) couv.search(true);
    },
  });
  // Bouton « Enregistrer les informations du livre » : grisé tant que rien n'a changé depuis
  // le dernier enregistrement ; il redevient actif dès qu'on modifie une case.
  const INFO_KEYS = ['title', 'author', 'pubDate', ...NOTICE_FIELDS.map(([k]) => k)];
  const noticeBtn = $('#ajouter-notice', view);
  function updateNoticeBtn() {
    const f = readForm();
    const saved = !!book && INFO_KEYS.every((k) => (f[k] || '') === String(book[k] ?? '').trim()) &&
      (couv.get()?.cover || '') === (book.cover || '');
    noticeBtn.disabled = saved;
    noticeBtn.textContent = saved ? 'Informations du livre enregistrées ✓' : 'Enregistrer les informations du livre';
  }
  updateNoticeBtn();
  view.oninput = () => {
    saveDraft(draftKey, readForm());
    updateCount();
    updateNoticeBtn();
  };
  // Consignes de l'étape 3 : un seul message, ou plusieurs (plus de 10 captures).
  const updatePlusieurs = () => {
    const on = $('#f-captures', view).checked;
    const decoupe = on && !!$('#f-decoupe', view)?.checked;
    const plus = on && $('#f-plusieurs', view).checked && !decoupe;
    // Le découpage se fait toujours en plusieurs messages : la case « Plus de 10 captures » est alors inutile.
    $('#case-plusieurs', view).hidden = !on || decoupe;
    if ($('#case-decoupe', view)) $('#case-decoupe', view).hidden = !on;
    if ($('#aide-decoupe', view)) $('#aide-decoupe', view).hidden = !decoupe;
    $('#aide-avec-captures', view).hidden = !on || plus || decoupe;
    $('#aide-plusieurs', view).hidden = !plus;
    $('#copier', view).textContent = decoupe ? `Copier la demande de découpage et ouvrir ${ia.label}` : suiteMode ? 'Copier la demande « refaire tout le résumé »' : `Copier la demande et ouvrir ${ia.label}`;
    $('#bloc-rappel', view).hidden = !on || decoupe;
    if ($('#aide-suite', view)) $('#aide-suite', view).hidden = plus;
    if ($('#aide-plusieurs-suite', view)) $('#aide-plusieurs-suite', view).hidden = !plus;
  };
  $('#f-decoupe', view)?.addEventListener('change', () => {
    updatePlusieurs();
    saveDraft(draftKey, readForm());
  });
  $('#f-plusieurs', view).addEventListener('change', () => {
    if ($('#f-plusieurs-suite', view)) $('#f-plusieurs-suite', view).checked = $('#f-plusieurs', view).checked;
    updatePlusieurs();
    saveDraft(draftKey, readForm());
  });
  // Même case, répétée dans l'étape « suite » (on y arrive directement, sans passer par l'étape 2).
  $('#f-plusieurs-suite', view)?.addEventListener('change', (e) => {
    $('#f-plusieurs', view).checked = e.target.checked;
    $('#f-plusieurs', view).dispatchEvent(new Event('change'));
  });
  $('#f-captures', view).addEventListener('change', (e) => {
    const on = e.target.checked;
    $('#aide-captures', view).hidden = !on;
    updatePlusieurs();
    $('#aide-sans-captures', view).hidden = on;
    // En mode captures, la zone de texte est masquée (sauf si elle contient déjà du texte).
    const empty = !el.passages.value.trim();
    $('#bloc-passages', view).hidden = on && empty;
    $('#montrer-passages', view).hidden = !(on && empty);
    saveDraft(draftKey, readForm());
  });
  $('#montrer-passages', view).addEventListener('click', () => {
    $('#bloc-passages', view).hidden = false;
    $('#montrer-passages', view).hidden = true;
    el.passages.focus();
  });

  // Écrans : un seul visible à la fois. Livre déjà connu : on commence au texte.
  let step = 1;
  function goTo(n, { scroll = true } = {}) {
    step = Math.min(4, Math.max(1, n));
    for (const d of view.querySelectorAll('.etape[data-etape]')) d.hidden = Number(d.dataset.etape) !== step;
    view.querySelectorAll('.etapes-nav li').forEach((li, i) => {
      li.classList.toggle('actif', i + 1 === step);
      li.classList.toggle('fait', i + 1 < step);
      li.querySelector('button').setAttribute('aria-current', i + 1 === step ? 'step' : 'false');
    });
    saveStep(draftKey, step);
    if (scroll) window.scrollTo({ top: 0 });
  }
  /** Peut-on quitter l'écran actuel vers l'écran n ? (on peut toujours revenir en arrière) */
  function canLeave(n) {
    const f = readForm();
    if (n > 1 && !f.title) {
      goTo(1);
      toast('Indiquez d’abord le titre du livre.', 'erreur');
      el.title.focus();
      return false;
    }
    if (n > 2 && !f.passages.trim() && !f.captures) {
      goTo(2);
      toast("Collez le texte à résumer, ou cochez « J'ai des captures d'écran ».", 'erreur', 6000);
      el.passages.focus();
      return false;
    }
    return true;
  }
  $('.atelier', view).addEventListener('click', (e) => {
    const b = e.target.closest('[data-aller]');
    if (!b) return;
    const n = Number(b.dataset.aller);
    if (n > step && !canLeave(n)) return;
    goTo(n);
  });
  updatePlusieurs();
  // La suite d'un chapitre se fait toujours avec des captures.
  if (suiteMode && !$('#f-captures', view).checked) $('#f-captures', view).click();
  goTo(livreSeul ? 1 : suiteMode ? (v.answer.trim() ? 4 : 3) : savedStep(draftKey) || (v.answer.trim() ? 4 : book ? 2 : 1), { scroll: false });

  /**
   * Enregistre le livre et la fiche en cours (création, ou nouvelle fiche dans le livre existant
   * du même titre et auteur). Renvoie la fiche « aplatie » (livre + fiche), ou null.
   */
  async function persist() {
    const f = readForm();
    if (!f.title) {
      goTo(1);
      toast('Indiquez le titre du livre.', 'erreur');
      el.title.focus();
      return null;
    }
    const passages = splitPassages(f.passages);
    if (!passages.length && !f.captures) {
      goTo(2);
      toast("Collez le texte à résumer, ou cochez « J'ai des captures d'écran ».", 'erreur', 6000);
      el.passages.focus();
      return null;
    }
    const meta = {
      title: f.title,
      author: f.author,
      pubDate: f.pubDate,
      lang: f.lang,
      length: f.length,
      ...Object.fromEntries(NOTICE_FIELDS.map(([k]) => [k, f[k]])),
      cover: couv.get()?.cover || '',
      coverRatio: couv.get()?.coverRatio || 0,
    };
    let base;
    if (!book) {
      const twin = await findBookByKey(f.title, f.author);
      if (twin) {
        // Ne pas effacer ce qui était déjà renseigné (date, ISBN…) avec des champs laissés vides.
        const filled = Object.fromEntries(Object.entries(meta).filter(([, val]) => val !== ''));
        base = { ...twin, ...filled };
        toast(`Ce livre est déjà dans votre livre de lectures : cette fiche y est ajoutée, à la suite des autres.`, 'info', 7000);
      } else {
        base = meta;
      }
    } else {
      base = { ...book, ...meta };
    }
    const nouvelle = apres && !part
      ? newPart({ prevu: { mode: 'manuel', chapitre: apres.fiche.chapitre || '', partie: apres.fiche.partie || '', section: '' } })
      : newPart();
    const rec = { ...(part || nouvelle), passages, captures: f.captures };
    // Une nouvelle fiche dans un livre marqué « terminé » : le livre redevient en cours.
    if (!part && base.termine) base = { ...base, termine: 0 };
    // Nouvelle section : rangée juste après la fiche choisie, pas à la fin du livre.
    book = await saveBook(apres && !part ? withPartsAfter(base, apres.id, [rec]) : withPart(base, rec));
    couv.markSaved();
    updateNoticeBtn();
    part = partsOf(book).find((p) => p.id === rec.id);
    if (draftKey !== keyOf()) {
      clearDraft(draftKey);
      saveStep(draftKey, 0);
      draftKey = keyOf();
      saveStep(draftKey, step);
      history.replaceState(null, '', `#/livre/${book.id}?f=${part.id}`);
    }
    el.passages.value = joinPassages(part.passages);
    saveDraft(draftKey, readForm());
    updateCount();
    return flatten(book, part);
  }

  $('#fichier-clippings', view).addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    let found = [];
    try {
      found = parseClippings(await readFileText(file));
    } catch {
      found = [];
    }
    if (found.length) rememberClippings(found);
    else clippingsBooks = [];
    if (!clippingsBooks.length) {
      toast("Aucun surlignement trouvé dans ce fichier. Est-ce bien « My Clippings.txt » ?", 'erreur', 7000);
      return;
    }
    saveDraft(draftKey, readForm());
    toast(`${pluralize(clippingsBooks.length, 'livre trouvé', 'livres trouvés')}. Choisissez-en un dans la liste.`, 'ok');
    await renderAtelier(view, book ? { id: book.id, f: part ? part.id : 'nouvelle' } : {});
    $('#choix-livre', view)?.focus();
  });

  $('#choix-livre', view).addEventListener('change', (e) => {
    const chosen = clippingsBooks[Number(e.target.value)];
    if (!chosen) return;
    const sameBook = !el.title.value || bookKey(el.title.value, el.author.value) === chosen.key;
    if (!book && !el.title.value) {
      el.title.value = chosen.title;
      el.author.value = chosen.author;
    }
    if (!sameBook && !confirm(`Ajouter le texte de « ${chosen.title} » à « ${el.title.value} » ?`)) return;
    const before = splitPassages(el.passages.value);
    const merged = mergePassages(before, chosen.passages);
    el.passages.value = joinPassages(merged);
    saveDraft(draftKey, readForm());
    updateCount();
    toast(`${pluralize(merged.length - before.length, 'nouvel extrait ajouté', 'nouveaux extraits ajoutés')}.`, 'ok');
  });

  // Enregistre seulement le livre (titre, auteur, informations) : aucune fiche n'est créée.
  async function saveBookOnly() {
    const f = readForm();
    if (!f.title) {
      toast('Indiquez le titre du livre.', 'erreur');
      el.title.focus();
      return false;
    }
    const meta = {
      title: f.title,
      author: f.author,
      pubDate: f.pubDate,
      lang: f.lang,
      length: f.length,
      ...Object.fromEntries(NOTICE_FIELDS.map(([k]) => [k, f[k]])),
      cover: couv.get()?.cover || '',
      coverRatio: couv.get()?.coverRatio || 0,
    };
    let base;
    if (book) {
      base = { ...((await getBook(book.id)) || book), ...meta };
    } else {
      const twin = await findBookByKey(f.title, f.author);
      // Livre déjà présent : ne pas effacer ce qui y était déjà renseigné avec des cases vides.
      base = twin ? { ...twin, ...Object.fromEntries(Object.entries(meta).filter(([, val]) => val !== '')) } : meta;
    }
    book = await saveBook(base);
    if (draftKey !== keyOf()) {
      clearDraft(draftKey);
      saveStep(draftKey, 0);
      draftKey = keyOf();
      saveStep(draftKey, step);
      history.replaceState(null, '', `#/livre/${book.id}?f=${part ? part.id : 'nouvelle'}`);
    }
    saveDraft(draftKey, readForm());
    couv.markSaved();
    updateNoticeBtn();
    return true;
  }
  $('#ajouter-notice', view).addEventListener('click', async () => {
    if (await saveBookOnly()) {
      toast('Informations du livre enregistrées ✓ (aucune fiche créée). Elles seront sur la page de présentation des PDF.', 'ok', 7000);
    }
  });
  // « Nouveau livre » : on enregistre le livre, puis on propose d'écrire sa première fiche.
  $('#enregistrer-livre', view)?.addEventListener('click', async () => {
    if (!livreSeul) return;
    const twin = !book && (await findBookByKey(el.title.value.trim(), el.author.value.trim()));
    if (!(await saveBookOnly())) return;
    clearDraft(draftKey);
    saveStep(draftKey, 0);
    toast(twin ? 'Ce livre était déjà dans votre bibliothèque : ses informations sont mises à jour ✓' : 'Livre ajouté à votre bibliothèque ✓', 'ok', 6000);
    location.hash = `#/fiche/${book.id}?cree=1`;
  });

  $('#enregistrer', view).addEventListener('click', async () => {
    if (await persist()) toast('Enregistré. Vous retrouverez cette fiche « à terminer » dans votre livre.', 'ok');
  });

  async function copyAndOpen(prompt, message) {
    const ok = await copyText(prompt);
    if (ok) {
      $('#secours', view).hidden = true;
      openExternal(ia.url);
      toast(message, 'ok', 8000);
      // Au retour de l'IA, on arrive directement sur l'écran où coller la réponse.
      goTo(4, { scroll: false });
    } else {
      $('#secours', view).hidden = false;
      $('#demande', view).value = prompt;
      $('#demande', view).select();
    }
  }

  // « Suite du chapitre » demandée pour cette fiche : la réponse sera ajoutée à la fiche, pas mise à sa place.
  // Gardé dans le téléphone : l'appli est souvent rechargée au retour de ChatGPT.
  const suiteKey = () => `mll:suite:${part?.id || ''}`;
  const setSuite = (on) => {
    try {
      if (on && part) localStorage.setItem(suiteKey(), '1');
      else localStorage.removeItem(suiteKey());
    } catch {
      /* stockage indisponible : la réponse remplacera la fiche, comme avant */
    }
  };
  const isSuite = () => {
    try {
      return !!part && localStorage.getItem(suiteKey()) === '1';
    } catch {
      return false;
    }
  };

  $('#copier', view).addEventListener('click', async () => {
    const saved = await persist();
    if (!saved) return;
    setSuite(false);
    if (readForm().decoupe) {
      await copyAndOpen(
        buildDecoupagePrompt(saved),
        `Demande copiée ✓ Joignez les 10 premières captures, collez la demande, envoyez. Puis les captures suivantes, 10 par 10, et écrivez ${MOT_FIN}. Recollez le découpage à l'étape 4.`,
      );
      return;
    }
    const plus = readForm().plusieurs;
    await copyAndOpen(
      buildPrompt({ ...saved, plusieurs: plus }),
      plus ? messagePlusieurs() : `Demande copiée ✓ Collez-la dans ${ia.label}, puis revenez ici avec la réponse.`,
    );
  });

  $('#copier-rappel', view).addEventListener('click', async () => {
    const f = readForm();
    const ok = await copyText(buildCapturesReminder({ title: f.title || book?.title }));
    toast(
      ok
        ? `Message copié ✓ Dans la même conversation ${ia.label} : joignez vos captures, collez ce message, envoyez.`
        : 'La copie a échoué.',
      ok ? 'ok' : 'erreur',
      8000,
    );
  });

  $('#copier-suite', view)?.addEventListener('click', async () => {
    // Garde le résumé existant ; enregistre seulement les réglages (titre, longueur…) et le texte.
    const f = readForm();
    if (!f.captures) $('#f-captures', view).click();
    const saved = await persist();
    if (!saved) return;
    setSuite(true);
    const plus = readForm().plusieurs;
    await copyAndOpen(
      buildContinuationPrompt({ ...saved, plusieurs: plus }),
      plus
        ? `Dans une nouvelle conversation ${ia.label} : ${messagePlusieurs()}`
        : `Demande copiée ✓ Dans une nouvelle conversation ${ia.label} : joignez les captures suivantes, collez la demande, envoyez, puis recollez la réponse à l'étape 4.`,
    );
  });

  /** Rappel affiché après la copie, pour l'envoi des captures en plusieurs messages. */
  function messagePlusieurs() {
    return `Demande copiée ✓ Joignez les 10 premières captures, collez la demande, envoyez. Puis envoyez les captures suivantes, 10 par 10, et écrivez ${MOT_FIN} à la fin. Recollez ensuite la réponse à l'étape 4.`;
  }

  $('#copier-notice', view)?.addEventListener('click', async () => {
    await copyAndOpen(
      buildNoticePrompt(book),
      `Demande copiée ✓ Dans ${ia.label}, joignez vos captures (page d'informations, bibliographie), collez, envoyez, puis recollez la réponse à l'étape 4.`,
    );
  });

  $('#coller', view)?.addEventListener('click', async () => {
    try {
      el.answer.value = await pasteText();
      saveDraft(draftKey, readForm());
    } catch {
      toast('Le navigateur a refusé. Faites un appui long dans la zone puis « Coller ».', 'erreur', 6000);
    }
  });

  /**
   * Réponse « découpage » d'un long chapitre : la fiche en cours devient la section 1, les autres
   * sections sont créées juste après elle (à faire), puis l'écran « section 1 sur N » s'ouvre.
   */
  async function ajouterDecoupage(box) {
    const d = parseDecoupage(el.answer.value);
    if (!d.ok) {
      box.hidden = false;
      box.innerHTML = `<p><strong>Ce n'est pas un découpage.</strong></p><p class="petit">${esc(d.error)}</p>
        <p class="petit">Si ${esc(ia.label)} a déjà rédigé un résumé au lieu du découpage, décochez « Chapitre long » à l'étape 2 : la réponse sera ajoutée comme une fiche ordinaire.</p>`;
      return;
    }
    const saved = await persist();
    if (!saved) return;
    // Pas de partie dans le découpage : celle du chapitre précédent, s'il y en a une.
    const at = parts.findIndex((p) => p.id === part.id);
    const partie = d.partie || (at >= 0 ? parts.slice(0, at) : parts).reverse().find((p) => p.fiche?.partie)?.fiche.partie || '';
    const base = { mode: 'decoupage', chapitre: d.chapitre, partie, total: d.sections.length };
    const premiere = { ...part, captures: true, prevu: { ...base, n: 1, section: d.sections[0] } };
    const autres = d.sections.slice(1).map((section, k) => newPart({ captures: true, prevu: { ...base, n: k + 2, section } }));
    book = await saveBook(withPartsAfter(withPart(book, premiere), part.id, autres));
    clearDraft(draftKey);
    saveStep(draftKey, 0);
    toast(`Découpage enregistré ✓ ${pluralize(d.sections.length, 'section', 'sections')}. Maintenant, la fiche de la section 1.`, 'ok', 7000);
    await renderSection(view, { book, part: partsOf(book).find((p) => p.id === part.id) });
  }

  $('#ajouter', view).addEventListener('click', async () => {
    const box = $('#erreurs', view);
    box.hidden = true;
    if (readForm().decoupe && !part?.fiche) {
      await ajouterDecoupage(box);
      return;
    }
    const result = parseAnswer(el.answer.value);
    if (!result.ok) {
      box.hidden = false;
      box.innerHTML = `<p><strong>La réponse n'est pas au bon format.</strong></p>
        <ul>${result.errors.map((e) => `<li>${esc(e)}</li>`).join('')}</ul>
        <p class="petit">Vérifiez que vous avez copié toute la réponse. Sinon, demandez à ${esc(ia.label)} de corriger :</p>
        <button class="btn" id="copier-correction">Copier une demande de correction</button>`;
      $('#copier-correction', view).onclick = async () => {
        const ok = await copyText(buildFixPrompt({ errors: result.errors }));
        toast(ok ? `Copié. Collez ce message dans la même conversation ${ia.label}.` : 'La copie a échoué.', ok ? 'ok' : 'erreur', 7000);
      };
      return;
    }
    const saved = await persist();
    if (!saved) return;
    // `saved` est la fiche aplatie : sa bibliographie est celle du chapitre, où vont les nouvelles références.
    const { patch: { bibliographie: chapBiblio, ...patch }, changed } = applyNotice(saved, result.notice, result.bibliographie);
    const chap = chapBiblio ? { bibliographie: chapBiblio } : {};
    const noticeMsg = changed ? ` Notice complétée (${pluralize(changed, 'information', 'informations')}).` : '';

    // Réponse « notice et bibliographie seulement » : la fiche n'est pas touchée.
    if (result.partial) {
      book = await saveBook(withPart({ ...book, ...patch }, { ...part, ...chap }));
      clearDraft(draftKey);
      saveStep(draftKey, 0);
      toast(
        changed
          ? `Notice et bibliographie mises à jour ✓${noticeMsg}`
          : `Rien de nouveau : ${ia.label} n'a trouvé aucune information de notice ou de bibliographie dans vos captures (ou elles étaient déjà là).`,
        changed ? 'ok' : 'attention',
        8000,
      );
      location.hash = `#/?ch=${saved.id}&fi=${part.id}`;
      return;
    }

    // Suite du chapitre : la fiche du début est gardée et complétée (titres gardés, rien en double).
    const suite = isSuite() && !!saved.fiche;
    const reponse = result.fiche;
    if (suite) result.fiche = mergeSuite(saved.fiche, result.fiche);
    // Compte rendu : ce qui a été ajouté, et ce qui était déjà là (non répété).
    const biblioAvant = (saved.bibliographie || []).length;
    const rapport = suite
      ? suiteReport(saved.fiche, reponse, result.fiche, {
        ajout: (chapBiblio?.length ?? biblioAvant) - biblioAvant,
        deja: (result.bibliographie || []).length - ((chapBiblio?.length ?? biblioAvant) - biblioAvant),
      })
      : '';
    if (!suite && saved.fiche && saved.ficheEditedByHand &&
      !confirm('Vous aviez modifié cette fiche à la main. La remplacer par cette nouvelle réponse ?')) return;
    // Passages recopiés par Claude depuis les captures d'écran : ajoutés à ceux de la fiche.
    const allPassages = mergePassages(saved.passages, result.passages);
    const fromCaptures = allPassages.length - saved.passages.length;
    // Avec des captures, le texte source est dans les images : les citations ne peuvent pas être vérifiées.
    const missing = saved.captures ? 0 : checkCitations(result.fiche, allPassages);
    // Pas de partie dans la réponse : on garde celle de la fiche, sinon celle du chapitre précédent.
    if (!result.fiche.partie) {
      const all = book ? partsOf(book) : [];
      const at = all.findIndex((p) => p.id === part.id);
      const before = (at >= 0 ? all.slice(0, at) : all).reverse();
      result.fiche.partie = part.fiche?.partie || before.find((p) => p.fiche?.partie)?.fiche.partie || '';
    }
    // Section d'un chapitre : même partie et même chapitre que les autres sections, pour rester ensemble.
    if (part.prevu) {
      result.fiche.chapitre = part.prevu.chapitre || result.fiche.chapitre;
      result.fiche.partie = part.prevu.partie || result.fiche.partie;
      result.fiche.section = part.prevu.section || result.fiche.section || 'Section';
    }
    const { prevu: _fait, ...partSansPrevu } = part;
    book = await saveBook(withPart({ ...book, ...patch }, { ...partSansPrevu, ...chap, passages: allPassages, fiche: result.fiche, ficheEditedByHand: false }));
    setSuite(false);
    clearDraft(draftKey);
    saveStep(draftKey, 0);
    const lien = `#/?ch=${book.id}&fi=${part.id}`;
    const extra = (fromCaptures > 0 ? ` ${pluralize(fromCaptures, 'extrait recopié', 'extraits recopiés')} depuis vos captures.` : '') + noticeMsg;
    if (suite) {
      toast(`Suite ajoutée à la fiche ✓ ${rapport}${result.warnings?.length ? ` ${result.warnings.join(' ')}` : ''}`, result.warnings?.length ? 'attention' : 'ok', 12000);
    } else if (missing) {
      toast(`Fiche ajoutée.${extra} ${missing > 1 ? `${missing} citations ne figurent` : '1 citation ne figure'} pas mot pour mot dans votre texte : ${missing > 1 ? 'elles sont signalées' : 'elle est signalée'} en orange.`, 'attention', 9000);
    } else if (result.warnings?.length) {
      toast(`Fiche ajoutée ✓ ${result.warnings.join(' ')}`, 'attention', 10000);
    } else {
      toast(`Fiche ajoutée à votre livre ✓${extra} Pour un autre chapitre : bouton « + Ajouter une fiche » sous le livre.`, 'ok', 8000);
    }
    location.hash = lien;
  });
}
