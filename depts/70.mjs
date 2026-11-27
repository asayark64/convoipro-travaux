// Haute-Saône : PDF hebdomadaire « Gênes à la circulation » publié sur https://www.haute-saone.fr/infos-routes/
// La page liste les semaines en cartes <article class="pub-card" data-date="AAAAMMJJ" … url: '/wp-content/…pdf'>.
// On lit le PDF de la semaine en cours (et celui de la suivante s'il est déjà en ligne, publié le jeudi).
// Le tableau est reconstitué avec le quadrillage dessiné (traits horizontaux = lignes, verticaux = colonnes).
// Règle : SEUL le fichier de la semaine en cours fait foi (les dates « prévisionnelles » sont réécrites chaque
// semaine et une entrée peut disparaître avant la fin annoncée) : on ne reporte jamais un ancien fichier.
import { communesDuDept, nomCommuneNorm } from "../lib/commun.mjs";

export const info = { dept: "70", nom: "Gênes à la circulation 70", source: "https://www.haute-saone.fr/infos-routes/" };
const BASE = "https://www.haute-saone.fr";

let pdfjs = null;
const norm = (s) => String(s).normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase();

// Traits du quadrillage (rectangles fins et segments), coordonnées ramenées dans l'espace de la page.
async function grille(page) {
  const OPS = pdfjs.OPS, ol = await page.getOperatorList();
  const H = [], V = [], pile = [];
  let ctm = [1, 0, 0, 1, 0, 0];
  const mul = (m, n) => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
  const app = (x, y) => [ctm[0] * x + ctm[2] * y + ctm[4], ctm[1] * x + ctm[3] * y + ctm[5]];
  for (let i = 0; i < ol.fnArray.length; i++) {
    const fn = ol.fnArray[i], a = ol.argsArray[i];
    if (fn === OPS.save) pile.push(ctm.slice());
    else if (fn === OPS.restore) ctm = pile.pop() || [1, 0, 0, 1, 0, 0];
    else if (fn === OPS.transform) ctm = mul(ctm, a);
    else if (fn === OPS.constructPath) {
      const [ops, args] = a;
      let k = 0, cur = null;
      for (const op of ops) {
        if (op === OPS.rectangle) {
          const [x, y, w, h] = args.slice(k, k + 4); k += 4;
          const [x1, y1] = app(x, y), [x2, y2] = app(x + w, y + h);
          if (Math.abs(y2 - y1) < 2.5 && Math.abs(x2 - x1) > 5) H.push((y1 + y2) / 2);
          else if (Math.abs(x2 - x1) < 2.5 && Math.abs(y2 - y1) > 5) V.push((x1 + x2) / 2);
        } else if (op === OPS.moveTo) { cur = app(args[k], args[k + 1]); k += 2; }
        else if (op === OPS.lineTo) {
          const p = app(args[k], args[k + 1]); k += 2;
          if (cur && Math.abs(p[1] - cur[1]) < 1 && Math.abs(p[0] - cur[0]) > 5) H.push(p[1]);
          else if (cur && Math.abs(p[0] - cur[0]) < 1 && Math.abs(p[1] - cur[1]) > 5) V.push(p[0]);
          cur = p;
        } else if (op === OPS.curveTo) k += 6;
        else if (op === OPS.curveTo2 || op === OPS.curveTo3) k += 4;
      }
    }
  }
  return { ys: [...new Set(H.map((y) => Math.round(y * 10) / 10))].sort((a, b) => b - a), xs: [...new Set(V.map((x) => Math.round(x)))].sort((a, b) => a - b) };
}

const MOIS = { janvier: 1, fevrier: 2, mars: 3, avril: 4, mai: 5, juin: 6, juillet: 7, aout: 8, septembre: 9, octobre: 10, novembre: 11, decembre: 12 };
const reDate = /(\d{1,2}|1er)\s+(janvier|f[ée]vrier|mars|avril|mai|juin|juillet|ao[uû]t|septembre|octobre|novembre|d[ée]cembre)\s+(\d{4})/gi;
const dates = (s) => [...String(s).matchAll(reDate)].map((m) => ({ a: +m[3], m: MOIS[norm(m[2]).toLowerCase()], j: m[1] === "1er" ? 1 : +m[1] }));

