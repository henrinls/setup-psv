'use strict';
// Filet de sécurité : toute erreur s'affiche au lieu de laisser une carte vide
window.addEventListener('error', e => {
  if (/^Script error\.?$/.test(e.message || '') && !e.filename) return; /* 28/12/2026 : erreur d'un script qui n'est pas à nous (feuille « Partager » de Safari) */
  const t = document.getElementById('toast');
  if (t) { t.textContent = 'Erreur : ' + (e.message || 'inconnue') + ' — ferme et rouvre l\'appli'; t.classList.remove('hidden'); }
});
// iPhone : après la fermeture du clavier, iOS laisse parfois la page décalée et les appuis tombent à côté de ce qu'on voit
// (ex. « −1 » de la longueur qui corrige le cap). On remet la page en place dès qu'une case perd le focus.
document.addEventListener('focusout', e => {
  if (!e.target || !/^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName)) return;
  setTimeout(() => { const a = document.activeElement; if (!a || !/^(INPUT|SELECT|TEXTAREA)$/.test(a.tagName)) window.scrollTo(0, 0); }, 60);
});
const VERSION = '3.43.4';
const APP_ID = 'psv';
// Fonds de carte : fonds.js (commun aux 4 applis carte, 09/12/2026) — BASEMAPS, liste des fonds, superposition, photos géoréférencées, fonds importés (bgfiles.js)
const TILE_CACHE = 'psv-tiles-v2';
const DEFAULT_PARAMS = {
  t1: 10, t2: 4, setupBack: 100, setupSide: 60, recBack: 30, turnDeg: 450, /* turnDeg (v3.31.0) : virage en degrés */
  vref: 5, legLen: 150, legTime: 10, legSpeed: 15, legHeight: 300, setupHeight: null, rings: true, ticks: true, labels: true, rec: true
};
// Mêmes couleurs pour les deux configurations (demande d'Henri)
const CFG_COLORS = { setup: '#ff2020', rec: '#ffd400', leg: '#000000' };
const PALETTE = { A: CFG_COLORS, B: CFG_COLORS };
const GATE_COLOR = '#ff8c00', AXIS_COLOR = '#ffffff';
const isDark = c => c === '#000000';

// ---------- Stockage ----------
let Wind = null; // panneau des vents (wind.js), créé plus bas
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { toast('Enregistrement impossible sur cet appareil'); } }
};
const clone = o => JSON.parse(JSON.stringify(o));

// Passage du format v1 (une porte + cap) au format v2 (portes A et B)
function upgrade(z) {
  if (!z) return z;
  if (typeof z.elevAuto !== 'number') z.elevAuto = null;     // altitude du terrain donnée par la prévision (m)
  if (typeof z.elevManual !== 'number') z.elevManual = null; // altitude corrigée à la main (m), sinon auto
  z.params = Object.assign({}, DEFAULT_PARAMS, z.params || {});
  if (z.gates && !z.gateA) {
    const h = +z.params.heading || 0, rad = h * Math.PI / 180;
    z.gateA = z.gates;
    z.gateB = Geo.fromLocal(z.gates, { x: 100 * Math.sin(rad), y: 100 * Math.cos(rad) });
    z.turnA = z.params.turn || 'G';
    z.turnB = z.params.turn || 'G';
  }
  delete z.gates; delete z.params.heading; delete z.params.turn; delete z.params.corridor;
  z.turnA = z.turnA || 'G'; z.turnB = z.turnB || 'G'; z.show = z.show || 'AB'; z.single = !!z.single;
  return z;
}
let zones = store.get('psv.zones', []).map(upgrade);
let current = upgrade(store.get('psv.current', null)) || newZone(null);
store.set('psv.zones', zones);

// ---------- Profil pilote : réglages communs à toutes les zones ----------
// Temps du virage, déports du setup et du point de snap, vent de référence : c'est la façon de tourner
// d'Henri, pas une propriété de la zone. Une modification se répercute sur toutes les zones enregistrées.
const PROFILE_KEYS = ['t1', 't2', 'turnDeg', 'setupBack', 'setupSide', 'recBack', 'vref', 'legLen', 'legTime', 'legSpeed', 'legHeight', 'setupHeight']; // + étape de base
let profile = store.get('psv.profile', null);
if (!profile) profile = {};
PROFILE_KEYS.forEach(k => { if (profile[k] === undefined) profile[k] = current.params[k] !== undefined ? current.params[k] : DEFAULT_PARAMS[k]; }); // complète un profil plus ancien
// Longueur de l'étape de base = durée × vitesse (la longueur n'est plus saisie)
function legLenOf(p) { return Math.round((+p.legTime || 0) * (+p.legSpeed || 0)); }
profile.legLen = legLenOf(profile); store.set('psv.profile', profile);
store.set('psv.profile', profile);
function applyProfile(z) { if (z && z.params) PROFILE_KEYS.forEach(k => { z.params[k] = profile[k]; }); }
applyProfile(current); zones.forEach(applyProfile); store.set('psv.zones', zones);
// Plus de bouton « Enregistrer » : une ancienne zone en cours, jamais enregistrée mais avec ses portes, rejoint la liste
if (!current.id && current.gateA && current.gateB) { current.id = 'z' + Date.now(); zones.push(clone(current)); store.set('psv.zones', zones); store.set('psv.current', current); }

function newZone(center) {
  return upgrade({
    id: null, name: 'Nouvelle zone',
    center: center || { lat: 46.6, lng: 2.4 }, zoom: center ? 17 : 6,
    gateA: null, gateB: null, turnA: 'G', turnB: 'G', show: 'AB',
    params: Object.assign({}, DEFAULT_PARAMS, store.get('psv.lastParams', {}))
  });
}
function persist() {
  current.center = map.getCenter(); current.zoom = map.getZoom(); current.updated = Date.now();
  store.set('psv.current', current);
  store.set('psv.lastParams', current.params);
  if (current.id) {
    const i = zones.findIndex(z => z.id === current.id);
    if (i >= 0) { zones[i] = clone(current); store.set('psv.zones', zones); }
  }
  if (typeof Undo !== 'undefined') Undo.record(); /* undo.js : photo de l'état après chaque enregistrement */
}

// Noms affichés : cap de l'axe de poser sur 3 chiffres + G/D (jamais A/B à l'écran)
// Déclinaison magnétique (WMM2025) au point de la zone : tous les caps affichés ou saisis sont magnétiques, la géométrie reste en vrai
let _decl = { k: null, v: 0 };
function declAt(c) { if (!c) return 0; const k = c.lat.toFixed(2) + ',' + c.lng.toFixed(2); if (_decl.k !== k) { let v = 0; try { v = magDeclination(c.lat, c.lng, new Date()); } catch (e) {} _decl = { k, v }; } return _decl.v; }
function declHere() { return declAt(current && current.gateA ? current.gateA : current && current.center); }
const magOf = h => ((Math.round(h - declHere()) % 360) + 360) % 360;
const hdg = h => String(magOf(h)).padStart(3, '0') + '° M';
function headingOf(key) { const h = axisHeading(); return key === 'A' ? h : (h + 180) % 360; }
// Nom d'un sens de poser : point cardinal le plus proche ; pile entre deux (45°, 135°…) → N ou S par convention
function cardOf(h) { h = ((h % 360) + 360) % 360; if (h >= 315 || h <= 45) return 'N'; if (h >= 135 && h <= 225) return 'S'; return h < 180 ? 'E' : 'O'; }
/* v3.33.1 (Henri) : nom d'un sens de poser = point cardinal en entier, « · », puis G ou D (ex. « Ouest · G ») */
const CARD_FULL = { N: 'Nord', E: 'Est', S: 'Sud', O: 'Ouest' };
const cardFull = h => CARD_FULL[cardOf(magOf(h))]; /* v3.41.7 : sur le cap magnétique arrondi, celui affiché à côté (avant : cap vrai, « 046° M (Nord) » possible) */
const cfgLabel = (h, turn) => `${cardFull(h)} · ${turn}`;
const cfgOld = s => String(s || '').replace(/^([NESO]) ([GD])$/, (m, c, t) => `${CARD_FULL[c]} · ${t}`); /* anciens noms « O G » de l'historique */
function cfgName(c) { return cfgLabel(c.heading, c.turn); }
function cfgNameKey(key) { return hasGates() ? cfgLabel(headingOf(key), current['turn' + key]) : (key === 'A' ? 'porte 1' : 'porte 2'); }
const showLabels = () => false; // textes sur les éléments : jamais affichés (demande d'Henri)
const showRec = () => current.params.rec !== false; // point de snap + son cercle (le temps de recouvrement = du point de snap aux portes)

// ---------- Figure (calcul pur, réutilisé par la carte et le PDF) ----------
function hasGates() { return !!(current.gateA && current.gateB); }
function axisHeading() { return Geo.bearingOf(Geo.toLocal(current.gateA, current.gateB)); }
function corridorLength() { const v = Geo.toLocal(current.gateA, current.gateB); return Math.hypot(v.x, v.y); }

// Une configuration = une porte (origine), le cap du poser depuis cette porte, le sens du virage.
function configs() {
  if (!hasGates()) return [];
  const hA = axisHeading(), hB = (hA + 180) % 360, out = [];
  const sh = current.show || 'AB';
  if (current.single ? sh !== 'none' : (sh === 'AB' || sh === 'A')) out.push({ key: 'A', gate: current.gateA, heading: hA, turn: current.turnA });
  if (!current.single && (sh === 'AB' || sh === 'B')) out.push({ key: 'B', gate: current.gateB, heading: hB, turn: current.turnB });
  return out.map(c => {
    const g = Geo.compute(Object.assign({}, current.params, { heading: c.heading, turn: c.turn }));
    const ll = v => Geo.fromLocal(c.gate, v);
    return Object.assign(c, {
      geo: g, colors: PALETTE[c.key],
      setup: ll(g.setup), rec: ll(g.rec), legStart: ll(g.legStart),
      behind: ll({ x: -g.f.x * Math.max(+current.params.recBack || 0, 15), y: -g.f.y * Math.max(+current.params.recBack || 0, 15) })
    });
  });
}
// Toutes les positions à faire tenir dans un cadrage (en lat/lng)
function figurePoints() {
  const pts = [];
  if (current.gateA) pts.push(current.gateA);
  if (current.gateB) pts.push(current.gateB);
  configs().forEach(c => {
    pts.push(c.legStart); if (showRec()) pts.push(c.rec, c.behind);
    const r = c.geo.rSetup || 0;
    for (let k = 0; k < 16; k++) { const a = k * Math.PI / 8; pts.push(Geo.fromLocal(c.setup, { x: r * Math.sin(a), y: r * Math.cos(a) })); } // tour du cercle (marche aussi carte tournée)
    pts.push(c.setup);
  });
  return pts;
}

// ---------- Carte ----------
const map = L.map('map', { zoomControl: false, maxZoom: 22, zoomSnap: 0.05, attributionControl: true,
  rotate: true, touchRotate: true, bearing: current.bearing || 0, rotateControl: false, touchPitch: false, pitchDrag: false, shiftKeyRotate: true })
  .setView([current.center.lat, current.center.lng], current.zoom);
/* 09/12/2026 : le fond de carte est choisi dans fonds.js (applyBg, appelé à chaque dessin par Photo.sync) */
L.control.zoom({ position: 'bottomright' }).addTo(map);
L.control.scale({ imperial: false, position: 'bottomleft' }).addTo(map);
map.on('moveend', () => { current.center = map.getCenter(); current.zoom = map.getZoom(); store.set('psv.current', current); });
// Boussole : indique le nord quand la carte est tournée ; un appui remet le nord en haut
function syncCompass() {
  const b = map.getBearing ? map.getBearing() : 0;
  $('compassNeedle').style.transform = `rotate(${b}deg)`; // la carte tourne de +b : le nord aussi
  $('btnNorth').classList.toggle('rotated', Math.abs(((b % 360) + 360) % 360) > 0.5);
}
let rotT = 0;
map.on('rotate', () => { syncCompass(); rotateGateIcons(); if (typeof syncBarb === 'function') syncBarb(); current.bearing = map.getBearing(); clearTimeout(rotT); rotT = setTimeout(persist, 400); });

const fig = L.layerGroup().addTo(map);
const grads = L.layerGroup().addTo(map);
let markerA = null, markerB = null, placing = null, posMarker = null; // placing : null | 'A' | 'B'

function dotIcon(color, size, label, cls) {
  return L.divIcon({
    className: 'dot ' + (cls || ''),
    html: `<span style="background:${color};width:${size}px;height:${size}px"></span>${label ? `<b class="${isDark(color) ? 'onlight' : ''}" style="color:${color}">${label}</b>` : ''}`,
    iconSize: [size, size], iconAnchor: [size / 2, size / 2]
  });
}
const LL = p => [p.lat, p.lng];

let raf = 0;
function redraw() { cancelAnimationFrame(raf); raf = requestAnimationFrame(draw); }
let lightT = 0;
function drawLight() { const n = performance.now(); if (n - lightT > 60) { lightT = n; draw(); } }

function arrowAt(from, to, frac, size) {
  // petite flèche (chevron) au point frac du segment from→to, en coordonnées locales de from
  const v = Geo.toLocal(from, to), n = Math.hypot(v.x, v.y) || 1, u = { x: v.x / n, y: v.y / n }, w = { x: -u.y, y: u.x };
  const m = { x: v.x * frac, y: v.y * frac };
  const a = s => Geo.fromLocal(from, { x: m.x - u.x * size + s * w.x * size * 0.6, y: m.y - u.y * size + s * w.y * size * 0.6 });
  return [LL(a(-1)), LL(Geo.fromLocal(from, m)), LL(a(1))];
}

/* v3.41.3 : le bandeau jaune sert aussi à d'autres modes (point des vents, photo géoréférencée, étalonnage), qui n'utilisent pas placing.
   Le redessin (zoom compris) n'efface ou ne remplace que les consignes de l'appli elle-même (bannerOwn), jamais celles de ces modes. */
var bannerOwn = false;
function bannerHeld() { return (typeof WindPick !== 'undefined' && WindPick.isActive()) || (!bannerOwn && !$('banner').classList.contains('hidden')); }
var placeOff = false; /* 28/12/2026 : pose fermée par ✕ après la 1re porte : elle ne se rouvre plus toute seule (avant : ✕ et 📏 sans effet) */
function draw() {
  fig.clearLayers(); grads.clearLayers();
  if ((typeof Photo !== 'undefined')) Photo.sync();
  updateLegend(); updateAxisInfo(); syncQuick();
  try { drawCalCloud(); } catch (e) {} /* v3.32.0 */
  if (!hasGates()) {
    if (!placing && current.gateA && !placeOff && !meas.active && !measSusp) placing = current.single ? 'SD' : 'B'; // il manque la 2e porte, ou la direction de la porte unique
    if (bannerHeld()) { /* consigne d'un autre mode : on n'y touche pas */ }
    else if (placing) placeBanner();
    else if (current.id) { setBanner('Il manque les portes.', true); bannerBtns([{ t: '▶ Reprendre la mise en place', fn: () => { measSusp = null; closeSheet(); placeOff = false; placing = current.gateA ? (current.single ? 'SD' : 'B') : 'C'; syncPlaceBtn(); placeBanner(); } }]); } /* v3.35.0 : action directe */
    else setBanner('Pour commencer : ☰ → ＋ Nouvelle zone.', true);
    syncPlaceBtn();
    if (current.gateA) placeGateMarkers();
    return;
  }
  if (!placing && !bannerHeld()) setBanner(null);
  syncPlaceBtn();
  const p = current.params;

  // Couloir A–B + prolongements derrière chaque porte jusqu'au point de snap
  if (current.single) { if (current.show !== 'none') L.polyline([LL(current.gateA), LL(current.gateB)], { color: GATE_COLOR, weight: 1.5, dashArray: '6 6', opacity: .9, interactive: false }).addTo(fig); }
  else if (current.show !== 'none') L.polyline([LL(current.gateA), LL(current.gateB)], { color: AXIS_COLOR, weight: 2, opacity: .95, interactive: false }).addTo(fig);
  configs().forEach(c => {
    const col = c.colors;
    if (showRec()) L.polyline([LL(c.behind), LL(c.gate)], { color: AXIS_COLOR, weight: 1.5, dashArray: '8 6', opacity: .9, interactive: false }).addTo(fig);
    // Flèche du sens du poser depuis cette porte
    const other = c.key === 'A' ? current.gateB : current.gateA;
    const len = Math.min(25, corridorLength() * 0.3);
    const tip = Geo.fromLocal(c.gate, { x: c.geo.f.x * len, y: c.geo.f.y * len });
    L.polyline(arrowAt(c.gate, tip, 1, Math.max(len * 0.3, 4)), { color: GATE_COLOR, weight: 2, interactive: false }).addTo(fig);
    void other;

    // Étape de base (branche d'approche avant le setup)
    if ((+p.legLen || 0) > 0) {
      L.polyline([LL(c.legStart), LL(c.setup)], { color: '#fff', weight: 3.5, opacity: .75, interactive: false }).addTo(fig);
      L.polyline([LL(c.legStart), LL(c.setup)], { color: col.leg, weight: 2, interactive: false }).addTo(fig);
      const chev = arrowAt(c.legStart, c.setup, 0.55, Math.min(10, (+p.legLen || 0) * 0.08 + 3));
      L.polyline(chev, { color: '#fff', weight: 3.5, opacity: .75, interactive: false }).addTo(fig);
      L.polyline(chev, { color: col.leg, weight: 2, interactive: false }).addTo(fig);
      L.marker(LL(c.legStart), { icon: dotIcon(col.leg, 8, showLabels() ? `${legLine1(c)}<br><small>${legLine2(c)}</small>` : ''), interactive: false }).addTo(fig);
    }
    if (showRec()) L.polyline([LL(c.setup), LL(c.rec)], { color: '#fff', weight: 1, opacity: .45, dashArray: '2 6', interactive: false }).addTo(fig);

    drawWindCircle(c.setup, c.geo.rSetup, col.setup);
    if (showRec()) drawWindCircle(c.rec, c.geo.rRec, col.rec);
    L.marker(LL(c.setup), { icon: dotIcon(col.setup, 11, showLabels() ? `Setup ${cfgName(c)}` : ''), interactive: false }).addTo(fig);
    if (showRec()) L.marker(LL(c.rec), { icon: dotIcon(col.rec, 9, showLabels() ? `Snap ${cfgName(c)}` : ''), interactive: false }).addTo(fig);
  });
  placeGateMarkers();
}

function legLine1(c) { const p = current.params; return `Base ${cfgName(c)} · ${p.legLen} m` + (+p.legTime ? ` · ${p.legTime} s` : ''); }
function legLine2(c) { const p = current.params; return `cap ${hdg(c.geo.legHeading)}` + (+p.legHeight ? ` · début à ${p.legHeight} m` : ''); }

function drawWindCircle(center, radius, color) { // graduations et anneaux 1 m/s supprimés (19/11/2026, jugés inutiles)
  if (!(radius > 0)) return;
  L.circle(LL(center), { radius, color, weight: 1.6, fill: false, interactive: false }).addTo(fig); // contour seul, fond de carte non teinté
}

