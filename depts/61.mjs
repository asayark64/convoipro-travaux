// Orne (61) : arrêtés de circulation (T- travaux, M- manifestations) publiés sur orne.dematdoc.eu
// (publication légale des actes). API JSON publique ; PDF en texte : « ARTICLE 1er - La circulation sera
// réglementée sur la RD 239 du PR 3+086 au PR 3+100 sur la commune de COMMEAUX entre la date de signature
// du présent arrêté et le 23/12/2026 (1 jour sur la période …) ».
export const info = { dept: "61", nom: "Arrêtés de circulation 61", source: "https://orne.dematdoc.eu/public/14?filters=14" };

const FENETRE_JOURS = 365; // l'API ne renvoie que les actes encore en affichage public (~2 mois)
const JOUR = 86400000;
const API = "https://orne.dematdoc.eu/api/public/";

// ── Outils locaux (identiques d'un module à l'autre) ──────────────────────────
const cle = (d) => d.a * 10000 + d.m * 100 + d.j;
const recoller = (t) => t.replace(/(\d)\s*\/\s*(?=\d)/g, "$1/").replace(/\/(\d) ?(\d) ?(\d) ?(\d)\b/g, "/$1$2$3$4").replace(/\b(\d) (\d)\/(\d)/g, "$1$2/$3").replace(/\/(\d) (\d)\//g, "/$1$2/");
// « du 27/05 au 30/11/2026 » : le premier membre prend l'année du second (moins un si son mois est plus tardif).
const completer = (t) => t.replace(/\b(\d{1,2})\/(\d{1,2})(?!\/?\d)(\s*(?:au|et|à|-)\s*(?:le\s+)?)(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})\b/gi,
  (_, j1, m1, sep, j2, m2, a) => { const y = a.length === 2 ? 2000 + +a : +a; return `${j1}/${m1}/${+m1 > +m2 ? y - 1 : y}${sep}${j2}/${m2}/${a}`; });
