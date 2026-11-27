// Gers (32) : arrêtés de police de la circulation (rubrique « Routes et Mobilités ») publiés sur WebDelib+
// (cd32-actes.digitechcloud.fr), une page par mois. Environ 40 % des PDF sont des scans : sans OCR, on se
// contente des dates écrites dans l'intitulé (« … - du 30 novembre au 18 décembre 2026 ») et on marque
// l'arrêté pour une relecture par OCR sur le serveur.
export const info = { dept: "32", nom: "Arrêtés de circulation 32", source: "https://cd32-actes.digitechcloud.fr/webdelibplus/jsp/summary_orders.jsp?role=usager" };

const FENETRE_JOURS = 100;
const JOUR = 86400000;
const BASE = "https://cd32-actes.digitechcloud.fr/webdelibplus/jsp/";
const RUBRIQUE = /<h3>Routes et Mobilit/;

// ── Outils locaux (identiques d'un module à l'autre) ──────────────────────────
const cle = (d) => d.a * 10000 + d.m * 100 + d.j;
const recoller = (t) => t.replace(/(\d)\s*\/\s*(?=\d)/g, "$1/").replace(/\/(\d) ?(\d) ?(\d) ?(\d)\b/g, "/$1$2$3$4").replace(/\b(\d) (\d)\/(\d)/g, "$1$2/$3").replace(/\/(\d) (\d)\//g, "/$1$2/");
const completer = (t) => t.replace(/\b(\d{1,2})\/(\d{1,2})(?!\/?\d)(\s*(?:au|et|à|-)\s*(?:le\s+)?)(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})\b/gi,
  (_, j1, m1, sep, j2, m2, a) => { const y = a.length === 2 ? 2000 + +a : +a; return `${j1}/${m1}/${+m1 > +m2 ? y - 1 : y}${sep}${j2}/${m2}/${a}`; });
