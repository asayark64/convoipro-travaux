// Outils communs du robot : téléchargement poli, texte des PDF (et des scans par OCR), dates en
// français, positions par point de repère (PR) et par commune, entrées au format de ConvoiPro.
//
// Chaque module de département (depts/<dd>.mjs) exporte :
//   export const info = { dept: "59", nom: "Arrêtés de circulation 59", source: "https://…" };
//   export async function collecter(o) { …; return [o.entree({…}), …]; }
// où `o` est l'objet construit par outils(dept) ci-dessous.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync, readdirSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const UA = "Mozilla/5.0 (compatible; ConvoiPro-travaux/1.0; +https://github.com/)";

// ── Téléchargement ────────────────────────────────────────────────────────────
// Une file par serveur, avec un écart minimal entre deux requêtes : documents.lenord.fr renvoie
// 403 au-delà d'environ 2 requêtes par seconde. Par défaut 400 ms, réglable par hôte.
const ECARTS = { "documents.lenord.fr": 1200 };
const files = new Map();
function tour(hote) {
  const ecart = ECARTS[hote] ?? 400;
  const avant = files.get(hote) || Promise.resolve();
  const p = avant.then(() => new Promise((r) => setTimeout(r, ecart)));
  files.set(hote, p);
  return avant;
}
export function regleEcart(hote, ms) { ECARTS[hote] = ms; }
// type : "texte" | "octets" | "json". null en cas d'échec définitif (après `essais` tentatives).
export async function requete(url, { methode = "GET", corps, entetes = {}, type = "texte", essais = 3, delaiMs = 60000 } = {}) {
  const hote = new URL(url).host;
  for (let n = 1; n <= essais; n++) {
    await tour(hote);
    try {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), delaiMs);
      const res = await fetch(url, { method: methode, body: corps, headers: { "User-Agent": UA, ...entetes }, signal: ctrl.signal });
      clearTimeout(t);
      if (res.status === 404) return null;
      if (!res.ok) throw new Error("HTTP " + res.status);
      if (type === "octets") return new Uint8Array(await res.arrayBuffer());
      if (type === "json") return await res.json();
      return await res.text();
    } catch (e) {
      if (n === essais) { console.error(`  ! ${url} : ${e.message}`); return null; }
      await new Promise((r) => setTimeout(r, 2000 * n));
    }
  }
  return null;
}

// ── PDF ───────────────────────────────────────────────────────────────────────
let pdfjs = null;
// Texte d'un PDF, reconstitué en lignes (même hauteur à ±45 % du corps), de haut en bas puis de
// gauche à droite. `scanne` : presque aucun texte, c'est une image (voir ocr).
export async function pdfTexte(octets, { pagesMax = 6 } = {}) {
  pdfjs ??= await import("pdfjs-dist/legacy/build/pdf.mjs");
  const doc = await pdfjs.getDocument({ data: new Uint8Array(octets), verbosity: 0, isEvalSupported: false, disableFontFace: true, useSystemFonts: false }).promise;
  const pages = [];
  for (let p = 1; p <= Math.min(doc.numPages, pagesMax); p++) {
    const page = await doc.getPage(p);
    const tc = await page.getTextContent();
    const items = tc.items.filter((i) => i.str && i.str.trim()).map((i) => ({ s: i.str, x: i.transform[4], y: i.transform[5], w: i.width, h: Math.abs(i.transform[3]) || i.height || 8 }));
    items.sort((a, b) => b.y - a.y || a.x - b.x);
    const lignes = [];
    for (const it of items) {
      const L = lignes.find((l) => Math.abs(l.y - it.y) <= Math.max(2, it.h * 0.45));
      if (L) L.f.push(it); else lignes.push({ y: it.y, f: [it] });
    }
    pages.push({ items, lignes: lignes.map((l) => l.f.sort((a, b) => a.x - b.x).map((f) => f.s).join(" ").replace(/\s+/g, " ").trim()).filter(Boolean) });
  }
  const texte = pages.map((p) => p.lignes.join("\n")).join("\n\f\n");
  // Un scan tamponné porte quand même ~175 caractères de texte (« Conformément aux dispositions… »,
  // Gers) : on exige un vrai volume ET le mot « article » pour le croire lisible.
  const n = texte.replace(/\s/g, "").length;
  return { nbPages: doc.numPages, pages, texte, scanne: n < 300 * Math.min(pages.length, 2) || !/article/i.test(texte) };
}

