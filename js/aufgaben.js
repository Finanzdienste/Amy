/*
 * Der Bereich „Code“ wie in der Claude-App: Aufgaben, an denen Claude
 * selbstständig arbeitet (Anthropic Managed Agents), und geplante Aufgaben.
 * Hier steht nur, wie das aussieht; Abfragen und Klicks sind in app.js.
 *
 * Eine Aufgabe in der Liste: { sitzung, titel, modell, erstellt, status,
 * kosten, archiviert, plan }. status: laeuft, wartet (auf Erlaubnis),
 * fertig, fehler, budget (Kostengrenze erreicht), weg (bei Anthropic
 * gelöscht), offline (wartet auf Netz, noch nicht gestartet).
 *
 * Der Stand einer Aufgabe: { status, offen: [ereignis-id], ereignisse: […],
 * kosten, dateien: [{ id, name, groesse, typ }] } – die Ereignisse in der
 * kurzen Form aus supabase/functions/amy-chat/agenten.ts.
 */

import { markdownZuHtml, maskiere } from './markdown.js';

export const STATUS = {
  laeuft: { name: 'Läuft', klasse: 'laeuft' },
  wartet: { name: 'Wartet auf dich', klasse: 'wartet' },
  fertig: { name: 'Fertig', klasse: 'fertig' },
  fehler: { name: 'Fehler', klasse: 'fehler' },
  budget: { name: 'Kostengrenze erreicht', klasse: 'fehler' },
  weg: { name: 'Gelöscht', klasse: 'fertig' },
  offline: { name: 'Wartet auf Netz', klasse: 'wartet' },
};

const WOCHENTAGE = ['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag'];

const zweistellig = (n) => String(n).padStart(2, '0');

/* „30 7 * * 1-5“ → „Werktags um 7:30“ */
export function cronText(cron) {
  const [m, h, , , tag] = String(cron || '').split(' ');
  if (h === '*') return `Stündlich zur Minute ${Number(m)}`;
  const um = `um ${Number(h)}:${zweistellig(Number(m))}`;
  if (tag === '*') return `Täglich ${um}`;
  if (tag === '1-5') return `Werktags ${um}`;
  if (/^[0-6]$/.test(tag)) return `Jeden ${WOCHENTAGE[Number(tag)]} ${um}`;
  return cron;
}

export function zeitpunktText(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  const heute = new Date();
  const morgen = new Date(heute.getFullYear(), heute.getMonth(), heute.getDate() + 1);
  const tag = d.toDateString() === heute.toDateString() ? 'heute'
    : d.toDateString() === morgen.toDateString() ? 'morgen'
      : d.toLocaleDateString('de-DE', { weekday: 'short', day: 'numeric', month: 'short' });
  return `${tag}, ${d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })} Uhr`;
}

const geld = (usd) => `${(Number(usd) || 0).toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} $`;

const PUNKTE = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="5.5" r="1.6" class="voll"/><circle cx="12" cy="12" r="1.6" class="voll"/><circle cx="12" cy="18.5" r="1.6" class="voll"/></svg>';
const UHR = '<svg class="plan-zeichen" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8"/><path d="M12 7.5V12l3 2"/></svg>';
const HAKEN = '<svg class="haken" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';

export function menueHtml({ filter, gruppe }) {
  const wahl = (act, wert, name, an) => `<button type="button" role="menuitemradio" aria-checked="${an}"
    data-act="${act}" data-wert="${wert}">${name}${an ? HAKEN : ''}</button>`;
  return `<div class="code-menue" id="code-menue" role="menu" hidden>
    <button type="button" role="menuitem" data-act="plaene-oeffnen">${UHR}Geplante Aufgaben</button>
    <hr>
    ${wahl('code-filter', 'alle', 'Alle', filter === 'alle')}
    ${wahl('code-filter', 'archiviert', 'Archiviert', filter === 'archiviert')}
    <hr>
    <p class="menue-titel">Gruppieren nach</p>
    ${wahl('code-gruppe', 'datum', 'Datum', gruppe === 'datum')}
    ${wahl('code-gruppe', 'status', 'Status', gruppe === 'status')}
    ${wahl('code-gruppe', 'keine', 'Keine', gruppe === 'keine')}
  </div>`;
}