const routesTexte = (t) => [...new Set([...String(t || "").matchAll(/(?:route\s+d[ée]partementale\s+(?:n°\s*)?|\bR\.?D\.?\s*(?:n°\s*)?|\bD\s?)0*(\d{1,4}[A-Z]?\d?)\b/gi)].map((m) => "D" + m[1].toUpperCase()))];
// natureDansTexte attend « circulation interdite » / « alternat » accolés ; les arrêtés écrivent souvent
// « la circulation des véhicules est interdite / sera alternée ».
const typer = (o, t) => o.natureDansTexte((/(?:est|sera)\s+interdite|interdite\s+[àa]\s+tous/i.test(t) ? "circulation interdite " : /(?:est|sera)\s+altern[ée]e|sous\s+alternat|alternat\s+par/i.test(t) ? "alternat " : "") + t);
function bornes(o, texte, annee) {
  const ds = o.trouverDates(completer(recoller(texte)), annee).filter((d) => d.a >= 2024 && d.a <= 2035);
  if (!ds.length) return null;
  let mi = ds[0], ma = ds[0];
  for (const d of ds) { if (cle(d) < cle(mi)) mi = d; if (cle(d) > cle(ma)) ma = d; }
  return { mi, ma };
}
const fr = (d) => `${String(d.j).padStart(2, "0")}/${String(d.m).padStart(2, "0")}/${d.a}`;
function gabarit(o, t) {
  return (o.espaces(t).match(/[^.;]*(?:\d+(?:[,.]\d+)?\s*(?:tonnes?|t\b)|(?:hauteur|largeur|longueur|gabarit|PTAC|poids)[^.;]*\d+(?:[,.]\d+)?\s*(?:m\b|mètres?|t\b|tonnes?))[^.;]*/gi) || []).map((s) => s.trim()).filter((s) => s.length < 260).slice(0, 2);
}
function segments(o, texte, routesParDefaut) {
  const t = o.espaces(texte);
  const routes = [...t.matchAll(/(?:route\s+d[ée]partementale\s+(?:n°\s*)?|\bR\.?D\.?\s*(?:n°\s*)?|\bD\s?)0*(\d{1,4}[A-Z]?\d?)\b/gi)].map((m) => ({ r: "D" + m[1].toUpperCase(), pos: m.index }));
  const out = [];
  for (const m of t.matchAll(/PR\s*(\d{1,3})\s*\+\s*(\d{1,5})\s*(?:au|et|à|-)\s*(?:le\s+)?(?:PR\s*)?(\d{1,3})\s*\+\s*(\d{1,5})/gi)) {
    const avant = routes.filter((r) => r.pos < m.index).at(-1);
    const route = o.routePR(avant?.r || routesParDefaut[0]);
    if (!route) continue;
    const pr = (p, plus) => ({ pr: p + Math.floor(plus / 1000), plus: plus % 1000 });
    out.push({ route, de: pr(+m[1], +m[2]), a: pr(+m[3], +m[4]), txt: `${route} PR ${m[1]}+${m[2]} à ${m[3]}+${m[4]}` });
  }
  return out;
}
async function positionner(o, { segs, routes, communes }) {
  const traces = segs.map((s) => o.tracePR(s.route, s.de, s.a)).filter(Boolean).map((t) => t[0]);
  if (traces.length) return { lat: traces[0][0][0], lon: traces[0][0][1], trace: traces, approx: false, mode: "pr" };
  for (const s of segs) { const p = o.positionPR(s.route, s.de.pr, s.de.plus); if (p) return { lat: p[0], lon: p[1], trace: null, approx: false, mode: "pr" }; }
  const c = await o.communeDansTexte(communes);
  if (!c) return null;
  for (const r of routes) { const p = o.prProche(o.routePR(r), c.c); if (p) return { lat: p[0], lon: p[1], trace: null, approx: true, mode: "commune-rd" }; }
  return { lat: c.c[0], lon: c.c[1], trace: null, approx: true, mode: "commune" };
}
function purger(o, maintenant) {
  for (const k of o.memoire.cles()) {
    const v = o.memoire.get(k);
    const vieux = !v.publie || Date.parse(v.publie) < maintenant - (FENETRE_JOURS + 10) * JOUR;
    const fini = v.etat !== "ok" || !v.fin || Date.parse(v.fin) < maintenant - 30 * JOUR;
    if (vieux && fini) o.memoire.oublier(k);
  }
}
// Lignes d'une rubrique de summary_orders.jsp (WebDelib+). La cellule de l'intitulé n'est pas fermée.
function lignesWebdelib(o, h, rubrique) {
  const i = h.search(rubrique);
  if (i < 0) return [];
  let bloc = h.slice(i + 10);
  const j = bloc.search(/<h3>/);
  if (j > 0) bloc = bloc.slice(0, j);
  return [...bloc.matchAll(/<tr style[\s\S]*?<\/tr>/g)].map((m) => {
    const r = m[0];
    const lien = ((r.match(/href="\.\.\/jsp\/openfile\.jsp\?([^"]*)"/) || [])[1] || "").replace(/&amp;/g, "&");
    const p = {};
    for (const kv of lien.split("&")) { const k = kv.indexOf("="); if (k > 0) p[kv.slice(0, k)] = kv.slice(k + 1); }
    const dates = [...r.matchAll(/<td style="width:15%">([^<]*)/g)].map((x) => x[1].trim());
    const intitule = o.sansHtml((r.match(/class="tableActe"[^>]*>([\s\S]*?)<a /) || [, ""])[1]).replace(/\s*-\s*$/, "");
    const numero = o.espaces((r.match(/<td style="width:10%">([^<]*)/) || [, ""])[1]).replace(/\.PDF$/i, "") || o.espaces(decodeURIComponent(p.name || "").replace(/^Acte n°\s*/, ""));
    const [jj, mm, aa] = (dates[1] || dates[0] || "").split("/");
    return { numero, intitule, publie: aa ? `${aa}-${mm}-${jj}` : null, date_acte: dates[0],
      pdf: p.pdf ? `${BASE}showFile.jsp?datePub=${encodeURIComponent(p.datePub || dates[1] || "")}&dateRetLega=null&pdf=${p.pdf}` : null };
  }).filter((x) => x.pdf && x.numero);
}
async function lister(o, maintenant) {
  const items = [];
  const d = new Date(maintenant);
  for (let k = 0; k < 5; k++) {
    const m = new Date(d.getFullYear(), d.getMonth() - k, 1);
    if (m.getTime() < maintenant - (FENETRE_JOURS + 31) * JOUR) break;
    const h = await o.requete(`${BASE}summary_orders.jsp?role=usager&date=${String(m.getMonth() + 1).padStart(2, "0")}-${m.getFullYear()}`);
    if (h) items.push(...lignesWebdelib(o, h, RUBRIQUE));
  }
  return items.filter((x) => !x.publie || Date.parse(x.publie) >= maintenant - FENETRE_JOURS * JOUR);
}

// Intitulé : « Arrêté temporaire portant réglementation de la circulation sur la RD 175 - CRASTES hors
// agglomération - Travaux de purges … [- du 30 novembre au 18 décembre 2026] ».
function intitule(o, x) {
  const morceaux = x.intitule.split(/\s+-\s+/);
  const communes = (morceaux[1] || "").replace(/\s+(?:en\s*(?:\/|et)?\s*hors|hors|en)\s+agglom[ée]ration.*$/i, "").split(/\s*(?:\/|,|\bet\b|\bET\b)\s*/).filter(Boolean);
  return { communes, objet: morceaux.slice(2).join(" - ") || morceaux[0], routes: routesTexte(x.intitule) };
}
function analyser(o, x, texte) {
  const it = intitule(o, x);
  const annee = Number((x.publie || "").slice(0, 4)) || new Date().getFullYear();
  const t = texte ? o.espaces(texte.replace(/\f/g, " ")).replace(/Page \d+ sur \d+/g, " ") : "";
  const a = t.search(/Article 1\s*(?:er)?\b/i), b = t.search(/Article 2\b/i);
  const a1 = a >= 0 ? t.slice(a, b > a ? b : a + 1500) : "";
  let bo = a1 ? bornes(o, a1, annee) : null;
  const depuisIntitule = !bo;
  if (!bo) bo = bornes(o, it.objet, annee);
  const routes = it.routes.length ? it.routes : routesTexte(a1);
  const segs = segments(o, a1 || x.intitule, routes);
  const duree = (a1.match(/(?:durant|pendant)\s+(\d+)\s+(jours?|nuits?|semaines?)/i) || []);
  const mesure = o.espaces(a1.replace(/^Article 1\s*(?:er)?\s*[-–—:]?\s*/i, "")).slice(0, 600);
  const lignes = [];
  if (bo && duree[1]) lignes.push(`Fenêtre de travaux : ${duree[1]} ${duree[2]} entre le ${fr(bo.mi)} et le ${fr(bo.ma)}.`);
  lignes.push(`${segs.length ? segs.map((s) => s.txt).join(", ") : routes.join(", ")} — ${it.communes.join(", ")}. ${it.objet}.`);
  if (mesure) lignes.push(mesure);
  else lignes.push("Arrêté scanné : détail (PR, déviation) dans le document.");
  lignes.push(...gabarit(o, it.objet + " " + a1));
  return { bo, depuisIntitule, routes, segs, communes: it.communes.join("\n"), route: routes.join(", ") || null,
    texte: lignes.join(" "), type: typer(o, it.objet + " " + mesure) };
}

export async function collecter(o) {
  const maintenant = Date.now();
  const items = (await lister(o, maintenant)).filter((x) => !/Arrêté permanent/i.test(x.intitule));
  const relire = (v) => v && (v.etat === "a_relire" || v.relire) && o.ocrDisponible;
  const nouveaux = items.filter((x) => !o.memoire.has(x.numero) || relire(o.memoire.get(x.numero)));
  console.log(`  32 : ${items.length} arrêtés temporaires listés, ${nouveaux.length} à lire`);
  const lus = [];
  for (const x of nouveaux) {
    const octets = await o.requete(x.pdf, { type: "octets" });
    if (!octets) continue;
    let doc = await o.texteDocument(octets, { pagesMax: 3 });
    // Scan tamponné : le tampon de publication laisse quelques lignes de texte ; sans « Article 1 », c'est un scan.
    if (doc.source === "texte" && !/article\s*(?:1|premier)/i.test(doc.texte)) { const t = o.ocr(octets); doc = t && t.replace(/\s/g, "").length > 80 ? { texte: t, source: "ocr" } : { texte: doc.texte, source: null }; }
    lus.push({ x, scan: !doc.source, ...analyser(o, x, doc.source ? doc.texte : "") });
  }
  await o.chargerPR([...new Set(lus.flatMap((l) => [...l.routes.map(o.routePR), ...l.segs.map((s) => s.route)]).filter(Boolean))]);
  const modes = {};
  for (const l of lus) {
    if (!l.bo) { o.memoire.set(l.x.numero, { etat: l.scan ? "a_relire" : "sans_date", publie: l.x.publie, pdf: l.x.pdf }); continue; }
    const pos = await positionner(o, l);
    if (!pos) { o.memoire.set(l.x.numero, { etat: l.scan ? "a_relire" : "sans_position", publie: l.x.publie }); continue; }
    modes[pos.mode] = (modes[pos.mode] || 0) + 1;
    const e = o.entree({ id: "32-" + l.x.numero, lat: pos.lat, lon: pos.lon, trace: pos.trace, route: l.route, type: l.type, texte: l.texte,
      debut: o.debutJour(l.bo.mi), fin: o.finJour(l.bo.ma), docs: [{ name: "Arrêté n° " + l.x.numero, href: l.x.pdf }], approx: pos.approx });
    // Scan daté par l'intitulé : entrée publiée, mais à relire par OCR pour les PR.
    o.memoire.set(l.x.numero, { etat: "ok", relire: l.scan, publie: l.x.publie, fin: e.fin, mode: pos.mode, e });
  }
  if (lus.length) console.log(`  32 : positions des nouveaux ${JSON.stringify(modes)}`);
  purger(o, maintenant);
  return o.memoire.cles().map((k) => o.memoire.get(k)).filter((v) => v.etat === "ok").map((v) => ({ ...v.e, type: typer(o, v.e.texte || "") }));
}