// ── OCR (PDF scannés) ─────────────────────────────────────────────────────────
// Sur le serveur du robot (Ubuntu) : pdftoppm (poppler) + tesseract en français, installés par le
// workflow. Absents (poste Windows de développement) : renvoie null, le module décide quoi faire.
const aOutil = (nom) => spawnSync(process.platform === "win32" ? "where" : "which", [nom]).status === 0;
export const ocrDisponible = aOutil("tesseract") && aOutil("pdftoppm");
export function ocr(octets, { premiere = 1, pagesMax = 2, dpi = 200 } = {}) {
  if (!ocrDisponible) return null;
  const dir = mkdtempSync(join(tmpdir(), "ocr-"));
  try {
    writeFileSync(join(dir, "doc.pdf"), octets);
    spawnSync("pdftoppm", ["-r", String(dpi), "-png", "-f", String(premiere), "-l", String(premiere + pagesMax - 1), join(dir, "doc.pdf"), join(dir, "p")], { timeout: 60000 * pagesMax });
    const imgs = readdirSync(dir).filter((f) => f.endsWith(".png")).sort();
    return imgs.map((f) => spawnSync("tesseract", [join(dir, f), "stdout", "-l", "fra", "--psm", "6"], { encoding: "utf8", timeout: 120000 }).stdout || "").join("\n\f\n");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
// Texte d'un PDF quel qu'il soit : texte embarqué, sinon OCR. { texte, source: "texte"|"ocr"|null }
export async function texteDocument(octets, opts = {}) {
  let r;
  try { r = await pdfTexte(octets, opts); } catch { r = null; }
  if (r && !r.scanne) return { texte: r.texte, source: "texte", pdf: r };
  const t = ocr(octets, opts);
  return t && t.replace(/\s/g, "").length > 80 ? { texte: t, source: "ocr", pdf: r } : { texte: r?.texte || "", source: null, pdf: r };
}

// ── Texte ─────────────────────────────────────────────────────────────────────
export const sansAccents = (s) => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "");
export const espaces = (s) => String(s ?? "").replace(/\s+/g, " ").trim();
export function sansHtml(v) {
  return espaces(String(v ?? "").replace(/<br\s*\/?>/gi, " · ").replace(/<\/(p|div|li)>/gi, " · ").replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/g, " ").replace(/&#0?39;|&apos;|&rsquo;/g, "'").replace(/&quot;/g, "\"").replace(/&eacute;/g, "é").replace(/&egrave;/g, "è")
    .replace(/&agrave;/g, "à").replace(/&ccedil;/g, "ç").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&amp;/g, "&"))
    .replace(/\s*·\s*(·\s*)+/g, " · ").replace(/^\s*·\s*|\s*·\s*$/g, "");
}

