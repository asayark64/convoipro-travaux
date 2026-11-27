// Nord (59) : arrêtés temporaires de circulation publiés par le Département sur lenord.fr/espace-documentaire
// (Direction de la Voirie, titres « Arrêté - DV_AAAA_Mnnnn »). Chaque fiche donne une description et le lien
// du PDF (documents.lenord.fr, une requête à la fois) ; le PDF porte la période, la RD, les PR et une note
// « Coordonnées GPS: RD0154 de 50.299,3.726 à 50.299,3.726 ».
export const info = { dept: "59", nom: "Arrêtés de circulation 59", source: "https://lenord.fr/espace-documentaire?search=circulation" };

const FENETRE_JOURS = 100; // premier passage : des arrêtés publiés il y a ~95 jours sont encore en vigueur
const JOUR = 86400000;
const LISTE = "https://lenord.fr/espace-documentaire?search=circulation&_items_per_page=72";

// ── Outils locaux (identiques d'un module à l'autre) ──────────────────────────
const cle = (d) => d.a * 10000 + d.m * 100 + d.j;
const isoJour = (d) => `${d.a}-${String(d.m).padStart(2, "0")}-${String(d.j).padStart(2, "0")}`;
// Chiffres coupés par l'extraction (« 3 1/12 /202 6 ») recollés avant la lecture des dates.
const recoller = (t) => t.replace(/(\d)\s*\/\s*(?=\d)/g, "$1/").replace(/\/(\d) ?(\d) ?(\d) ?(\d)\b/g, "/$1$2$3$4").replace(/\b(\d) (\d)\/(\d)/g, "$1$2/$3").replace(/\/(\d) (\d)\//g, "/$1$2/");
// « du 27/05 au 30/11/2026 » : le premier membre prend l'année du second (moins un si son mois est plus tardif).
const completer = (t) => t.replace(/\b(\d{1,2})\/(\d{1,2})(?!\/?\d)(\s*(?:au|et|à|-)\s*(?:le\s+)?)(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})\b/gi,
  (_, j1, m1, sep, j2, m2, a) => { const y = a.length === 2 ? 2000 + +a : +a; return `${j1}/${m1}/${+m1 > +m2 ? y - 1 : y}${sep}${j2}/${m2}/${a}`; });
