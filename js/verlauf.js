/*
 * Versionen im Gespräch, wie bei Claude: Wer eine Frage bearbeitet oder eine
 * Antwort neu erzeugen lässt, bekommt eine neue Version ab dieser Stelle; die
 * alte bleibt und lässt sich mit ‹ › wieder hervorholen.
 *
 * Im Gespräch steht immer nur der gerade gewählte Weg in `nachrichten` – so,
 * wie er an die API geht. Die anderen Wege liegen in `varianten`:
 *
 *   varianten = { [stelle]: { liste: [{ nachrichten, varianten }], aktiv } }
 *
 * `stelle` ist der Index der ersten Nachricht, die sich unterscheidet. Ein
 * Eintrag in `liste` ist der ganze Rest des Gesprächs ab dort, mit den
 * Versionen, die es darin weiter hinten gibt. Der aktive Eintrag wird erst
 * beim Wechseln aufgefrischt; maßgeblich ist bis dahin `nachrichten`.
 *
 * Für die API ist jeder Weg ein ganz normales Gespräch: vorne unverändert,
 * nur hinten anders. Claudes frühere Denkschritte bleiben so gültig.
 */

function rest(g, stelle) {
  const tiefer = {};
  for (const [k, v] of Object.entries(g.varianten || {})) if (Number(k) > stelle) tiefer[k] = v;
  return { nachrichten: g.nachrichten.slice(stelle), varianten: tiefer };
}

function setze(g, stelle, teil) {
  g.nachrichten = [...g.nachrichten.slice(0, stelle), ...teil.nachrichten];
  const varianten = {};
  for (const [k, v] of Object.entries(g.varianten || {})) if (Number(k) <= stelle) varianten[k] = v;
  g.varianten = { ...varianten, ...teil.varianten };
}

/* Eine neue Version ab `stelle` mit diesen Nachrichten (bei „Neu erzeugen“
 * keine, bei „Bearbeiten“ die neue Frage). Die bisherige bleibt erhalten. */
export function neueVariante(g, stelle, nachrichten = []) {
  g.varianten ??= {};
  const eintrag = g.varianten[stelle] ?? { liste: [], aktiv: 0 };
  eintrag.liste[eintrag.liste.length ? eintrag.aktiv : 0] = rest(g, stelle);
  eintrag.liste.push({ nachrichten, varianten: {} });
  eintrag.aktiv = eintrag.liste.length - 1;
  g.varianten[stelle] = eintrag;
  setze(g, stelle, eintrag.liste[eintrag.aktiv]);
}

/* Zu Version `nr` (ab 0) an dieser Stelle wechseln. */
export function wechsleVariante(g, stelle, nr) {
  const eintrag = g.varianten?.[stelle];
  if (!eintrag || nr < 0 || nr >= eintrag.liste.length || nr === eintrag.aktiv) return false;
  eintrag.liste[eintrag.aktiv] = rest(g, stelle);
  eintrag.aktiv = nr;
  setze(g, stelle, eintrag.liste[nr]);
  g.varianten[stelle] = eintrag;
  return true;
}

/* { aktiv, anzahl }, wenn es an dieser Stelle mehr als eine Version gibt. */
export function variantenAn(g, stelle) {
  const eintrag = g?.varianten?.[stelle];
  if (!eintrag || eintrag.liste.length < 2) return null;
  return { aktiv: eintrag.aktiv, anzahl: eintrag.liste.length };
}
