/*
 * Anhänge: Fotos und PDFs, die mit einer Nachricht an Claude gehen.
 *
 * Fotos werden vor dem Senden verkleinert (längste Seite höchstens 1568
 * Pixel, so viel nutzt Claude ohnehin) und als JPEG verschickt. Das spart
 * Zeit und Geld: ein Foto kostet dann etwa 1 600 Tokens. PDFs gehen so, wie
 * sie sind; Claude liest Text und Bilder darin.
 *
 * Die Anhänge stehen in der Nachricht selbst, als Blöcke, wie die API sie
 * nimmt (image, document), und liegen mit dem Gespräch auf dem Gerät. Bei
 * jeder weiteren Frage im Gespräch gehen sie wieder mit; der Zwischenspeicher
 * bei Anthropic macht das günstig.
 *
 * Dateien zum Auswerten (CSV, Excel, JSON, Text) gehen anders: Die App lädt
 * sie gleich beim Anhängen bei Anthropic hoch, und Claude liest sie beim
 * Code ausführen. In der Nachricht steht dann nur ein Verweis
 * (container_upload) mit dem Namen der Datei.
 */

export const GRENZEN = {
  bildSeite: 1568,
  bildQualitaet: 0.85,
  pdfBytes: 10 * 1024 * 1024,
  dateiBytes: 20 * 1024 * 1024,
  anzahl: 10,
};

export class AnhangFehler extends Error {}

function alsBase64(blob) {
  return new Promise((gut, schlecht) => {
    const leser = new FileReader();
    leser.onload = () => gut(String(leser.result).replace(/^data:[^,]*,/, ''));
    leser.onerror = () => schlecht(new AnhangFehler('Die Datei ließ sich nicht lesen.'));
    leser.readAsDataURL(blob);
  });
}

async function bildLesen(datei) {
  let bild;
  try {
    bild = await createImageBitmap(datei, { imageOrientation: 'from-image' });
  } catch {
    throw new AnhangFehler(`„${datei.name}“ ist kein Bild, das sich öffnen lässt.`);
  }
  const faktor = Math.min(1, GRENZEN.bildSeite / Math.max(bild.width, bild.height));
  const breite = Math.max(1, Math.round(bild.width * faktor));
  const hoehe = Math.max(1, Math.round(bild.height * faktor));
  const leinwand = document.createElement('canvas');
  leinwand.width = breite;
  leinwand.height = hoehe;
  const ctx = leinwand.getContext('2d');
  // Durchsichtiges (PNG) bekommt einen weißen Grund, sonst wird es in JPEG schwarz
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, breite, hoehe);
  ctx.drawImage(bild, 0, 0, breite, hoehe);
  bild.close?.();
  const blob = await new Promise((gut) => leinwand.toBlob(gut, 'image/jpeg', GRENZEN.bildQualitaet));
  if (!blob) throw new AnhangFehler(`„${datei.name}“ ließ sich nicht verkleinern.`);
  return { art: 'bild', name: datei.name || 'Foto', medienTyp: 'image/jpeg', daten: await alsBase64(blob) };
}

async function pdfLesen(datei) {
  if (datei.size > GRENZEN.pdfBytes) {
    throw new AnhangFehler(`„${datei.name}“ ist zu groß (höchstens ${GRENZEN.pdfBytes / 1024 / 1024} MB).`);
  }
  return { art: 'pdf', name: datei.name || 'Dokument.pdf', medienTyp: 'application/pdf', daten: await alsBase64(datei) };
}

export function istPdf(datei) {
  return datei.type === 'application/pdf' || /\.pdf$/i.test(datei.name || '');
}

/* Dateien, die Claude mit Code auswertet. */
export const DATEN_ENDUNGEN = ['csv', 'tsv', 'xlsx', 'xls', 'ods', 'json', 'txt', 'md', 'xml', 'parquet', 'zip'];