// ── Dates ─────────────────────────────────────────────────────────────────────
// Heure de Paris : le workflow fixe TZ=Europe/Paris, et run.mjs le force aussi en local.
export function isoLocal(a, m, j, h = 0, mi = 0) {
  if (!(a >= 2000 && a <= 2100 && m >= 1 && m <= 12 && j >= 1 && j <= 31)) return null;
  const d = new Date(a, m - 1, j, h, mi);
  return Number.isNaN(d.getTime()) || d.getDate() !== j ? null : d.toISOString();
}
export const MOIS = { janvier: 1, janv: 1, fevrier: 2, fevr: 2, fev: 2, mars: 3, avril: 4, avr: 4, mai: 5, juin: 6, juillet: 7, juil: 7, aout: 8, septembre: 9, sept: 9, octobre: 10, oct: 10, novembre: 11, nov: 11, decembre: 12, dec: 12 };
const NOMS_MOIS = Object.keys(MOIS).sort((a, b) => b.length - a.length).join("|");
const JOURS = "(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)\\s+";
// Toutes les dates d'un texte, dans l'ordre : « lundi 5 octobre 2026 », « 1er octobre », « 05/10/2026 »,
// « du 8 au 9 octobre », « 30 nov. 2026 ». Année manquante : celle de la date suivante qui en a une
// (moins un si le mois est plus tardif), sinon `anneeDefaut`. Renvoie [{ a, m, j, pos }].
export function trouverDates(texte, anneeDefaut = new Date().getFullYear()) {
  // « 1 er octobre » (espace avant « er »), fréquent dans les PDF.
  const t = sansAccents(espaces(texte)).toLowerCase().replace(/\b(\d{1,2})\s+er\b/g, "$1er");
  const brut = [];
  for (const m of t.matchAll(/\b(\d{1,2})[\/.](\d{1,2})[\/.](\d{2,4})\b/g)) {
    const a = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
    if (Number(m[2]) >= 1 && Number(m[2]) <= 12 && Number(m[1]) >= 1 && Number(m[1]) <= 31) brut.push({ j: Number(m[1]), m: Number(m[2]), a, pos: m.index });
  }
  for (const m of t.matchAll(new RegExp(`\\b(\\d{1,2})(?:er)?\\s+(${NOMS_MOIS})\\.?(?:\\s+(\\d{4}))?`, "g"))) {
    brut.push({ j: Number(m[1]), m: MOIS[m[2]], a: m[3] ? Number(m[3]) : null, pos: m.index });
  }
  for (const m of t.matchAll(new RegExp(`\\b(?:du|entre le|les?)\\s+(?:${JOURS})?(\\d{1,2})(?:er)?\\s+(?:au|et le|et|a)\\s+(?:${JOURS})?(\\d{1,2})(?:er)?\\s+(${NOMS_MOIS})\\.?(?:\\s+(\\d{4}))?`, "g"))) {
    brut.push({ j: Number(m[1]), m: MOIS[m[3]], a: m[4] ? Number(m[4]) : null, pos: m.index });
  }
  brut.sort((x, y) => x.pos - y.pos);
  for (let i = 0; i < brut.length; i++) {
    if (brut[i].a) continue;
    const suiv = brut.slice(i + 1).find((d) => d.a);
    brut[i].a = suiv ? (suiv.m < brut[i].m ? suiv.a - 1 : suiv.a) : anneeDefaut;
  }
  const vus = new Set();
  return brut.filter((d) => d.a >= 2000 && d.a <= 2100).filter((d) => { const k = `${d.a}-${d.m}-${d.j}@${d.pos}`; if (vus.has(k)) return false; vus.add(k); return true; });
}
export const debutJour = (d) => (d ? isoLocal(d.a, d.m, d.j, 0, 0) : null);
export const finJour = (d) => (d ? isoLocal(d.a, d.m, d.j, 23, 59) : null);

