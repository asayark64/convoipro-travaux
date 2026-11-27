// Pas-de-Calais : arrêtés de circulation publiés en PDF sur https://www.pasdecalais.fr/voirie-departementale
// Liste Drupal (12 arrêtés par page, du plus récent au plus ancien, ?page=N) → un PDF par arrêté
// (/download/file/<id>?key=<clé>, la clé vient de la liste). Le titre ne donne ni dates ni PR : on lit
// l'article 1 du PDF. Un arrêté publié ne change plus : mémoire par identifiant de fichier, on ne lit que
// les nouveaux, pages 1-2 seulement grâce aux requêtes Range (≈ 1/3 des octets, PDF de 940 Ko en moyenne).
// ~20 % des PDF sont des scans ou ont une police sans table Unicode : OCR si disponible, sinon « illisible ».
import { UA, communesDuDept, nomCommuneNorm } from "../lib/commun.mjs";

export const info = { dept: "62", nom: "Arrêtés de circulation 62", source: "https://www.pasdecalais.fr/voirie-departementale" };

const BASE = "https://www.pasdecalais.fr";
const PREMIERE_PASSE_JOURS = 125; // ≈ 4 mois : au-delà, presque plus rien n'est en vigueur (mesuré le 27/11/2026)
const PAGES_MAX = 60;
const MOIS_PUB = { "janv.": 1, "jan.": 1, "févr.": 2, "fév.": 2, "mars": 3, "mar.": 3, "avr.": 4, "mai": 5, "juin": 6, "juil.": 7, "jul.": 7, "aoû.": 8, "août": 8, "sep.": 9, "sept.": 9, "oct.": 10, "nov.": 11, "déc.": 12, "dec.": 12 };
const dec = (s) => String(s).replace(/&#0?39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/\s+/g, " ").trim();
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

// ── Liste ──────────────────────────────────────────────────────────────────────
function lireListe(html) {
  const out = [];
  for (const b of html.split('class="views-row').slice(1)) {
    const titre = (b.match(/<span\s+class="title__content"[^>]*>([\s\S]*?)<\/span>/) || [])[1];
    const lien = (b.match(/href="(\/download\/file\/(\d+)\?key=[^"]+)"/) || []);
    const pub = (b.match(/published-date">\s*Publié le (\d{1,2}) (\S+) (\d{4})/) || []);
    if (!titre || !lien[1] || !pub[1]) continue;
    const mo = MOIS_PUB[pub[2].toLowerCase()];
    out.push({ id: lien[2], titre: dec(titre), href: BASE + dec(lien[1]), publie: mo ? `${pub[3]}-${String(mo).padStart(2, "0")}-${pub[1].padStart(2, "0")}` : null });
  }
  return out;
}

// ── PDF : pages 1-2 par requêtes Range (repli : fichier entier) ─────────────────
let pdfjs = null;
let dernier = 0;
async function recup(url, entetes = {}) {
  const attente = dernier + 400 - Date.now(); // même politesse que requete() : 400 ms entre deux requêtes
  if (attente > 0) await pause(attente);
  dernier = Date.now();
  const r = await fetch(url, { headers: { "User-Agent": UA, ...entetes } });
  return { r, b: new Uint8Array(await r.arrayBuffer()) };
}
function lignes(items) {
  const its = items.filter((i) => i.str && i.str.trim()).map((i) => ({ s: i.str, x: i.transform[4], y: i.transform[5], h: Math.abs(i.transform[3]) || 8 }));
  its.sort((a, b) => b.y - a.y || a.x - b.x);
  const L = [];
  for (const it of its) { const l = L.find((z) => Math.abs(z.y - it.y) <= Math.max(2, it.h * 0.45)); if (l) l.f.push(it); else L.push({ y: it.y, f: [it] }); }
  return L.map((l) => l.f.sort((a, b) => a.x - b.x).map((f) => f.s).join(" ").replace(/\s+/g, " ").trim()).filter(Boolean);
}
async function textePages12(url) {
  pdfjs ??= await import("pdfjs-dist/legacy/build/pdf.mjs");
  const BLOC = 32768;
  let octets = 0;
  const { r, b } = await recup(url, { Range: `bytes=0-${BLOC - 1}` });
  octets += b.length;
  let src;
  const total = Number((r.headers.get("content-range") || "").split("/")[1]);
  if (r.status === 206 && total > 0) {
    const tr = new pdfjs.PDFDataRangeTransport(total, b);
    tr.requestDataRange = (de, a) => { recup(url, { Range: `bytes=${de}-${a - 1}` }).then(({ b }) => { octets += b.length; tr.onDataRange(de, b); }).catch(() => tr.onDataRange(de, new Uint8Array(a - de))); };
    src = { range: tr, rangeChunkSize: BLOC, disableAutoFetch: true, disableStream: true };
  } else if (r.ok) src = { data: b }; // serveur sans Range : fichier entier
  else throw new Error("HTTP " + r.status);
  const doc = await pdfjs.getDocument({ ...src, verbosity: 0, isEvalSupported: false, disableFontFace: true }).promise;
  const pages = [];
  for (let p = 1; p <= Math.min(2, doc.numPages); p++) pages.push(lignes((await (await doc.getPage(p)).getTextContent()).items));
  await doc.destroy();
  return { texte: pages.map((l) => l.join("\n")).join("\n"), octets };
}

// ── Analyse du texte d'un arrêté ────────────────────────────────────────────────
const RD = "((?:RD|D)\\s?\\d+[A-Z]*\\d*(?:\\s?GIR\\s?\\d+)?)";
function sections(t) {
  const out = [];
  const re = new RegExp(RD + "[^.;]{0,40}?(?:du\\s+PR\\s*(\\d+)\\s*\\+\\s*(\\d+)\\s+au\\s+PR\\s*(\\d+)\\s*\\+\\s*(\\d+)|au\\s+PR\\s*(\\d+)\\s*\\+\\s*(\\d+))", "gi");
  for (const m of t.matchAll(re)) {
    const route = m[1].replace(/\s/g, "").replace(/^RD/i, "D").toUpperCase();
    if (m[2] !== undefined) out.push({ route, de: { pr: +m[2], plus: +m[3] }, a: { pr: +m[4], plus: +m[5] } });
    else out.push({ route, de: { pr: +m[6], plus: +m[7] }, a: null });
  }
  return out;
}
function communesArticle(t) {
  const m = t.match(/(?:territoire|sur)\s+(?:de la commune|des communes)\s+(?:de\s+|d['’]\s*)([\s\S]+?)(?:,\s*(?:entre|le|les|du|pendant|aux|dans|\d)|\s+entre\s|\s+(?:le|les)\s+(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|\d)|\s+à compter|\s+pendant|\.)/i);
  if (!m) return [];
  return m[1].replace(/,\s*pour\b[\s\S]*$/i, "").replace(/(\p{L})-\s+(\p{L})/gu, "$1-$2")
    .split(/\s*,\s*|\s+et\s+(?:de\s+|d['’])?/).map((s) => s.trim().replace(/^communes?\s+(?:de\s+|d['’]\s*)/i, "")).filter((s) => s.length > 1);
}
function communesTitre(titre) {
  const m = titre.match(/Communes?\s+(?:de\s+|d['’]\s*|du\s+)?(.+?)(?:\s+-|-\s+|\s*\.\.\.|$)/i);
  return m ? m[1].split(/\s*,\s*|\s+et\s+/i).map((s) => s.trim()).filter(Boolean) : [];
}
export function analyser(o, texte, d) {
  const t = texte.replace(/\s+/g, " ");
  let a1 = (t.match(/Article\s*1(?:er)?\s*:?([\s\S]*?)Article\s*2/i) || [])[1];
  let a2 = (t.match(/Article\s*2\s*:?([\s\S]*?)Article\s*3/i) || [])[1] || "";
  if (!a1) return { lisible: false };
  const considerant = (t.match(/il convient de prendre des mesures[\s\S]*?ARR[ÊE]TE\b/i) || [""])[0];
  const an = Number(d.publie.slice(0, 4));
  // 2e modèle : article 1 = mesures, dates et PR dans le considérant
  if (/^\s*Cette réglementation consistera/i.test(a1)) { a2 = a1; a1 = considerant; }
  else if (!o.trouverDates(a1, an).length) a1 += " " + considerant;
  const dates = o.trouverDates(a1, an).sort((x, y) => x.a - y.a || x.m - y.m || x.j - y.j);
  const prolongation = /reconduites?\s+jusqu|prolong[ée]+s?\s+jusqu|prorog[ée]+s?\s+jusqu/i.test(a1);
  const [y, m, j] = d.publie.split("-").map(Number);
  const debut = prolongation && dates.length === 1 ? { a: y, m, j } : dates[0];
  const fin = dates[dates.length - 1];
  const horaires = (a1.match(/de\s+\d{1,2}h\d{0,2}\s+à\s+\d{1,2}h\d{0,2}/i) || [])[0] || "";
  const duree = (a1.match(/(\d+|une?|1\/2)\s+(journ[ée]es?|jours?|semaines?|nuits?)\s+(?:sur la période\s+)?(?:entre|durant|pendant|dans)/i) || [])[0] || "";
  const numero = (t.match(/ARR[ÊE]T[ÉE]\s+N°\s*([A-Z]{2,3}-\d{4}-\d+-[A-Z]+)/i) || [])[1] || null;
  const portant = (t.match(/Portant\s+([A-ZÉÈÊÀ' ,]+?)\s+Sur la/) || [])[1] || "";
  const entete = (t.match(/Sur le territoire (?:de la commune|des communes) (?:de |d['’])([^,]+?)(?:,|\s+hors|\s+en agglom)/) || [])[1];
  let communes = communesArticle(a1);
  if (!communes.length && entete) communes = entete.split(/\s*,\s*|\s+et\s+/).map((s) => s.trim());
  if (!communes.length) communes = communesTitre(d.titre);
  const mesures = a2.replace(/Cette réglementation consistera en\s*:?/i, "").replace(/ARRÊTÉ N°[\s\S]*$/i, "").trim();
  return {
    lisible: true, numero, portant, prolongation,
    debut: debut ? [debut.a, debut.m, debut.j] : null, fin: fin ? [fin.a, fin.m, fin.j] : null,
    fenetre: [duree, horaires].filter(Boolean).join(", "),
    sections: sections(a1), routes: o.routesDansTexte(a1.replace(/GIR\s?\d+/g, "")), communes,
    agglo: /hors agglom/i.test(a1) ? "hors agglomération" : /en agglom/i.test(a1) ? "en agglomération" : "",
    mesures: mesures.slice(0, 500),
  };
}

// ── Communes : nom exact, article, préfixe (nom court), mots dans l'ordre, faute de frappe ──
function lev(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) {
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
  }
  return d[a.length][b.length];
}
function resoudre(liste, nom) {
  const k = nomCommuneNorm(String(nom).replace(/\([^)]*\)/g, " ").replace(/\s*\/\s*/g, " sur "));
  if (!k) return [];
  const sa = (s) => s.replace(/^(LE|LA|LES|L)\s+/, "");
  let c = liste.filter((x) => x.n === k);
  if (!c.length) c = liste.filter((x) => sa(x.n) === sa(k));
  if (!c.length) c = liste.filter((x) => x.n.startsWith(k + " "));
  const mots = k.split(" ");
  if (!c.length && mots.length > 1) c = liste.filter((x) => { let i = 0; for (const w of x.n.split(" ")) if (w === mots[i]) i++; return i === mots.length; });
  if (!c.length && mots.length > 1 && mots.every((w) => liste.some((x) => x.n === w))) return mots.map((w) => liste.find((x) => x.n === w));
  if (!c.length && k.length >= 5) c = liste.filter((x) => Math.abs(x.n.length - k.length) <= 2 && lev(x.n, k) <= (k.length >= 12 ? 2 : 1));
  if (!c.length) { const d = liste.filter((x) => x.n.length >= 4 && k.startsWith(x.n + " ")).sort((a, b) => b.n.length - a.n.length); if (d.length) c = [d[0]]; }
  return c.length === 1 ? c : c.length ? [c[0]] : [];
}

// ── Position : tracé entre PR, sinon RD au plus près de la commune, sinon centre de commune ──
function placer(o, sec, routes, lieux) {
  const traces = [];
  for (const s of sec) {
    const r = o.routePR(s.route);
    if (!r) continue;
    if (s.a) { const tr = o.tracePR(r, s.de, s.a); if (tr) traces.push(...tr); }
    else { const p = o.positionPR(r, s.de.pr, s.de.plus); if (p) traces.push([p, p]); }
  }
  if (traces.length) {
    const seg = traces[0], mil = seg[Math.floor(seg.length / 2)];
    return { lat: mil[0], lon: mil[1], trace: traces.filter((t) => t.length >= 2 && (t[0][0] !== t[1][0] || t[0][1] !== t[1][1] || t.length > 2)), mode: "pr" };
  }
  for (const l of lieux) for (const r of routes) { const p = o.prProche(r, l.c); if (p) return { lat: p[0], lon: p[1], trace: null, mode: "route" }; }
  if (lieux.length) return { lat: lieux[0].c[0], lon: lieux[0].c[1], trace: null, mode: "commune", approx: true };
  return null;
}

export async function collecter(o) {
  const mem = o.memoire;
  const aujourdhui = new Date(); aujourdhui.setHours(0, 0, 0, 0);
  const premiere = !mem.cles().length;
  const limite = new Date(aujourdhui.getTime() - PREMIERE_PASSE_JOURS * 86400000).toISOString().slice(0, 10);
  // 1) Liste : pages jusqu'à une page entièrement connue (ou la limite de la première passe)
  const nouveaux = [];
  for (let p = 0; p < PAGES_MAX; p++) {
    const html = await o.requete(`${info.source}${p ? "?page=" + p : ""}`);
    if (!html) throw new Error("liste illisible page " + p);
    const l = lireListe(html);
    if (!l.length) break;
    const neufs = l.filter((d) => !mem.has(d.id) && d.publie >= limite);
    nouveaux.push(...neufs);
    if (l.every((d) => d.publie < limite)) break;
    if (!premiere && !neufs.length) break;
  }
  // 2) Lecture des nouveaux arrêtés
  let octets = 0, illisibles = 0;
  for (const d of nouveaux) {
    let a = { lisible: false };
    try {
      const r = await textePages12(d.href);
      octets += r.octets;
      a = analyser(o, r.texte, d);
      if (!a.lisible && o.ocrDisponible) {
        const plein = await o.requete(d.href, { type: "octets" });
        const t = plein && o.ocr(plein, { pagesMax: 2 });
        if (t) a = analyser(o, t, d);
      }
    } catch (e) { console.error(`  ! 62 ${d.id} : ${e.message}`); continue; }
    if (!a.lisible) illisibles++;
    mem.set(d.id, { ...d, ...a, lu: new Date().toISOString().slice(0, 10) });
  }
  // 3) Purge : terminé depuis plus de 30 jours, ou illisible / sans date publié il y a plus de 125 jours
  const purge = new Date(aujourdhui.getTime() - 30 * 86400000);
  for (const k of mem.cles()) {
    const v = mem.get(k);
    if (v.fin ? new Date(v.fin[0], v.fin[1] - 1, v.fin[2]) < purge : v.publie < limite) mem.oublier(k);
  }
  // 4) Entrées
  const vus = mem.cles().map((k) => mem.get(k)).filter((v) => v.lisible && v.fin);
  await o.chargerPR([...new Set(vus.flatMap((v) => [...v.routes, ...v.sections.map((s) => s.route)]).map((r) => o.routePR(r)).filter(Boolean))]);
  const liste = await communesDuDept("62");
  const out = [];
  const stats = { pr: 0, route: 0, commune: 0, sansPosition: 0 };
  for (const v of vus) {
    const lieux = v.communes.flatMap((c) => resoudre(liste, c));
    const routes = v.routes.map((r) => o.routePR(r)).filter(Boolean);
    const pos = placer(o, v.sections, routes, lieux);
    if (!pos) { stats.sansPosition++; continue; }
    stats[pos.mode]++;
    const prTxt = v.sections.map((s) => `${s.route} PR ${s.de.pr}+${s.de.plus}${s.a ? ` à ${s.a.pr}+${s.a.plus}` : ""}`).join(", ");
    const texte = [v.portant ? v.portant.charAt(0) + v.portant.slice(1).toLowerCase() : "", v.prolongation ? "prolongation" : "", v.mesures, v.fenetre ? `(${v.fenetre})` : "",
      prTxt || v.routes.join(", "), v.agglo, v.communes.join(", ")].filter(Boolean).join(" — ");
    out.push(o.entree({
      id: "62-" + v.id, lat: pos.lat, lon: pos.lon, trace: pos.trace?.length ? pos.trace : null,
      route: (v.sections[0]?.route || v.routes[0] || null), type: o.natureDansTexte((v.portant || "") + " " + v.mesures),
      texte, debut: o.debutJour({ a: v.debut[0], m: v.debut[1], j: v.debut[2] }), fin: o.finJour({ a: v.fin[0], m: v.fin[1], j: v.fin[2] }),
      docs: [{ name: v.numero ? `Arrêté n° ${v.numero}` : v.titre.slice(0, 80), href: v.href }], approx: !!pos.approx,
    }));
  }
  console.log(`  62 : ${nouveaux.length} nouveaux lus (${Math.round(octets / 1048576)} Mo, ${illisibles} illisibles${o.ocrDisponible ? "" : " — pas d'OCR"}), ${mem.cles().length} en mémoire, positions ${JSON.stringify(stats)}`);
  return out;
}
