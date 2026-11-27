// Deux-Sèvres (79) : arrêtés de voirie (rubrique ROUTES) du portail des actes portailarrete.deux-sevres.fr.
// Catégories : une par année (id dans « var cats » de la page d'accueil), puis une par mois (actionGetCatChilds).
// PDF en texte : « Article 1 - Objet … Du 09/11/2026 au 13/11/2026 … route départementale D748 du PR 1+0575
// au PR 1+0675 (Saint-Maurice-Etusson) … » ; « Article 2 - Mesures d'exploitation ».
export const info = { dept: "79", nom: "Arrêtés de circulation 79", source: "https://portailarrete.deux-sevres.fr/" };

const FENETRE_JOURS = 100;
const JOUR = 86400000;
const PORTAIL = "https://portailarrete.deux-sevres.fr/";
const NOMS_MOIS = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];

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

// ── Lecture des Deux-Sèvres ───────────────────────────────────────────────────
const poster = (o, champs, type = "texte") => o.requete(PORTAIL + "ppController.php", {
  methode: "POST", corps: new URLSearchParams(champs).toString(), entetes: { "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8", "X-Requested-With": "XMLHttpRequest" }, type });
async function lister(o, maintenant) {
  const accueil = await o.requete(PORTAIL);
  const cats = JSON.parse((accueil?.match(/var cats = (\[[\s\S]*?\]);/) || [, "[{}]"])[1])[0] || {};
  const annees = Object.fromEntries(Object.values(cats).map((c) => [c.name, c.id]));
  const items = [];
  const d = new Date(maintenant);
  for (let k = 0; k < 5; k++) {
    const m = new Date(d.getFullYear(), d.getMonth() - k, 1);
    if (m.getTime() < maintenant - (FENETRE_JOURS + 31) * JOUR) break;
    const idAn = annees[String(m.getFullYear())];
    if (!idAn) continue;
    const mois = await poster(o, { action: "actionGetCatChilds", idCat: idAn }, "json");
    const idMois = Object.values(mois || {}).find((c) => o.sansAccents(c.name).toLowerCase() === o.sansAccents(NOMS_MOIS[m.getMonth()]))?.id;
    if (!idMois) continue;
    const h = await poster(o, { action: "actionGetDocs", idCat: idMois });
    for (const x of (h || "").matchAll(/<li class="document" data-pp-doc-id="([^"]+)">([\s\S]*?)<\/li>\s*(?=<li class="document"|<\/ul>|$)/g)) {
      const bloc = x[2];
      const val = (lab) => o.sansHtml((bloc.match(new RegExp(lab + "</span>&nbsp;:&nbsp;<span class=\"valueInfo\">([^<]*)<")) || [, ""])[1]);
      const rubrique = o.sansHtml((bloc.match(/class="large-12 columns name">\s*<a[^>]*>([^<]*)</) || [, ""])[1]);
      if (!/ROUTE/i.test(rubrique)) continue;
      items.push({ id: x[1], libelle: val("Libellé de l'acte"), decision: val("Date de décision"), publie: val("Date de publication").slice(0, 10) || val("Date de décision"),
        pdf: PORTAIL + "ppController.php?action=actionOpenDoc&idDoc=" + x[1] });
    }
  }
  return items.filter((x) => !x.publie || Date.parse(x.publie) >= maintenant - FENETRE_JOURS * JOUR);
}