// ── Routes et points de repère (PR) ───────────────────────────────────────────
// Référentiel IGN BD TOPO (couche point_de_repere), fourni par les Départements eux-mêmes.
// « RD 939 », « D939A », « RD 40 E1 » -> « D939 », « D939A », « D40E1 ».
export function routePR(v) {
  const m = String(v ?? "").toUpperCase().replace(/[\s._-]+/g, "").match(/^R?([DN])0*(\d{1,4}[A-Z]{0,2}\d{0,2})$/);
  return m ? m[1] + m[2] : null;
}
// Toutes les routes citées : « RD 939 », « RD939 », « D 32 », « la D937 ». Sans doublon, dans l'ordre.
export function routesDansTexte(v) {
  const out = [];
  // « RD 939 », « RD N° 835 », « RDN° 52 », « route départementale n° 6 ».
  const t = String(v ?? "").replace(/route\s+d[ée]partementale/gi, "RD");
  for (const m of t.matchAll(/(?:^|[^A-Za-z0-9])R?\.?D\.?\s?(?:[Nn]\s?°\s?)?0*(\d{1,4}[A-Z]?\d?)(?![0-9])/g)) {
    const r = "D" + m[1].toUpperCase();
    if (!out.includes(r)) out.push(r);
  }
  return out;
}
// « 12+350 », « PR 12 + 350 », « P.R. 02+640 » -> [{ pr, plus }].
export function prDansTexte(v) {
  return [...String(v ?? "").matchAll(/(?:^|[^\d+])(\d{1,3})\s*\+\s*(\d{1,4})(?!\d)/g)].map((m) => ({ pr: Number(m[1]), plus: Number(m[2]) })).filter((p) => p.pr < 900);
}
const prParRoute = new Map();
const WFS = "https://data.geopf.fr/wfs/ows?SERVICE=WFS&VERSION=2.0.0&REQUEST=GetFeature&TYPENAMES=BDTOPO_V3:point_de_repere&OUTPUTFORMAT=application/json&SRSNAME=EPSG:4326&COUNT=20000&PROPERTYNAME=route,numero,abscisse,cote,geometrie&CQL_FILTER=";
export async function chargerPR(dept, routes) {
  const manquantes = [...new Set(routes.filter(Boolean))].filter((r) => !prParRoute.has(`${dept}|${r}`));
  for (let i = 0; i < manquantes.length; i += 40) {
    const lot = manquantes.slice(i, i + 40);
    const cql = `code_insee_du_departement='${dept}' AND type_de_pr IN ('PR','PR0','PRF') AND route IN (${lot.map((r) => `'${r}'`).join(",")})`;
    const j = await requete(WFS + encodeURIComponent(cql), { type: "json" });
    if (!j) continue;
    const rang = { U: 0, D: 1, G: 2 };
    const vus = new Map();
    for (const f of j.features || []) {
      const p = f.properties || {}, c = f.geometry?.coordinates, n = Number(p.numero);
      if (!Array.isArray(c) || !Number.isFinite(n) || !p.route) continue;
      const m = vus.get(p.route) || new Map();
      vus.set(p.route, m);
      const r = rang[p.cote] ?? 3, deja = m.get(n);
      if (!deja || r < deja.r) m.set(n, { lat: c[1], lon: c[0], abs: Number.isFinite(p.abscisse) ? p.abscisse : null, r });
    }
    for (const r of lot) prParRoute.set(`${dept}|${r}`, vus.get(r) || new Map());
  }
}
const distM = (a, b) => Math.hypot((b[1] - a[1]) * Math.cos((a[0] * Math.PI) / 180) * 111320, (b[0] - a[0]) * 110540);
export function positionPR(dept, route, pr, plus = 0) {
  const m = prParRoute.get(`${dept}|${route}`), a = m?.get(pr);
  if (!a) return null;
  const b = m.get(pr + 1);
  if (!plus || !b) return [a.lat, a.lon];
  const long = a.abs != null && b.abs != null && b.abs > a.abs ? b.abs - a.abs : distM([a.lat, a.lon], [b.lat, b.lon]);
  const f = long > 0 ? Math.min(1, plus / long) : 0;
  return [a.lat + (b.lat - a.lat) * f, a.lon + (b.lon - a.lon) * f];
}
// Tronçon du PR `de` au PR `a` en suivant les PR intermédiaires : [[ [lat, lon], … ]] ou null.
export function tracePR(dept, route, de, a) {
  const m = prParRoute.get(`${dept}|${route}`);
  const p1 = positionPR(dept, route, de.pr, de.plus), p2 = positionPR(dept, route, a.pr, a.plus);
  if (!m || !p1 || !p2) return null;
  const [lo, hi] = de.pr <= a.pr ? [de.pr, a.pr] : [a.pr, de.pr];
  const milieu = [];
  for (let n = lo + 1; n <= hi; n++) { const r = m.get(n); if (r) milieu.push([r.lat, r.lon]); }
  const pts = [p1, ...(de.pr <= a.pr ? milieu : milieu.reverse()), p2];
  return pts.length >= 2 && distM(pts[0], pts[pts.length - 1]) > 5 ? [pts] : null;
}
// Point de la route le plus proche d'un lieu (centre de commune), à moins de 5 km.
export function prProche(dept, route, lieu) {
  let mieux = null, dMin = 5000;
  for (const r of prParRoute.get(`${dept}|${route}`)?.values() || []) {
    const d = distM(lieu, [r.lat, r.lon]);
    if (d < dMin) { dMin = d; mieux = [r.lat, r.lon]; }
  }
  return mieux;
}

// ── Communes ──────────────────────────────────────────────────────────────────
const communesParDept = new Map();
export const nomCommuneNorm = (v) => sansAccents(v).toUpperCase().replace(/\bST(E?)\b\.?/g, "SAINT$1").replace(/[^A-Z]+/g, " ").trim();
export async function communesDuDept(dept) {
  if (communesParDept.has(dept)) return communesParDept.get(dept);
  const j = await requete(`https://geo.api.gouv.fr/departements/${dept}/communes?fields=nom,centre`, { type: "json" });
  const l = (j || []).filter((x) => x?.centre?.coordinates).map((x) => ({ nom: x.nom, n: nomCommuneNorm(x.nom), c: [x.centre.coordinates[1], x.centre.coordinates[0]] }));
  if (l.length) communesParDept.set(dept, l);
  return l;
}
// Première commune reconnue dans un texte : { nom, c: [lat, lon] } ou null. Nom exact morceau par
// morceau (article retiré au besoin), sinon le plus long nom de commune écrit dans le texte.
export async function communeDansTexte(dept, texte) {
  const liste = await communesDuDept(dept);
  if (!liste.length || !String(texte || "").trim()) return null;
  const sansArticle = (s) => s.replace(/^(LE|LA|LES|L)\s+/, "");
  for (const morceau of String(texte).split(/\r?\n|,|;|\/|\(|\)|\s+et\s+/i)) {
    const n = nomCommuneNorm(morceau);
    if (!n) continue;
    const x = liste.find((y) => y.n === n) || liste.find((y) => sansArticle(y.n) === sansArticle(n));
    if (x) return x;
  }
  const t = ` ${nomCommuneNorm(texte)} `;
  let mieux = null;
  for (const x of liste) if (x.n.length >= 4 && t.includes(` ${x.n} `) && (!mieux || x.n.length > mieux.n.length)) mieux = x;
  return mieux;
}