const isDragging = m => !!(m && (m._lpDragging || (m.dragging && m.dragging._draggable && m.dragging._draggable._moving)));

// ---------- Appui long pour déplacer un point (portes, mesure) ----------
// Un glissement immédiat déplace la carte ; il faut rester appuyé HOLD_MS sans bouger pour « soulever » le point.
const HOLD_MS = 450, MOVE_TOL = 10;
let suppressClickUntil = 0;
function longPressDrag(marker, onMove, onEnd, onStart) {
  const el = marker.getElement(); if (!el) return;
  let timer = null, start = null;
  const pt = e => (e.touches ? (e.touches[0] || e.changedTouches[0]) : e);
  const off = () => {
    document.removeEventListener('touchmove', move); document.removeEventListener('mousemove', move);
    document.removeEventListener('touchend', up); document.removeEventListener('touchcancel', up); document.removeEventListener('mouseup', up);
  };
  const down = e => {
    if (e.touches && e.touches.length > 1) return; // deux doigts : c'est pour la carte
    const p = pt(e); start = { x: p.clientX, y: p.clientY }; marker._lpMoved = false;
    clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null; marker._lpDragging = true; if (onStart) onStart();
      const d = map.dragging && map.dragging._draggable; if (d) d.finishDrag(true); // stoppe le déplacement de carte commencé
      map.dragging.disable(); el.classList.add('lifting');
      if (navigator.vibrate) try { navigator.vibrate(25); } catch (er) {}
    }, HOLD_MS);
    document.addEventListener('touchmove', move, { passive: false }); document.addEventListener('mousemove', move);
    document.addEventListener('touchend', up); document.addEventListener('touchcancel', up); document.addEventListener('mouseup', up);
  };
  const move = e => {
    if (e.touches && e.touches.length > 1) { clearTimeout(timer); timer = null; return; }
    const p = pt(e); if (!p) return;
    if (!marker._lpDragging) {
      if (timer && Math.hypot(p.clientX - start.x, p.clientY - start.y) > MOVE_TOL) { clearTimeout(timer); timer = null; }
      return;
    }
    e.preventDefault();
    /* 21 nov. 2026 : rien ne bouge tant que le doigt n'a pas glissé (sinon, relâché sur place = menu « Déplacer », lpmove.js) */
    if (!marker._lpMoved) { if (Math.hypot(p.clientX - start.x, p.clientY - start.y) <= MOVE_TOL) return; marker._lpMoved = true; }
    const r = map.getContainer().getBoundingClientRect();
    const ll = map.containerPointToLatLng([p.clientX - r.left, p.clientY - r.top]);
    marker.setLatLng(ll); onMove({ lat: ll.lat, lng: ll.lng });
  };
  const up = () => {
    clearTimeout(timer); timer = null; off();
    if (marker._lpDragging) {
      marker._lpDragging = false; el.classList.remove('lifting'); map.dragging.enable();
      suppressClickUntil = Date.now() + 400;
      if (marker._lpMoved || typeof LPMove === 'undefined') onEnd();
      else { /* relâché sans glisser : menu « Déplacer » (puis toucher la carte), ou les choix propres à l'objet (marker._lpMenu) */
        const r = map.getContainer().getBoundingClientRect(), q = map.containerPointToLatLng([start.x - r.left, start.y - r.top]), P = { lat: q.lat, lng: q.lng };
        LPMove.open(start.x, start.y, marker._lpMenu ? marker._lpMenu(P) : LPMove.defaultItems(marker, P, onMove, onEnd, onStart)); }
    }
  };
  el.addEventListener('touchstart', down, { passive: true }); el.addEventListener('mousedown', down);
}
// Icône des portes : petit segment perpendiculaire à l'axe de poser, avec un drapeau debout à chaque bout
// (drapeaux toujours droits à l'écran, le segment suit l'orientation de l'axe et de la carte).
function gateSvg(theta) { // theta : angle à l'écran du sens du poser (0 = haut, sens horaire)
  const t = theta * Math.PI / 180, px = Math.cos(t), py = Math.sin(t), W2 = 15;
  const ends = [-1, 1].map(sd => [sd * px * W2, sd * py * W2]);
  const flag = ([x, y]) => `<line x1="${x}" y1="${y}" x2="${x}" y2="${y - 18}" stroke="#111" stroke-width="2"/>
    <polygon points="${x},${y - 18} ${x + 11},${y - 14} ${x},${y - 10}" fill="${GATE_COLOR}" stroke="#111" stroke-width="1.2"/>`;
  return `<line x1="${ends[0][0]}" y1="${ends[0][1]}" x2="${ends[1][0]}" y2="${ends[1][1]}" stroke="#000" stroke-width="6" stroke-linecap="round" opacity=".5"/>
    <line x1="${ends[0][0]}" y1="${ends[0][1]}" x2="${ends[1][0]}" y2="${ends[1][1]}" stroke="${GATE_COLOR}" stroke-width="3.5" stroke-linecap="round"/>
    ${ends.map(flag).join('')}
    ${ends.map(([x, y]) => `<circle cx="${x}" cy="${y}" r="2.5" fill="#fff" stroke="#111"/>`).join('')}`;
}
function gateIcon(label) {
  return L.divIcon({ className: 'gate', iconSize: [34, 34], iconAnchor: [17, 17],
    html: `<svg class="gsvg" width="60" height="60" viewBox="-30 -30 60 60"></svg>${label ? `<b style="color:${GATE_COLOR}">${label}</b>` : ''}` });
}
function rotateGateIcons() {
  const b = map.getBearing ? map.getBearing() : 0;
  [['A', markerA], ['B', markerB]].forEach(([k, m]) => {
    const el = m && m.getElement && m.getElement(); if (!el) return;
    const asvg = el.querySelector('.asvg');
    if (asvg) { // flèche de cap (porte unique)
      asvg.innerHTML = `<g transform="rotate(${(hasGates() ? axisHeading() : 0) + b})"><circle r="17" fill="rgba(0,0,0,.45)" stroke="#fff" stroke-width="2"/><path d="M0,-12 L9,6 L0,1 L-9,6 Z" fill="${GATE_COLOR}" stroke="#000" stroke-width="1"/></g>`;
      return;
    }
    const svg = el.querySelector('.gsvg'); if (!svg) return;
    svg.innerHTML = gateSvg((hasGates() ? headingOf(k) : 0) + b);
  });
}
function gateLabel(key) { return showLabels() && hasGates() ? `Portes ${cardFull(headingOf(key))}` : ''; }
// Glisser une porte ou le rond du milieu déplace TOUT le couloir : cap et longueur conservés.
// (Pour changer une seule porte : boutons « Porte 1 / Porte 2 » de l'onglet Portes.)
let corrVec = null, markerMid = null;
function corridorDrag(m, where) { // where : 'A', 'B' ou 'M' (milieu)
  longPressDrag(m, ll => {
    if (!corrVec) return;
    const v = corrVec;
    if (where === 'A') { current.gateA = ll; current.gateB = Geo.fromLocal(ll, v); }
    else if (where === 'B') { current.gateB = ll; current.gateA = Geo.fromLocal(ll, { x: -v.x, y: -v.y }); }
    else { current.gateA = Geo.fromLocal(ll, { x: -v.x / 2, y: -v.y / 2 }); current.gateB = Geo.fromLocal(ll, { x: v.x / 2, y: v.y / 2 }); }
    drawLight();
  }, () => { corrVec = null; persist(); redraw(); },
  () => { corrVec = hasGates() ? Geo.toLocal(current.gateA, current.gateB) : null; });
}
// Porte unique : la « 2e porte » n'existe pas ; B est la pointe d'une flèche de cap à SINGLE_LEN m devant la porte.
const SINGLE_LEN = 60;
function singleTip(a, headingDeg) { const r = headingDeg * Math.PI / 180; return Geo.fromLocal(a, { x: SINGLE_LEN * Math.sin(r), y: SINGLE_LEN * Math.cos(r) }); }
function arrowIcon() {
  return L.divIcon({ className: 'sarrow', iconSize: [44, 44], iconAnchor: [22, 22],
    html: `<svg class="asvg" width="44" height="44" viewBox="-22 -22 44 44"></svg>` });
}
/* v3.36.0 (26 nov. 2026, Henri) : appui bref sur une porte, la flèche de la porte unique ou le couloir → onglet Zones ouvert en RÉDUIT,
   chapitre Portes calé sous les onglets avec les champs Cap et Longueur du couloir visibles (Cap seul pour une porte unique).
   La fenêtre réduite est rallongée juste ce qu'il faut pour les deux champs (style.height, remis à zéro par setSheetSize).
   Rien pendant une pose, une mesure, un étalonnage ou un « Déplacer » (le toucher reste à la carte). */
/* 28/12/2026 : porte ou couloir touchés pendant une pose ou le choix du point des vents : l'appui vaut pour la carte (avant : perdu). Rien si on complète un couloir : la 2e porte tomberait sur la 1re. */
function gatesPass(ev) { if (!(typeof WindPick !== 'undefined' && WindPick.isActive()) && (!placing || placing === 'B' || placing === 'SD')) return false; L.DomEvent.stop(ev); map.fire('click', { latlng: ev.latlng }); return true; }
function gatesTapBusy() { return !!(placing || meas.active || (typeof Calib !== 'undefined' && Calib.isActive()) || (typeof LPMove !== 'undefined' && LPMove.active)); }
function openGatesSheet() {
  if (Date.now() < suppressClickUntil) return; // fin d'un appui long
  openSheet('reglages'); setSheetSize('mini');
  setTimeout(() => {
    const sh = $('sheet'), cap = $('capLabel').closest('.row'), len = $('lenRow'), tb = sh.querySelector('.tabs'), h3 = [...sh.querySelectorAll('#tab-reglages h3')].find(h => h.textContent.trim() === 'Portes');
    if (!cap || !tb) return;
    const last = len && !len.classList.contains('hidden') ? len : cap, S = () => sh.getBoundingClientRect();
    const top = tb.getBoundingClientRect().bottom - S().top + (h3 ? h3.offsetHeight + 4 : 0); // sous les onglets et le titre « Portes » collé
    const need = top + (last.getBoundingClientRect().bottom - cap.getBoundingClientRect().top) + 14 + (parseFloat(getComputedStyle(sh).paddingBottom) || 0);
    if (need > sh.clientHeight) sh.style.height = Math.min(need, innerHeight * 0.6) + 'px';
    sh.scrollTop += cap.getBoundingClientRect().top - S().top - top;
  }, 230);
}
function makeArrowMarker() {
  const m = L.marker(LL(current.gateB), { draggable: false, icon: arrowIcon(), zIndexOffset: 1000 }).addTo(map);
  longPressDrag(m, ll => { // tourner le cap autour de la porte
    const v = Geo.toLocal(current.gateA, ll); if (Math.hypot(v.x, v.y) < 3) return;
    current.gateB = singleTip(current.gateA, Geo.bearingOf(v)); drawLight();
  }, () => { persist(); redraw(); });
  m.on('click', ev => { if (typeof Calib !== 'undefined' && Calib.isActive()) { L.DomEvent.stop(ev); Calib.onMapClick(ev); return; } /* v3.38.0 : toucher une porte pendant l'étalonnage = poser le point là */ if (gatesPass(ev) || gatesTapBusy()) return; L.DomEvent.stop(ev); openGatesSheet(); });
  return m;
}
// Appui long sur une porte : on ne déplace QUE cette porte (le cap et la longueur du couloir suivent).
// En porte unique, la porte emmène sa flèche de cap avec elle.
function makeGateMarker(key) {
  if (key === 'B' && current.single) return makeArrowMarker();
  const m = L.marker(LL(current['gate' + key]), { draggable: false, icon: gateIcon(gateLabel(key)), zIndexOffset: 1000 }).addTo(map);
  m._psvLabel = gateLabel(key);
  let vec = null;
  longPressDrag(m, ll => {
    if (current.single && vec) { current.gateA = ll; current.gateB = Geo.fromLocal(ll, vec); }
    else current['gate' + key] = ll;
    drawLight();
  }, () => { vec = null; persist(); redraw(); },
  () => { vec = current.single && hasGates() ? Geo.toLocal(current.gateA, current.gateB) : null; });
  m.on('click', ev => { if (typeof Calib !== 'undefined' && Calib.isActive()) { L.DomEvent.stop(ev); Calib.onMapClick(ev); return; } /* v3.38.0 : toucher une porte pendant l'étalonnage = poser le point là */ if (gatesPass(ev) || gatesTapBusy()) return; L.DomEvent.stop(ev); openGatesSheet(); });
  return m;
}
// Appui long sur le trait blanc du couloir : on déplace tout le couloir (portes comprises), cap et longueur conservés.
let corrHit = null;
function corridorHit() {
  if (corrHit) return corrHit;
  const line = L.polyline([[0, 0], [0, 0]], { color: '#fff', weight: 30, opacity: 0, interactive: true, bubblingMouseEvents: true });
  const handle = { line, _lpDragging: false, getElement: () => line._path, setLatLng: () => {} };
  let ref = null, a0 = null, b0 = null;
  corrHit = { line, handle, attachedEl: null };
  line.on('click', ev => { if (typeof WindPick !== 'undefined' && WindPick.isActive()) return; /* l'appui passe à la carte tout seul */ if (gatesTapBusy()) return; L.DomEvent.stop(ev); openGatesSheet(); });
  // Leaflet recrée l'élément <path> à chaque retour de la ligne sur la carte (nouvelle zone, autre zone, porte replacée) :
  // on rebranche l'appui long sur le NOUVEL élément, sinon le milieu du couloir ne répond plus.
  corrHit.attach = () => {
    if (!line._path || corrHit.attachedEl === line._path) return; corrHit.attachedEl = line._path;
    longPressDrag(handle, ll => {
      if (!ref) { ref = ll; a0 = current.gateA; b0 = current.gateB; return; }
      const d = Geo.toLocal(ref, ll);
      current.gateA = Geo.fromLocal(a0, d); current.gateB = Geo.fromLocal(b0, d); drawLight();
    }, () => { ref = null; persist(); redraw(); }, () => { ref = null; });
  };
  return corrHit;
}
function syncCorridorHit() {
  const h = corridorHit();
  if (hasGates() && !current.single) {
    if (!handleDragging()) h.line.setLatLngs([LL(current.gateA), LL(current.gateB)]);
    if (!map.hasLayer(h.line)) h.line.addTo(map);
    h.attach();
  } else if (map.hasLayer(h.line)) map.removeLayer(h.line);
}
const handleDragging = () => !!(corrHit && corrHit.handle._lpDragging);
const midIcon = L.divIcon({ className: 'corrmid', iconSize: [38, 38], iconAnchor: [19, 19], html: '<span></span>' });
function corridorMid() { return { lat: (current.gateA.lat + current.gateB.lat) / 2, lng: (current.gateA.lng + current.gateB.lng) / 2 }; }
function syncGate(m, key) {
  if (isDragging(m)) return; // le point tenu au doigt est placé par le glissement lui-même
  m.setLatLng(LL(current['gate' + key]));
  if (key === 'B' && current.single) return;
  const lab = gateLabel(key);
  if (m._psvLabel !== lab) { m.setIcon(gateIcon(lab)); m._psvLabel = lab; }
}
function placeGateMarkers() {
  if (current.gateA) { if (!markerA) markerA = makeGateMarker('A'); else syncGate(markerA, 'A'); }
  const hideTip = current.single && current.show === 'none';
  if (hideTip && markerB) { map.removeLayer(markerB); markerB = null; }
  if (current.gateB && !hideTip) { if (!markerB) markerB = makeGateMarker('B'); else syncGate(markerB, 'B'); }
  syncCorridorHit();
  rotateGateIcons();
  syncBarb();
}
/* v3.29.0 puis v3.29.1 (Henri) : UNE barbule cyan du vent au sol (prévision à l'heure du panneau des vents, barb.js, même dessin que trace-isv),
   ENTRE les deux portes (au milieu du couloir, à côté du trait blanc) ou à côté de la porte unique ; côté opposé au setup affiché */
function barbSpot(toPx, s) { /* { ll, c } : point d'accroche et centre de la barbule, en px de toPx (échelle s) */
  if (!hasGates()) return null;
  const single = !!current.single, ll = single ? current.gateA : { lat: (current.gateA.lat + current.gateB.lat) / 2, lng: (current.gateA.lng + current.gateB.lng) / 2 };
  const P = toPx(ll), A = toPx(current.gateA), B = toPx(current.gateB), l = Math.hypot(B.x - A.x, B.y - A.y) || 1;
  let n = { x: -(B.y - A.y) / l, y: (B.x - A.x) / l }; const c0 = configs()[0];
  if (c0) { const S = toPx(c0.setup); if ((S.x - P.x) * n.x + (S.y - P.y) * n.y > 0) n = { x: -n.x, y: -n.y }; }
  const gap = (single ? 46 : 20) * s; return { ll, c: { x: P.x + n.x * gap, y: P.y + n.y * gap } };
}
let barbMk = null;
function syncBarb() {
  const w = Wind && Wind.surface ? Wind.surface() : null, px = ll => map.latLngToContainerPoint(LL(ll)), sp = barbSpot(px, 1);
  if (!sp || !w) { if (barbMk) { map.removeLayer(barbMk); barbMk = null; } return; }
  if (!barbMk) barbMk = L.marker(LL(sp.ll), { interactive: false, keyboard: false, zIndexOffset: 950, icon: L.divIcon({ className: 'barbMk', iconSize: [0, 0], html: '' }) }).addTo(map);
  else barbMk.setLatLng(LL(sp.ll));
  const P = px(sp.ll); Barb.mount(barbMk.getElement(), w, sp.ll, map, () => ({ x: sp.c.x - P.x, y: sp.c.y - P.y }));
}
function resetGateMarkers() {
  [markerA, markerB, markerMid, barbMk].forEach(m => m && map.removeLayer(m));
  markerA = markerB = markerMid = barbMk = null;
  if (corrHit && map.hasLayer(corrHit.line)) map.removeLayer(corrHit.line);
}