// Routes citées, y compris « RD N° 835 » et « route départementale n° 6 ».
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
// Phrases qui chiffrent une limite de gabarit (poids, hauteur, largeur, longueur), telles qu'écrites.
function gabarit(o, t) {
  return (o.espaces(t).match(/[^.;]*(?:\d+(?:[,.]\d+)?\s*(?:tonnes?|t\b)|(?:hauteur|largeur|longueur|gabarit|PTAC|poids)[^.;]*\d+(?:[,.]\d+)?\s*(?:m\b|mètres?|t\b|tonnes?))[^.;]*/gi) || []).map((s) => s.trim()).filter((s) => s.length < 260).slice(0, 2);
}
// Couples (route, PR de début, PR de fin) : chaque paire de PR est rattachée à la route citée juste avant.
function segments(o, texte, routesParDefaut) {
  const t = o.espaces(texte);
  const routes = [...t.matchAll(/(?:route\s+d[ée]partementale\s+(?:n°\s*)?|\bR\.?D\.?\s*(?:n°\s*)?|\bD\s?)0*(\d{1,4}[A-Z]?\d?)\b/gi)].map((m) => ({ r: "D" + m[1].toUpperCase(), pos: m.index }));
  const out = [];
  for (const m of t.matchAll(/PR\s*(\d{1,3})\s*\+\s*(\d{1,5})\s*(?:au|et|à|-)\s*(?:le\s+)?(?:PR\s*)?(\d{1,3})\s*\+\s*(\d{1,5})/gi)) {
    const avant = routes.filter((r) => r.pos < m.index).at(-1);
    const route = o.routePR(avant?.r || routesParDefaut[0]);
    if (!route) continue;
    const pr = (p, plus) => ({ pr: p + Math.floor(plus / 1000), plus: plus % 1000 }); // « PR 0+10458 » = PR 10 + 458 environ
    out.push({ route, de: pr(+m[1], +m[2]), a: pr(+m[3], +m[4]), txt: `PR ${m[1]}+${m[2]} à ${m[3]}+${m[4]}` });
  }
  return out;
}
// Position : coordonnées de l'arrêté, sinon tracé entre PR, sinon PR de début, sinon point de la RD le plus
// proche de la commune, sinon centre de la commune. null si rien.
async function positionner(o, { gps, segs, routes, communes }) {
  if (gps?.length) {
    const trace = gps.filter((g) => Math.hypot(g.de[0] - g.a[0], g.de[1] - g.a[1]) > 0.00005).map((g) => [g.de, g.a]);
    return { lat: gps[0].de[0], lon: gps[0].de[1], trace: trace.length ? trace : null, approx: false, mode: "gps" };
  }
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

// ── Lecture du Nord ───────────────────────────────────────────────────────────
async function lister(o, maintenant) {
  const items = [];
  for (let p = 1; p <= 12; p++) {
    const h = await o.requete(LISTE + (p > 1 ? "&page=" + p : ""));
    if (!h) break;
    const page = [...h.matchAll(/<a href="(\/espace-documentaire\/[^"]+)" class="__item">[\s\S]*?class="__title">([^<]*)<\/p>[\s\S]*?class="__date">([^<]*)</g)]
      .map((m) => { const d = o.trouverDates(m[3])[0]; return { href: m[1], titre: o.espaces(m[2]), publie: d ? isoJour(d) : null }; })
      .filter((x) => /DV_\d{4}_M\d+/.test(x.titre));
    if (!page.length) break;
    items.push(...page);
    const plusAncien = page.map((x) => x.publie).filter(Boolean).sort()[0];
    const toutConnu = page.every((x) => o.memoire.has(x.href));
    if (toutConnu || (plusAncien && Date.parse(plusAncien) < maintenant - FENETRE_JOURS * JOUR)) break;
  }
  return items.filter((x) => !x.publie || Date.parse(x.publie) >= maintenant - FENETRE_JOURS * JOUR);
}

function analyser(o, x, intro, texte) {
  const t = o.espaces(texte.replace(/\f/g, " "));
  const numero = (t.match(/Arrêté n°\s*([A-Z]{2}-[A-Z]\d{2}-\d+)/) || intro.match(/n°\s*([A-Z]{2}-[A-Z]\d{2}-\d+)/) || [])[1] || x.titre.match(/M\d+/)[0];
  const a = t.search(/ARTICLE 1\s*(?:er)?\s*[-–—:]/i), b = t.search(/ARTICLE 2\s*[-–—:]/i), c = t.search(/ARTICLE 4\s*[-–—:]/i);
  const a1 = a >= 0 ? t.slice(a, b > a ? b : a + 900) : "";
  const a23 = b >= 0 ? t.slice(b, c > b ? c : b + 700) : "";
  const annee = Number((x.publie || "").slice(0, 4)) || new Date().getFullYear();
  const bo = bornes(o, a1, annee);
  const routes = routesTexte(intro).length ? routesTexte(intro) : routesTexte(a1);
  // Dans le PDF, l'appel de note « 1 » s'intercale avant le numéro de route : la route vient de la description.
  const segs = segments(o, a1.replace(/route d[ée]partementale\s+\d\s+(\d)/i, "route départementale $1"), routes).map((s) => ({ ...s, route: o.routePR(routes[0]) || s.route }));
  const gps = [...t.matchAll(/(RD\w+)\s+de\s+(-?\d{1,2}\.\d+)\s*,\s*(-?\d{1,3}\.\d+)\s+à\s+(-?\d{1,2}\.\d+)\s*,\s*(-?\d{1,3}\.\d+)/g)]
    .map((m) => ({ de: [+m[2], +m[3]], a: [+m[4], +m[5]] })).filter((g) => g.de[0] > 49.9 && g.de[0] < 51.2 && g.de[1] > 1.9 && g.de[1] < 4.4);
  const communes = ((intro.match(/sur (?:la|les) communes? (?:de |d')(.+)$/i) || [])[1] || "").trim();
  const interruption = /interruption/i.test(intro) || /-I\d{2}-/.test(numero);
  const duree = (a1.match(/durant (\d+) (jours?|nuits?|semaines?)/i) || []);
  const organisation = o.espaces((a23.match(/organisation de la circulation sera la suivante\s*:\s*([^]*?)(?:ARTICLE|$)/i) || [, ""])[1]);
  const panneaux = o.espaces((a23.match(/par les panneaux\s*:\s*([^]*?)(?:ARTICLE|$)/i) || [, ""])[1]);
  const deviation = (t.match(/[^.]*d[ée]viation[^.]*\./i) || [""])[0].trim();
  const mesure = interruption ? "Route barrée (interruption de la circulation)" : "Circulation restreinte" + (organisation ? " : " + organisation : "");
  const lignes = [];
  if (bo && duree[1]) lignes.push(`Fenêtre de travaux : ${duree[1]} ${duree[2]} entre le ${fr(bo.mi)} et le ${fr(bo.ma)}.`);
  lignes.push(`${mesure}${/\.$/.test(mesure) ? "" : "."}`);
  lignes.push(`${routes.join(", ")}${segs.length ? " " + segs.map((s) => s.txt).join(", ") : ""}${communes ? " — " + communes : ""}.`);
  if (deviation && deviation.length < 300) lignes.push(deviation);
  lignes.push(...gabarit(o, a1 + " " + a23));
  if (panneaux) lignes.push(`Panneaux : ${panneaux}`);
  return {
    numero, bo, routes, segs, gps, communes: communes || intro,
    route: routes.join(", ") || null, texte: lignes.join(" "), type: typer(o, mesure + " " + organisation + " " + deviation),
  };
}

export async function collecter(o) {
  const maintenant = Date.now();
  const items = await lister(o, maintenant);
  const relire = (v) => v && v.etat === "a_relire" && o.ocrDisponible;
  const nouveaux = items.filter((x) => !o.memoire.has(x.href) || relire(o.memoire.get(x.href)));
  console.log(`  59 : ${items.length} arrêtés listés, ${nouveaux.length} à lire`);
  const lus = [];
  for (const x of nouveaux) {
    const fiche = await o.requete("https://lenord.fr" + x.href);
    if (!fiche) continue;
    const intro = o.sansHtml((fiche.match(/<p class="__intro">([\s\S]*?)<\/p>/) || [, ""])[1]);
    const pdf = (fiche.match(/href="(https:\/\/documents\.lenord\.fr\/files\/[^"]+\.pdf)"/i) || [])[1];
    if (!pdf || /permission de voirie|limitations? de vitesse|instituant/i.test(intro)) { o.memoire.set(x.href, { etat: "hors_sujet", publie: x.publie }); continue; }
    const octets = await o.requete(pdf, { type: "octets" });
    if (!octets) continue; // échec réseau : on réessaiera la nuit suivante
    let doc = await o.texteDocument(octets, { pagesMax: 2 });
    // Scan tamponné : le tampon de publication laisse quelques lignes de texte ; sans « Article 1 », c'est un scan.
    if (doc.source === "texte" && !/article\s*(?:1|premier)/i.test(doc.texte)) { const t = o.ocr(octets); doc = t && t.replace(/\s/g, "").length > 80 ? { texte: t, source: "ocr" } : { texte: doc.texte, source: null }; }
    if (!doc.source) { o.memoire.set(x.href, { etat: "a_relire", publie: x.publie, pdf }); continue; }
    lus.push({ x, intro, pdf, ...analyser(o, x, intro, doc.texte) });
  }
  await o.chargerPR([...new Set(lus.filter((l) => !l.gps.length).flatMap((l) => l.routes.map(o.routePR)).filter(Boolean))]);
  const modes = {};
  for (const l of lus) {
    if (!l.bo) { o.memoire.set(l.x.href, { etat: "sans_date", publie: l.x.publie }); continue; }
    const pos = await positionner(o, l);
    if (!pos) { o.memoire.set(l.x.href, { etat: "sans_position", publie: l.x.publie }); continue; }
    modes[pos.mode] = (modes[pos.mode] || 0) + 1;
    const e = o.entree({ id: "59-" + l.numero, lat: pos.lat, lon: pos.lon, trace: pos.trace, route: l.route, type: l.type, texte: l.texte,
      debut: o.debutJour(l.bo.mi), fin: o.finJour(l.bo.ma), docs: [{ name: "Arrêté n° " + l.numero, href: l.pdf }], approx: pos.approx });
    o.memoire.set(l.x.href, { etat: "ok", publie: l.x.publie, fin: e.fin, mode: pos.mode, e });
  }
  if (lus.length) console.log(`  59 : positions des nouveaux ${JSON.stringify(modes)}`);
  purger(o, maintenant);
  return o.memoire.cles().map((k) => o.memoire.get(k)).filter((v) => v.etat === "ok").map((v) => ({ ...v.e, type: typer(o, v.e.texte || "") }));
}
