// ─────────────────────────────────────────────────────────────────────────────
// Listing-Bild: Mockup → Etsy-Listing, Zustand über das Neuladen hinweg (2026-11-25)
// ─────────────────────────────────────────────────────────────────────────────
// Der Knopf „Für Etsy-Listing übernehmen" auf `/mockups` legt das erzeugte PNG
// ab; `/app/generate/etsy` zeigt es als Listing-Bild. Kein Server, keine
// Datenbank, keine Einheit, kein KI-Aufruf — das Bild ist reine Komposition und
// wird im Browser des Nutzers gehalten.
//
// Warum IndexedDB und nicht localStorage: ein Mockup-PNG ist 0,8–4,4 MB. Als
// Base64 im localStorage wäre es ein Drittel größer und würde das ~5-MB-Limit
// sprengen (dieselbe Grenze, an der der Pin-Baustein die Pixel bewusst NICHT in
// den localStorage legt). IndexedDB hält den Blob binär und übersteht Reloads.
// ─────────────────────────────────────────────────────────────────────────────

const DB_NAME = 'growimo_etsy_listing';
const DB_VERSION = 1;
const STORE = 'bilder';
/** Ein Eintrag, ein Listing-Bild — das zuletzt übernommene dieses Browsers. */
const KEY = 'aktuell';

export interface ListingBild {
  blob: Blob;
  dateiname: string;
  gespeichertAm: number;
  /** Vorlage des Mockups, nur zur Anzeige. */
  vorlage: string;
}

function oeffneDb(): Promise<IDBDatabase> {
  return new Promise((fertig, fehler) => {
    if (typeof indexedDB === 'undefined') {
      fehler(new Error('IndexedDB nicht verfügbar'));
      return;
    }
    const anfrage = indexedDB.open(DB_NAME, DB_VERSION);
    anfrage.onupgradeneeded = () => {
      const db = anfrage.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
    };
    anfrage.onsuccess = () => fertig(anfrage.result);
    anfrage.onerror = () => fehler(anfrage.error ?? new Error('IndexedDB nicht lesbar'));
  });
}

/**
 * Legt das PNG als Listing-Bild ab. `false` heißt: der Browser ließ es nicht zu
 * (privater Modus, Speicher voll) — die Oberfläche sagt das im Klartext, statt
 * ein gespeichertes Bild vorzutäuschen.
 */
export async function speichereListingBild(
  blob: Blob,
  dateiname: string,
  vorlage: string,
): Promise<boolean> {
  try {
    const db = await oeffneDb();
    const eintrag: ListingBild = { blob, dateiname, vorlage, gespeichertAm: Date.now() };
    await new Promise<void>((fertig, fehler) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(eintrag, KEY);
      tx.oncomplete = () => fertig();
      tx.onerror = () => fehler(tx.error ?? new Error('Schreiben fehlgeschlagen'));
      tx.onabort = () => fehler(tx.error ?? new Error('Schreiben abgebrochen'));
    });
    db.close();
    return true;
  } catch {
    return false;
  }
}

/** Liest das übernommene Listing-Bild; unlesbare/fehlende Einträge ⇒ `null`. */
export async function ladeListingBild(): Promise<ListingBild | null> {
  try {
    const db = await oeffneDb();
    const eintrag = await new Promise<ListingBild | null>((fertig, fehler) => {
      const tx = db.transaction(STORE, 'readonly');
      const anfrage = tx.objectStore(STORE).get(KEY);
      anfrage.onsuccess = () => {
        const wert = anfrage.result as ListingBild | undefined;
        if (!wert || !(wert.blob instanceof Blob)) {
          fertig(null);
          return;
        }
        fertig({
          blob: wert.blob,
          dateiname: typeof wert.dateiname === 'string' && wert.dateiname ? wert.dateiname : 'mockup.png',
          vorlage: typeof wert.vorlage === 'string' ? wert.vorlage : '',
          gespeichertAm: typeof wert.gespeichertAm === 'number' ? wert.gespeichertAm : 0,
        });
      };
      anfrage.onerror = () => fehler(anfrage.error ?? new Error('Lesen fehlgeschlagen'));
    });
    db.close();
    return eintrag;
  } catch {
    return null;
  }
}