// Cadre la figure dans la partie libre de l'écran (hors barre du haut, boutons de gauche, zoom),
// en tenant compte de la rotation de la carte (fitBounds de Leaflet l'ignore).
function freeRect() {
  // marges serrées (20 nov. 2026) : la figure remplit l'écran, ses bords peuvent frôler les boutons.
  // Tout en coordonnées de la carte (les rectangles des boutons sont ramenés à l'origine de la carte : sur iPhone,
  // la page peut être décalée et la carte ne commence pas forcément au bord de l'écran)
  const W = map.getSize().x, H = map.getSize().y, m = 4, c = map.getContainer().getBoundingClientRect();
  const rel = el => { const q = el.getBoundingClientRect(); return { left: q.left - c.left, right: q.right - c.left, top: q.top - c.top, bottom: q.bottom - c.top, width: q.width }; };
  // bord droit de la colonne de boutons = le plus à droite de ses BOUTONS : sur iPhone (Safari), une colonne qui passe
  // sur 2 ou 3 colonnes en paysage garde la largeur d'une seule (bug flex-wrap) → la figure passait sous les boutons
  const qr = Math.max(rel($('quick')).right, ...[...$('quick').querySelectorAll('button')].map(rel).filter(q => q.width).map(q => q.right));
  const l = Math.max(m, qr + m), r = W - 6;
  // haut : seuls les boutons du haut situés au-dessus de la zone libre comptent (en paysage, Manœuvre/Zones sont
  // au-dessus de la colonne de gauche : la figure peut monter jusqu'au bas des boutons ronds N/AXE/⤢/⌖)
  let t = m;
  const tops = [...document.querySelectorAll('#top button')].map(e => Object.assign(rel(e), { g: !!e.closest('.leftcol') })).filter(q => q.width);
  tops.forEach(q => { if (q.right > l && q.left < r) t = Math.max(t, q.bottom + m); });
  return { l, t, r, b: H - 22, tops };
}
// Zones libres candidates : A = sous les boutons du haut, toute la largeur ; B = tout en haut, mais à gauche des
// boutons ronds (en paysage, la figure peut monter jusqu'en haut de l'écran à gauche de N/AXE/⤢/⌖ — photo d'Henri du 20 nov.).
// Le cadrage garde celle qui donne la plus grande figure.
function freeRects() {
  const A = freeRect(), m = 4;
  let rb = Infinity; A.tops.forEach(q => { if (!q.g && q.left > A.l && q.top < A.t) rb = Math.min(rb, q.left - m); });
  let tb = m, lg = A.l; A.tops.forEach(q => { if (q.g && q.right > A.l) { tb = Math.max(tb, q.bottom + m); lg = Math.max(lg, q.right + m); } }); // v3.41.8 : boutons du haut à gauche qui dépassent de la colonne (repris de vecteur-largage v0.32.1)
  const B = { l: A.l, t: tb, r: Math.min(A.r, rb), b: A.b };
  /* v3.41.9 : C = tout en haut, entre les boutons de gauche (leftcol) et ceux de droite. Avant, un bouton de gauche placé après la colonne (↷) passait pour un
     bouton de droite : B était trop étroite et la bande du haut restait vide, téléphone couché */
  const C = { l: lg, t: 14, r: B.r, b: A.b }; // 14 px : un drapeau ou un rond entier tient sous le bord de l'écran
  return [A, B, C].filter(q => q === A || (q.r - q.l >= 120 && q.t < A.t && (q !== C || tb > m)));
}
// Étiquettes (degrés, chiffres, hauteurs…) : leur débord en pixels au-delà de la figure est réservé en plus,
// sinon le cadrage serré les cache sous les boutons (« 180° » devenu « 80° », 20 nov. 2026)
const FIT_LABELS = '.barbIn'; /* 26/11 (Henri) : les barbules comptent aussi dans le zoom optimisé */
function labelOverhang(x0, x1, y0, y1) {
  const o = { l: 0, r: 0, t: 0, b: 0 }; if (!FIT_LABELS) return o;
  const c = map.getContainer().getBoundingClientRect();
  document.querySelectorAll(FIT_LABELS).forEach(el => {
    const r = el.getBoundingClientRect(); if (!r.width || !r.height) return;
    const lx0 = r.left - c.left, lx1 = r.right - c.left, ly0 = r.top - c.top, ly1 = r.bottom - c.top;
    if (el.classList.contains('barbIn') && (lx1 < x0 - 70 || lx0 > x1 + 70 || ly1 < y0 - 70 || ly0 > y1 + 70)) return; /* barbule d'un point laissé hors du cadrage : ignorée */
    o.l = Math.max(o.l, x0 - lx0); o.r = Math.max(o.r, lx1 - x1); o.t = Math.max(o.t, y0 - ly0); o.b = Math.max(o.b, ly1 - y1);
  });
  return o;
}
function fitFigure() {
  const pts = figurePoints(); if (pts.length < 2) return;
  map.invalidateSize({ animate: false }); // taille réelle de l'écran (portrait / paysage)
  const c0 = map.getCenter(), z0 = map.getZoom(); let best = null;
  freeRects().forEach(R => {
    map.setView(c0, z0, { animate: false }); fitInto(pts, R);
    if (!best || map.getZoom() > best.z + 0.01) best = { c: map.getCenter(), z: map.getZoom(), R };
  });
  map.setView(best.c, best.z, { animate: false });
  fitCheck(pts, best.R);
  redraw();
}
// Contrôle après cadrage : boîte réelle (points + étiquettes mesurées à l'écran) dans la zone choisie ; sinon on décale,
// et si elle est trop grande on dézoome d'un cran (photo d'Henri du 20 nov. : figure passée sous la colonne de boutons)
function fitCheck(pts, R) {
  for (let k = 0; k < 6; k++) {
    draw();
    const P = pts.map(p => map.latLngToContainerPoint(LL(p)));
    let x0 = Math.min(...P.map(p => p.x)), x1 = Math.max(...P.map(p => p.x)), y0 = Math.min(...P.map(p => p.y)), y1 = Math.max(...P.map(p => p.y));
    const o = labelOverhang(x0, x1, y0, y1); x0 -= o.l; x1 += o.r; y0 -= o.t; y1 += o.b;
    if (x1 - x0 > R.r - R.l + 1 || y1 - y0 > R.b - R.t + 1) { map.setZoom(map.getZoom() - 0.05, { animate: false }); continue; }
    const dx = x0 < R.l ? R.l - x0 : x1 > R.r ? R.r - x1 : 0, dy = y0 < R.t ? R.t - y0 : y1 > R.b ? R.b - y1 : 0;
    if (Math.abs(dx) < 1 && Math.abs(dy) < 1) return;
    map.panBy([-dx, -dy], { animate: false });
  }
}
function fitInto(pts, R) {
  for (let pass = 0; pass < 3; pass++) { // 3 passes : les étiquettes sont remesurées après chaque zoom
    draw(); // étiquettes à jour pour ce zoom
    const P = pts.map(p => map.latLngToContainerPoint(LL(p)));
    const x0 = Math.min(...P.map(p => p.x)), x1 = Math.max(...P.map(p => p.x));
    const y0 = Math.min(...P.map(p => p.y)), y1 = Math.max(...P.map(p => p.y));
    const o = labelOverhang(x0, x1, y0, y1);
    const aw = Math.max(80, R.r - R.l - o.l - o.r), ah = Math.max(80, R.b - R.t - o.t - o.b);
    const k = Math.min(aw / Math.max(x1 - x0, 1), ah / Math.max(y1 - y0, 1));
    const z = Math.min(19, Math.floor((map.getZoom() + Math.log2(k)) * 20) / 20); // zoom au 1/20 près
    const centerLL = map.containerPointToLatLng([(x0 + x1) / 2, (y0 + y1) / 2]);
    map.setView(centerLL, z, { animate: false });
    // centre de la figure au centre de la zone libre, décalé du débord des étiquettes
    const S = map.getSize(), cx = S.x / 2, cy = S.y / 2, ax = (R.l + R.r + o.l - o.r) / 2, ay = (R.t + R.b + o.t - o.b) / 2;
    map.panBy([cx - ax, cy - ay], { animate: false });
  }
}

function updateLegend() {
  const p = current.params, t = (+p.t1 || 0) + (+p.t2 || 0), r0 = Math.round;
  let h = '';
  configs().forEach(c => {
    h += `<div><i style="background:${c.colors.setup}"></i>${cfgName(c)} : poser au ${hdg(c.heading)}, virage à ${c.turn === 'G' ? 'gauche' : 'droite'}</div>`;
  });
  h += `<div class="mut">Cercles 5 m/s : setup ${r0((+p.vref || 0) * t)} m · snap ${r0((+p.vref || 0) * (+p.t2 || 0))} m</div>`;
  h += `<div class="mut">1 m/s = ${r0(t)} m (setup) · ${r0(+p.t2 || 0)} m (snap)</div>`;
  $('legend').innerHTML = h;
  $('legend').classList.toggle('hidden', !showLabels());
}
function updateAxisInfo() {
  $('axisInfo').textContent = !hasGates() ? 'Portes pas encore placées.'
    : current.single ? `Porte unique · axe de poser ${hdg(axisHeading())} (${cardFull(axisHeading())}). Pour changer le cap : appui long sur la flèche et tourne, ou saisis-le ci-dessous.`
    : `Axes de poser : ${hdg(axisHeading())} et ${hdg((axisHeading() + 180) % 360)} · couloir ${Math.round(corridorLength())} m`;
  $('lenRow').classList.toggle('hidden', !!current.single);
  $('capLabel').textContent = current.single ? 'Cap du poser (° magnétiques)' : 'Cap 1re → 2e porte (° magnétiques)';
  if (hasGates()) {
    if (document.activeElement !== $('c_heading')) $('c_heading').value = magOf(axisHeading());
    if (document.activeElement !== $('c_len')) $('c_len').value = Math.round(corridorLength());
  }
}

// ---------- Interface ----------
// Élément absent (ex. page en cache d'une version plus ancienne) : on renvoie un élément fantôme
// plutôt que de planter toute l'appli.
function $(id) { return document.getElementById(id) || document.createElement('div'); }
function setBanner(t, own) { const b = $('banner'); bannerOwn = !!(t && own); if (!t) b.classList.add('hidden'); else { b.textContent = t; b.classList.remove('hidden', 'hasx'); addPlaceCancel(); } }
// Pendant un placement (toucher la carte), bouton « ✕ Annuler » dans le bandeau (21 nov. 2026, demande d'Henri)
function addPlaceCancel() {
  let p = null; try { p = placing; } catch (e) { return; } // placing pas encore déclaré au tout début
  const b = $('banner'); if (!p || b.querySelector('.bcancel')) return;
  const c = document.createElement('button'); c.className = 'bcancel'; c.textContent = '✕'; c.title = 'Annuler'; /* Henri : plus de gros bouton Annuler, une croix en haut à droite du bandeau */
  c.onclick = e => { e.stopPropagation(); cancelPlacing(); toast('Placement annulé'); };
  b.classList.add('hasx'); b.append(c);
}
function cancelPlacing() { placeOff = true; placing = null; placeBanner(); syncPlaceBtn(); redraw(); }
let toastT;
function toast(t) { const el = $('toast'); el.textContent = t; el.classList.remove('hidden'); clearTimeout(toastT); toastT = setTimeout(() => el.classList.add('hidden'), 2800); }

const numFields = ['t1', 't2', 'turnDeg', 'setupBack', 'setupSide', 'recBack', 'vref', 'legTime', 'legSpeed', 'legHeight', 'setupHeight'];
const MEMO_FIELDS = ['legHeight', 'setupHeight']; // aide-mémoire : peuvent rester vides
function fillInputs(only) {
  const p = current.params;
  (only || numFields).forEach(k => { const el = $('p_' + k); if (el && document.activeElement !== el) el.value = p[k] == null ? '' : p[k]; });
  $('legInfo').textContent = `Longueur tracée : ${legLenOf(p)} m (${p.legTime} s × ${p.legSpeed} m/s)`;
  if (only) return;
  syncQuick();
  $('zoneName').textContent = current.name + (current.id ? '' : ' (non enregistrée)');
  if (typeof syncElev === 'function' && Wind) { syncElev(); Wind.ensure(false); }
}
numFields.forEach(k => {
  $('p_' + k).addEventListener('input', e => {
    const raw = String(e.target.value).trim();
    let v = parseFloat(raw.replace(',', '.'));
    if (isNaN(v)) { if (raw === '' && MEMO_FIELDS.includes(k)) v = null; else return; }
    current.params[k] = v;
    if (k === 'legTime' || k === 'legSpeed') { current.params.legLen = legLenOf(current.params); profile.legLen = current.params.legLen; $('legInfo').textContent = `Longueur tracée : ${current.params.legLen} m (${current.params.legTime} s × ${current.params.legSpeed} m/s)`; }
    if (PROFILE_KEYS.includes(k)) { // réglage de manœuvre : toutes les zones suivent
      profile[k] = v; store.set('psv.profile', profile);
      zones.forEach(applyProfile); store.set('psv.zones', zones);
    }
    persist(); redraw();
  });
  $('p_' + k).addEventListener('blur', () => fillInputs([k]));
});
// ---------- Bascules rapides sur la carte ----------
// ---------- Vents de la prévision (panneau commun aux 3 applis, wind.js) : information seulement en PSV ----------
Wind = WindPanel.make({
  app: 'psv', decl: () => declHere(), onToggle: () => syncQuick(), onChange: () => { syncElev(); syncBarb(); },
  where: () => { const c = current.gateA || current.center; return c ? { id: current.id, lat: c.lat, lng: c.lng } : null; }
});
// ---------- Altitude du terrain (20 nov. 2026, même endroit dans les 3 applis : onglet Zones) ----------
// Automatique = altitude donnée par la prévision Open-Meteo au point de la zone ; corrigeable à la main (vide = auto)
const ftOf = m => Math.round(m / 0.3048);
function syncElev() {
  const e = Wind && Wind.elev ? Wind.elev() : null;
  if (e != null && current.elevAuto !== e) { current.elevAuto = e; persist(); }
  const a = typeof current.elevAuto === 'number' ? `automatique : ${current.elevAuto} m (${ftOf(current.elevAuto)} ft)` : 'automatique : inconnue (pas encore de prévision)';
  const m = typeof current.elevManual === 'number' ? ` · retenue : ${current.elevManual} m (${ftOf(current.elevManual)} ft)` : '';
  $('elevAuto').textContent = a + m;
  if (document.activeElement !== $('z_elev')) $('z_elev').value = typeof current.elevManual === 'number' ? current.elevManual : '';
}
$('z_elev').addEventListener('change', e => { const raw = e.target.value.trim(), v = parseFloat(raw.replace(',', '.')); current.elevManual = raw === '' || isNaN(v) ? null : Math.round(v); persist(); syncElev(); });
Wind.ensure(false); // pour l'altitude du terrain (et le panneau des vents)

$('qWinds').addEventListener('click', () => { if (Wind.isOpen()) { Wind.close(); WindPick.sync(); } else { WindPick.reset(); Wind.open(); } });
/* Tableau des vents : point choisi sur la carte (windpick.js, 21 nov. 2026) ; par défaut, la zone */
WindPick.init({ map, isOpen: () => Wind.isOpen(), open: () => Wind.open(), close: () => Wind.close(), onPick: p => Wind.setPoint(p), restoreBanner: () => placeBanner() });
function syncQuick() {
  $('qWinds').classList.toggle('on', !!Wind && Wind.isOpen());
  const p = current.params, sh = current.show;
  const h = k => hasGates() ? cardFull(headingOf(k)) : (k === 'A' ? 'P1' : 'P2');
  const t = k => `${h(k)} · ${current['turn' + k] === 'G' ? 'G' : 'D'}`; /* v3.33.1 (Henri) : « Ouest · G » */
  $('qTurnA').textContent = t('A'); $('qTurnB').textContent = t('B');
  $('qShowB').classList.toggle('hidden', !!current.single); $('qTurnB').classList.toggle('hidden', !!current.single);
  $('qShowA').classList.toggle('on', current.single ? sh !== 'none' : (sh === 'AB' || sh === 'A')); $('qShowB').classList.toggle('on', sh === 'AB' || sh === 'B');
  $('qShowA').textContent = '👁 ' + h('A'); $('qShowB').textContent = '👁 ' + h('B');
  $('qRec').classList.toggle('on', showRec());
}
function quick(fn, msg) { fn(); syncQuick(); persist(); redraw(); if (msg) toast(msg()); }
$('qTurnA').addEventListener('click', () => quick(() => { current.turnA = current.turnA === 'G' ? 'D' : 'G'; }, () => `${cfgNameKey('A')} : virage à ${current.turnA === 'G' ? 'gauche' : 'droite'}`));
$('qTurnB').addEventListener('click', () => quick(() => { current.turnB = current.turnB === 'G' ? 'D' : 'G'; }, () => `${cfgNameKey('B')} : virage à ${current.turnB === 'G' ? 'gauche' : 'droite'}`));
function toggleShow(k) {
  if (current.single) { // porte unique : l'œil masque tout sauf la porte (axe, étape de base, points, cercles)
    quick(() => { current.show = current.show === 'none' ? 'AB' : 'none'; }, () => current.show === 'none' ? 'Configuration masquée' : 'Configuration affichée');
    return;
  }
  const sh = current.show || 'AB';
  const vis = { A: sh === 'AB' || sh === 'A', B: sh === 'AB' || sh === 'B' };
  vis[k] = !vis[k];
  // les deux yeux fermés : on ne garde que les portes (couloir, étapes de base, points et cercles masqués)
  quick(() => { current.show = vis.A && vis.B ? 'AB' : vis.A ? 'A' : vis.B ? 'B' : 'none'; });
}
$('qShowA').addEventListener('click', () => toggleShow('A'));
$('qShowB').addEventListener('click', () => toggleShow('B'));
$('qRec').addEventListener('click', () => quick(() => { current.params.rec = !showRec(); }, () => showRec() ? 'Point de snap affiché' : 'Point de snap masqué'));
// Couloir : la 1re porte reste fixe, on place la 2e au cap et à la distance voulus
function setCorridor(headingDeg, lengthM) {
  if (!hasGates()) return toast('Place d\'abord les deux portes');
  const h = ((headingDeg % 360) + 360) % 360 * Math.PI / 180, d = Math.max(1, lengthM);
  current.gateB = current.single ? singleTip(current.gateA, h * 180 / Math.PI) : Geo.fromLocal(current.gateA, { x: d * Math.sin(h), y: d * Math.cos(h) });
  persist(); redraw();
}
document.querySelectorAll('[data-rot]').forEach(b => b.addEventListener('click', () => {
  if (hasGates()) setCorridor(Math.round(axisHeading() - declHere()) + +b.dataset.rot + declHere(), corridorLength()); /* 28/12/2026 : arrondi sur le cap affiché (magnétique), sinon « +1 » ne changeait rien une fois sur deux */
}));
document.querySelectorAll('[data-len]').forEach(b => b.addEventListener('click', () => {
  if (hasGates()) setCorridor(axisHeading(), Math.round(corridorLength()) + +b.dataset.len);
}));
const numIn = el => parseFloat(String(el.value).replace(',', '.'));
$('c_heading').addEventListener('change', e => { const v = numIn(e.target); if (!isNaN(v) && hasGates()) setCorridor(v + declHere(), corridorLength()); }); // saisie en magnétique
$('c_len').addEventListener('change', e => { const v = numIn(e.target); if (!isNaN(v) && v > 0 && hasGates()) setCorridor(axisHeading(), v); });
['c_heading', 'c_len'].forEach(id => $(id).addEventListener('keydown', e => { if (e.key === 'Enter') e.target.blur(); }));