// Routes citées, y compris « RD N° 835 » et « route départementale n° 6 ».
const routesTexte = (t) => [...new Set([...String(t || "").matchAll(/(?:route\s+d[ée]partementale\s+(?:n°\s*)?|\bR\.?D\.?\s*(?:n°\s*)?|\bD\s?)0*(\d{1,4}[A-Z]?\d?)\b/gi)].map((m) => "D" + m[1].toUpperCase()))];
// natureDansTexte attend « circulation interdite » / « alternat » accolés ; les arrêtés écrivent souvent
// « la circulation des véhicules est interdite / sera alternée ».
const typer = (o, t) => o.natureDansTexte((/(?:est|sera)\s+interdite|interdite\s+[àa]\s+tous/i.test(t) ? "circulation interdite " : /(?:est|sera)\s+altern[ée]e|sous\s+alternat|alternat\s+par/i.test(t) ? "alternat " : "") + t);
function bornes(o, texte, annee, extra = []) {
  const ds = [...o.trouverDates(completer(recoller(texte)), annee), ...extra].filter((d) => d.a >= 2024 && d.a <= 2035);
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
function purger(o, maintenant, presents) {
  for (const k of o.memoire.cles()) {
    const v = o.memoire.get(k);
    const fini = v.etat !== "ok" || !v.fin || Date.parse(v.fin) < maintenant - 30 * JOUR;
    // Retiré de l'affichage public ET terminé (ou illisible) : on oublie.
    if (!presents.has(k) && fini) o.memoire.oublier(k);
  }
}

async function lister(o) {
  const corps = JSON.stringify({ filters: { params: { archive: false }, indexfields: [], document: [] }, filtersURL: "14" });
  const j = await o.requete(API + "get-documents/14", { methode: "POST", corps, entetes: { "Content-Type": "application/json" }, type: "json" });
  if (!j) throw new Error("liste Dematdoc illisible");
  const docs = [...(j.documents || [])];
  let suite = j.nextDocsIds || [];
  for (let n = 0; suite.length && n < 20; n++) {
    const k = await o.requete(API + "get-documents-lazy", { methode: "POST", corps: JSON.stringify(suite), entetes: { "Content-Type": "application/json" }, type: "json" });
    if (!k) break;
    docs.push(...(k.documents || []));
    suite = k.next || k.nextDocsIds || [];
  }
  const v = (x, c) => x.values?.[c]?.displayValue || "";
  return docs.filter((x) => /^Arrêté\s+[TM]-?\d/.test(x.name || "") && x.path).map((x) => ({
    id: String(x.id), nom: o.espaces(x.name), numero: (x.name.match(/Arrêté\s+([TM]-?[\w-]+)/) || [])[1], objet: o.espaces(v(x, "OBJET")),
    date_acte: v(x, "DATEACTE"), publie: (x.createdAt || "").slice(0, 10), pdf: "https://orne.dematdoc.eu" + x.path,
  }));
}

function analyser(o, x, texte) {
  const t = o.espaces(texte.replace(/\f/g, " "));
  const a = t.search(/ARTICLE 1\s*(?:er)?\s*[-–—:]/i), b = t.search(/ARTICLE 2\s*[-–—:]/i);
  const a1 = a >= 0 ? t.slice(a, b > a ? b : a + 1500) : "";
  const annee = Number((x.date_acte || x.publie).slice(0, 4)) || new Date().getFullYear();
  const [aa, mm, jj] = (x.date_acte || "").split("-").map(Number);
  const signature = /date de signature/i.test(a1) && aa ? [{ a: aa, m: mm, j: jj }] : [];
  let bo = bornes(o, a1, annee, signature);
  if (!bo) bo = bornes(o, x.objet, annee); // agences F et G : « … - DU 30/11 AU 18/12/2026 »
  const routes = routesTexte(a1).length ? routesTexte(a1) : routesTexte(x.objet);
  const segs = segments(o, a1, routes);
  const communes = [...a1.matchAll(/communes? (?:de |d[’'])\s*([A-ZÀ-Ü][A-ZÀ-Ü' -]+?)(?=\s+(?:entre|du|le|à|et le|hors|en agglo)|[,.(])/g)].map((m) => m[1].trim()).join(", ");
  const duree = (a1.match(/\((\d+)\s+(jours?|nuits?|semaines?)\s+sur la p[ée]riode/i) || a1.match(/(?:durant|pendant)\s+(\d+)\s+(jours?|nuits?)/i) || []);
  const mesure = o.espaces(a1.replace(/^ARTICLE 1\s*(?:er)?\s*[-–—:]\s*/i, "")).slice(0, 600);
  const lignes = [];
  if (bo && duree[1]) lignes.push(`Fenêtre de travaux : ${duree[1]} ${duree[2]} entre le ${fr(bo.mi)} et le ${fr(bo.ma)}.`);
  if (/^M/.test(x.numero || "")) lignes.push("Manifestation.");
  lignes.push(`${segs.length ? segs.map((s) => s.txt).join(", ") : routes.join(", ")}${communes ? " — " + communes : ""}.`);
  lignes.push(mesure || x.objet);
  lignes.push(...gabarit(o, a1));
  return { bo, routes, segs, communes: communes || x.objet, route: routes.join(", ") || null, texte: lignes.join(" "), type: typer(o, mesure + " " + x.objet) };
}

export async function collecter(o) {
  const maintenant = Date.now();
  const items = await lister(o);
  const presents = new Set(items.map((x) => x.id));
  const relire = (v) => v && v.etat === "a_relire" && o.ocrDisponible;
  const nouveaux = items.filter((x) => !o.memoire.has(x.id) || relire(o.memoire.get(x.id)));
  console.log(`  61 : ${items.length} arrêtés listés, ${nouveaux.length} à lire`);
  const lus = [];
  for (const x of nouveaux) {
    const octets = await o.requete(x.pdf, { type: "octets" });
    if (!octets) continue;
    let doc = await o.texteDocument(octets, { pagesMax: 2 });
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
    const e = o.entree({ id: "61-" + (l.x.numero || l.x.id), lat: pos.lat, lon: pos.lon, trace: pos.trace, route: l.route, type: l.type, texte: l.texte,
      debut: o.debutJour(l.bo.mi), fin: o.finJour(l.bo.ma), docs: [{ name: "Arrêté n° " + (l.x.numero || l.x.nom), href: l.x.pdf }], approx: pos.approx });
    o.memoire.set(l.x.id, { etat: "ok", publie: l.x.publie, fin: e.fin, mode: pos.mode, e });
  }
  if (lus.length) console.log(`  61 : positions des nouveaux ${JSON.stringify(modes)}`);
  purger(o, maintenant, presents);
  return o.memoire.cles().map((k) => o.memoire.get(k)).filter((v) => v.etat === "ok").map((v) => ({ ...v.e, type: typer(o, v.e.texte || "") }));
}