function analyser(o, x, texte) {
  const t = o.espaces(texte.replace(/\f/g, " ")).replace(/Page \d+ sur \d+/g, " ");
  const a = t.search(/Article 1\s*(?:er)?\s*[-–—:]/i), b = t.search(/Article 2\s*[-–—:]/i), c = t.search(/Article 3\s*[-–—:]/i);
  const a1 = a >= 0 ? t.slice(a, b > a ? b : a + 1200) : "";
  const a2 = b >= 0 ? t.slice(b, c > b ? c : b + 900) : "";
  const annee = Number((x.decision || x.publie).slice(0, 4)) || new Date().getFullYear();
  let bo = bornes(o, a1, annee);
  if (!bo) bo = bornes(o, (t.match(/CONSID[ÉE]RANT que[^;]*;/i) || [""])[0], annee);
  const lib = x.libelle;
  const routes = routesTexte(lib).length ? routesTexte(lib) : routesTexte(a1);
  const segs = segments(o, a1, routes);
  const commune = ((lib.match(/COMMUNES? D[E']\s*(.+)$/i) || [])[1] || "").trim();
  const entreParentheses = [...a1.matchAll(/\(([A-ZÀ-Ü][^()]{2,80})\)/g)].map((m) => m[1]).join(", ");
  const lieuDit = ((lib.match(/LIEU-?DIT\s+(.+?)\s+COMMUNE/i) || [])[1] || "").trim();
  const duree = (a1.match(/(?:durant|pendant)\s+(\d+)\s+(jours?|nuits?|semaines?)/i) || []);
  const objet = o.espaces(lib.replace(/^ARR[ÊEË]T[ÉE]\s+DE\s+VOIRIE\s+PORTANT\s+R[ÉE]GLEMENTATION\s+(TEMPORAIRE\s+)?DE\s+LA\s+CIRCULATION\s*/i, ""));
  const mesures = o.espaces(a2.replace(/^Article 2\s*[-–—:]\s*(Mesures d'exploitation)?/i, "")).slice(0, 450);
  const lignes = [];
  if (bo && duree[1]) lignes.push(`Fenêtre de travaux : ${duree[1]} ${duree[2]} entre le ${fr(bo.mi)} et le ${fr(bo.ma)}.`);
  lignes.push(`${objet}.`);
  lignes.push(`${segs.length ? segs.map((s) => s.txt).join(", ") : routes.join(", ")}${lieuDit ? " (lieu-dit " + lieuDit + ")" : ""}${entreParentheses || commune ? " — " + (entreParentheses || commune) : ""}.`);
  if (mesures) lignes.push(mesures);
  lignes.push(...gabarit(o, a1 + " " + a2));
  return { bo, routes, segs, communes: [entreParentheses, commune, lib].filter(Boolean).join("\n"), route: routes.join(", ") || null,
    texte: lignes.join(" "), type: typer(o, objet + " " + mesures) };
}

export async function collecter(o) {
  const maintenant = Date.now();
  const items = await lister(o, maintenant);
  if (!items.length) throw new Error("aucun arrêté listé (portail indisponible ?)");
  const relire = (v) => v && v.etat === "a_relire" && o.ocrDisponible;
  const nouveaux = items.filter((x) => !o.memoire.has(x.id) || relire(o.memoire.get(x.id)));
  console.log(`  79 : ${items.length} arrêtés listés, ${nouveaux.length} à lire`);
  const lus = [];
  for (const x of nouveaux) {
    const octets = await o.requete(x.pdf, { type: "octets" });
    if (!octets) continue;
    let doc = await o.texteDocument(octets, { pagesMax: 3 });
    // Scan tamponné : le tampon de publication laisse quelques lignes de texte ; sans « Article 1 », c'est un scan.
    if (doc.source === "texte" && !/article\s*(?:1|premier)/i.test(doc.texte)) { const t = o.ocr(octets); doc = t && t.replace(/\s/g, "").length > 80 ? { texte: t, source: "ocr" } : { texte: doc.texte, source: null }; }
    if (!doc.source) { o.memoire.set(x.id, { etat: "a_relire", publie: x.publie, pdf: x.pdf }); continue; }
    lus.push({ x, ...analyser(o, x, doc.texte) });
  }
  await o.chargerPR([...new Set(lus.flatMap((l) => [...l.routes.map(o.routePR), ...l.segs.map((s) => s.route)]).filter(Boolean))]);
  const modes = {};
  for (const l of lus) {
    if (!l.bo) { o.memoire.set(l.x.id, { etat: "sans_date", publie: l.x.publie }); continue; }
    const pos = await positionner(o, l);
    if (!pos) { o.memoire.set(l.x.id, { etat: "sans_position", publie: l.x.publie }); continue; }
    modes[pos.mode] = (modes[pos.mode] || 0) + 1;
    const e = o.entree({ id: "79-" + l.x.id, lat: pos.lat, lon: pos.lon, trace: pos.trace, route: l.route, type: l.type, texte: l.texte,
      debut: o.debutJour(l.bo.mi), fin: o.finJour(l.bo.ma), docs: [{ name: "Arrêté n° " + l.x.id + " du " + l.x.decision, href: l.x.pdf }], approx: pos.approx });
    o.memoire.set(l.x.id, { etat: "ok", publie: l.x.publie, fin: e.fin, mode: pos.mode, e });
  }
  if (lus.length) console.log(`  79 : positions des nouveaux ${JSON.stringify(modes)}`);
  purger(o, maintenant);
  return o.memoire.cles().map((k) => o.memoire.get(k)).filter((v) => v.etat === "ok").map((v) => ({ ...v.e, type: typer(o, v.e.texte || "") }));
}
