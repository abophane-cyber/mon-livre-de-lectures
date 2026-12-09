// Écran « Section n sur N » : long chapitre découpé en sections par l'IA.
// Les captures sont déjà dans la conversation de l'IA (envoyées une fois pour le découpage) :
// pour chaque section, on copie une demande courte, on la colle dans la même conversation,
// puis on recolle ici la fiche de la section. L'écran passe ensuite à la section suivante.
import { saveBook } from '../db.js';
import { buildFixPrompt, buildSectionPrompt, parseAnswer } from '../prompt.js';
import { mergeBiblio } from '../fusion.js';
import { canPaste, copyText, pasteText } from '../download.js';
import { chapterIndex, chapterOf, flatten, headOf, partsOf, sectionInfo, withPart } from '../fiches.js';
import { esc } from '../util.js';
import { $, clearDraft, currentIa, loadDraft, saveDraft, toast } from '../ui.js';

/** Les fiches du même chapitre découpé que la fiche `part` (dans l'ordre), avec leur rang dans le livre. */
function groupOf(parts, i) {
  let h = i;
  while (h > 0 && sectionInfo(parts, h)?.n > 1) h--;
  const total = sectionInfo(parts, h)?.total || 1;
  return parts.slice(h, h + total);
}

export async function renderSection(view, { book, part }) {
  const ia = currentIa();
  const parts = partsOf(book);
  const i = parts.findIndex((p) => p.id === part.id);
  const si = sectionInfo(parts, i) || { n: part.prevu?.n || 1, total: part.prevu?.total || 1, titre: part.prevu?.section || '' };
  const prevu = { ...part.prevu, n: si.n, total: si.total, section: part.prevu?.section || si.titre };
  const ch = chapterOf(headOf(part), chapterIndex(parts, i), parts.length);
  const groupe = groupOf(parts, i);
  const draftKey = `${book.id}:${part.id}`;
  const draft = loadDraft(draftKey) || {};

  view.innerHTML = `<section class="page atelier ecran-section">
    <h1>Section ${si.n} sur ${si.total} — « ${esc(book.title)} »</h1>
    <p class="meta">${esc([ch.label, ch.titre].filter(Boolean).join(' : '))}</p>
    <ol class="sections-suivi">${groupe
      .map((p, k) => {
        const t = (p.fiche ? p.fiche.section : p.prevu?.section) || `Section ${k + 1}`;
        const etat = p.id === part.id ? 'en-cours' : p.fiche ? 'faite' : 'a-faire';
        return `<li class="${etat}"><span class="marque">${etat === 'faite' ? '✓' : k + 1}</span> ${esc(t)}</li>`;
      })
      .join('')}</ol>

    <h2>Fiche de la section ${si.n}${prevu.section ? ` : ${esc(prevu.section)}` : ''}</h2>
    <ol class="petit instructions">
      <li>Retournez dans <strong>la même conversation</strong> ${esc(ia.label)} : celle où vous avez envoyé les captures et reçu le découpage.</li>
      <li>Touchez le bouton ci-dessous, collez la demande dans cette conversation et envoyez. Pas besoin de renvoyer les captures.</li>
      <li>Copiez la réponse (bouton <strong>Copier</strong> sous la réponse), revenez ici et collez-la.</li>
    </ol>
    <button class="btn primaire" id="copier-section">Copier la demande de la section ${si.n}</button>
    <div id="secours" hidden>
      <p class="petit">La copie automatique n'a pas marché : sélectionnez tout le texte ci-dessous et copiez-le.</p>
      <textarea id="demande" rows="6" readonly></textarea>
    </div>

    <label class="bloc">La réponse de ${esc(ia.label)}
      <textarea id="f-answer" rows="8" placeholder="Collez ici la fiche de la section ${si.n}">${esc(draft.answer || '')}</textarea>
    </label>
    <div class="rangee">
      ${canPaste() ? '<button class="btn" id="coller">Coller</button>' : ''}
      <button class="btn primaire" id="ajouter-section">Ajouter la section ${si.n} à mon livre</button>
    </div>
    <div id="erreurs" class="erreurs" hidden></div>

    <details class="plus-champs">
      <summary>La conversation ${esc(ia.label)} est perdue ?</summary>
      <p class="petit">Faites cette section comme une fiche ordinaire, en envoyant à nouveau ses captures (seulement celles de cette section). Elle garde sa place et son titre dans le chapitre.</p>
      <a class="btn" href="#/livre/${esc(book.id)}?f=${esc(part.id)}&normal=1">Faire cette section avec ses captures</a>
    </details>
    <p><a class="lien" href="#/?ch=${esc(book.id)}&fi=${esc(part.id)}">Retour au livre</a></p>
  </section>`;
  window.scrollTo({ top: 0 });

  const answer = $('#f-answer', view);
  answer.addEventListener('input', () => saveDraft(draftKey, { answer: answer.value }));

  $('#copier-section', view).addEventListener('click', async () => {
    const texte = buildSectionPrompt(flatten(book, part), prevu);
    if (await copyText(texte)) {
      $('#secours', view).hidden = true;
      toast(`Demande copiée ✓ Collez-la dans la même conversation ${ia.label}, envoyez, puis recollez la réponse ici.`, 'ok', 8000);
    } else {
      $('#secours', view).hidden = false;
      $('#demande', view).value = texte;
      $('#demande', view).select();
    }
  });

  $('#coller', view)?.addEventListener('click', async () => {
    try {
      answer.value = await pasteText();
      saveDraft(draftKey, { answer: answer.value });
    } catch {
      toast('Le navigateur a refusé. Faites un appui long dans la zone puis « Coller ».', 'erreur', 6000);
    }
  });

  $('#ajouter-section', view).addEventListener('click', async () => {
    const box = $('#erreurs', view);
    box.hidden = true;
    const result = parseAnswer(answer.value);
    if (!result.ok || result.partial) {
      const errors = result.ok ? ['Je ne trouve pas de résumé dans ce texte.'] : result.errors;
      box.hidden = false;
      box.innerHTML = `<p><strong>La réponse n'est pas au bon format.</strong></p>
        <ul>${errors.map((e) => `<li>${esc(e)}</li>`).join('')}</ul>
        <p class="petit">Vérifiez que vous avez copié toute la réponse. Sinon, demandez à ${esc(ia.label)} de corriger :</p>
        <button class="btn" id="copier-correction">Copier une demande de correction</button>`;
      $('#copier-correction', view).onclick = async () => {
        const ok = await copyText(buildFixPrompt({ errors }));
        toast(ok ? `Copié. Collez ce message dans la même conversation ${ia.label}.` : 'La copie a échoué.', ok ? 'ok' : 'erreur', 7000);
      };
      return;
    }
    // Partie et chapitre : ceux du découpage (toutes les sections restent ensemble) ; le titre de la section aussi.
    const before = parts.slice(0, i).reverse();
    const fiche = {
      ...result.fiche,
      chapitre: prevu.chapitre || result.fiche.chapitre,
      partie: prevu.partie || result.fiche.partie || headOf(before.find((p) => headOf(p)?.partie))?.partie || '',
      section: prevu.section || result.fiche.section || `Section ${si.n}`,
    };
    const { prevu: _fait, ...rest } = part;
    book = await saveBook(withPart(book, {
      ...rest,
      captures: true,
      fiche,
      ficheEditedByHand: false,
      bibliographie: mergeBiblio(part.bibliographie || [], result.bibliographie || []),
    }));
    clearDraft(draftKey);
    // Section suivante du même chapitre, encore à faire : on y va directement.
    const now = partsOf(book);
    const next = groupOf(now, now.findIndex((p) => p.id === part.id)).find((p) => !p.fiche && p.prevu?.mode === 'decoupage');
    if (next) {
      toast(`Section ${si.n} ajoutée ✓ Maintenant la section ${sectionInfo(now, now.indexOf(next))?.n || si.n + 1} : copiez sa demande.`, 'ok', 7000);
      history.replaceState(null, '', `#/livre/${book.id}?f=${next.id}`);
      await renderSection(view, { book, part: next });
      return;
    }
    toast(`Chapitre terminé ✓ Ses ${si.total} sections sont dans votre livre.`, 'ok', 8000);
    location.hash = `#/?ch=${book.id}&fi=${groupOf(now, now.findIndex((p) => p.id === part.id))[0].id}`;
  });
}