export function istDatenDatei(datei) {
  const endung = (datei.name || '').split('.').pop().toLowerCase();
  return DATEN_ENDUNGEN.includes(endung);
}

async function datenDateiLesen(datei) {
  if (datei.size > GRENZEN.dateiBytes) {
    throw new AnhangFehler(`„${datei.name}“ ist zu groß (höchstens ${GRENZEN.dateiBytes / 1024 / 1024} MB).`);
  }
  if (!datei.size) throw new AnhangFehler(`„${datei.name}“ ist leer.`);
  return { art: 'datei', name: datei.name, medienTyp: datei.type || 'application/octet-stream', daten: await alsBase64(datei) };
}

/* Eine Datei aus der Auswahl, vom Einfügen oder vom Hineinziehen. Dateien
 * zum Auswerten kommen mit Inhalt zurück und werden danach hochgeladen. */
export async function anhangLesen(datei) {
  if (istPdf(datei)) return pdfLesen(datei);
  if (/^image\//.test(datei.type) || /\.(jpe?g|png|gif|webp|heic|heif)$/i.test(datei.name || '')) return bildLesen(datei);
  if (istDatenDatei(datei)) return datenDateiLesen(datei);
  throw new AnhangFehler(`„${datei.name}“: Es gehen Fotos, PDFs und Dateien zum Auswerten (CSV, Excel, JSON, Text).`);
}

/* Die Endung als kurzes Zeichen für die Anzeige (CSV, XLSX …). */
export const endungAus = (name) => ((name || '').split('.').pop() || 'Datei').slice(0, 4).toUpperCase();

/* Der Inhalt einer Nachricht: erst die Anhänge, dann der Text (so empfiehlt
 * es Anthropic). Ohne Anhänge bleibt es ein einfacher Text. */
export function inhaltMit(text, anhaenge = []) {
  if (!anhaenge.length) return text;
  const bloecke = anhaenge.map((a) => (a.art === 'datei'
    ? { type: 'container_upload', file_id: a.fileId, name: a.name }
    : a.art === 'pdf'
      ? { type: 'document', source: { type: 'base64', media_type: a.medienTyp, data: a.daten }, title: a.name }
      : { type: 'image', source: { type: 'base64', media_type: a.medienTyp, data: a.daten } }));
  if (text.trim()) bloecke.push({ type: 'text', text });
  return bloecke;
}

/* Die Anhänge einer gespeicherten Nachricht, zum Anzeigen. */
export function anhaengeAus(inhalt) {
  if (!Array.isArray(inhalt)) return [];
  return inhalt.flatMap((b) => {
    if (b?.type === 'image' && b.source?.type === 'base64') {
      return [{ art: 'bild', name: 'Foto', medienTyp: b.source.media_type, daten: b.source.data }];
    }
    if (b?.type === 'document' && b.source?.type === 'base64') {
      return [{ art: 'pdf', name: b.title || 'Dokument.pdf', medienTyp: b.source.media_type, daten: b.source.data }];
    }
    if (b?.type === 'container_upload') {
      return [{ art: 'datei', name: b.name || 'Datei', fileId: b.file_id }];
    }
    return [];
  });
}

export const datenUrl = (a) => `data:${a.medienTyp};base64,${a.daten}`;

/* Für Projekte gehen auch Textdateien (txt, md, csv, json), bis 500 KB. */
export async function projektDateiLesen(datei) {
  const textArtig = /^text\//.test(datei.type) || /\.(txt|md|markdown|csv|json)$/i.test(datei.name || '');
  if (!textArtig && istDatenDatei(datei)) throw new AnhangFehler(`„${datei.name}“: In Projekten gehen Fotos, PDFs und Textdateien.`);
  if (!textArtig) return anhangLesen(datei);
  if (datei.size > 500 * 1024) throw new AnhangFehler(`„${datei.name}“ ist zu groß (Text höchstens 500 KB).`);
  return { art: 'text', name: datei.name || 'Text.txt', medienTyp: 'text/plain', daten: await datei.text() };
}