export function aufgabeZeileHtml(a, { modellName = (m) => m, gruppeVon = () => '', ohneDatum = false } = {}) {
  const st = STATUS[a.status] ?? STATUS.fertig;
  const teile = [a.status === 'offline' ? 'wartet auf Netz' : ohneDatum ? '' : gruppeVon(a.erstellt)];
  if (a.modell) teile.push(modellName(a.modell));
  if (a.kosten) teile.push(geld(a.kosten));
  return `<button type="button" class="aufgabe-zeile" data-act="aufgabe-oeffnen" data-id="${maskiere(a.sitzung)}">
    <span class="status-punkt ${st.klasse}" role="img" aria-label="${st.name}"></span>
    <span class="aufgabe-text"><strong>${a.plan ? UHR : ''}${maskiere(a.titel || 'Ohne Titel')}</strong>
      <span>${maskiere(teile.filter(Boolean).join(' · '))}</span></span>
  </button>`;
}

/* Die Liste: gefiltert (alle/archiviert) und gruppiert (Datum, Status, keine). */
export function aufgabenListeHtml(aufgaben, { filter = 'alle', gruppe = 'datum', modellName, gruppeVon = () => '' } = {}) {
  const liste = aufgaben.filter((a) => (filter === 'archiviert' ? a.archiviert : !a.archiviert));
  if (!liste.length) {
    return filter === 'archiviert'
      ? '<p class="liste-leer">Keine archivierten Aufgaben.</p>'
      : `<div class="bereich-leer"><h3>Lass Claude etwas erledigen</h3>
        <p>Claude arbeitet hier selbstständig an einer Aufgabe – mit eigenem Computer, Dateien und
          Internet, so lange es braucht. Du kannst die App solange schließen.</p></div>`;
  }
  const zeile = (a) => aufgabeZeileHtml(a, { modellName, gruppeVon, ohneDatum: gruppe === 'datum' });
  if (gruppe === 'keine') return `<div class="aufgaben-gruppe">${liste.map(zeile).join('')}</div>`;
  const gruppen = new Map();
  const schluessel = gruppe === 'status' ? (a) => (STATUS[a.status] ?? STATUS.fertig).name : (a) => gruppeVon(a.erstellt);
  if (gruppe === 'status') for (const s of ['wartet', 'offline', 'laeuft', 'fehler', 'budget', 'fertig', 'weg']) gruppen.set(STATUS[s].name, []);
  for (const a of liste) {
    const k = schluessel(a);
    if (!gruppen.has(k)) gruppen.set(k, []);
    gruppen.get(k).push(a);
  }
  return [...gruppen].filter(([, l]) => l.length).map(([name, l]) => `<section class="aufgaben-gruppe">
    <h3 class="gruppe-titel">${maskiere(name)}</h3>${l.map(zeile).join('')}</section>`).join('');
}

export function codeSeiteHtml({ aufgaben, laden, fehler, filter, gruppe, modellName, gruppeVon }) {
  return `<div class="bereich code-seite">
    <div class="code-kopf"><h2 class="gross-titel">Code</h2>
      <div class="code-menue-halter">
        <button type="button" class="knopf-kreis" data-act="code-menue-umschalten" aria-label="Mehr" aria-haspopup="menu">${PUNKTE}</button>
        ${menueHtml({ filter, gruppe })}
      </div>
    </div>
    ${fehler ? `<p class="code-hinweis">${maskiere(fehler)}</p>` : ''}
    <div class="blatt" id="aufgaben-liste">${aufgaben
      ? aufgabenListeHtml(aufgaben, { filter, gruppe, modellName, gruppeVon })
      : `<p class="liste-leer">${laden ? 'Lädt …' : ''}</p>`}</div>
  </div>`;
}

function werkzeugName(name) {
  return { bash: 'Befehl', read: 'Liest', write: 'Schreibt', edit: 'Ändert', glob: 'Sucht Dateien', grep: 'Durchsucht',
    web_search: 'Sucht im Netz', web_fetch: 'Liest eine Seite' }[name] ?? name;
}

function wunsch(name) {
  return { bash: 'einen Befehl ausführen', write: 'eine Datei schreiben', edit: 'eine Datei ändern', read: 'eine Datei lesen',
    web_fetch: 'eine Seite lesen', web_search: 'im Netz suchen' }[name] ?? `„${name}“ benutzen`;
}

