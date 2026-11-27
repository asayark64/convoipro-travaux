// Haute-Vienne : registre des arrêtés (WebDelib+) https://arretes.haute-vienne.fr/webdelibplus/jsp/summary_orders.jsp?role=usager&date=MM-AAAA
// Une page par mois, tous les arrêtés du Département ; les arrêtés routiers ont un numéro « 2026RD_852 ».
// Titre : type + RD + communes, sans dates d'effet. Le PDF (openfile.jsp → iframe showFile.jsp) est un SCAN :
// dates et PR ne se lisent que par OCR. Sans OCR (poste de développement) : les arrêtés sont mémorisés
// « à relire » et rien n'est publié (pas d'entrée sans date). Avec OCR (serveur du robot) : article 1er lu.
import { communesDuDept, nomCommuneNorm } from "../lib/commun.mjs";

export const info = { dept: "87", nom: "Arrêtés de circulation 87", source: "https://arretes.haute-vienne.fr/webdelibplus/jsp/summary_orders.jsp?role=usager" };
const BASE = "https://arretes.haute-vienne.fr/webdelibplus/jsp/";
const MOIS_A_LIRE = 2; // mois courant + précédent : publication → fin observée de 3 à 43 jours (10 arrêtés lus)
const dec = (s) => String(s).replace(/&#0?39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
const iso = (d) => { const m = String(d).match(/(\d{2})\/(\d{2})\/(\d{4})/); return m ? `${m[3]}-${m[2]}-${m[1]}` : null; };

// ── Liste et titres ───────────────────────────────────────────────────────────
function lireSommaire(html) {
  const out = [];
  for (const l of html.split(/<tr[^>]*>/).slice(1)) {
    const num = dec((l.match(/^\s*<td[^>]*>([^<]+)<\/td>/) || [])[1] || "");
    if (!/RD_\d+/i.test(num)) continue;
    const titre = dec((l.match(/class="tableActe"[^>]*>([\s\S]*?)<a /) || [])[1] || "").replace(/\s*-\s*$/, "");
    const lien = (l.match(/href="\.\.\/jsp\/(openfile\.jsp\?[^"]+)"/) || [])[1];
    const dates = [...l.matchAll(/<td[^>]*>(\d{2}\/\d{2}\/\d{4})<\/td>/g)].map((m) => iso(m[1]));
    if (lien) out.push({ numero: num, titre, acte: dates[0], publie: dates[1] || dates[0], href: BASE + encodeURI(dec(lien)).replace(/%25/g, "%") });
  }
  return out;
}
export function analyserTitre(t) {
  const type = ((t.match(/^(.*?)(?=\s+(?:RD\s?\d|SUR\s+(?:LA|DIVERSES)|CO[A-Z]{3,5}NES?\b|DEPARTEMENT|ARRETE\s+\d))/) || [])[1] || "").trim();
  // suffixe d'une seule lettre (« 101A », « 125 A1 ») mais pas le début du mot suivant (« RD 62 ET », « RD 218 COMMUNES »)
  const routes = [...t.matchAll(/\bRD\s?(\d+(?:\s?[A-Z](?![A-Z]))?\d?)(?![\d])/g)].map((m) => m[1].replace(/\s/g, ""));
  const liste = t.match(/\bRD\s?\d+[A-Z]?\d*(?:\s*(?:,|ET)\s*\d+[A-Z]?\d*)+/); // « RD 940,111,43,30,979 ET 129A »
  if (liste) for (const n of liste[0].replace(/^RD\s?/, "").split(/\s*(?:,|ET)\s*/)) if (!routes.includes(n)) routes.push(n);
  let communes = [];
  const m = t.match(/\bCO[A-Z]{3,5}NES?\s+(DE\s+|D'|D’|DU\s+|DES\s+)?(.+?)(?:\s*\(P\))?\s*$/); // tolère COIMMUNES, COMMUINE…
  if (m) {
    const art = (m[1] || "").trim();
    communes = m[2].split(/\s*,\s*|\s+ET\s+/).map((s) => s.trim()).filter(Boolean);
    if (art === "DU") communes[0] = "LE " + communes[0];
    if (art === "DES") communes[0] = "LES " + communes[0];
  }
  return { type, routes, communes, permanent: /\(P\)\s*$/.test(t) };
}

// ── Texte OCR de l'arrêté ─────────────────────────────────────────────────────
// Corrige les confusions courantes de l'OCR au voisinage des chiffres (O/o → 0, l/I/| → 1, espaces parasites).
export function nettoyerOCR(t) {
  return String(t)
    .replace(/(?<=\d)[Oo](?=[\d\s+.,)]|$)/g, "0").replace(/(?<=[\s+(])[Oo](?=\d)/g, "0")
    .replace(/(?<=\d)[lI|](?=\d)/g, "1").replace(/(?<=[\s(])[lI|](?=\d)/g, "1")
    .replace(/(\d)\s*\+\s*(\d)/g, "$1+$2").replace(/(\d)\s+(\d{3})(?=\s*(?:et|au|,|$))/g, "$1$2")
    .replace(/\b[lI1]er\b/g, "1er").replace(/\bP\s*\.?\s*R\s*\.?(?=\s*\d)/g, "PR")
    .replace(/[ \t]+/g, " ");
}
export function analyserOCR(o, texteBrut, titre, an) {
  const t = nettoyerOCR(texteBrut).replace(/\s*\n\s*/g, " ");
  const art1 = (t.match(/Art(?:icle)?\.?\s*1\s*(?:er|e|°)?\s*[:.]([\s\S]*?)(?:Art(?:icle)?\.?\s*2\b|$)/i) || [])[1]
    || (t.match(/A\s?R\s?R\s?E\s?T\s?E\b([\s\S]{0,1500})/) || [])[1] || "";
  if (!art1) return null;
  const ds = o.trouverDates(art1, an).sort((x, y) => x.a - y.a || x.m - y.m || x.j - y.j);
  const duree = (art1.match(/(\d+|une?)\s+(journ[ée]es?|jours?|nuits?|semaines?)\s+(?:dans|durant|pendant|entre)/i) || [])[0] || "";
  const horaires = (art1.match(/de\s+\d{1,2}\s?h\s?\d{0,2}\s+[àa]\s+\d{1,2}\s?h\s?\d{0,2}/i) || [])[0] || "";
  const nonConsec = /non\s+cons[ée]cutivement/i.test(art1) ? "non consécutivement" : "";
  // Routes et PR dans l'ordre : chaque couple de PR se rattache à la dernière route citée
  const titreRoutes = new Set(analyserTitre(titre).routes);
  const jetons = [];
  // PR absents de l'article 1er (ex. battue : RD et PR dans le considérant) : on cherche dans tout le texte
  const zone = /\d{1,3}\+\d{3}/.test(art1) ? art1 : t;
  for (const m of zone.matchAll(/(?:\bR\.?\s?D\.?\s*|routes?\s+d[ée]partementales?\s+|\bn\s*[°o]\s*)(?:n\s*[°o]\.?\s*)?(\d{1,4}(?:\s?[A-Z](?![A-Za-z]))?\d?)\b/gi)) jetons.push({ pos: m.index, route: m[1].replace(/\s/g, "").toUpperCase() });
  for (const m of zone.matchAll(/(?<![\d/])(\d{1,3})\+(\d{3,4})(?!\d)/g)) jetons.push({ pos: m.index, pr: { pr: +m[1], plus: +m[2] } });
  jetons.sort((a, b) => a.pos - b.pos);
  const sections = [];
  let route = [...titreRoutes][0] || null, enAttente = null;
  for (const j of jetons) {
    if (j.route) { if (!titreRoutes.size || titreRoutes.has(j.route)) route = j.route; enAttente = null; continue; }
    if (!route) continue;
    if (enAttente) { sections.push({ route, de: enAttente, a: j.pr }); enAttente = null; } else enAttente = j.pr;
  }
  if (enAttente) sections.push({ route, de: enAttente, a: null });
  const mesure = (art1.match(/(circulation[^,.;]{0,60}?(?:altern[ée]e|interdite|d[ée]vi[ée]e|restreinte)|vitesse[^,.;]{0,40}?limit[ée]e[^,.;]{0,30}|interdiction de (?:doubler|d[ée]passer|stationner)[^,.;]{0,30}|d[ée]viation)/i) || [])[0] || "";
  const gabarit = (t.match(/(?:largeur|hauteur|tonnage|poids)[^.;]{0,50}\d[\d,.]*\s*(?:m|t|tonnes)\b/gi) || []);
  return {
    debut: ds[0] ? [ds[0].a, ds[0].m, ds[0].j] : null, fin: ds.length ? [ds[ds.length - 1].a, ds[ds.length - 1].m, ds[ds.length - 1].j] : null,
    fenetre: [duree, nonConsec, horaires].filter(Boolean).join(", "), sections, mesure: o.espaces(mesure), gabarit,
  };
}

// ── Communes et position ──────────────────────────────────────────────────────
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
  const k = nomCommuneNorm(nom);
  if (!k) return null;
  const sa = (s) => s.replace(/^(LE|LA|LES|L)\s+/, "");
  let c = liste.filter((x) => x.n === k);
  if (!c.length) c = liste.filter((x) => sa(x.n) === sa(k));
  if (!c.length) c = liste.filter((x) => x.n.startsWith(k + " ")); // CHAILLAC → Chaillac-sur-Vienne
  if (!c.length && k.length >= 5) c = liste.filter((x) => Math.abs(x.n.length - k.length) <= 2 && lev(x.n, k) <= (k.length >= 12 ? 2 : 1)); // SAINT-APUL → Saint-Paul
  return c[0] || null;
}

export async function collecter(o) {
  const mem = o.memoire;
  const auj = new Date(); auj.setHours(0, 0, 0, 0);
  // 1) Sommaires des derniers mois
  const liste = [];
  for (let k = MOIS_A_LIRE - 1; k >= 0; k--) {
    const d = new Date(auj.getFullYear(), auj.getMonth() - k, 1);
    const mm = `${String(d.getMonth() + 1).padStart(2, "0")}-${d.getFullYear()}`;
    const html = await o.requete(`${info.source}&date=${mm}`);
    if (!html) throw new Error("sommaire " + mm + " illisible");
    liste.push(...lireSommaire(html));
  }
  for (const a of liste) if (!mem.has(a.numero)) mem.set(a.numero, { ...a, ...analyserTitre(a.titre), statut: "a_relire" });
  // 2) Lecture OCR des arrêtés « à relire » (seulement si l'OCR existe sur cette machine)
  let lus = 0, sansDate = 0;
  if (o.ocrDisponible) {
    for (const k of mem.cles()) {
      const v = mem.get(k);
      if (v.statut !== "a_relire") continue;
      const page = await o.requete(v.href);
      const show = page && (page.match(/src="\.\.\/jsp\/(showFile\.jsp\?pdf=[^"]+)"/) || [])[1];
      const octets = show && await o.requete(BASE + dec(show), { type: "octets" });
      if (!octets) continue;
      const doc = await o.texteDocument(octets, { pagesMax: 2 });
      const a = doc.texte ? analyserOCR(o, doc.texte, v.titre, Number(v.publie.slice(0, 4))) : null;
      lus++;
      if (!a || !a.fin) { sansDate++; mem.set(k, { ...v, statut: "sans_date", lu: new Date().toISOString().slice(0, 10) }); continue; }
      mem.set(k, { ...v, ...a, statut: "lu", source: doc.source, lu: new Date().toISOString().slice(0, 10) });
    }
  }
  // 3) Purge : lu et terminé depuis plus de 30 jours ; à relire / sans date publié il y a plus de 90 jours
  const purge = new Date(auj.getTime() - 30 * 86400000), vieux = new Date(auj.getTime() - 90 * 86400000).toISOString().slice(0, 10);
  for (const k of mem.cles()) {
    const v = mem.get(k);
    if (v.fin ? new Date(v.fin[0], v.fin[1] - 1, v.fin[2]) < purge : v.publie < vieux) mem.oublier(k);
  }
  // 4) Entrées (uniquement les arrêtés datés)
  const dates = mem.cles().map((k) => mem.get(k)).filter((v) => v.statut === "lu" && v.fin);
  const rp = (r) => o.routePR("D" + r);
  await o.chargerPR([...new Set(dates.flatMap((v) => [...v.routes, ...(v.sections || []).map((s) => s.route)]).map(rp).filter(Boolean))]);
  const communes = await communesDuDept("87");
  const out = [], stats = { pr: 0, route: 0, commune: 0 };
  for (const v of dates) {
    let pos = null;
    const traces = [];
    for (const s of v.sections || []) {
      const r = rp(s.route);
      if (!r) continue;
      if (s.a) { const tr = o.tracePR(r, s.de, s.a); if (tr) traces.push(...tr); }
      else { const p = o.positionPR(r, s.de.pr, s.de.plus); if (p && !pos) pos = { lat: p[0], lon: p[1] }; }
    }
    if (traces.length) { const m = traces[0][Math.floor(traces[0].length / 2)]; pos = { lat: m[0], lon: m[1] }; }
    if (pos) stats.pr++;
    const lieux = v.communes.map((c) => resoudre(communes, c)).filter(Boolean);
    if (!pos) for (const l of lieux) { for (const r of v.routes.map(rp).filter(Boolean)) { const p = o.prProche(r, l.c); if (p) { pos = { lat: p[0], lon: p[1] }; break; } } if (pos) { stats.route++; break; } }
    if (!pos && lieux[0]) { pos = { lat: lieux[0].c[0], lon: lieux[0].c[1], approx: true }; stats.commune++; }
    if (!pos) continue;
    const prTxt = (v.sections || []).map((s) => `RD ${s.route} PR ${s.de.pr}+${String(s.de.plus).padStart(3, "0")}${s.a ? ` à ${s.a.pr}+${String(s.a.plus).padStart(3, "0")}` : ""}`).join(", ");
    const texte = [v.type, v.mesure, v.fenetre ? `(${v.fenetre})` : "", ...(v.gabarit || []), prTxt || v.routes.map((r) => "RD " + r).join(", "), v.communes.join(", ")].filter(Boolean).join(" — ");
    out.push(o.entree({
      id: "87-" + v.numero, lat: pos.lat, lon: pos.lon, trace: traces.length ? traces : null, route: rp(v.sections?.[0]?.route || v.routes[0] || "") || null,
      type: o.natureDansTexte(`${v.type} ${v.mesure}`), texte, debut: o.debutJour({ a: v.debut[0], m: v.debut[1], j: v.debut[2] }), fin: o.finJour({ a: v.fin[0], m: v.fin[1], j: v.fin[2] }),
      docs: [{ name: `Arrêté n° ${v.numero}`, href: v.href }], approx: !!pos.approx,
    }));
  }
  const aRelire = mem.cles().filter((k) => mem.get(k).statut === "a_relire").length;
  console.log(`  87 : ${liste.length} arrêtés routiers listés, ${lus} lus par OCR (${sansDate} sans date), ${aRelire} à relire${o.ocrDisponible ? "" : " (pas d'OCR sur cette machine : rien de publié)"}, positions ${JSON.stringify(stats)}`);
  return out;
}