export async function lireTableau(octets) {
  pdfjs ??= await import("pdfjs-dist/legacy/build/pdf.mjs");
  const doc = await pdfjs.getDocument({ data: new Uint8Array(octets), verbosity: 0, isEvalSupported: false, disableFontFace: true }).promise;
  let periode = null, section = null;
  const lignesOut = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const items = (await page.getTextContent()).items.filter((i) => i.str && i.str.trim()).map((i) => ({ s: i.str, x: i.transform[4], y: i.transform[5], h: Math.abs(i.transform[3]) || 8 }));
    if (!periode) { const d = dates(items.map((i) => i.s).join(" ").replace(/du (\d{1,2}(?:er)? \p{L}+) au (\d{1,2}(?:er)? \p{L}+) (\d{4})/u, "du $1 $3 au $2 $3")); if (d.length >= 2) periode = [d[0], d[1]]; }
    const { ys, xs } = await grille(page);
    if (ys.length < 3 || xs.length < 3) continue;
    const cel = new Map();
    for (const it of items) {
      const yr = it.y + it.h * 0.3, xr = it.x + 1;
      const r = ys.findIndex((y, k) => k < ys.length - 1 && yr <= y && yr > ys[k + 1]);
      const c = xs.findIndex((x, k) => k < xs.length - 1 && xr >= x && xr < xs[k + 1]);
      if (r < 0 || c < 0) { if (/INTERDICTION DE CIRCULER|CIRCULATION ALTERNEE|CIRCULATION SOUS CHANTIER/.test(norm(it.s))) section = it.s.trim(); continue; }
      const k = r + ":" + c;
      if (!cel.has(k)) cel.set(k, []);
      cel.get(k).push(it);
    }
    const txt = (r, c) => {
      if (c === undefined) return [];
      const its = (cel.get(r + ":" + c) || []).sort((a, b) => b.y - a.y || a.x - b.x), L = [];
      for (const it of its) { const l = L.find((z) => Math.abs(z.y - it.y) <= 2.5); if (l) l.t.push(it); else L.push({ y: it.y, t: [it] }); }
      return L.sort((a, b) => b.y - a.y).map((l) => l.t.sort((a, b) => a.x - b.x).map((t) => t.s).join(" ").replace(/\s+/g, " ").trim()).filter(Boolean);
    };
    let rEnt = -1;
    const col = {};
    for (let r = 0; r < ys.length - 1 && rEnt < 0; r++) {
      const cells = xs.slice(0, -1).map((_, c) => norm(txt(r, c).join(" ")));
      if (!cells.some((t) => t.includes("CANTON"))) {
        for (const t of cells) if (/INTERDICTION DE CIRCULER|CIRCULATION ALTERNEE|CIRCULATION SOUS CHANTIER/.test(t)) section = t;
        continue;
      }
      rEnt = r;
      cells.forEach((t, c) => {
        if (t.includes("CANTON")) col.canton = c; else if (t.includes("COMMUNE")) col.commune = c; else if (/R\.?\s?D\.?/.test(t) && t.length < 8) col.rd = c;
        else if (t.includes("LOCALISATION")) col.loc = c; else if (t.includes("NATURE")) col.nature = c; else if (t.includes("DEBUT")) col.debut = c; else if (t.includes("FIN")) col.fin = c;
      });
    }
    if (rEnt < 0) continue;
    for (let r = rEnt + 1; r < ys.length - 1; r++) {
      const b = { communes: txt(r, col.commune), rd: txt(r, col.rd), loc: txt(r, col.loc), nature: txt(r, col.nature), debut: txt(r, col.debut), fin: txt(r, col.fin) };
      if (!Object.values(b).some((v) => v.length)) continue;
      const recolle = (a) => a.join(" ").replace(/(\p{L})- (\p{L})/gu, "$1-$2");
      const dd = dates(b.debut.join(" ")), df = dates(b.fin.join(" "));
      let fin = df[0] || null;
      if (dd.length >= 2 && !fin) fin = dd[dd.length - 1]; // deux dates dans un seul morceau, ou liste de nuits
      lignesOut.push({ section: section ? norm(section) : "", communes: b.communes, rd: b.rd, localisation: recolle(b.loc), nature: recolle(b.nature), debut: dd[0] || null, fin,
        horaires: dd.length > 2 || /\d{1,2}h/.test(b.debut.join(" ") + b.fin.join(" ")) ? (b.debut.join(" ") + " " + b.fin.join(" ")).replace(/\s+/g, " ").trim() : "" });
    }
  }
  await doc.destroy();
  return { periode, lignes: lignesOut };
}

function resoudre(liste, nom, voisins = []) {
  const k = nomCommuneNorm(String(nom).replace(/\([^)]*\)/g, " ").replace(/\s*\/\s*/g, " sur "));
  if (!k) return null;
  const sa = (s) => s.replace(/^(LE|LA|LES|L)\s+/, "");
  let c = liste.filter((x) => x.n === k);
  if (!c.length) c = liste.filter((x) => sa(x.n) === sa(k));
  if (!c.length) c = liste.filter((x) => x.n.startsWith(k + " ")); // nom court : ESSERTENNE → Essertenne-et-Cecey
  const mots = k.split(" ");
  if (!c.length && mots.length > 1) c = liste.filter((x) => { let i = 0; for (const w of x.n.split(" ")) if (w === mots[i]) i++; return i === mots.length; });
  if (!c.length) return null;
  if (c.length > 1 && voisins.length) { // SAINT-LOUP : le candidat le plus proche des autres communes de la ligne
    const d = (x) => Math.min(...voisins.map((v) => Math.hypot(x.c[0] - v.c[0], (x.c[1] - v.c[1]) * 0.7)));
    c.sort((a, b) => d(a) - d(b));
  }
  return c[0];
}