/* Ein Ereignis als Teil des Verlaufs. ergebnisse: tool_use_id → Ergebnis. */
function ereignisHtml(e, ergebnisse) {
  if (e.art === 'du') return `<div class="nachricht von-dir"><div class="blase">${maskiere(e.text)}</div></div>`;
  if (e.art === 'claude' && e.text?.trim()) {
    return `<div class="nachricht von-claude"><div class="md">${markdownZuHtml(e.text)}</div></div>`;
  }
  if (e.art === 'werkzeug') {
    const erg = ergebnisse.get(e.id);
    return `<details class="werkzeug-schritt${erg?.fehler ? ' fehler' : ''}" data-id="${maskiere(e.id)}">
      <summary><span class="werkzeug-name">${maskiere(werkzeugName(e.name))}</span>
        <code>${maskiere(e.kurz || '')}</code></summary>
      ${erg?.text ? `<pre>${maskiere(erg.text)}</pre>` : ''}
    </details>`;
  }
  if (e.art === 'fehler') return `<p class="code-hinweis fehler">${maskiere(e.text)}</p>`;
  if (e.art === 'zusammengefasst') return '<p class="code-notiz">Claude hat den bisherigen Verlauf zusammengefasst.</p>';
  if (e.art === 'bestaetigt' && e.ergebnis === 'deny') return '<p class="code-notiz">Abgelehnt.</p>';
  return '';
}

export function aufgabeSeiteHtml(a, stand) {
  if (!stand) return '<div class="verlauf-in"><p class="liste-leer">Lädt …</p></div>';
  const ergebnisse = new Map(stand.ereignisse.filter((e) => e.art === 'ergebnis').map((e) => [e.zu, e]));
  let html = stand.ereignisse.map((e) => ereignisHtml(e, ergebnisse)).join('');
  if (a?.status === 'offline') {
    html += `<div class="code-karte"><p><strong>Wartet auf Netz.</strong> Die Aufgabe startet von selbst, sobald du wieder online bist.</p>
      <div class="reihe"><button type="button" class="knopf-leise" data-act="aufgabe-nicht-senden" data-id="${maskiere(a.sitzung)}">Nicht senden</button></div></div>`;
  }
  for (const id of stand.offen ?? []) {
    const e = stand.ereignisse.find((x) => x.id === id);
    if (!e) continue;
    html += `<div class="code-karte erlaubnis">
      <p><strong>Claude möchte ${maskiere(wunsch(e.name))}:</strong></p>
      <pre>${maskiere(e.kurz || e.eingabe || '')}</pre>
      <div class="reihe">
        <button type="button" class="knopf-leise" data-act="aufgabe-ablehnen" data-ereignis="${maskiere(id)}">Ablehnen</button>
        <button type="button" class="knopf-haupt" data-act="aufgabe-erlauben" data-ereignis="${maskiere(id)}">Erlauben</button>
      </div></div>`;
  }
  if (stand.status === 'laeuft') {
    html += `<div class="nachricht von-claude laufend"><div class="denkt" role="status"><span></span><span></span><span></span>
      <em>arbeitet …</em></div></div>`;
  }
  if (stand.meldung) html += `<p class="code-hinweis">${maskiere(stand.meldung)}</p>`;
  if (stand.status === 'budget') {
    html += '<p class="code-hinweis fehler">Die Kostengrenze dieser Aufgabe (5 $) ist erreicht. Starte eine neue Aufgabe, um weiterzumachen.</p>';
  }
  if (stand.dateien?.length) {
    html += `<div class="code-dateien"><h3 class="gruppe-titel">Dateien</h3>${stand.dateien.map((d) => `<button type="button"
      class="code-datei" data-act="aufgabe-datei" data-datei="${maskiere(d.id)}"><span class="datei-zeichen">${maskiere((d.name.split('.').pop() || '').slice(0, 4).toUpperCase())}</span>
      <span><strong>${maskiere(d.name)}</strong><span>${Math.max(1, Math.round(d.groesse / 1024))} KB · herunterladen</span></span></button>`).join('')}</div>`;
  }
  if (stand.kosten && stand.status !== 'laeuft') html += `<p class="code-notiz">Bisher ${geld(stand.kosten)}</p>`;
  const archiv = a && a.status !== 'offline'
    ? `<div class="reihe code-fuss"><button type="button" class="knopf-leise" data-act="aufgabe-archivieren"
        data-wert="${a.archiviert ? 'nein' : 'ja'}">${a.archiviert ? 'Wiederherstellen' : 'Archivieren'}</button></div>` : '';
  return `<div class="verlauf-in aufgabe-verlauf">${html}${archiv}</div>`;
}

