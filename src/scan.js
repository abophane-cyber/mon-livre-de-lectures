// Scan du code-barres d'un livre (son ISBN) ou d'un QR code, avec l'appareil photo.
// - Appli Android : le lecteur de code-barres de Google (rapide, sans autorisation à donner).
// - Navigateur (iPhone…) et logiciel Windows : la caméra dans la page, lue avec BarcodeDetector
//   quand le navigateur le connaît, sinon avec la bibliothèque ZXing (chargée seulement à ce moment-là).
// Rien n'est envoyé : l'image reste sur l'appareil, seul le numéro lu est gardé.
import { extractIsbn } from './booklookup.js';
import { isAndroidApp } from './native.js';

/**
 * Ce qu'on garde d'un code lu : l'ISBN (code-barres 978… / 979…, ou lien qui en contient un),
 * ou le lien d'un QR code (librairie en ligne). '' si le code ne sert pas (code-barres d'un autre produit).
 */
export function lectureUtile(raw) {
  const t = String(raw || '').trim();
  if (!t) return '';
  if (/^\d{8,13}$/.test(t)) return extractIsbn(t).isbn || '';
  const { isbn } = extractIsbn(t);
  if (isbn) return isbn;
  return /^https?:\/\//i.test(t) ? t : '';
}

/** Peut-on scanner sur cet appareil ? */
export const scanPossible = () => isAndroidApp || !!navigator.mediaDevices?.getUserMedia;

/**
 * Ouvre l'appareil photo et renvoie le code lu (ISBN ou lien), ou null si on annule.
 * Lève une erreur au message lisible si la caméra n'est pas disponible.
 */
export async function scannerCode() {
  return isAndroidApp ? scanAndroid() : scanPage();
}

async function scanAndroid() {
  const { BarcodeScanner, BarcodeFormat } = await import('@capacitor-mlkit/barcode-scanning');
  const { available } = await BarcodeScanner.isGoogleBarcodeScannerModuleAvailable();
  if (!available) {
    await BarcodeScanner.installGoogleBarcodeScannerModule().catch(() => {});
    throw new Error("Le lecteur de code-barres de Google s'installe sur le téléphone (une seule fois, il faut Internet). Réessayez dans quelques secondes.");
  }
  try {
    const { barcodes } = await BarcodeScanner.scan({ formats: [BarcodeFormat.Ean13, BarcodeFormat.QrCode] });
    const raw = barcodes?.[0]?.rawValue || '';
    if (!raw) return null;
    const utile = lectureUtile(raw);
    if (!utile) throw new Error("Ce code n'est pas l'ISBN d'un livre. Visez le code-barres qui commence par 978 ou 979, au dos du livre.");
    return utile;
  } catch (e) {
    if (/cancel|annul/i.test(String(e?.message || e))) return null;
    throw e;
  }
}

/** Caméra dans la page : une fenêtre avec l'image de la caméra, jusqu'à ce qu'un ISBN soit lu (ou « Annuler »). */
async function scanPage() {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error("Cet appareil ne permet pas d'utiliser l'appareil photo ici. Tapez l'ISBN, écrit sous le code-barres.");
  }
  const dlg = document.createElement('dialog');
  dlg.className = 'scan';
  dlg.innerHTML = `<p class="scan-titre">Visez le code-barres au dos du livre</p>
    <div class="scan-image"><video playsinline muted autoplay></video><div class="scan-viseur"></div></div>
    <p class="petit scan-etat" role="status">Ouverture de l'appareil photo…</p>
    <button type="button" class="btn">Annuler</button>`;
  document.body.append(dlg);
  dlg.showModal();
  const video = dlg.querySelector('video');
  const etat = dlg.querySelector('.scan-etat');

  let stream = null;
  let timer = 0;
  let zxing = null;
  let fini = false;
  const arreter = () => {
    fini = true;
    clearTimeout(timer);
    try {
      zxing?.stop();
    } catch {
      /* rien */
    }
    stream?.getTracks().forEach((t) => t.stop());
    dlg.close();
    dlg.remove();
  };

  return new Promise((resolve, reject) => {
    const finir = (val) => {
      if (fini) return;
      arreter();
      resolve(val);
    };
    const echouer = (msg) => {
      if (fini) return;
      arreter();
      reject(new Error(msg));
    };
    dlg.querySelector('button').addEventListener('click', () => finir(null));
    dlg.addEventListener('cancel', (e) => {
      e.preventDefault();
      finir(null);
    });
    // Un code lu : gardé seulement si c'est un ISBN (ou un lien) ; sinon on continue de chercher.
    const lu = (raw) => {
      const utile = lectureUtile(raw);
      if (utile) finir(utile);
      else etat.textContent = "Ce code n'est pas un ISBN. Visez le code-barres qui commence par 978 ou 979.";
    };

    (async () => {
      const video0 = { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } };
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: video0, audio: false });
      } catch (e) {
        const n = e?.name;
        echouer(n === 'NotAllowedError' || n === 'SecurityError'
          ? "L'appareil photo est refusé. Autorisez-le dans les réglages (pour ce site ou cette appli), puis réessayez."
          : n === 'NotFoundError' || n === 'OverconstrainedError'
            ? 'Aucun appareil photo trouvé.'
            : "Impossible d'ouvrir l'appareil photo.");
        return;
      }
      if (fini) return arreter();
      video.srcObject = stream;
      await video.play().catch(() => {});
      etat.textContent = 'Tenez le livre à 10-15 cm, bien éclairé : la lecture est automatique.';

      // 1. Détecteur intégré au navigateur (Chrome sur Android, Safari récent…).
      let detecteur = null;
      try {
        if ('BarcodeDetector' in window) {
          const formats = await window.BarcodeDetector.getSupportedFormats();
          if (formats.includes('ean_13')) detecteur = new window.BarcodeDetector({ formats: ['ean_13', 'qr_code'].filter((f) => formats.includes(f)) });
        }
      } catch {
        detecteur = null;
      }
      if (detecteur) {
        const tour = async () => {
          if (fini) return;
          try {
            const codes = await detecteur.detect(video);
            for (const c of codes) {
              lu(c.rawValue);
              if (fini) return;
            }
          } catch {
            /* image pas encore prête */
          }
          timer = setTimeout(tour, 200);
        };
        tour();
        return;
      }

      // 2. Sinon : ZXing, chargé seulement maintenant.
      try {
        const [{ BrowserMultiFormatReader }, { DecodeHintType, BarcodeFormat }] = await Promise.all([
          import('@zxing/browser'),
          import('@zxing/library'),
        ]);
        const hints = new Map([[DecodeHintType.POSSIBLE_FORMATS, [BarcodeFormat.EAN_13, BarcodeFormat.QR_CODE]], [DecodeHintType.TRY_HARDER, true]]);
        const lecteur = new BrowserMultiFormatReader(hints, { delayBetweenScanAttempts: 150 });
        if (fini) return;
        zxing = await lecteur.decodeFromStream(stream, video, (res) => {
          if (res) lu(res.getText());
        });
      } catch {
        echouer("La lecture du code-barres n'a pas pu démarrer. Tapez l'ISBN, écrit sous le code-barres.");
      }
    })();
  });
}