export async function collecter(o) {
  const html = await o.requete(info.source);
  if (!html) throw new Error("page infos-routes illisible");
  const cartes = [...html.matchAll(/<article[^>]*class="pub-card[^"]*"[^>]*data-date="(\d{8})"[\s\S]*?url:\s*'([^']+\.pdf)'/g)]
    .map((m) => ({ lundi: new Date(+m[1].slice(0, 4), +m[1].slice(4, 6) - 1, +m[1].slice(6, 8)), url: m[2].startsWith("http") ? m[2] : BASE + m[2] }))
    .sort((a, b) => a.lundi - b.lundi);
  const auj = new Date(); auj.setHours(0, 0, 0, 0);
  const enCours = cartes.find((c) => c.lundi <= auj && auj < new Date(c.lundi.getTime() + 7 * 86400000));
  const suivante = cartes.find((c) => c.lundi > auj);
  if (!enCours) console.error("  ! 70 : pas de PDF pour la semaine en cours — rien n'est repris d'une semaine passée");
  const liste = await communesDuDept("70");
  const lues = [];
  for (const c of [enCours, suivante].filter(Boolean)) {
    const octets = await o.requete(c.url, { type: "octets" });
    if (!octets) continue;
    const { lignes } = await lireTableau(octets);
    const nn = (c.url.match(/semaine-(\d+)/i) || [])[1] || "";
    for (const l of lignes) lues.push({ ...l, lundi: c.lundi, doc: { name: `Gênes semaine ${nn}`, href: c.url }, courante: c === enCours });
  }
  // Une même gêne dans les deux fichiers : la semaine en cours fait foi
  const cle = (l) => [l.section.slice(0, 20), l.communes.join("+"), l.rd.join("+")].join("|");
  const dejaCourante = new Set(lues.filter((l) => l.courante).map(cle));
  const retenues = lues.filter((l) => l.courante || !dejaCourante.has(cle(l))).filter((l) => l.fin);
  const routes = [...new Set(retenues.flatMap((l) => l.rd).map((r) => o.routePR("D" + r.replace(/\s/g, ""))).filter(Boolean))];
  await o.chargerPR(routes);
  const out = [], stats = { route: 0, commune: 0, sans: 0 }, ids = new Set();
  for (const l of retenues) {
    const lieux = [];
    for (const n of l.communes) { const x = resoudre(liste, n, lieux); if (x) lieux.push(x); }
    const rts = l.rd.map((r) => o.routePR("D" + r.replace(/\s/g, ""))).filter(Boolean);
    let pos = null;
    for (const x of lieux) { for (const r of rts) { const p = o.prProche(r, x.c); if (p) { pos = { lat: p[0], lon: p[1] }; break; } } if (pos) break; }
    if (pos) stats.route++;
    else if (lieux[0]) { pos = { lat: lieux[0].c[0], lon: lieux[0].c[1], approx: true }; stats.commune++; }
    else { stats.sans++; continue; }
    const section = l.section.includes("INTERDICTION") ? "Interdiction de circuler" : l.section.includes("ALTERNEE") ? "Circulation alternée" : "Circulation sous chantier ou gêne localisée";
    const debut = l.debut || { a: l.lundi.getFullYear(), m: l.lundi.getMonth() + 1, j: l.lundi.getDate() };
    const voies = l.rd.map((r) => (/^d/.test(r) ? "RD " + r : r)).join(" / ");
    const texte = [section, l.nature, l.horaires ? `dates : ${l.horaires}` : "", voies, l.localisation, l.communes.join(", ")].filter(Boolean).join(" — ");
    let id = "70-" + norm([l.section.slice(0, 12), l.rd.join("-"), l.communes[0] || "", l.nature.slice(0, 24)].join("-")).replace(/[^A-Z0-9]+/g, "-").replace(/^-|-$/g, "");
    for (let n = 2; ids.has(id); n++) id = id.replace(/~d+$/, "") + "~" + n;
    ids.add(id);
    const mesure = l.section.includes("INTERDICTION") ? "circulation interdite" : l.section.includes("ALTERNEE") ? "circulation alternee" : l.nature;
    out.push(o.entree({
      id, lat: pos.lat, lon: pos.lon, trace: null, route: rts[0] || null,
      type: o.natureDansTexte(mesure), texte,
      debut: o.debutJour(debut), fin: o.finJour(l.fin), docs: [l.doc], approx: !!pos.approx,
    }));
  }
  console.log(`  70 : semaine en cours ${enCours ? enCours.url.split("/").pop() : "ABSENTE"}${suivante ? ", suivante " + suivante.url.split("/").pop() : ""} ; ${lues.length} lignes lues, ${retenues.length} retenues, positions ${JSON.stringify(stats)}`);
  return out;
}