function syncPlaceBtn() {
  const two = !current.single;
  $('btnPlaceA').classList.toggle('on', placing === 'A' || (two && hasGates() && !placing));
  $('btnPlaceB').classList.toggle('on', placing === 'B' || (two && hasGates() && !placing));
  $('btnPlaceS').classList.toggle('on', placing === 'S' || placing === 'SD' || (!two && hasGates() && !placing));
  const lab = k => two && hasGates() ? `📍 Porte ${k === 'A' ? 1 : 2} (${cardFull(headingOf(k))})` : `📍 Porte ${k === 'A' ? 1 : 2}`;
  $('btnPlaceA').textContent = lab('A'); $('btnPlaceB').textContent = lab('B');
  $('btnPlaceS').textContent = !two && hasGates() ? `📍 Porte unique (${cardFull(axisHeading())})` : '📍 Porte unique';
  $('placeHint').textContent = two
    ? 'Touche un bouton puis la carte pour (re)placer cette porte. Appui long sur une porte pour déplacer cette porte seule ; appui long sur le trait blanc entre les portes pour déplacer tout le couloir (cap et longueur conservés).'
    : 'Porte unique : un seul axe de poser. Appui long sur la porte pour la déplacer, sur la flèche pour tourner le cap. « Porte 1 » ou « Porte 2 » repasse en couloir à deux portes.';
}
/* v3.35.0 (26 nov. 2026, Henri) : mise en place guidée d'une nouvelle zone dans le bandeau jaune : choix « Couloir à 2 portes » ou « Porte unique »,
   puis pose (porte 1 → porte 2, ou porte unique → direction du poser), puis zoom optimisé. placing 'C' = choix en attente (toucher la carte ne fait rien). */
function bannerBtns(btns) {
  const b = $('banner'); if (b.classList.contains('hidden')) return;
  const row = document.createElement('div'); row.className = 'bbtns';
  btns.forEach(x => { const k = document.createElement('button'); k.textContent = x.t; if (x.ok) k.className = 'ok'; k.onclick = e => { e.stopPropagation(); x.fn(); }; row.append(k); });
  b.insertBefore(row, b.querySelector('.bcancel'));
}
/* v3.35.1 (26 nov. 2026, Henri) : quand on crée un couloir à deux portes, afficher par défaut le circuit qui pose face au vent de la barbule
   (vent au sol de la prévision, Wind.surface) et masquer l'autre. Seulement à la pose du couloir, jamais ensuite. Prévision pas encore là :
   on l'attend (Wind.ensure). Vent nul ou pas de prévision : les deux restent affichés. */
function showIntoWind() {
  if (current.single || !hasGates()) return;
  const zid = current.id, go = () => {
    if (current.id !== zid || current.single || !hasGates() || current.show !== 'AB') return; // zone changée ou affichage déjà choisi entre-temps
    const w = Wind && Wind.surface ? Wind.surface() : null; if (!w || !(w.spd > 0.2)) return;
    const d = h => Math.abs(((h - w.dir) % 360 + 540) % 360 - 180), k = d(headingOf('A')) <= d(headingOf('B')) ? 'A' : 'B', o = k === 'A' ? 'B' : 'A';
    current.show = k; Undo.auto(persist); redraw(); toast(`Circuit ${cardFull(headingOf(k))} affiché (pose face au vent) ; ${cardFull(headingOf(o))} masqué (Affichage pour le voir).`);
  };
  if (Wind && Wind.surface && Wind.surface()) go(); else if (Wind && Wind.ensure) Promise.resolve(Wind.ensure(false)).then(go, () => {});
}
function placeBanner() { measPause(); if (typeof Undo !== 'undefined') Undo.later(); /* ouvrir, avancer ou fermer une pose est une action (undoMode) */
  if (placing === 'C') { setBanner('Couloir à deux portes ou porte unique ?', true); bannerBtns([{ t: 'Couloir à 2 portes', fn: () => { placing = 'A'; syncPlaceBtn(); placeBanner(); } }, { t: 'Porte unique', fn: () => { placing = 'S'; syncPlaceBtn(); placeBanner(); } }]); return; }
  setBanner(!placing ? null : placing === 'S' ? 'Touche la carte pour placer la porte unique.' : placing === 'SD' ? 'Touche la carte dans la direction du poser (n\'importe quelle distance).' : `Touche la carte pour placer la porte ${placing === 'A' ? 1 : 2}.`, true);
}
['A', 'B', 'S'].forEach(k => $('btnPlace' + k).addEventListener('click', () => {
  if (placing === k) { placing = null; placeBanner(); syncPlaceBtn(); return; } // 2e appui : annule
  if (k !== 'S' && current.single) { // retour au couloir à deux portes : la flèche de cap disparaît
    current.single = false; current.gateB = null; current.show = 'AB'; resetGateMarkers(); persist(); redraw();
  }
  measSusp = null; placing = k; syncPlaceBtn(); placeBanner(); closeSheet();
}));
// ---------- Mesure : cap et distance entre deux points touchés (dans l'ordre) ----------
const measLayer = L.layerGroup().addTo(map);
var meas = { active: false, a: null, b: null, ma: null, mb: null, line: null, halo: null, lbl: null };
function capDeg(a, b) { // cap initial (orthodromie) de a vers b, en degrés
  const r = Math.PI / 180, f1 = a.lat * r, f2 = b.lat * r, dl = (b.lng - a.lng) * r;
  const y = Math.sin(dl) * Math.cos(f2), x = Math.cos(f1) * Math.sin(f2) - Math.sin(f1) * Math.cos(f2) * Math.cos(dl);
  return (Math.atan2(y, x) / r + 360) % 360;
}
function fmtDist(m) { return m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(2).replace('.', ',')} km`; }
function measBox(t) { const b = $('measureBox'); if (!t) b.classList.add('hidden'); else { b.innerHTML = t; b.classList.remove('hidden'); } }
var measSusp = null; /* placement mis de côté pendant la mesure 📏 */
/* v3.41.9 (Henri, 27/12/2026) : poser un point n'efface plus la mesure. Elle se met en pause pendant la pose (ou le calage d'une photo) : ses points restent
   affichés, la carte et les autres points répondent à la pose, sa consigne inachevée est cachée ; elle reprend ensuite. Seuls 📏 et un changement de zone l'effacent. */
var measHold = false;
function measPause(hold) {
  if (hold !== undefined) measHold = hold;
  if (!meas || !meas.active) return;
  const on = !placing && !measHold;
  map.getContainer().classList.toggle('measuring', on);
  if (measHold) measBox(null); else if (meas.b) updateMeasure(); else measBox(on ? `Mesure : touche le <b>${meas.a ? '2e' : '1er'} point</b>` : null);
}
function stopMeasure() {
  Object.assign(meas, { active: false, a: null, b: null, ma: null, mb: null, line: null, halo: null, lbl: null });
  map.getContainer().classList.remove('measuring');
  measLayer.clearLayers(); measBox(null); $('qMeasure').classList.remove('on'); if (typeof Undo !== 'undefined') Undo.later();
  if (measSusp) { placing = measSusp; measSusp = null; placeBanner(); syncPlaceBtn(); redraw(); toast('Retour au placement en cours'); }
}
/* ↶ ↷ remettent la mesure telle qu'elle était (undoMode) */
function measRestore(ms) {
  Object.assign(meas, { active: !!ms, a: null, b: null, ma: null, mb: null, line: null, halo: null, lbl: null }); measLayer.clearLayers(); measBox(null);
  $('qMeasure').classList.toggle('on', !!ms); map.getContainer().classList.toggle('measuring', !!ms); if (!ms) return;
  if (ms.a) { meas.a = ms.a; meas.ma = measMarker('a'); } if (ms.b) { meas.b = ms.b; meas.mb = measMarker('b'); updateMeasure(); }
}
$('qMeasure').addEventListener('click', () => {
  if (meas.active) { stopMeasure(); return; }
  if (placing) { measSusp = placing; placing = null; placeBanner(); syncPlaceBtn(); redraw(); } /* 22 nov. 2026 (Henri) : mesure possible pendant un placement, il reprend en quittant la mesure */
  meas.active = true; $('qMeasure').classList.add('on'); map.getContainer().classList.add('measuring');
  measBox('Mesure : touche le <b>1er point</b>'); Undo.later();
});
// Points de mesure déplaçables (comme les portes) : la mesure se met à jour pendant le glissement
const measIcon = L.divIcon({ className: 'measpt', iconSize: [34, 34], iconAnchor: [17, 17], html: '<span></span>' });
function measMarker(key) {
  const m = L.marker(LL(meas[key]), { draggable: false, icon: measIcon, zIndexOffset: 900 }).addTo(measLayer);
  m.on('click', ev => { if (!placing && !bannerHeld()) return; L.DomEvent.stopPropagation(ev); map.fire('click', { latlng: L.latLng(meas[key].lat, meas[key].lng) }); }); /* pose en cours : toucher un point de la mesure pose dessus */
  longPressDrag(m, ll => { meas[key] = ll; updateMeasure(); }, () => { const q = snapMeasure(meas[key]); if (q !== meas[key]) { meas[key] = q; m.setLatLng([q.lat, q.lng]); updateMeasure(); } Undo.later(); });
  return m;
}
function updateMeasure() {
  if (!meas.a || !meas.b) return;
  const a = meas.a, b = meas.b, d = map.distance(LL(a), LL(b)), c = capDeg(a, b), mid = [(a.lat + b.lat) / 2, (a.lng + b.lng) / 2];
  const txt = `${hdg(c)} · ${fmtDist(d)}`;
  if (!meas.line) {
    meas.halo = L.polyline([LL(a), LL(b)], { color: '#000', weight: 3.5, opacity: .5, interactive: false }).addTo(measLayer);
    meas.line = L.polyline([LL(a), LL(b)], { color: '#00e5ff', weight: 2, dashArray: '8 6', interactive: false }).addTo(measLayer);
    meas.lbl = L.marker(mid, { interactive: false, icon: L.divIcon({ className: 'measlbl', iconSize: [0, 0], html: `<span>${txt}</span>` }) }).addTo(measLayer);
  } else {
    meas.halo.setLatLngs([LL(a), LL(b)]); meas.line.setLatLngs([LL(a), LL(b)]); meas.lbl.setLatLng(mid);
    const el = meas.lbl.getElement && meas.lbl.getElement(); if (el) el.querySelector('span').textContent = txt;
  }
  measBox(`<b>Cap ${hdg(c)} · ${fmtDist(d)}</b><br><small>Appui long sur un point puis glisse pour ajuster · 📏 = effacer</small>`);
}
// Pendant la mesure (21 nov. 2026, demande d'Henri) : les autres points ne réagissent plus au doigt (classe « measuring »
// sur la carte, voir style.css), et un point de mesure posé à moins de 22 px d'un point existant se cale exactement dessus.
function snapMeasure(p) {
  const P = map.latLngToContainerPoint([p.lat, p.lng]); let best = p, bd = 22;
  map.eachLayer(l => {
    if (measLayer.hasLayer(l) || !l.getLatLng || (L.Circle && l instanceof L.Circle)) return;
    if (l instanceof L.Marker) { const sz = l.options.icon && l.options.icon.options && l.options.icon.options.iconSize; if (!sz || !(+sz[0] > 0)) return; } // étiquettes : pas de cible
    else if (!(l instanceof L.CircleMarker)) return;
    const ll = l.getLatLng(), d = P.distanceTo(map.latLngToContainerPoint(ll));
    if (d < bd) { bd = d; best = { lat: ll.lat, lng: ll.lng }; }
  });
  return best;
}
function measureClick(p) {
  p = snapMeasure(p); Undo.later();
  if (!meas.a) { meas.a = p; meas.ma = measMarker('a'); measBox('Mesure : touche le <b>2e point</b>'); return; }
  if (!meas.b) { meas.b = p; meas.mb = measMarker('b'); updateMeasure(); }
  // une fois les deux points posés, on les déplace au doigt ; un appui sur la carte ne fait rien
}
map.on('click', e => {
  if (Date.now() < suppressClickUntil) return; // fin d'un déplacement de point : pas un appui
  if ((typeof Photo !== 'undefined') && Photo.onMapClick(e)) return; // calage d'une photo aérienne en cours
  if ((typeof WindPick !== 'undefined') && WindPick.onMapClick(e)) return; // point choisi pour le tableau des vents
  if ((typeof Calib !== 'undefined') && Calib.onMapClick(e)) return; /* v3.31.0 : étalonnage de la manœuvre */
  try { if (calSel && !placing && calCloud) { calSel = null; renderHist(); drawCalCloud(); return; } } catch (er) {} /* v3.34.0 : toucher le fond de carte = désélectionner le saut */
  if (!placing && meas.active) { measureClick({ lat: e.latlng.lat, lng: e.latlng.lng }); return; }
  if (!placing) return;
  if (!current.id) { if (!namingZone) { namingZone = true; askZoneName().then(ok => { namingZone = false; if (ok) map.fire('click', e); }); } return; } // nom d'abord, puis le point
  if (placing === 'C') return; // choix couloir / porte unique pas encore fait (bandeau)
  const p = { lat: e.latlng.lat, lng: e.latlng.lng };
  if (placing === 'S') { // porte unique : on pose la porte puis on demande le cap
    current.single = true; current.show = 'AB'; current.gateA = p; current.gateB = null;
    placing = 'SD'; placeBanner(); resetGateMarkers(); syncPlaceBtn(); persist(); redraw();
    return;
  }
  if (placing === 'SD') { // 2e appui : la direction porte → point touché donne l'axe de poser (distance indifférente)
    const v = Geo.toLocal(current.gateA, p);
    if (Math.hypot(v.x, v.y) < 1) return;
    current.gateB = singleTip(current.gateA, Geo.bearingOf(v));
    placing = null; placeBanner(); resetGateMarkers(); syncPlaceBtn(); persist(); redraw(); fitFigure();
    toast(`Axe de poser ${hdg(axisHeading())} (${cardFull(axisHeading())}). Appui long sur la flèche pour l'ajuster.`);
    return;
  }
  const chain = !(current.gateA && current.gateB); // couloir en cours de pose (et non une porte reposée)
  current['gate' + placing] = p;
  const other = placing === 'A' ? 'B' : 'A';
  placing = current['gate' + other] ? null : other; // l'autre porte manque encore : on enchaîne
  placeBanner();
  if (!placing) toast('Couloir placé. Appui long : sur une porte pour la déplacer, sur le trait blanc pour déplacer le couloir.');
  if (!placing && chain && hasGates()) showIntoWind(); /* v3.35.1 : à la création, seul le circuit face au vent est affiché */
  syncPlaceBtn(); persist(); redraw(); if (!placing && chain && hasGates()) fitFigure(); /* v3.35.0 : couloir posé → zoom optimisé */
});
map.on('zoomend', redraw);
(function delayTouchRotate() {
  const TG = map.touchGestures; if (!TG || !TG._onTouchStart) return;
  const ROT_HOLD_MS = 300, ROT_TOL = 12; // doigts quasi immobiles pendant 0,3 s → la rotation s'active
  const cp = t => map.mouseEventToContainerPoint(t);
  const origStart = TG._onTouchStart, origMove = TG._onTouchMove;
  TG._onTouchStart = function (e) {
    origStart.call(this, e);
    this._rotPending = null;
    if (this._rotating) { // le plug-in voulait tourner tout de suite : on met en attente
      this._rotating = false;
      this._rotPending = { t: Date.now(), p1: cp(e.touches[0]), p2: cp(e.touches[1]) };
    }
  };
  TG._onTouchMove = function (e) {
    const rp = this._rotPending;
    if (rp && e.touches && e.touches.length === 2) {
      const p1 = cp(e.touches[0]), p2 = cp(e.touches[1]);
      const d = Math.max(p1.distanceTo(rp.p1), p2.distanceTo(rp.p2));
      if (d > ROT_TOL) {
        if (Date.now() - rp.t >= ROT_HOLD_MS) { // doigts restés immobiles assez longtemps : on tourne
          const v = rp.p1.subtract(rp.p2);
          this._startTheta = Math.atan(v.x / v.y);
          this._startBearing = map.getBearing() + (v.y < 0 ? 180 : 0);
          this._rotating = true;
        }
        this._rotPending = null; // sinon : déplacement / zoom à deux doigts, sans rotation
      }
    }
    return origMove.call(this, e);
  };
  TG.disable(); TG.enable(); // ré-abonne les écouteurs aux versions modifiées
})();
// Rotation du téléphone : Leaflet doit relire la taille de l'écran
setTimeout(() => { if (!current.id && (current.gateA)) askZoneName('Ta zone en cours n\'est pas enregistrée. Donne-lui un nom pour la garder (elle s\'enregistre ensuite toute seule) :'); }, 1500);

// Rotation portrait ↔ paysage : recadrage automatique, une fois la rotation finie (iOS envoie plusieurs « resize »
// pendant l'animation : un recadrage trop tôt utilisait une taille d'écran intermédiaire → figure minuscule en paysage)
let lastLand = innerWidth > innerHeight, fitT = 0, fitPending = false;
function onResize() {
  clearTimeout(fitT);
  const land = innerWidth > innerHeight; if (land !== lastLand) { lastLand = land; fitPending = true; }
  fitT = setTimeout(() => {
    map.invalidateSize({ animate: false });
    if (fitPending) { fitPending = false; if (figurePoints().length >= 2) { fitFigure(); setTimeout(() => { map.invalidateSize({ animate: false }); fitFigure(); }, 700); } }
  }, 500);
}
['resize', 'orientationchange'].forEach(ev => window.addEventListener(ev, onResize));
if (window.visualViewport) window.visualViewport.addEventListener('resize', onResize);

let sheetSize = 'full';
function setSheetSize(sz) { sheetSize = sz; $('sheet').style.height = ''; $('sheet').classList.toggle('mini', sz === 'mini'); $('sheet').classList.toggle('full', sz === 'full'); try { if (calSel) setTimeout(calScroll, 260); } catch (e) {} }
(function sheetGrab() {
  const g = $('grab'); let y0 = null, moved = false;
  const start = y => { y0 = y; moved = false; };
  const end = y => {
    if (y0 === null) return; const dy = y - y0; y0 = null;
    if (Math.abs(dy) < 12) { setSheetSize(sheetSize === 'full' ? 'mini' : 'full'); return; } // simple toucher : bascule
    if (dy < 0) setSheetSize('full');                                        // vers le haut : grand
    else if (sheetSize === 'full') setSheetSize('mini');                     // vers le bas : réduit…
    else closeSheet();                                                       // …puis fermé
  };
  g.addEventListener('touchstart', e => start(e.touches[0].clientY), { passive: true });
  g.addEventListener('touchend', e => end(e.changedTouches[0].clientY));
  g.addEventListener('mousedown', e => start(e.clientY));
  window.addEventListener('mouseup', e => end(e.clientY));
})();
let lastTab = 'reglages';
function openSheet(tab) {
  lastTab = tab;
  $('sheet').classList.remove('hidden'); setSheetSize(sheetSize);
  document.querySelectorAll('.tabs [data-tab]').forEach(b => b.classList.toggle('on', b.dataset.tab === tab));
  ['reglages', 'pilote'].forEach(t => $('tab-' + t).classList.toggle('hidden', t !== tab));
  if (tab === 'reglages') renderZones();
  try { drawCalCloud(); } catch (e) {} /* v3.32.0 : nuage d'étalonnage, onglet Manœuvre (try : calHist pas encore déclaré au démarrage) */
}
function closeSheet() { $('sheet').classList.add('hidden'); try { drawCalCloud(); } catch (e) {} }
// Les deux boutons en haut à gauche ouvrent leur onglet ; second appui sur le même = fermer
function toggleTab(t) { if (!$('sheet').classList.contains('hidden') && lastTab === t) closeSheet(); else openSheet(t); }
$('btnManeuver').addEventListener('click', () => toggleTab('pilote'));
$('btnZones').addEventListener('click', () => toggleTab('reglages'));
$('btnClose').addEventListener('click', closeSheet);
document.querySelectorAll('.tabs [data-tab]').forEach(b => b.addEventListener('click', () => openSheet(b.dataset.tab)));