// ── Nature de la gêne ─────────────────────────────────────────────────────────
const NATURES = [
  [/route\s+barree|route\s+fermee|fermeture\s+(totale|de la route|de la (?:rd|d)\s?\d)|interdi\w+\s+a\s+(toute\s+)?la\s+circulation|coupure/, "Route barrée"],
  [/interruption\s+de\s+(?:la\s+)?circulation/, "Route barrée"],
  [/interdiction\s+de\s+circuler/, "Circulation interdite"],
  [/circulation\b[^.]{0,40}\binterdite/, "Circulation interdite"],
  [/altern/, "Circulation alternée"],
  [/deviation|deviee/, "Déviation"],
  [/basculement/, "Basculement de chaussée"],
  [/retrecissement|chaussee\s+retrecie|voie\s+reduite|neutralisation|circulation\s+restreinte|sens\s+unique/, "Circulation restreinte"],
  [/limitation\s+de\s+tonnage|interdit\w*\s+aux\s+vehicules\s+de\s+plus\s+de\s+\d/, "Limitation de tonnage"],
  [/vitesse\s+limitee|limitation\s+de\s+vitesse/, "Vitesse limitée"],
];
export function natureDansTexte(v) {
  const x = sansAccents(v).toLowerCase();
  for (const [re, l] of NATURES) if (re.test(x)) return l;
  return "Travaux";
}

// ── Entrée au format ConvoiPro ────────────────────────────────────────────────
// L'appli applique ensuite ses propres règles (chantier terminé écarté, restriction de gabarit
// chiffrée classée à part) : on lui transmet ce que dit l'arrêté, sans interprétation de plus.
export function entree(dept, o) {
  if (!Number.isFinite(o.lat) || !Number.isFinite(o.lon)) return null;
  return {
    id: String(o.id), lat: +o.lat.toFixed(6), lon: +o.lon.toFixed(6),
    trace: o.trace ? o.trace.map((seg) => seg.map(([la, lo]) => [+la.toFixed(6), +lo.toFixed(6)])) : null,
    route: o.route || null, type: o.type || null, texte: o.texte ? espaces(o.texte).slice(0, 1200) : null,
    debut: o.debut || null, fin: o.fin || null, docs: (o.docs || []).filter((d) => /^https?:\/\//.test(d.href)),
    approx: !!o.approx,
  };
}

// ── Mémoire entre deux nuits ──────────────────────────────────────────────────
// etat/<dd>.json : ce qui a déjà été lu (un arrêté publié ne change plus), pour ne télécharger
// que les nouveaux. `oublier` purge ce qui est terminé depuis plus de 30 jours.
export function memoire(dept) {
  const f = `etat/${dept}.json`;
  const m = existsSync(f) ? JSON.parse(readFileSync(f, "utf8")) : {};
  return {
    get: (k) => m[k],
    has: (k) => k in m,
    set: (k, v) => { m[k] = v; },
    cles: () => Object.keys(m),
    oublier: (k) => { delete m[k]; },
    enregistrer: () => writeFileSync(f, JSON.stringify(m)),
  };
}

export function outils(dept) {
  return {
    dept, requete, regleEcart, pdfTexte, ocr, ocrDisponible, texteDocument, sansAccents, espaces, sansHtml,
    isoLocal, trouverDates, debutJour, finJour, routePR, routesDansTexte, prDansTexte,
    chargerPR: (routes) => chargerPR(dept, routes), positionPR: (r, pr, plus) => positionPR(dept, r, pr, plus),
    tracePR: (r, de, a) => tracePR(dept, r, de, a), prProche: (r, lieu) => prProche(dept, r, lieu),
    communeDansTexte: (t) => communeDansTexte(dept, t), natureDansTexte,
    entree: (o) => entree(dept, o), memoire: memoire(dept),
  };
}