export function plaeneSeiteHtml(plaene, { modellName = (m) => m, fehler = '' } = {}) {
  const zeilen = (plaene ?? []).map((p) => `<div class="plan-zeile">
    <div class="plan-text"><strong>${maskiere(p.name)}</strong>
      <span>${maskiere(cronText(p.cron))}${p.modell ? ` · ${maskiere(modellName(p.modell))}` : ''}</span>
      <span>${p.pausiert ? 'Pausiert' : p.naechste ? `Nächster Lauf: ${maskiere(zeitpunktText(p.naechste))}` : ''}</span>
      <p class="plan-auftrag">${maskiere(p.text)}</p></div>
    <div class="reihe">
      <button type="button" class="knopf-leise" data-act="plan-jetzt" data-id="${maskiere(p.id)}">Jetzt ausführen</button>
      <button type="button" class="knopf-leise" data-act="plan-pausieren" data-id="${maskiere(p.id)}" data-wert="${p.pausiert ? 'nein' : 'ja'}">${p.pausiert ? 'Fortsetzen' : 'Pausieren'}</button>
      <button type="button" class="knopf-leise gefahr" data-act="plan-loeschen" data-id="${maskiere(p.id)}">Löschen</button>
    </div></div>`).join('');
  return `<div class="bereich plaene-seite">
    <div class="code-kopf">
      <button type="button" class="knopf-kreis" data-act="tab-code" aria-label="Zurück">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg></button>
      <h2 class="gross-titel">Geplante Aufgaben</h2></div>
    ${fehler ? `<p class="code-hinweis">${maskiere(fehler)}</p>` : ''}
    <div class="blatt">
      ${plaene === null ? '<p class="liste-leer">Lädt …</p>' : zeilen || `<div class="bereich-leer"><h3>Noch keine geplanten Aufgaben</h3>
        <p>Claude erledigt hier etwas zu festen Zeiten von selbst, zum Beispiel jeden Morgen eine
          Zusammenfassung. Das Ergebnis liegt dann unter „Code“.</p></div>`}
      <div class="reihe"><button type="button" class="knopf-haupt" data-act="plan-neu">Neue geplante Aufgabe</button></div>
    </div>
  </div>`;
}

export function planFormHtml() {
  const optionen = (liste) => liste.map(([w, n, an]) => `<option value="${w}"${an ? ' selected' : ''}>${n}</option>`).join('');
  return `<form class="einst" id="plan-form">
    <div class="einst-kopf"><h2>Neue geplante Aufgabe</h2>
      <button type="button" class="knopf-symbol" data-act="projekt-dialog-zu" aria-label="Schließen">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button></div>
    <label>Name<input id="plan-name" maxlength="120" required placeholder="z. B. Wetter am Morgen" autocomplete="off"></label>
    <label>Was soll Claude tun?<textarea id="plan-text" rows="4" required
      placeholder="z. B. Schau nach dem Wetter in Hamburg und sag mir, ob ich einen Schirm brauche."></textarea></label>
    <label>Wie oft?<select id="plan-art">${optionen([['taeglich', 'Täglich', true], ['wochentags', 'Werktags (Mo–Fr)'],
      ['woechentlich', 'Wöchentlich'], ['stuendlich', 'Stündlich']])}</select></label>
    <label id="plan-tag-feld" hidden>An welchem Tag?<select id="plan-tag">${optionen(WOCHENTAGE.map((n, i) => [String(i), n, i === 1]).slice(1).concat([['0', 'Sonntag']]))}</select></label>
    <label id="plan-zeit-feld">Um wie viel Uhr?<input id="plan-zeit" type="time" value="07:00" required></label>
    <p class="klein">Zeiten gelten für Deutschland. Claude nimmt das Modell und den Aufwand, die gerade im Modellmenü
      eingestellt sind. Jeder Lauf kostet höchstens 5 $.</p>
    <p class="klein fehler" id="plan-fehler" hidden></p>
    <div class="reihe"><button type="submit" class="knopf-haupt">Anlegen</button></div>
  </form>`;
}