function ask(text, def) {
  return new Promise(res => {
    $('dlgText').textContent = text; $('dlgInput').value = def || ''; $('dialog').classList.remove('hidden');
    $('dlgInput').classList.toggle('hidden', def === undefined);
    const done = v => { $('dialog').classList.add('hidden'); $('dlgOk').onclick = $('dlgCancel').onclick = null; res(v); };
    $('dlgOk').onclick = () => done(def === undefined ? true : $('dlgInput').value.trim());
    $('dlgCancel').onclick = () => done(null);
    if (def !== undefined) setTimeout(() => $('dlgInput').focus(), 50);
  });
}

// ---------- Zones ----------
function renderZones() {
  const ul = $('zoneList'); ul.innerHTML = '';
  if (!zones.length) ul.innerHTML = '<li class="mut">Aucune zone enregistrée.</li>';
  zones.forEach(z => {
    const li = document.createElement('li');
    li.className = z.id === current.id ? 'cur' : ''; li.dataset.id = z.id;
    li.innerHTML = `<span class="zhandle" title="Glisser pour réordonner">≡</span><span class="zn">${esc(z.name)}</span>`;
    // Appui sur le nom = ouvrir la zone (carte centrée et cadrée comme ⤢)
    li.querySelector('.zn').onclick = () => loadZone(z.id);
    const off = document.createElement('span'); off.className = 'zoff';
    if (dlProgress[z.id]) off.innerHTML = `<small>⬇︎ ${dlProgress[z.id]}</small>`;
    else if (z.offline) {
      off.innerHTML = `<small>hors-ligne</small>`;
      const rm = document.createElement('button'); rm.className = 'zoffdel'; rm.textContent = '🗑'; rm.title = 'Supprimer les photos hors-ligne';
      rm.onclick = e => { e.stopPropagation(); removeOffline(z.id); };
      off.append(rm);
    } else if (z.gateA && z.gateB) {
      const dl = document.createElement('button'); dl.className = 'zoffdel'; dl.textContent = '⬇︎ hors-ligne'; dl.title = 'Télécharger les photos pour le hors-ligne';
      dl.onclick = e => { e.stopPropagation(); downloadOffline(z.id); };
      off.append(dl);
    }
    li.querySelector('.zn').append(off);
    const ren = document.createElement('button'); ren.textContent = '✎'; ren.onclick = async () => {
      const n = await ask('Nouveau nom :', z.name); if (!n) return;
      if (current.id !== z.id) { const old = z.name, put = v => { const q = zones.find(x => x.id === z.id); if (!q) return; q.name = v; store.set('psv.zones', zones); renderZones(); }; put(n); Undo.step(() => put(old), () => put(n)); return; } /* zone non ouverte : ↶ la renomme aussi */
      z.name = n; if (current.id === z.id) current.name = n; store.set('psv.zones', zones); persist(); fillInputs(); renderZones();
    };
    const del = document.createElement('button'); del.textContent = '🗑'; del.onclick = async () => {
      if (!(await ask(`Supprimer « ${z.name} » ?`))) return;
      zones = zones.filter(x => x.id !== z.id); store.set('psv.zones', zones); Fonds.dropZone(z); /* photos géoréférencées et fonds importés de la zone */
      if (current.id === z.id) { // la zone affichée disparaît : carte vide, au même endroit
        leaveModes(); measSusp = null; stopMeasure(); current = newZone(map.getCenter()); applyProfile(current); current.zoom = map.getZoom();
        resetGateMarkers(); placing = null; persist(); fillInputs(); redraw();
      }
      renderZones();
    };
    li.append(ren, del); ul.append(li);
    zoneReorder(li, li.querySelector('.zhandle'));
  });
}
// Réordonner les zones : on tient la poignée ≡ et on glisse la ligne vers le haut ou le bas
function zoneReorder(li, handle) {
  let y0 = 0, dy = 0, active = false;
  handle.addEventListener('pointerdown', e => {
    e.preventDefault(); active = true; y0 = e.clientY; dy = 0;
    try { handle.setPointerCapture(e.pointerId); } catch (er) {}
    li.classList.add('zdrag');
  });
  handle.addEventListener('pointermove', e => {
    if (!active) return;
    dy = e.clientY - y0; li.style.transform = `translateY(${dy}px)`;
    const ul = li.parentNode, rows = [...ul.children].filter(x => x !== li && x.dataset.id);
    const yMid = li.getBoundingClientRect().top + li.offsetHeight / 2;
    const before = rows.find(r => { const b = r.getBoundingClientRect(); return yMid < b.top + b.height / 2; });
    const nextSib = before || null;
    if (li.nextSibling !== nextSib) { // la ligne change de place : on recale le point de départ pour qu'elle reste sous le doigt
      const top0 = li.getBoundingClientRect().top - dy;
      ul.insertBefore(li, nextSib);
      li.style.transform = ''; const top1 = li.getBoundingClientRect().top;
      y0 += top1 - top0; dy = e.clientY - y0; li.style.transform = `translateY(${dy}px)`;
    }
  });
  const end = () => {
    if (!active) return; active = false;
    li.classList.remove('zdrag'); li.style.transform = '';
    const order = [...li.parentNode.children].map(x => x.dataset.id).filter(Boolean);
    zones.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
    store.set('psv.zones', zones);
  };
  handle.addEventListener('pointerup', end); handle.addEventListener('pointercancel', end);
}
/* 28/12/2026 : changer de zone ferme l'étalonnage et le choix du point des vents, faits pour la zone d'avant */
function leaveModes() { if (typeof Calib !== 'undefined' && Calib.isActive()) Calib.cancel(); if (typeof WindPick !== 'undefined') WindPick.reset(); }
function loadZone(id) {
  const z = zones.find(x => x.id === id); if (!z) return;
  leaveModes(); placeOff = false;
  current = upgrade(clone(z)); applyProfile(current);
  resetGateMarkers(); placing = null; setBanner(null); measSusp = null; stopMeasure(); /* v3.41.9 : la mesure restait à l'ancien endroit, comme la pose mise de côté */
  map.setBearing(current.bearing || 0);
  map.setView([current.center.lat, current.center.lng], Math.max(current.zoom || 17, 15));
  closeSheet(); fillInputs(); redraw(); if (hasGates()) fitFigure(); persist();
  if (Wind && Wind.isOpen()) { Wind.render(); Wind.ensure(false); }
}
// Zone jamais nommée (appli ouverte puis point posé directement) : on demande son nom AVANT le premier point,
// et elle s'enregistre ensuite toute seule (20 nov. 2026 — un saut avait été préparé dans une « Nouvelle zone (non enregistrée) »)
let namingZone = false;
async function askZoneName(msg) {
  if (current.id) return true;
  const n = await ask(msg || 'Nom de la zone (ex. Bouloc) ? Elle s\'enregistre ensuite toute seule.', current.name && current.name !== 'Nouvelle zone' ? current.name : '');
  if (!n || !String(n).trim()) return false;
  current.name = String(n).trim(); current.id = 'z' + Date.now(); current.updated = Date.now(); Undo.rekey();
  zones.push(clone(current)); store.set('psv.zones', zones); persist(); fillInputs(); renderZones();
  toast(`Zone « ${current.name} » enregistrée`); return true;
}
// Nouvelle zone : on choisit d'abord où aller (ma position ou recherche), puis on place les portes
async function startNewZone(center, zoom) {
  $('nzDlg').classList.add('hidden');
  const n = await ask('Nom de la nouvelle zone (ex. Bouloc) :', ''); if (!n) return;
  leaveModes(); placeOff = false; current = newZone(center); applyProfile(current); current.zoom = zoom || 17;
  current.name = n; current.id = 'z' + Date.now(); current.updated = Date.now();
  zones.push(clone(current)); store.set('psv.zones', zones);
  resetGateMarkers(); measSusp = null; stopMeasure();
  map.setView([center.lat, center.lng], current.zoom);
  placing = 'C'; fillInputs(); persist(); redraw(); closeSheet(); /* v3.35.0 : choix couloir / porte unique dans le bandeau */
  toast(`« ${n} » créée`);
}
$('btnNewZone').addEventListener('click', () => { $('searchResults').innerHTML = ''; $('nzDlg').classList.remove('hidden'); });
$('nzCancel').addEventListener('click', () => $('nzDlg').classList.add('hidden'));
$('nzMap').addEventListener('click', () => { const c = map.getCenter(); startNewZone({ lat: c.lat, lng: c.lng }, map.getZoom()); });
$('nzHere').addEventListener('click', () => {
  if (!navigator.geolocation) return toast('Géolocalisation indisponible');
  $('nzHere').textContent = '📍 Recherche de ta position…';
  navigator.geolocation.getCurrentPosition(pos => {
    $('nzHere').textContent = '📍 Ma position'; if ($('nzDlg').classList.contains('hidden')) return; /* 28/12/2026 : fenêtre fermée entre-temps */
    startNewZone({ lat: pos.coords.latitude, lng: pos.coords.longitude }, 17);
  }, () => { $('nzHere').textContent = '📍 Ma position'; toast('Position refusée ou indisponible'); }, { enableHighAccuracy: true, timeout: 15000, maximumAge: 30000 });
});

// ---------- Recherche ----------
/* 28/12/2026, même fonction dans les quatre applis carte : degrés décimaux, minutes décimales, secondes (", '' ou sans signe), MGRS si la
   bibliothèque est là. Une partie du texte pas comprise → null, jamais une position devinée (avant : secondes ignorées, 950 m d'écart). */
function parseCoords(s0) {
  let s = String(s0 || '').trim(); if (!s) return null;
  const ok = (lat, lng) => (isFinite(lat) && isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180) ? { lat, lng } : null;
  const d = s.replace(/[,;]/g, ' ').trim().split(/\s+/);
  if (d.length === 2 && d.every(x => /^-?\d+(\.\d+)?$/.test(x))) return ok(+d[0], +d[1]);
  const fr = /^(-?\d+),(\d+)(?:\s*;\s*|\s+)(-?\d+),(\d+)$/.exec(s); if (fr) return ok(+(fr[1] + '.' + fr[2]), +(fr[3] + '.' + fr[4])); /* virgules décimales : 44,3078 1,0811 */
  const mg = s.replace(/\s+/g, '').toUpperCase();
  if (typeof mgrs !== 'undefined' && /^\d{1,2}[C-HJ-NP-X][A-HJ-NP-Z]{2}(\d\d){1,5}$/.test(mg)) { try { const q = mgrs.toPoint(mg); return ok(q[1], q[0]); } catch (e) { return null; } }
  s = s.replace(/(\d),(\d)/g, '$1.$2').toUpperCase().replace(/W/g, 'O').replace(/''|’’|′′/g, '"');
  const read = (num, val) => { const pre = /^[NSEO]/.test(s), re = new RegExp(pre ? '([NSEO])\\s*' + num : num + '\\s*([NSEO])', 'g'), parts = []; let bad = false;
    const rest = s.replace(re, (...a) => { const g = a.slice(1, -2), h = pre ? g.shift() : g.pop(), v = val(g); if (v == null) bad = true; parts.push({ h, v }); return ' '; });
    if (bad || parts.length !== 2 || /[^\s,;/-]/.test(rest)) return null;
    const la = parts.find(q => /[NS]/.test(q.h)), lo = parts.find(q => /[EO]/.test(q.h));
    return la && lo ? ok(la.v * (la.h === 'S' ? -1 : 1), lo.v * (lo.h === 'O' ? -1 : 1)) : null; };
  return read('(\\d{1,3}(?:\\.\\d+)?)\\s*°?', g => +g[0])
    || read("(\\d{1,3})\\s*[°\\s]\\s*(\\d{1,2}(?:\\.\\d+)?)\\s*['’′]?\\s*(?:(\\d{1,2}(?:\\.\\d+)?)\\s*[\"”″]?)?", g => (+g[1] < 60 && +(g[2] || 0) < 60 ? +g[0] + g[1] / 60 + (g[2] || 0) / 3600 : null));
}
async function doSearch() {
  const q = $('searchInput').value.trim(); if (!q) return;
  const ul = $('searchResults'); ul.innerHTML = '';
  const c = parseCoords(q);
  if (c) { startNewZone(c, 17); return; }
  // 1) Clubs FFP enregistrés dans l'appli (sans réseau), proposés en premier
  const clubs = typeof searchClubs === 'function' ? searchClubs(q) : [];
  clubs.forEach(k => {
    const li = document.createElement('li'); const b = document.createElement('button');
    b.className = 'res club'; b.innerHTML = `<b>🪂 ${esc(k.n)}</b><br><small>${esc(k.t || 'Club FFP')} · ${esc(k.v)}</small>`;
    b.onclick = () => startNewZone({ lat: k.lat, lng: k.lng }, 16);
    li.append(b); ul.append(li);
  });
  // 2) Puis la recherche de lieux habituelle
  const wait = document.createElement('li'); wait.className = 'mut'; wait.textContent = 'Recherche…'; ul.append(wait);
  try {
    const r = await fetch('https://nominatim.openstreetmap.org/search?format=json&limit=8&accept-language=fr&q=' + encodeURIComponent(q));
    const js = await r.json(); wait.remove();
    if (!js.length && !clubs.length) ul.innerHTML = '<li class="mut">Rien trouvé.</li>';
    js.forEach(x => {
      const li = document.createElement('li'); const b = document.createElement('button');
      b.className = 'res'; b.textContent = x.display_name;
      b.onclick = () => startNewZone({ lat: +x.lat, lng: +x.lon }, 16);
      li.append(b); ul.append(li);
    });
  } catch (e) { wait.textContent = clubs.length ? 'Autres lieux : pas de réseau.' : 'Recherche impossible (pas de réseau ?). Tu peux taper des coordonnées.'; }
}
$('btnSearch').addEventListener('click', doSearch);
$('searchInput').addEventListener('keydown', e => { if (e.key === 'Enter') doSearch(); });

// ---------- Position ----------
function locate(center) {
  if (!navigator.geolocation) { toast('Géolocalisation indisponible'); return; }
  navigator.geolocation.getCurrentPosition(pos => {
    const ll = [pos.coords.latitude, pos.coords.longitude];
    if (posMarker) posMarker.setLatLng(ll);
    else posMarker = L.circleMarker(ll, { radius: 6, color: '#fff', weight: 1.5, fillColor: '#2f80ff', fillOpacity: 1 }).addTo(map);
    if (center) map.setView(ll, Math.max(map.getZoom(), 17));
  }, () => { if (center) toast('Position refusée ou indisponible'); }, { enableHighAccuracy: true, timeout: 15000, maximumAge: 30000 });
}
$('btnLocate').addEventListener('click', () => locate(true));
// Boussole : nord en haut. Bouton « Axe » : branche d'approche vers le haut (sens de vol vers le setup) ;
// si les deux branches ont des caps différents, chaque appui passe à l'autre.
// leaflet-rotate : setBearing(b) tourne la carte de +b, donc le cap h est en haut avec b = -h.
const normB = x => ((x % 360) + 360) % 360, diffB = (x, y) => Math.abs(((x - y + 540) % 360) - 180);
function setMapBearing(b, msg) { map.setBearing(b); current.bearing = b; syncCompass(); persist(); if (msg) toast(msg); }
$('btnNorth').addEventListener('click', () => setMapBearing(0, 'Nord en haut'));
$('btnAxisUp').addEventListener('click', () => {
  const targets = [];
  configs().forEach(c => {
    const b = normB(-c.geo.legHeading), m = `Étape de base ${cfgName(c)} vers le haut`;
    const same = targets.find(t => diffB(t.b, b) < 3);
    if (same) same.msg += ' · ' + m; else targets.push({ b, msg: m });
  });
  if (!targets.length) return toast('Place d\'abord les portes');
  const i = targets.findIndex(t => diffB(t.b, normB(map.getBearing())) < 2);
  const next = targets[(i + 1) % targets.length]; // pas encore orienté (i = -1) → 1re branche
  setMapBearing(next.b, next.msg);
});
$('btnFit').addEventListener('click', () => { if (hasGates()) fitFigure(); else toast('Place d\'abord les portes'); });

