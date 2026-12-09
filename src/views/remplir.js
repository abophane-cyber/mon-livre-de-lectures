// Case « Remplir automatiquement » de la notice, partagée par les vues Atelier et Modifier.
import { lookupBook } from '../booklookup.js';
import { NOTICE_FIELDS } from '../notice.js';
import { pluralize } from '../util.js';
import { $, toast } from '../ui.js';
import { scanPossible, scannerCode } from '../scan.js';

export const remplirHtml = () => `<div class="remplir">
    ${scanPossible() ? `<button type="button" class="btn scan-btn" id="scan-btn">📷 Scanner le code-barres du livre</button>
    <p class="petit scan-aide">Le code-barres au dos du livre (978… ou 979…) : titre, auteur, éditeur et couverture se remplissent tout seuls.</p>` : ''}
    <label>Lien du livre (Amazon ou autre librairie) ou ISBN <span class="petit">(facultatif : sans rien, l'appli cherche avec le titre et l'auteur)</span>
      <input id="remplir-source" autocomplete="off" placeholder="https://www.amazon.fr/…/dp/2070360024 ou 978-2-07-036002-4"></label>
    <button type="button" class="btn primaire" id="remplir-btn">Remplir automatiquement</button>
    <p class="petit" id="remplir-etat" role="status" hidden></p>
  </div>`;

/**
 * @param root     élément qui contient la case et les champs
 * @param field    (clé) → <input> du champ de notice
 * @param context  () → { title, author }
 * @param onChange appelé après remplissage (pour enregistrer le brouillon)
 */
export function wireRemplir(root, { field, context, onChange = () => {} }) {
  const btn = $('#remplir-btn', root);
  const state = $('#remplir-etat', root);
  const say = (msg) => {
    state.hidden = !msg;
    state.textContent = msg;
  };
  // Scan : le numéro lu va dans la case, puis la recherche se lance toute seule.
  $('#scan-btn', root)?.addEventListener('click', async (e) => {
    const scan = e.currentTarget;
    scan.disabled = true;
    let code = null;
    try {
      code = await scannerCode();
    } catch (err) {
      toast(err?.message || "Impossible d'ouvrir l'appareil photo.", 'erreur', 8000);
    } finally {
      scan.disabled = false;
    }
    if (!code) return;
    $('#remplir-source', root).value = code;
    btn.click();
  });
  btn.addEventListener('click', async () => {
    const { title, author } = context();
    btn.disabled = true;
    say('Recherche en cours…');
    let res;
    try {
      res = await lookupBook({ query: $('#remplir-source', root).value, title, author });
    } catch {
      res = { error: 'La recherche a échoué. Vérifiez la connexion Internet.' };
    }
    btn.disabled = false;
    if (res.error) {
      say('');
      toast(res.error, 'erreur', 8000);
      return;
    }
    const found = Object.entries(res.notice).filter(([k]) => k !== 'isbn').length;
    if (!found) {
      say(res.byTitle
        ? "Rien trouvé avec le titre et l'auteur. Essayez avec l'ISBN (au dos du livre ou sur la page de la librairie)."
        : "Aucune base de livres ne connaît cet ISBN. Vérifiez le numéro (une faute de frappe est vite arrivée), ou videz la case pour chercher avec le titre et l'auteur.");
      return;
    }
    // On ne remplace jamais ce qui est déjà écrit.
    const filled = [];
    // Titre, auteur et date du livre (s'ils sont vides), puis la notice.
    const BOOK_FIELDS = [['title', 'Titre'], ['author', 'Auteur'], ['pubDate', 'Date de parution']];
    for (const [k, label] of [...BOOK_FIELDS, ...NOTICE_FIELDS]) {
      const input = field(k);
      const val = res.notice[k];
      if (input && val && !input.value.trim()) {
        input.value = val;
        // Prévient la vue (aperçu de la couverture, brouillon…).
        input.dispatchEvent(new Event('input', { bubbles: true }));
        // Surligne quelques secondes les cases qui viennent d'être remplies.
        input.classList.add('vient-rempli');
        setTimeout(() => input.classList.remove('vient-rempli'), 4000);
        filled.push(label === label.toUpperCase() ? label : label.toLowerCase());
      }
    }
    onChange();
    const warn = res.byTitle ? " Trouvé avec le titre : vérifiez que c'est bien votre édition (poche, grand format…)." : '';
    const who = [res.notice.editeur, res.notice.collection].filter(Boolean).join(', ');
    say(filled.length
      ? `✓ Livre trouvé${who ? ` (${who})` : ''}. Cases remplies (surlignées) : ${filled.join(', ')}.${warn} Les cases restées vides n'ont pas été trouvées.`
      : `✓ Livre trouvé${who ? ` (${who})` : ''}. Ses informations étaient déjà toutes dans les cases : rien n'a changé.`);
    if (filled.length) toast(`${pluralize(filled.length, 'information ajoutée', 'informations ajoutées')} ✓`, 'ok');
  });
}
