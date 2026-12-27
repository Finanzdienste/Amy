/*
 * Schnee auf der Startseite, wie im Winter bei Claude: ein paar langsame
 * Flocken über dem Bildschirm, abschaltbar mit der Schneeflocke oben rechts.
 * Nur im Dezember, Januar und Februar, und nicht, wenn das Gerät weniger
 * Bewegung wünscht. Fängt keine Tipper ab (pointer-events: none).
 */

export function schneeZeit(datum = new Date()) {
  return [11, 0, 1].includes(datum.getMonth());
}

export function wenigerBewegung() {
  return matchMedia('(prefers-reduced-motion: reduce)').matches;
}

let lauf = null;

export function schnee(an) {
  if (!an) {
    lauf?.stopp();
    lauf = null;
    return;
  }
  if (lauf) return;
  const leinwand = document.createElement('canvas');
  leinwand.className = 'schnee';
  leinwand.setAttribute('aria-hidden', 'true');
  document.body.append(leinwand);
  const ctx = leinwand.getContext('2d');
  let breite = 0;
  let hoehe = 0;
  const dichte = () => Math.min(70, Math.round((breite * hoehe) / 9000));
  const flocken = [];
  const neue = (oben) => ({
    x: Math.random() * breite,
    y: oben ? -5 : Math.random() * hoehe,
    r: 0.8 + Math.random() * 1.8,
    v: 12 + Math.random() * 22, // Pixel je Sekunde
    w: Math.random() * Math.PI * 2,
    a: 0.35 + Math.random() * 0.5,
  });
  const passe = () => {
    const pr = Math.min(2, devicePixelRatio || 1);
    breite = innerWidth;
    hoehe = innerHeight;
    leinwand.width = breite * pr;
    leinwand.height = hoehe * pr;
    ctx.setTransform(pr, 0, 0, pr, 0, 0);
    while (flocken.length < dichte()) flocken.push(neue(false));
    flocken.length = Math.min(flocken.length, dichte());
  };
  passe();
  addEventListener('resize', passe);
  const farbe = () => (matchMedia('(prefers-color-scheme: dark)').matches ? '255,255,255' : '150,150,160');
  let zuletzt = performance.now();
  let rahmen = 0;
  const male = (jetzt) => {
    const dt = Math.min(0.1, (jetzt - zuletzt) / 1000);
    zuletzt = jetzt;
    ctx.clearRect(0, 0, breite, hoehe);
    const f = farbe();
    for (let i = 0; i < flocken.length; i++) {
      const s = flocken[i];
      s.y += s.v * dt;
      s.w += dt * 0.8;
      s.x += Math.sin(s.w) * 8 * dt;
      if (s.y > hoehe + 5) flocken[i] = neue(true);
      ctx.beginPath();
      ctx.fillStyle = `rgba(${f},${s.a})`;
      ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
      ctx.fill();
    }
    rahmen = requestAnimationFrame(male);
  };
  rahmen = requestAnimationFrame(male);
  lauf = {
    stopp() {
      cancelAnimationFrame(rahmen);
      removeEventListener('resize', passe);
      leinwand.remove();
    },
  };
}