// ---------- Images satellite (cache commun carte / hors-ligne / PDF) ----------
const tileUrl = (z, x, y, src) => tileUrlOf(z, x, y, src); /* fonds.js */
async function getTileBlob(url) {
  // Réponse lisible (CORS) obligatoire pour pouvoir dessiner l'image dans le PDF
  if ('caches' in window) {
    try {
      const c = await caches.open(TILE_CACHE); const hit = await c.match(url);
      if (hit && hit.type !== 'opaque') return await hit.blob();
      const r = await fetch(url, { mode: 'cors' });
      if (r.ok) { c.put(url, r.clone()).catch(() => {}); return await r.blob(); }
    } catch (e) { /* on tente sans cache */ }
  }
  const r = await fetch(url, { mode: 'cors' }); if (!r.ok) throw new Error('tuile'); return r.blob();
}
function tilesAround(center, radiusM, zmin, zmax, src) {
  const list = [];
  for (let z = zmin; z <= zmax; z++) {
    const n = Math.pow(2, z);
    const xt = lng => Math.floor((lng + 180) / 360 * n);
    const yt = lat => { const r = lat * Math.PI / 180; return Math.floor((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * n); };
    const nw = Geo.fromLocal(center, { x: -radiusM, y: radiusM }), se = Geo.fromLocal(center, { x: radiusM, y: -radiusM });
    for (let x = xt(nw.lng); x <= xt(se.lng); x++) for (let y = yt(nw.lat); y <= yt(se.lat); y++) list.push(tileUrl(z, x, y, src));
  }
  return list;
}
// Photos gardées hors-ligne pour une zone : autour du milieu du couloir (700 m en détail, 2,5 km en large)
function offlineTiles(z, src) {
  const center = z.gateA && z.gateB ? { lat: (z.gateA.lat + z.gateB.lat) / 2, lng: (z.gateA.lng + z.gateB.lng) / 2 } : z.center;
  return [...new Set(tilesAround(center, 700, 12, 19, src).concat(tilesAround(center, 2500, 12, 16, src)))];
}
// Retirer le hors-ligne d'une zone : on efface ses photos, sauf celles qui servent à une autre zone gardée hors-ligne
async function removeOffline(id) {
  const z = id === current.id ? current : zones.find(x => x.id === id); if (!z) return;
  if (!(await ask(`Supprimer les photos hors-ligne de « ${z.name} » ? La zone reste enregistrée, la carte ne s'affichera plus qu'avec du réseau.`))) return;
  const keep = new Set();
  zones.filter(x => x.id !== id && x.offline).forEach(x => Object.keys(BASEMAPS).forEach(b => offlineTiles(x, b).forEach(u => keep.add(u))));
  let n = 0;
  if ('caches' in window) {
    const c = await caches.open(TILE_CACHE);
    for (const b of Object.keys(BASEMAPS)) for (const u of offlineTiles(z, b)) if (!keep.has(u) && await c.delete(u)) n++;
  }
  z.offline = null;
  const i = zones.findIndex(x => x.id === id); if (i >= 0) zones[i].offline = null;
  if (current.id === id) current.offline = null;
  store.set('psv.zones', zones); persist(); renderZones();
  toast(`Photos hors-ligne supprimées (${n})`);
}
const dlProgress = {}; // id de zone → « 120/1193 » pendant le téléchargement
async function downloadOffline(id) {
  if (!('caches' in window)) { toast('Hors-ligne non pris en charge ici'); return; }
  if (dlProgress[id]) return;
  const z = id === current.id ? current : zones.find(x => x.id === id); if (!z || !z.gateA || !z.gateB) return;
  const uniq = [...new Set(Fonds.offlineSrc(z).flatMap(b => offlineTiles(z, b)))], total = uniq.length; /* 09/12/2026 : satellite, et en France photos IGN et Plan IGN */
  if (!(await ask(`Télécharger les photos de « ${z.name} » pour le hors-ligne : ${total} images, environ ${Math.round(total * 25 / 1024)} Mo ?`))) return;
  let done = 0, fail = 0; dlProgress[id] = `0/${total}`; renderZones();
  const worker = async () => {
    while (uniq.length) {
      const u = uniq.shift();
      try { await getTileBlob(u); } catch (e) { fail++; }
      done++; if (done % 20 === 0) { dlProgress[id] = `${done}/${total}`; renderZones(); }
    }
  };
  await Promise.all(Array.from({ length: 6 }, worker));
  delete dlProgress[id];
  const date = new Date().toLocaleDateString('fr-FR');
  const i = zones.findIndex(x => x.id === id); if (i >= 0) { zones[i].offline = date; store.set('psv.zones', zones); }
  if (current.id === id) { current.offline = date; persist(); }
  renderZones();
  toast(fail ? `« ${z.name} » : ${fail} images manquées, relance plus tard pour compléter` : `« ${z.name} » disponible hors-ligne`);
  if (fail) { if (i >= 0) zones[i].offline = null; if (current.id === id) current.offline = null; store.set('psv.zones', zones); persist(); renderZones(); }
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
}

// ---------- Export PDF ----------
let jsPdfLoading = null;
function loadJsPdf() {
  if (window.jspdf) return Promise.resolve();
  if (!jsPdfLoading) jsPdfLoading = new Promise((res, rej) => {
    const s = document.createElement('script'); s.src = 'vendor/jspdf.umd.min.js'; s.onload = res; s.onerror = rej; document.head.append(s);
  });
  return jsPdfLoading;
}
function dateStamp() { const d = new Date(); return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`; }
function safeName(s) { return s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'zone'; }

// Cap (°) placé en haut de la page : le sens de vol sur la branche d'approche, vers le setup
// (on « monte » vers le setup puis l'axe de poser). 1re configuration affichée.
function pdfUpBearing() {
  const c = configs()[0];
  return c ? c.geo.legHeading : 0;
}

/* 28/12/2026 : le fond se charge en plusieurs secondes ; si la zone change pendant ce temps, le PDF mélangeait les deux */
function pdfSig() { return JSON.stringify(current, (q, v) => (['center', 'zoom', 'bearing', 'updated', 'vector', 'offline', 'elevAuto'].includes(q) ? undefined : v)); }
async function renderPdfCanvas() {
  const pts = figurePoints();
  const CRS = L.CRS.EPSG3857;
  const Z0 = 19; // pixels « monde » au zoom 19
  const th = pdfUpBearing() * Math.PI / 180, cosT = Math.cos(th), sinT = Math.sin(th);
  const P = pts.map(p => CRS.latLngToPoint(L.latLng(p.lat, p.lng), Z0));
  const c0 = { x: P.reduce((a, p) => a + p.x, 0) / P.length, y: P.reduce((a, p) => a + p.y, 0) / P.length };
  // Rotation monde → page : le cap « th » pointe vers le haut de la page
  const rot = q => { const dx = q.x - c0.x, dy = q.y - c0.y; return { x: dx * cosT + dy * sinT, y: -dx * sinT + dy * cosT }; };
  const unrot = r => ({ x: c0.x + r.x * cosT - r.y * sinT, y: c0.y + r.x * sinT + r.y * cosT });
  const R = P.map(rot);
  const minX = Math.min(...R.map(p => p.x)), maxX = Math.max(...R.map(p => p.x));
  const minY = Math.min(...R.map(p => p.y)), maxY = Math.max(...R.map(p => p.y));
  const fw = maxX - minX, fh = maxY - minY;
  const landscape = true; // toujours en paysage
  const W = 3508, H = 2480; // A4 paysage à 300 dpi
  const fs = 12, uu = W / 1000, lh = fs * 1.5 * uu; // police et interligne du bandeau
  const band = Math.round((Math.max(5, 2.6 + configs().length) + 2.2) * lh); // bandeau d'informations en bas
  const padX = 0.14, padY = 0.08; // marge latérale plus large pour les libellés
  const availW = W * (1 - 2 * padX), availH = (H - band) * (1 - 2 * padY);
  const s = Math.min(availW / Math.max(fw, 1), availH / Math.max(fh, 1)); // px page par px monde z19
  const cxr = (minX + maxX) / 2, cyr = (minY + maxY) / 2, mapCY = (H - band) / 2;
  const toPage = r => ({ x: W / 2 + (r.x - cxr) * s, y: mapCY + (r.y - cyr) * s });
  const toC = ll => toPage(rot(CRS.latLngToPoint(L.latLng(ll.lat, ll.lng), Z0)));
  const pageAngle = deg => deg * Math.PI / 180 - th; // un cap réel → angle sur la page (0 = haut)

  const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const g = cv.getContext('2d');
  g.fillStyle = '#2b2b2b'; g.fillRect(0, 0, W, H);

  // Images satellite : zoom assez fin pour la résolution, au plus 19
  let z = Z0;
  while (z > 1 && s * Math.pow(2, Z0 - z) < 1) z--;
  const f = Math.pow(2, Z0 - z); // 1 px à z = f px à z19
  // Emprise monde des 4 coins de la page (la page est tournée)
  const corners = [[0, 0], [W, 0], [0, H], [W, H]].map(([X, Y]) => unrot({ x: (X - W / 2) / s + cxr, y: (Y - mapCY) / s + cyr }));
  const wx0 = Math.min(...corners.map(p => p.x)) / f, wx1 = Math.max(...corners.map(p => p.x)) / f;
  const wy0 = Math.min(...corners.map(p => p.y)) / f, wy1 = Math.max(...corners.map(p => p.y)) / f;
  /* 09/12/2026 : le fond tel qu'il est affiché (fonds.js) : fond autour, 1er fond, 2e fond mélangé, fonds importés, photos géoréférencées */
  const tf = ctx => { ctx.translate(W / 2, mapCY); ctx.scale(s, s); ctx.translate(-cxr, -cyr); ctx.rotate(-th); ctx.translate(-c0.x, -c0.y); };
  const fails = await Fonds.paintPdf(g, { W, H, tf, toC, Z0, z, X0: wx0 * f, X1: wx1 * f, Y0: wy0 * f, Y1: wy1 * f, getTileBlob });

  // ---- Tracé ----
  const u = W / 1000; // unité de taille relative à la page
  const pxPerM = ll => { const a = toC(ll), b = toC(Geo.fromLocal(ll, { x: 100, y: 0 })); return Math.hypot(b.x - a.x, b.y - a.y) / 100; };
  const line = (a, b, color, w, dash) => { g.save(); g.strokeStyle = color; g.lineWidth = w * u; g.setLineDash(dash ? dash.map(d => d * u) : []); g.beginPath(); const A = toC(a), B = toC(b); g.moveTo(A.x, A.y); g.lineTo(B.x, B.y); g.stroke(); g.restore(); };
  const shadowText = (txt, x, y, color, size, align) => {
    g.save(); g.font = `700 ${size * u}px -apple-system, Helvetica, Arial, sans-serif`; g.textBaseline = 'middle';
    const w = g.measureText(txt).width, m = 12 * u;
    if (!align) align = (x + w > W - m) ? 'right' : 'left'; // libellé à gauche du point s'il sortirait de la page
    if (align === 'right' && x - w < m) x = m + w;          // recadrage horizontal dans la page
    if (align === 'left' && x + w > W - m) x = W - m - w;
    if (align === 'center') x = Math.min(Math.max(x, m + w / 2), W - m - w / 2);
    y = Math.min(Math.max(y, 20 * u), H - band - 14 * u);   // jamais sous le bandeau
    g.textAlign = align;
    g.lineWidth = size * u * 0.28; g.strokeStyle = isDark(color) ? 'rgba(255,255,255,.9)' : 'rgba(0,0,0,.85)'; g.lineJoin = 'round'; g.strokeText(txt, x, y); g.fillStyle = color; g.fillText(txt, x, y); g.restore();
  };
  const dot = (ll, color, r, label) => {
    const c = toC(ll); g.save(); g.beginPath(); g.arc(c.x, c.y, r * u, 0, 2 * Math.PI); g.fillStyle = color; g.fill();
    g.lineWidth = 1.2 * u; g.strokeStyle = '#111'; g.stroke(); g.restore();
    if (label && showLabels()) shadowText(label, c.x + (r + 4) * u, c.y, color, 13);
  };
  const chevron = (from, to, frac, color) => chevronW(from, to, frac, color, 3);
  const chevronW = (from, to, frac, color, w) => {
    const A = toC(from), B = toC(to), dx = B.x - A.x, dy = B.y - A.y, n = Math.hypot(dx, dy) || 1, ux = dx / n, uy = dy / n;
    const mx = A.x + dx * frac, my = A.y + dy * frac, L0 = 12 * u;
    g.save(); g.strokeStyle = color; g.lineWidth = w * u; g.beginPath();
    g.moveTo(mx - ux * L0 - uy * L0 * 0.6, my - uy * L0 + ux * L0 * 0.6); g.lineTo(mx, my); g.lineTo(mx - ux * L0 + uy * L0 * 0.6, my - uy * L0 - ux * L0 * 0.6); g.stroke(); g.restore();
  };
  const chevronHalo = (from, to, frac) => { g.save(); g.globalAlpha = .85; chevronW(from, to, frac, '#ffffff', 6); g.restore(); };
  // Portes : segment perpendiculaire à l'axe + un drapeau à chaque bout (comme sur la carte)
  const gateMark = (key, label) => {
    const gl = current['gate' + key], h = headingOf(key) * Math.PI / 180;
    const P = toC(gl), Q = toC(Geo.fromLocal(gl, { x: 10 * Math.sin(h), y: 10 * Math.cos(h) }));
    const dl = Math.hypot(Q.x - P.x, Q.y - P.y) || 1, dx = (Q.x - P.x) / dl, dy = (Q.y - P.y) / dl; // sens du poser sur la page
    const px = -dy, py = dx, W2 = 15 * u;
    g.save(); g.lineCap = 'round';
    g.strokeStyle = 'rgba(0,0,0,.55)'; g.lineWidth = 6 * u; g.beginPath(); g.moveTo(P.x - px * W2, P.y - py * W2); g.lineTo(P.x + px * W2, P.y + py * W2); g.stroke();
    g.strokeStyle = GATE_COLOR; g.lineWidth = 3.5 * u; g.stroke();
    [-1, 1].forEach(sd => {
      const ex = P.x + sd * px * W2, ey = P.y + sd * py * W2; // drapeau debout (vers le haut de la page)
      g.strokeStyle = '#111'; g.lineWidth = 2 * u; g.beginPath(); g.moveTo(ex, ey); g.lineTo(ex, ey - 18 * u); g.stroke();
      g.fillStyle = GATE_COLOR; g.lineWidth = 1.2 * u; g.beginPath(); g.moveTo(ex, ey - 18 * u); g.lineTo(ex + 11 * u, ey - 14 * u); g.lineTo(ex, ey - 10 * u); g.closePath(); g.fill(); g.stroke();
      g.fillStyle = '#fff'; g.beginPath(); g.arc(ex, ey, 2.5 * u, 0, 2 * Math.PI); g.fill(); g.stroke();
    });
    g.restore();
    if (showLabels()) shadowText(label, P.x + 24 * u, P.y, GATE_COLOR, 13);
  };
  const circle = (center, radius, color) => {
    if (!(radius > 0)) return;
    const c = toC(center), R = radius * pxPerM(center);
    g.save(); g.strokeStyle = color; g.lineWidth = 2.6 * u;
    g.beginPath(); g.arc(c.x, c.y, R, 0, 2 * Math.PI); g.stroke(); // contour seul, comme à l'écran
    g.restore();
  };

  if (!current.single && current.show !== 'none') line(current.gateA, current.gateB, AXIS_COLOR, 3.2);
  const cfs = configs();
  cfs.forEach(c => {
    const col = c.colors, p = current.params;
    if (showRec()) line(c.behind, c.gate, AXIS_COLOR, 2, [9, 7]);
    const len = Math.min(25, corridorLength() * 0.3);
    chevron(c.gate, Geo.fromLocal(c.gate, { x: c.geo.f.x * len, y: c.geo.f.y * len }), 1, GATE_COLOR);
    if ((+p.legLen || 0) > 0) {
      line(c.legStart, c.setup, '#ffffff', 6); line(c.legStart, c.setup, col.leg, 3.2);
      chevronHalo(c.legStart, c.setup, 0.55); chevron(c.legStart, c.setup, 0.55, col.leg);
      const S = toC(c.legStart);
      dot(c.legStart, col.leg, 6);
      // Libellé de branche jamais posé sur la branche :
      // branche plutôt verticale → libellé à côté du point ; plutôt horizontale → au-dessus, côté extérieur
      const Sp = toC(c.setup), dx = S.x - Sp.x, dy = S.y - Sp.y, dn = Math.hypot(dx, dy) || 1;
      if (!showLabels()) { /* textes masqués */ } else if (Math.abs(dx / dn) < 0.5) {
        shadowText(legLine1(c), S.x + 12 * u, S.y - 9 * u, col.leg, 13);
        shadowText(legLine2(c), S.x + 12 * u, S.y + 9 * u, col.leg, 11);
      } else {
        const al = dx > 0 ? 'left' : 'right';
        shadowText(legLine1(c), S.x, S.y - 28 * u, col.leg, 13, al);
        shadowText(legLine2(c), S.x, S.y - 12 * u, col.leg, 11, al);
      }
    }
    if (showRec()) line(c.setup, c.rec, '#ffffff', 1, [2, 6]);
    circle(c.setup, c.geo.rSetup, col.setup);
    if (showRec()) circle(c.rec, c.geo.rRec, col.rec);
    dot(c.setup, col.setup, 8, `Setup ${cfgName(c)}`);
    if (showRec()) dot(c.rec, col.rec, 6.5, `Snap ${cfgName(c)}`);
  });
  gateMark('A', `Portes ${cardFull(headingOf('A'))}`);
  if (!current.single) gateMark('B', `Portes ${cardFull(headingOf('B'))}`);
  { const w = Wind && Wind.surface ? Wind.surface() : null, sp = barbSpot(toC, u); if (sp) Barb.pdf(g, w, sp.ll, toC, u, () => sp.c); } /* v3.29.1 : une barbule du vent au sol, entre les portes ou à la porte unique */

  // ---- Flèche du nord (haut droite) ----
  const nx = 85 * u, ny = 95 * u, na = pageAngle(0); // coin haut gauche (les libellés partent vers la droite)
  g.save(); g.fillStyle = 'rgba(0,0,0,.6)'; g.beginPath(); g.arc(nx, ny, 40 * u, 0, 2 * Math.PI); g.fill();
  g.translate(nx, ny); g.rotate(na);
  g.fillStyle = '#fff'; g.beginPath(); g.moveTo(0, -30 * u); g.lineTo(-12 * u, 12 * u); g.lineTo(0, 4 * u); g.lineTo(12 * u, 12 * u); g.closePath(); g.fill();
  g.restore();
  shadowText('N', nx + Math.sin(na) * 52 * u, ny - Math.cos(na) * 52 * u, '#fff', 13, 'center');

  // ---- Échelle graphique (sur la photo, juste au-dessus du bandeau) ----
  const by = H - band;
  /* max : largeur permise. Texte trop long (nom de zone surtout) : réduit jusqu'à 70 %, puis coupé par « … » ; avant, il passait par-dessus la colonne de droite */
  const tx = (s2, x, y, c, size, bold, align, max) => {
    const font = k => { g.font = `${bold ? 700 : 500} ${(size || fs) * k * u}px -apple-system, Helvetica, Arial, sans-serif`; };
    g.save(); font(1);
    if (max && g.measureText(s2).width > max) { font(Math.max(0.7, max / g.measureText(s2).width * 0.995)); if (g.measureText(s2).width > max) { let t = [...s2]; while (t.length > 1 && g.measureText(t.join('').trimEnd() + '…').width > max) t.pop(); s2 = t.join('').trimEnd() + '…'; } }
    g.fillStyle = c || '#eee'; g.textBaseline = 'middle'; g.textAlign = align || 'left'; g.fillText(s2, x, y); g.restore(); };
  const mppC = 1 / pxPerM(current.gateA);
  const target = W * 0.18 * mppC, nice = [5, 10, 20, 25, 50, 100, 200, 250, 500, 1000].reduce((a, b) => (b <= target ? b : a), 5);
  const barW = nice / mppC, sx = 30 * u, sy = by - 28 * u;
  g.save(); g.fillStyle = 'rgba(0,0,0,.55)'; g.fillRect(sx - 10 * u, sy - 16 * u, barW + 90 * u, 32 * u);
  g.fillStyle = '#fff'; g.fillRect(sx, sy - 4 * u, barW, 8 * u); g.fillStyle = '#111'; g.fillRect(sx + barW / 2, sy - 3 * u, barW / 2 - 1 * u, 6 * u); g.restore();
  tx(`${nice} m`, sx + barW + 10 * u, sy, '#fff', 12, true);

  // ---- Bandeau d'informations ----
  g.save(); g.fillStyle = 'rgba(12,12,12,.82)'; g.fillRect(0, by, W, band); g.restore();
  const p = current.params, t = (+p.t1 || 0) + (+p.t2 || 0), r0 = Math.round;
  const col1 = 30 * u, col2 = W * 0.52, cw1 = col2 - col1 - 14 * u, cw2 = W - col2 - 16 * u, l0 = by + lh * 1.1;
  tx(`${current.name}`, col1, l0, '#fff', fs * 1.3, true, null, cw1);
  tx(`${new Date().toLocaleDateString('fr-FR')} · ${current.single ? 'porte unique' : `couloir ${r0(corridorLength())} m`}`, col1, l0 + lh * 1.2, '#bbb', fs, false, null, cw1);
  let ly = l0 + lh * 2.4;
  cfs.forEach(c => { tx(`${cfgName(c)} : poser au ${hdg(c.heading)}, virage à ${c.turn === 'G' ? 'gauche' : 'droite'}`, col1, ly, c.colors.setup, fs, true, null, cw1); ly += lh; });
  [
    `Virage ${p.turnDeg != null ? p.turnDeg : 450}° · abattée + rotation ${p.t1} s · recouvrement ${p.t2} s`,
    `Setup : ${p.setupBack} m arrière · ${p.setupSide} m latéral` + (p.setupHeight != null && p.setupHeight !== '' ? ` · hauteur ${p.setupHeight} m` : ''),
    `Point de snap : ${p.recBack} m arrière`,
    `Étape de base : ${p.legTime} s à ${p.legSpeed} m/s = ${p.legLen} m` + (p.legHeight != null && p.legHeight !== '' ? ` · entrée à ${p.legHeight} m` : ''),
    `Cercles ${p.vref} m/s : setup ${r0(p.vref * t)} m · snap ${r0(p.vref * p.t2)} m`
  ].forEach((s2, i) => tx(s2, col2, l0 + i * lh, '#eee', fs, false, null, cw2));
  tx(`${bgCredit()} · Setup PSV v${VERSION}`, W - 20 * u, H - 10 * u, '#888', 8, false, 'right');

  return { canvas: cv, landscape, fails };
}

let pdfFile = null;
$('btnPdf').addEventListener('click', async () => {
  if (!hasGates()) return toast('Place d\'abord les deux portes');
  const b = $('btnPdf'); b.disabled = true; const old = b.textContent; b.textContent = 'Préparation du PDF…';
  try {
    await loadJsPdf();
    const sig0 = pdfSig(), { canvas, landscape, fails } = await renderPdfCanvas(); if (pdfSig() !== sig0) { toast('Zone ou réglage changé pendant la préparation : PDF abandonné, relance-le'); return; }
    const doc = new window.jspdf.jsPDF({ orientation: landscape ? 'landscape' : 'portrait', unit: 'mm', format: 'a4' });
    const wmm = landscape ? 297 : 210, hmm = landscape ? 210 : 297;
    doc.addImage(canvas.toDataURL('image/jpeg', 0.88), 'JPEG', 0, 0, wmm, hmm);
    const name = `${dateStamp()}_Setup_PSV_${safeName(current.name)}.pdf`;
    pdfFile = new File([doc.output('blob')], name, { type: 'application/pdf' });
    $('pdfName').textContent = name + (fails ? ` (${fails} morceaux de photo manquants)` : '');
    $('pdfReady').classList.remove('hidden');
  } catch (e) {
    console.error(e); toast('Échec du PDF : ' + (e && e.message ? e.message : 'erreur'));
  } finally { b.disabled = false; b.textContent = old; }
});
$('pdfClose').addEventListener('click', () => $('pdfReady').classList.add('hidden'));
/* Aperçu du PDF dans l'appli (pdfview.js, 21 nov. 2026) */
$('pdfPreview').addEventListener('click', () => { if (pdfFile) PdfView.show(pdfFile); });
$('pdfShare').addEventListener('click', async () => {
  if (!pdfFile) return;
  try {
    if (navigator.canShare && navigator.canShare({ files: [pdfFile] })) { await navigator.share({ files: [pdfFile] }); /* sans title : iOS en ferait un .txt en plus */ }
    else { const url = URL.createObjectURL(pdfFile); const a = document.createElement('a'); a.href = url; a.download = pdfFile.name; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 60000); }
    $('pdfReady').classList.add('hidden');
  } catch (e) { if (e && e.name !== 'AbortError') toast('Partage impossible'); }
});

// ---------- Sauvegarde (20 nov. 2026) : zones et manœuvre dans deux fichiers séparés ----------
// Donner ses zones à quelqu'un ne touche jamais à sa manœuvre : onglet Zones = fichier des zones, onglet Manœuvre = fichier de la manœuvre.
// Nom du fichier : AAAAMMJJ_Setup_PSV_<Zones|Manoeuvre>_<Prénom>.json — le prénom est demandé à l'export (le dernier est proposé).
async function shareJson(obj, name) {
  const file = new File([JSON.stringify(obj, null, 1)], name, { type: 'application/json' });
  try {
    if (navigator.canShare && navigator.canShare({ files: [file] })) await navigator.share({ files: [file] }); /* sans title : iOS en ferait un .txt en plus */
    else { const url = URL.createObjectURL(file); const a = document.createElement('a'); a.href = url; a.download = name; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 60000); }
  } catch (e) { if (e && e.name !== 'AbortError') toast('Export impossible'); }
}
async function exportKind(kind) { /* v (Henri, 25/11/2026) : kind 'zone' = seulement la zone ouverte (même format que « zones », réimportable pareil) */
  persist(); const one = kind === 'zone'; if (one && !(current.id && zones.some(z => z.id === current.id))) { toast('Donne d\'abord un nom à la zone ouverte (elle n\'est pas encore enregistrée)'); return; }
  const n = await ask('Ton prénom (il sera dans le nom du fichier, pour savoir de qui il vient) :', store.get('psv.author', ''));
  if (n === null) return;
  const who = String(n).trim(); store.set('psv.author', who);
  const obj = { app: 'setup-psv', kind, v: 4, exported: new Date().toISOString(), author: who };
  if (one) obj.kind = 'zones';
  if (kind === 'zones' || one) obj.zones = one ? zones.filter(z => z.id === current.id) : zones; else { obj.profile = profile; obj.calibHist = calHist; } /* v3.32.0 : l'historique d'étalonnage part avec la manœuvre */
  await shareJson(obj, `${dateStamp()}_Setup_PSV_${one ? 'Zone_' + safeName(current.name || 'zone') : kind === 'zones' ? 'Zones' : 'Manoeuvre'}${who ? '_' + safeName(who) : ''}.json`);
}
async function readJsonFile(input) {
  const f = input.files && input.files[0]; if (!f) return null;
  try { return JSON.parse(await f.text()); } catch (er) { toast('Fichier illisible'); return null; }
}
const fromWho = d => d && d.author ? ` de ${d.author}` : '';
$('btnExportZones').addEventListener('click', () => exportKind('zones'));
$('btnExportZone').addEventListener('click', () => exportKind('zone'));
$('btnExportProf').addEventListener('click', () => exportKind('profile'));
$('btnImportZones').addEventListener('click', () => { $('importZonesFile').value = ''; $('importZonesFile').click(); });
$('btnImportProf').addEventListener('click', () => { $('importProfFile').value = ''; $('importProfFile').click(); });
// Importer des zones : toujours une fusion, jamais d'écrasement. Une zone déjà présente (même zone) reste telle quelle.
// Les zones importées prennent TA manœuvre. Pour repartir d'un fichier, effacer d'abord les zones puis importer.
const APP_NAMES = { 'trace-isv': 'trace ISV', 'setup-psv': 'Setup PSV', 'prepo-pa': 'prépo PA', 'vecteur-largage': 'vecteur de largage' };
function otherApp(d) { if (!d.app || d.app === 'setup-psv') return false; toast(`Ce fichier vient d'une autre appli (${APP_NAMES[d.app] || d.app}) : rien n'est importé`); return true; } /* 28/12/2026 : ses zones entraient vides, puis disparaissaient */
$('importZonesFile').addEventListener('change', async e => {
  const d = await readJsonFile(e.target); if (!d || otherApp(d)) return;
  if (!Array.isArray(d.zones)) { toast(d.profile ? 'Ce fichier contient une manœuvre : importe-le depuis l\'onglet Manœuvre' : 'Fichier illisible'); return; }
  let added = 0, kept = 0;
  d.zones.filter(z => z && typeof z === 'object' && z.center).map(upgrade).forEach(z => {
    if (!z.id) z.id = 'z' + Date.now() + Math.random().toString(36).slice(2, 6);
    if (zones.some(x => x.id === z.id)) { kept++; return; }
    z.offline = null; if ((z.photos || []).length || (z.files || []).length) { z.photos = []; z.files = []; z.bg = null; } /* 28/12/2026 : images hors-ligne, photos calées et fonds importés ne sont pas dans le fichier */
    applyProfile(z); zones.push(z); added++;
  });
  store.set('psv.zones', zones); renderZones(); redraw();
  toast(`Zones${fromWho(d)} : ${added} ajoutée(s)${kept ? `, ${kept} déjà présente(s) gardée(s) telles quelles` : ''}`);
});
// Importer une manœuvre : remplace ta manœuvre (on n'en a qu'une) ; les zones ne bougent pas.
$('importProfFile').addEventListener('change', async e => {
  const d = await readJsonFile(e.target); if (!d || otherApp(d)) return;
  if ((!d.profile || typeof d.profile !== 'object') && Array.isArray(d.calibHist)) { /* v3.32.1 : fichier d'historique d'étalonnage seul (ex. sauts d'exemple) : fusionné, la manœuvre ne change pas */
    const have = new Set(calHist.map(e => e.id)); let n = 0; d.calibHist.forEach(e => { if (e && e.id && !have.has(e.id)) { calHist.push(e); n++; } });
    calHist.sort((a, b) => b.t - a.t); saveHist(); renderHist(); redraw(); toast(`${n} saut${n > 1 ? 's' : ''} d'étalonnage importé${n > 1 ? 's' : ''}${fromWho(d)} (ta manœuvre ne change pas)`); return; }
  if (!d.profile || typeof d.profile !== 'object') { toast(Array.isArray(d.zones) ? 'Ce fichier contient des zones : importe-le depuis l\'onglet Zones' : 'Fichier illisible'); return; }
  PROFILE_KEYS.forEach(k => { if (d.profile[k] !== undefined) profile[k] = d.profile[k]; }); profile.legLen = legLenOf(profile); store.set('psv.profile', profile);
  if (Array.isArray(d.calibHist)) { const have = new Set(calHist.map(e => e.id)); d.calibHist.forEach(e => { if (e && e.id && !have.has(e.id)) calHist.push(e); }); calHist.sort((a, b) => b.t - a.t); saveHist(); renderHist(); } /* v3.32.0 : historique fusionné, sans doublons */
  zones.forEach(applyProfile); store.set('psv.zones', zones); applyProfile(current); persist(); fillInputs(); redraw();
  toast(`Manœuvre${fromWho(d)} importée`);
});
// Effacer : les zones seulement (et la zone en cours) — la manœuvre est gardée (pas de bouton pour l'effacer : la modifier à la main).
$('btnWipe').addEventListener('click', async () => {
  if (!(await ask('Effacer TOUTES les zones enregistrées (et la zone en cours) ? C\'est définitif. Ta manœuvre est gardée. Pense à exporter les zones avant si besoin.'))) return;
  ['psv.zones', 'psv.current'].forEach(k => { try { localStorage.removeItem(k); } catch (er) {} });
  if ((typeof Photo !== 'undefined')) await Photo.clearAll();
  location.reload();
});

function esc(s) { return String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }

// ---------- Démarrage ----------
$('ver').textContent = VERSION;
syncCompass();
fillInputs();
if (hasGates()) fitFigure();
redraw();
if (!current.gateA && !current.id && current.zoom < 10) locate(true); else locate(false);
/* v3.41.5 : ce qu'un rechargement ferait perdre (repris de vecteur-largage). Avant, seule la fenêtre #dialog était surveillée : l'appli pouvait se recharger
   pendant « Nouvelle zone », le calage d'une photo, l'import d'un fond de carte… Toute nouvelle fenêtre ou tâche à ne pas couper s'ajoute ici. */
const BUSY_WINS = ['dialog', 'nzDlg', 'calBox', 'calChk', 'calChoose', 'calPanel', 'bgfBlack', 'pdfReady', 'pdfView'];
function busyNow() {
  const shown = id => { const e = document.getElementById(id); return !!e && !e.classList.contains('hidden') && e.style.display !== 'none'; }, a = document.activeElement;
  return BUSY_WINS.some(shown) || !!placing || (typeof Calib !== 'undefined' && Calib.isActive()) || meas.active || bannerHeld() || (typeof LPMove !== 'undefined' && LPMove.active) // point attendu sur la carte
    || !!document.querySelector('.lifting') || Object.keys(dlProgress).length > 0 || !!$('btnPdf').disabled // glissement, hors-ligne, PDF en préparation
    || !!(a && /^(INPUT|SELECT|TEXTAREA)$/.test(a.tagName) && a.type !== 'checkbox'); // saisie en cours
}
// Mise à jour automatique : vérifie une nouvelle version à chaque retour sur l'appli et recharge dès qu'elle est installée
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  const hadController = !!navigator.serviceWorker.controller;
  let reloading = false;
  // Nouvelle version installée : recharger, mais jamais pendant une question ou un travail en cours (busyNow), sinon il serait perdu
  const reloadWhenFree = () => { if (busyNow()) { setTimeout(reloadWhenFree, 400); return; } location.reload(); };
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (hadController && !reloading) { reloading = true; reloadWhenFree(); } });
  navigator.serviceWorker.register('sw.js').then(reg => {
    document.addEventListener('visibilitychange', () => { if (!document.hidden) reg.update().catch(() => {}); });
  }).catch(() => {});
}

/* Titres de paragraphe (h3) collés sous les onglets quand on fait défiler le menu (21 nov. 2026, commun à toutes les applis) */
(function () {
  const s = document.getElementById('sheet'), t = s && s.querySelector('.tabs'); if (!t) return;
  const f = () => { if (t.offsetHeight) s.style.setProperty('--h3top', ((parseFloat(getComputedStyle(t).top) || 0) + t.offsetHeight) + 'px'); };
  if (window.ResizeObserver) new ResizeObserver(f).observe(t); window.addEventListener('resize', f); f();
})();

/* Zoom au pincement du trackpad (Mac) : le navigateur l'envoie en « wheel » avec ctrlKey, et Leaflet le divise
   tellement (deltaY / 6 sur Mac) que le zoom est très lent. On le traite ici, plus réactif (21 nov. 2026, commun aux applis carte).
   Sans effet sur iPhone (pincement tactile) ni sur la molette de la souris. */
(function () {
  const el = map.getContainer(); let acc = 0, pt = null, raf = 0;
  el.addEventListener('wheel', e => {
    if (!e.ctrlKey) return;
    e.preventDefault(); e.stopImmediatePropagation();
    acc += -e.deltaY * (e.deltaMode === 1 ? 0.25 : 0.012); pt = map.mouseEventToContainerPoint(e);
    if (!raf) raf = requestAnimationFrame(() => {
      raf = 0; const z = Math.max(map.getMinZoom(), Math.min(map.getMaxZoom(), map.getZoom() + acc)); acc = 0;
      if (Math.abs(z - map.getZoom()) > 1e-3) map.setZoomAround(pt, z, { animate: false });
    });
  }, { capture: true, passive: false });
})();

/* 26 nov. 2026 (Henri, toutes les applis carte) : boutons ↶ ↷ à côté de « Manœuvre » qui annule la dernière action (undo.js) */
$('btnUndo').innerHTML = Undo.ICON; $('btnRedo').innerHTML = Undo.ICON_REDO; /* et ↷ juste à côté pour rétablir l'action annulée */
/* 27/12/2026 (règle d'Henri) : ↶ annule la toute dernière petite action, y compris dans un travail en cours : pose ouverte, points de la mesure.
   undoMode en donne l'état ; une pose mise de côté par 📏 compte comme ouverte. */
let calHist = store.get('psv.calibHist', []); /* historique d'étalonnage (plus bas) : ↶ le remet aussi */
function undoMode() { const pl = placing || measSusp || null, ms = meas.active ? { a: meas.a, b: meas.b } : null; return pl || ms ? { pl, ms, su: !placing && !!measSusp } : null; }
function undoModeSet(m) { measRestore(m && m.ms); const p = (m && m.pl) || null, su = !!(m && m.su); placing = su ? null : p; measSusp = su ? p : null; syncPlaceBtn(); }
Undo.init({ toast, mode: undoMode, hold: () => ['dialog', 'nzDlg', 'calChoose'].some(id => { const e = document.getElementById(id); return !!e && !e.classList.contains('hidden'); }), ignore: ['offline'], state: () => ({ key: current.id || '', obj: { z: current, cal: calHist } }),
  restore: (o, m) => {
    calHist = o.cal; saveHist(); if (calSel && !calHist.some(e => e.id === calSel)) calSel = null; renderHist(); o = o.z;
    if (current.id && !o.id) Object.assign(o, { id: current.id, name: current.name }); /* photo d'avant le premier enregistrement de la zone */
    const off = current.offline;
    current = upgrade(Object.assign(o, { center: map.getCenter(), zoom: map.getZoom(), bearing: map.getBearing() })); if (off === undefined) delete current.offline; else current.offline = off;
    if (current.params) { PROFILE_KEYS.forEach(k => { if (k in current.params) profile[k] = current.params[k]; }); store.set('psv.profile', profile); zones.forEach(applyProfile); }
    resetGateMarkers(); undoModeSet(m); setBanner(null); placeBanner(); fillInputs(); if (window.BGF) BGF.render(); /* Henri : ni onglet, ni fenêtre, ni zoom ne changent */ redraw(); persist(); renderZones(); /* après persist, qui met la liste à jour */
  } });

/* ---------- v3.31.0 (Henri) : étalonner la manœuvre sur la carte (calib.js, commun avec prepo-PA) ----------
   Bouton de l'onglet Manœuvre → choix : poser le setup, le snap ou les deux → pose sur la carte → vent (force, axe d'où il vient,
   axe orange passant par la porte d'entrée) → la manœuvre est recalculée.
   Le setup et le snap de la manœuvre sont ceux du VENT NUL : un point posé par vent v est ramené au vent nul en le décalant
   de la dérive pendant le temps qui reste jusqu'aux portes (setup : abattée + rotation + recouvrement ; snap : recouvrement),
   comme les cercles des 5 m/s. Le snap reste dans l'axe : seule sa distance arrière est gardée. */
function setManeuver(k, v) { current.params[k] = v; profile[k] = v; }
/* v3.38.0 (Henri, 29 nov. 2026, après son premier étalonnage réel) : déroulé SIMPLE, sans aucune question au départ, toujours le même :
   1) la porte d'entrée (là où il est passé ; calcul seulement, la porte de la zone ne bouge pas), 2) le point de setup, 3) le point de snap
   (« Passer » possible), chacun en touchant la carte ou avec « 📡 Ma position » ; puis la fenêtre du vent avec les deux temps et le commentaire.
   Le sens de poser (cap, virage) est trouvé tout seul : celui des deux sens de la zone pour lequel le setup est derrière la porte.
   Avant (v3.31 à v3.37) : trois questions (setup / snap / les deux ; sens ; porte de la zone ou porte posée). */
function calCfgFor(gate, S) {
  const keep = current.show; current.show = 'AB'; const cs = configs(); current.show = keep;
  if (cs.length < 2 || !S) return cs[0];
  const along = c => { const { f } = Geo.basis(c.heading), q = Geo.toLocal(gate, S); return q.x * f.x + q.y * f.y; };
  return cs.reduce((x, y) => (along(y) < along(x) ? y : x)); /* setup le plus en arrière de la porte, le long du cap du poser */
}
async function startCalib() {
  if (!hasGates()) { toast('Place d\'abord les portes (☰ Zones)'); return; }
  closeSheet(); placing = null; setBanner(null);
  const steps = [
    { label: 'Étalonnage 1/3 : touche la carte à l\'endroit de la porte d\'entrée, ou prends ta position.', color: '#ff8c00', gps: true },
    { label: 'Étalonnage 2/3 : touche la carte à l\'endroit de ton point de setup, ou prends ta position.', color: CFG_COLORS.setup, gps: true },
    { label: 'Étalonnage 3/3 : touche la carte à l\'endroit de ton point de snap, ou prends ta position.', color: CFG_COLORS.rec, gps: true, skip: '⏭ Pas de snap', add: '＋ Poser le snap', addLabel: 'Touche la carte à l\'endroit de ton point de snap, ou prends ta position.' }];
  const sw = Wind && Wind.surface ? Wind.surface() : null, c0 = calCfgFor(current.gateA, null);
  Calib.start({ map, steps, anchor: pts => (pts && pts[0]) || c0.gate, anchorName: 'la porte posée', decl: () => declHere(), title: 'Vent pendant ce saut',
    wind: { dir: sw ? sw.dir : c0.heading, spd: sw ? sw.spd : 0 },
    extra: [{ id: 't1', label: 'Abattée + rotation', unit: 's', value: +current.params.t1 || 0 }, { id: 't2', label: 'Recouvrement', unit: 's', value: +current.params.t2 || 0 }, { id: 'note', label: 'Commentaire', text: true, placeholder: 'facultatif' }],
    onOk: r => { const [G, S, R] = r.pts, c = calCfgFor(G, S); recordCalib(c, 'S' + (R ? 'R' : ''), Object.assign({}, r, { pts: [S].concat(R ? [R] : []) }), G); } });
}
/* v3.32.0 (Henri) : historique des sauts d'étalonnage. Valider un étalonnage ENREGISTRE le saut (il ne change plus la manœuvre) ;
   chaque saut garde ses points BRUTS dans le repère du couloir (le long de l'axe / à droite de l'axe, par rapport à la porte), le vent
   par rapport au cap du poser et ses deux temps (abattée + rotation, recouvrement, saisis à chaque étalonnage). Le « vent nul » est
   recalculé à l'affichage (virage actuel de la manœuvre). Moyenne des sauts cochés (setup et snap à part, avec écart-type) →
   « Appliquer la moyenne » ; « Appliquer » sur une ligne = ce saut seul. Nuage des sauts cochés sur la carte quand l'onglet Manœuvre est ouvert. */
/* v3.34.0 (Henri) : un saut sélectionné (liste ou carte) est mis en évidence : sur la carte, ses points sont allumés et tous les autres
   (moyenne comprise) passent en transparence ; dans la liste, sa ligne est en surbrillance. Re-toucher = désélectionner ; toucher le fond
   de carte ailleurs (onglet Manœuvre ouvert) = désélectionner. Rien ne change d'onglet ni de taille de fenêtre. */
let calSel = null;
function calSelect(id, fromMap) { calSel = calSel === id ? null : id; renderHist(); drawCalCloud(); if (fromMap && calSel) calScroll(); }
/* v3.34.1 (Henri) : un saut choisi sur la carte → la liste se place sur sa ligne (le contenu de la fenêtre défile, la fenêtre ne change ni d'onglet ni de taille) ;
   et quand il remonte la fenêtre, la ligne sélectionnée est remise en vue */
function calScroll() { const li = document.querySelector('#calHist li.sel'), sh = $('sheet'); if (!li || !sh || sh.classList.contains('hidden') || lastTab !== 'pilote') return;
  const r = li.getBoundingClientRect(), b = sh.getBoundingClientRect(), tabs = sh.querySelector('.tabs'), top = b.top + (tabs ? tabs.offsetHeight : 50) + 70; /* sous les onglets et le titre collé */
  if (r.top < top || r.bottom > b.bottom - 10) sh.scrollTop += r.top - top - Math.max(0, (b.bottom - top - r.height) / 3); }
const saveHist = () => { store.set('psv.calibHist', calHist); Undo.record(); };
function recordCalib(c, what, r, gate, old) {
  gate = gate || c.gate;
  const { f, r: rr } = Geo.basis(c.heading), ax = ll => { const q = Geo.toLocal(gate, ll); return { a: q.x * f.x + q.y * f.y, l: q.x * rr.x + q.y * rr.y }; };
  let i = 0; const e = { id: old ? old.id : 'c' + Date.now().toString(36), t: old ? old.t : Date.now(), zone: old ? old.zone : current.name || '', zid: old ? old.zid : current.id, hd: c.heading, cfg: cfgName(c), turn: c.turn, wrel: ((r.dir - c.heading) % 360 + 360) % 360, spd: r.spd,
    t1: r.extra && isFinite(r.extra.t1) ? r.extra.t1 : +current.params.t1 || 0, t2: r.extra && isFinite(r.extra.t2) ? r.extra.t2 : +current.params.t2 || 0, on: old ? old.on : true, note: r.extra && r.extra.note ? r.extra.note : '' }; /* note : commentaire libre (v3.33.0) */
  e.G = { lat: gate.lat, lng: gate.lng }; /* v3.39.0 : porte posée gardée en coordonnées, pour pouvoir rouvrir le saut sur la carte (✏️) */
  if (what.includes('S')) e.S = ax(r.pts[i++]);
  if (what.includes('R')) e.R = ax(r.pts[i++]);
  if (old) { const k = calHist.findIndex(x => x.id === old.id); if (k >= 0) calHist[k] = e; else calHist.unshift(e); } else calHist.unshift(e);
  saveHist(); renderHist(); redraw();
  const z = calZero(e);
  toast(`Saut ${old ? 'modifié' : 'enregistré'} (Manœuvre › Historique d'étalonnage)${z.S ? ` : setup ${z.S.back} m / ${z.S.side} m` : ''}${z.R ? `${z.S ? ',' : ' :'} snap ${z.R.back} m` : ''}`);
}
/* v3.39.0 (Henri, 29/11) : ✏️ d'un saut de l'historique → l'étalonnage se rouvre directement sur la fenêtre du vent, avec ses points posés sur la
   carte (porte, setup, snap : appui long pour les déplacer), son vent, ses deux temps et son commentaire ; Valider remplace le saut (même place,
   même case cochée). Points sur la carte : la porte posée est gardée en coordonnées depuis la v3.39.0 (e.G) ; pour un saut plus ancien, elle est
   reprise à la porte du même sens de la zone ouverte (il faut alors avoir ouvert la zone du saut). Sens de poser : recalculé si le saut est de la
   zone ouverte, sinon gardé. Un saut sans snap : bouton « ＋ Poser le snap » dans la fenêtre (v3.39.2, Henri). */
function calEdit(id) {
  const e = calHist.find(x => x.id === id); if (!e) return;
  let hd = e.hd, G = e.G, c = null;
  if (!G || hd == null) {
    if (!hasGates() || (e.zone && e.zone !== (current.name || ''))) { toast(`Ouvre d'abord la zone « ${e.zone || '?'} » pour modifier ce saut`); return; }
    const keep = current.show; current.show = 'AB'; const cs = configs(); current.show = keep;
    const nm = x => `${CARD_FULL[cardOf(x.heading)]} · ${x.turn}`; /* saut sans porte gardée = d'avant la v3.39.0 : son nom avait été calculé sur le cap vrai */
    c = cs.find(x => nm(x) === e.cfg || nm(x) === cfgOld(e.cfg)) || cs.find(x => x.turn === e.turn) || cs[0];
    if (!c) { toast('Impossible de retrouver la porte de ce saut'); return; }
    G = G || c.gate; hd = hd != null ? hd : c.heading;
  }
  const { f, r: rr } = Geo.basis(hd), back = p => p ? Geo.fromLocal(G, { x: p.a * f.x + p.l * rr.x, y: p.a * f.y + p.l * rr.y }) : null;
  const pts = [{ lat: G.lat, lng: G.lng }, back(e.S), back(e.R)];
  closeSheet(); placing = null; setBanner(null);
  try { map.fitBounds(L.latLngBounds(pts.filter(Boolean).map(LL)).pad(0.6), { maxZoom: 18 }); } catch (er) {}
  const steps = [{ label: 'porte', color: '#ff8c00' }, { label: 'setup', color: CFG_COLORS.setup }, { label: 'snap', color: CFG_COLORS.rec, gps: true, add: '＋ Poser le snap', addLabel: 'Touche la carte à l\'endroit de ton point de snap, ou prends ta position.' }];
  const same = e.zid ? e.zid === current.id : (e.zone || '') === (current.name || '');
  Calib.start({ map, steps, init: pts, anchor: p => (p && p[0]) || G, anchorName: 'la porte posée', decl: () => declHere(), title: 'Modifier ce saut',
    wind: { dir: (hd + (+e.wrel || 0)) % 360, spd: +e.spd || 0 },
    extra: [{ id: 't1', label: 'Abattée + rotation', unit: 's', value: +e.t1 || 0 }, { id: 't2', label: 'Recouvrement', unit: 's', value: +e.t2 || 0 }, { id: 'note', label: 'Commentaire', text: true, placeholder: 'facultatif', value: e.note || '' }],
    onOk: r => { const [G2, S, R] = r.pts; let cc = same && hasGates() ? calCfgFor(G2, S) : null; if (!cc) cc = { heading: hd, turn: e.turn, gate: G2 };
      const name = cc.key ? cfgName(cc) : e.cfg; const old = Object.assign({}, e); recordCalib(Object.assign({}, cc, { name }), (S ? 'S' : '') + (R ? 'R' : ''), Object.assign({}, r, { pts: [S, R].filter(Boolean) }), G2, old);
      if (!cc.key) { const k = calHist.find(x => x.id === e.id); if (k) { k.cfg = e.cfg; saveHist(); renderHist(); } } } });
}
/* saut ramené au vent nul, en valeurs de manœuvre : { S: { back, side }, R: { back } } */
function calZero(e) {
  const rel = (e.wrel + 180) * Math.PI / 180, wa = e.spd * Math.cos(rel), wl = e.spd * Math.sin(rel); /* dérive le long de l'axe / à droite */
  const g = Geo.turnGeom(Object.assign({}, current.params, { heading: 0, turn: e.turn })), out = {};
  if (e.S) { const T = (+e.t1 || 0) + (+e.t2 || 0), a = e.S.a + wa * T, l = e.S.l + wl * T; out.S = { back: Math.round(-a), side: Math.round(g.side * l) }; }
  if (e.R) { const T = +e.t2 || 0; out.R = { back: Math.round(-(e.R.a + wa * T)) }; }
  return out;
}
function calStats() {
  const on = calHist.filter(e => e.on), mean = a => a.reduce((x, y) => x + y, 0) / a.length, sd = a => a.length > 1 ? Math.sqrt(a.reduce((x, y) => x + (y - mean(a)) ** 2, 0) / (a.length - 1)) : 0;
  const Z = on.map(calZero), Sb = Z.filter(z => z.S).map(z => z.S.back), Ss = Z.filter(z => z.S).map(z => z.S.side), Rb = Z.filter(z => z.R).map(z => z.R.back);
  const st = a => a.length ? { m: mean(a), sd: sd(a), n: a.length } : null;
  return { n: on.length, Sb: st(Sb), Ss: st(Ss), Rb: st(Rb), t1: st(on.map(e => +e.t1 || 0)), t2: st(on.map(e => +e.t2 || 0)) };
}
const f1 = x => String(Math.round(x * 10) / 10).replace('.', ',');
function renderHist() {
  const ul = $('calHist'); if (!ul) return;
  if (!calHist.length) { ul.innerHTML = '<li class="mut">Aucun saut d\'étalonnage pour l\'instant.</li>'; $('calAvg').textContent = ''; $('calApplyAvg').disabled = true; return; }
  ul.innerHTML = calHist.map(e => { const z = calZero(e), d = new Date(e.t), dd = `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}h${String(d.getMinutes()).padStart(2, '0')}`;
    return `<li class="calRow${calSel === e.id ? ' sel' : ''}"><label><input type="checkbox" data-on="${e.id}"${e.on ? ' checked' : ''}></label><span class="calTxt" data-sel="${e.id}" title="Toucher pour mettre ce saut en évidence">${dd} · ${esc(e.zone)} · ${esc(cfgOld(e.cfg))} · vent ${f1(e.spd)} m/s · ${f1(e.t1)} + ${f1(e.t2)} s<br><b>${z.S ? `setup ${z.S.back} m arrière / ${z.S.side} m latéral` : ''}${z.S && z.R ? ' · ' : ''}${z.R ? `snap ${z.R.back} m` : ''}</b>${e.note ? `<br><i class="calNote">${esc(e.note)}</i>` : ''}</span>
      <span class="calBtns"><button data-apply="${e.id}" title="Appliquer ce saut seul à la manœuvre">Appliquer</button><button data-note="${e.id}" title="Modifier ce saut">✏️</button><button data-del="${e.id}" title="Supprimer">🗑</button></span></li>`; }).join('');
  ul.querySelectorAll('[data-sel]').forEach(b => b.addEventListener('click', () => calSelect(b.dataset.sel))); /* v3.34.0 : toucher une ligne = la sélectionner, re-toucher = désélectionner */
  ul.querySelectorAll('[data-on]').forEach(b => b.addEventListener('change', () => { const e = calHist.find(x => x.id === b.dataset.on); if (e) { e.on = b.checked; saveHist(); renderAvg(); redraw(); } }));
  ul.querySelectorAll('[data-apply]').forEach(b => b.addEventListener('click', () => { const e = calHist.find(x => x.id === b.dataset.apply); if (e) applyCalibValues(calZero(e), { t1: e.t1, t2: e.t2 }, 'ce saut'); }));
  ul.querySelectorAll('[data-note]').forEach(b => b.addEventListener('click', () => calEdit(b.dataset.note))); /* v3.39.0 (Henri) : ✏️ = tout modifier (points sur la carte, vent, temps, commentaire), plus seulement le commentaire */
  ul.querySelectorAll('[data-del]').forEach(b => b.addEventListener('click', async () => { if (!(await ask('Supprimer ce saut de l\'historique ?'))) return; calHist = calHist.filter(x => x.id !== b.dataset.del); if (calSel === b.dataset.del) calSel = null; saveHist(); renderHist(); redraw(); }));
  renderAvg();
}
function renderAvg() {
  const s = calStats(), el = $('calAvg');
  if (!s.n) { el.textContent = 'Aucun saut coché.'; $('calApplyAvg').disabled = true; return; }
  const sd = x => x.n > 1 ? ` (± ${Math.round(x.sd)})` : '';
  el.innerHTML = `<b>Moyenne de ${s.n} saut${s.n > 1 ? 's' : ''} coché${s.n > 1 ? 's' : ''}</b><br>` +
    (s.Sb ? `Setup : ${Math.round(s.Sb.m)} m arrière${sd(s.Sb)} · ${Math.round(s.Ss.m)} m latéral${sd(s.Ss)} — ${s.Sb.n} saut${s.Sb.n > 1 ? 's' : ''}<br>` : '') +
    (s.Rb ? `Snap : ${Math.round(s.Rb.m)} m arrière${sd(s.Rb)} — ${s.Rb.n} saut${s.Rb.n > 1 ? 's' : ''}<br>` : '') +
    `Temps : ${f1(s.t1.m)} s + ${f1(s.t2.m)} s`;
  $('calApplyAvg').disabled = false;
}
function applyCalibValues(z, times, what) {
  const done = [];
  if (z.S) { setManeuver('setupBack', z.S.back); setManeuver('setupSide', z.S.side); done.push(`setup ${z.S.back} m / ${z.S.side} m`); }
  if (z.R) { setManeuver('recBack', z.R.back); done.push(`snap ${z.R.back} m`); }
  if (times) { setManeuver('t1', Math.round(times.t1 * 10) / 10); setManeuver('t2', Math.round(times.t2 * 10) / 10); done.push(`temps ${f1(times.t1)} + ${f1(times.t2)} s`); }
  store.set('psv.profile', profile); zones.forEach(applyProfile); store.set('psv.zones', zones);
  persist(); fillInputs(); redraw(); renderHist();
  toast(`Manœuvre mise à jour avec ${what} : ${done.join(' ; ')}`);
}
$('calWipe').addEventListener('click', async () => { if (!calHist.length) return; if (!(await ask(`Effacer tout l'historique d'étalonnage (${calHist.length} saut${calHist.length > 1 ? 's' : ''}) ? Ta manœuvre ne change pas.`))) return; calHist = []; saveHist(); renderHist(); redraw(); toast('Historique d\'étalonnage effacé'); }); /* v3.32.1 */
$('calApplyAvg').addEventListener('click', () => { const s = calStats(); if (!s.n) return;
  applyCalibValues({ S: s.Sb ? { back: Math.round(s.Sb.m), side: Math.round(s.Ss.m) } : null, R: s.Rb ? { back: Math.round(s.Rb.m) } : null }, { t1: s.t1.m, t2: s.t2.m }, `la moyenne de ${s.n} saut${s.n > 1 ? 's' : ''}`); });
/* nuage sur la carte (onglet Manœuvre ouvert) : sauts cochés placés à la porte d'entrée du 1er sens affiché, avec la manœuvre actuelle */
let calCloud = null;
function drawCalCloud() {
  if (calCloud) { map.removeLayer(calCloud); calCloud = null; }
  if ($('sheet').classList.contains('hidden') || lastTab !== 'pilote' || !hasGates()) return;
  const c = configs()[0]; if (!c) return;
  const sel = calSel && calHist.find(e => e.id === calSel), on = calHist.filter(e => e.on || e === sel); if (!on.length) return;
  const g = Geo.turnGeom(Object.assign({}, current.params, { heading: c.heading, turn: c.turn })), at = (back, side) => Geo.fromLocal(c.gate, { x: -back * g.f.x + g.side * side * g.r.x, y: -back * g.f.y + g.side * side * g.r.y });
  calCloud = L.layerGroup().addTo(map); const s = calStats(), dim = sel ? .22 : .9;
  const pt = (ll, col, e) => { const me = sel && e === sel;
    L.circleMarker(LL(ll), { radius: me ? 7 : 4, color: me ? '#fff' : '#111', weight: me ? 2.5 : 1, opacity: me || !sel ? 1 : .35, fillColor: col, fillOpacity: me ? 1 : dim, interactive: false }).addTo(calCloud);
    const hit = L.circleMarker(LL(ll), { radius: 14, stroke: false, fillOpacity: 0, interactive: true, bubblingMouseEvents: false }).addTo(calCloud); /* zone de toucher plus grande que le point */
    hit.on('click', ev => { if (ev.originalEvent) L.DomEvent.stop(ev.originalEvent); calSelect(e.id, true); }); };
  on.forEach(e => { const z = calZero(e); if (z.S) pt(at(z.S.back, z.S.side), CFG_COLORS.setup, e); if (z.R) pt(at(z.R.back, 0), CFG_COLORS.rec, e); });
  if (s.Sb) L.circleMarker(LL(at(s.Sb.m, s.Ss.m)), { radius: 8, color: '#fff', weight: 2.5, opacity: sel ? .35 : 1, fillColor: CFG_COLORS.setup, fillOpacity: sel ? .22 : .9, interactive: false }).addTo(calCloud);
  if (s.Rb) L.circleMarker(LL(at(s.Rb.m, 0)), { radius: 8, color: '#fff', weight: 2.5, opacity: sel ? .35 : 1, fillColor: CFG_COLORS.rec, fillOpacity: sel ? .22 : .9, interactive: false }).addTo(calCloud);
}
renderHist();
$('btnCalib').addEventListener('click', startCalib);
