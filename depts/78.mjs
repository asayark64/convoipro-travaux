// Yvelines (78) : arrêtés temporaires de circulation de la Direction des mobilités / SMO Seine et
// Yvelines Voirie, publiés dans le Bulletin officiel du Département (PDF, deux numéros par mois).
//
// Structure d'un bulletin : page 1 « N° 487 – novembre 2026 – premier numéro / Mis en ligne le … »,
// page 3 (parfois 4) = sommaire en texte, puis les arrêtés eux-mêmes, SCANNÉS (aucune couche texte,
// seulement l'en-tête « MIS EN LIGNE LE … » et le numéro de page imprimé). Le sommaire donne, par
// arrêté : « AD 2026-672 <intitulé> <page> » puis « du 12 novembre 2026 <suite de l'intitulé> »
// (date de signature, RD, communes). La période des travaux n'y figure que rarement
// (« … du 9 novembre 2026 au 18 décembre 2026 inclus ») : sinon elle est dans le scan -> OCR.
//
// Mémoire (etat/78.json) : "bo:<fichier>" -> bulletin lu (un bulletin publié ne change plus) avec ses
// arrêtés ; ceux dont la période reste inconnue sont marqués aRelire et seront relus par OCR sur le
// serveur (tesseract). Un téléchargement qui renvoie du HTML (défi du pare-feu) est abandonné pour
// la nuit et retenté la nuit suivante, sans contournement.

export const info = {
  dept: "78",
  nom: "Arrêtés de circulation 78 (Bulletin officiel)",
  source: "https://www.yvelines.fr/mon-departement/decisions-du-conseil/bulletins-officiels/",
};

const LISTE = info.source;
const FENETRE_MOIS = 3; // première passe : bulletins mis en ligne dans les 3 derniers mois
const JOUR = 86400000;

// ── Sommaire ──────────────────────────────────────────────────────────────────
const compact = (o, s) => o.sansAccents(s).toUpperCase().replace(/[^A-Z]/g, "");
// trouverDates ne reconnaît pas « 1 er octobre » (espace avant « er », fréquent dans ces PDF).
const recolleEr = (s) => String(s).replace(/\b(\d{1,2})\s+er\b/g, "$1er");

// Arrêtés de la section « DIRECTION DES MOBILITES ET SMO SEINE ET YVELINES VOIRIE » du sommaire.
export function lireSommaire(o, lignes) {
  const out = [];
  let dans = false, cur = null;
  for (const brute of lignes) {
    const l = recolleEr(o.espaces(brute));
    const c = compact(o, l);
    if (/^DIRECTION/.test(c)) { dans = /MOBILITE/.test(c); cur = null; continue; }
    if (!dans || /^NUMERODARRETE|^ETDATEDESIGNATURE/.test(c)) continue;
    const m = l.match(/^AD\s*(\d{4})\s*-\s*(\d{1,4})\s+(.*?)\s+(\d{1,3})$/);
    if (m) {
      cur = { ad: `AD ${m[1]}-${m[2]}`, titre: m[3], page: Number(m[4]), signature: null };
      out.push(cur);
      continue;
    }
    if (!cur) continue;
    // Ligne « du <date de signature> <suite> » ; en mise en page sur deux colonnes la date peut aussi
    // tomber au milieu de la ligne (« … au PR du 1er octobre 2026 51+610, … »).
    let d = !cur.signature && l.match(/^du\s+(\d{1,2}(?:er)?\s+\S+\s+\d{4})\s*(.*)$/i);
    if (!cur.signature && !d) {
      const x = l.match(/^(.*?)\bdu\s+(\d{1,2}(?:er)?\s+[a-zéû.]+\s+\d{4})\s+(\d{1,3}\+\d{1,4}.*)$/i);
      if (x) d = [x[0], x[2], x[1] + x[3]];
    }
    if (d) {
      const x = o.trouverDates(d[1])[0];
      cur.signature = x ? o.debutJour(x) : null;
      cur.titre += " " + d[2];
    } else cur.titre += " " + l;
  }
  for (const a of out) a.titre = o.espaces(a.titre);
  return out;
}

// Communes citées dans un intitulé : « RD134 Neauphle le Château, Jouars Pontchartrain et Plaisir ».
async function communesDe(o, texte) {
  const t = String(texte).replace(/\b(?:hors|en et hors|en)\s+agglom[ée]ration\b/gi, " ").replace(/\bcommunes?\s+(?:de|d')\s*/gi, " ");
  const vus = [];
  for (const morceau of t.split(/,|;|\/|\s+et\s+|\.\s/i)) {
    const sansRoutes = morceau.replace(/(?:^|\s)R?D\s?\d{1,4}[A-Z]?\d?(?:\s?[A-Z]\d)?(?=\s|$)/gi, " ");
    if (!sansRoutes.trim()) continue;
    const c = await o.communeDansTexte(sansRoutes);
    if (c && !vus.some((v) => v.nom === c.nom)) vus.push(c);
  }
  return vus;
}

// ── Lecture tolérante d'un texte OCR ──────────────────────────────────────────
const MOIS_OCR = ["janvier", "fevrier", "mars", "avril", "mai", "juin", "juillet", "aout", "septembre", "octobre", "novembre", "decembre"];
function lev(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
}
// Corrige les confusions courantes de tesseract : O/o -> 0 et l/I/| -> 1 dans les nombres, « ler » -> « 1er »,
// « 2O26 », espaces dans « 12 + 350 », mois mal lus (« novembrc », « dccembre », « juil1et »).
export function normaliserOcr(o, texte) {
  let t = o.sansAccents(String(texte ?? "")).replace(/\r/g, "");
  t = t.replace(/[‘’`´]/g, "'").replace(/[«»"]/g, " ");
  for (let k = 0; k < 2; k++) t = t.replace(/(\d)[oOQD](?=\d|\b)/g, "$10").replace(/\b[oO](?=\d)/g, "0").replace(/(\d)[lI|!](?=\d|\b)/g, "$11").replace(/\b[lI|!](?=\d)/g, "1");
  t = t.replace(/\b(?:l|I|1|i)\s?er\b/g, "1er").replace(/\b(\d{1,2})\s?(?:er|°)\b/g, "$1er");
  t = t.replace(/\b(\d{1,3})\s*[+t]\s*(\d{3})\b/g, "$1+$2");
  t = t.replace(/\b[a-zA-Z1|]{3,10}\b/g, (w) => {
    const x = w.toLowerCase().replace(/[1|]/g, "l");
    if (MOIS_OCR.includes(x)) return x;
    for (const m of MOIS_OCR) if (m.length >= 5 && Math.abs(m.length - x.length) <= 1 && lev(x, m) <= (m.length >= 7 ? 2 : 1) && x[0] === m[0]) return m;
    return w;
  });
  return t;
}
// Partie décisionnelle d'un arrêté : après « ARRETE » / « ARTICLE 1 », avant « Fait à … ». Les « VU … »
// citent d'autres dates (lois, demandes « en date du … ») qu'il ne faut pas prendre pour la période.
export function dispositif(t) {
  const debut = t.search(/\bA\s?R\s?R\s?E\s?T\s?E\s*[:.]?\s*\n|\bART[I1l]CLE\s*(?:1|1er|premier)\b/i);
  const fin = t.search(/\bFait\s+[aà]\s+[A-Z]/i);
  return t.slice(debut >= 0 ? debut : 0, fin > debut ? fin : undefined);
}
// Période, PR et limites chiffrées d'un arrêté lu par OCR.
export function analyserOcr(o, brut, signature) {
  const t = normaliserOcr(o, brut);
  const disp = dispositif(t);
  const sig = signature ? new Date(signature).getTime() : Date.now();
  const an = new Date(sig).getFullYear();
  const dates = o.trouverDates(disp.replace(/en date du\s+[^\n]*/gi, " "), an)
    .filter((d) => { const x = new Date(d.a, d.m - 1, d.j).getTime(); return x >= sig - 90 * JOUR && x <= sig + 730 * JOUR; });
  const tri = [...dates].sort((a, b) => new Date(a.a, a.m - 1, a.j) - new Date(b.a, b.m - 1, b.j));
  const prs = o.prDansTexte(disp);
  const limites = [];
  for (const m of disp.matchAll(/\b(hauteur|largeur|longueur|gabarit|tonnage|poids(?:\s+total)?(?:\s+autoris[ée]\s+en\s+charge)?|PTAC)\b[^.\n]{0,60}?(\d{1,2}(?:[.,]\d{1,2})?)\s*(m(?:etres?)?|t(?:onnes?)?)\b/gi)) limites.push(`${m[1]} ${m[2]} ${m[3]}`);
  for (const m of disp.matchAll(/vehicules?\s+(?:de|dont le poids[^.\n]{0,30}?)\s*plus\s+de\s+(\d{1,2}(?:[.,]\d)?)\s*(t(?:onnes?)?|m)\b/gi)) limites.push(`véhicules de plus de ${m[1]} ${m[2]}`);
  return {
    debut: tri.length ? o.debutJour(tri[0]) : null,
    fin: tri.length > 1 ? o.finJour(tri[tri.length - 1]) : null,
    prs, limites: [...new Set(limites)],
    // natureDansTexte ne reconnaît que « circulation interdite » collé ; les arrêtés écrivent « la circulation est interdite ».
    nature: /circulation\s+(?:est\s+|sera\s+)?(?:totalement\s+)?interdite|route\s+(?:est\s+|sera\s+)?barree/i.test(disp) ? "Route barrée" : o.natureDansTexte(disp),
    extrait: o.espaces(disp).slice(0, 600),
  };
}

// ── Un bulletin ───────────────────────────────────────────────────────────────
async function lireBulletin(o, url, fichier) {
  const octets = await o.requete(url, { type: "octets", delaiMs: 120000 });
  if (!octets) return { erreur: "téléchargement impossible" };
  const tete = String.fromCharCode(...octets.slice(0, 5));
  if (tete !== "%PDF-") return { erreur: "page HTML au lieu du PDF (défi du pare-feu ?) : abandonné pour cette nuit" };
  const pdf = await o.pdfTexte(octets, { pagesMax: 400 });
  const p1 = pdf.pages[0]?.lignes.join(" ") || "";
  const enLigne = o.trouverDates((p1.match(/mis en ligne le\s+(.{6,30})/i) || [])[1] || "")[0];
  // Numéro de page imprimé -> page du PDF (les pages scannées ne portent que l'en-tête et ce numéro).
  const pageImprimee = new Map();
  pdf.pages.forEach((p, i) => { const n = [...p.lignes].reverse().find((l) => /^\d{1,3}$/.test(l.trim())); if (n && !pageImprimee.has(Number(n))) pageImprimee.set(Number(n), i + 1); });
  const sommaire = pdf.pages.slice(1, 6).flatMap((p) => p.lignes);
  const arretes = lireSommaire(o, sommaire).filter((a) => /circulation|stationnement|vitesse|tonnage|gabarit/i.test(a.titre));
  // Pages PDF de chaque arrêté : de sa page jusqu'à la page précédant l'arrêté suivant du sommaire.
  const tous = lireSommaire(o, pdf.pages.slice(1, 6).flatMap((p) => p.lignes.map((l) => (/^D\s?IRECTION/i.test(l) ? "DIRECTION DES MOBILITES" : l)))); // toutes sections, pour la borne de fin
  const bornes = [...new Set(tous.map((a) => a.page))].sort((a, b) => a - b);
  for (const a of arretes) {
    const suiv = bornes.find((p) => p > a.page) ?? Math.max(...pageImprimee.keys()) + 1;
    // Numéro imprimé parfois absent d'une page : on le déduit de la page voisine.
    const pdfDe = (n) => pageImprimee.get(n) ?? (pageImprimee.get(n - 1) ? pageImprimee.get(n - 1) + 1 : pageImprimee.get(n + 1) ? pageImprimee.get(n + 1) - 1 : null);
    const de = pdfDe(a.page), jusqua = pageImprimee.get(suiv - 1) ?? (pdfDe(suiv) ? pdfDe(suiv) - 1 : null);
    a.pagesPdf = de ? [de, Math.max(de, jusqua || de)] : null;
    a.scanne = a.pagesPdf ? pdf.pages.slice(a.pagesPdf[0] - 1, a.pagesPdf[1]).every((p) => p.lignes.join("").replace(/\s|MIS EN LIGNE LE.*|\d/gi, "").length < 80) : true;
    // Période écrite dans l'intitulé du sommaire (1 cas sur 22 en septembre-novembre 2026).
    const ds = o.trouverDates(a.titre, enLigne?.a);
    // « … au 6 octobre 2026 » sans date de début : début = signature.
    const seulFin = ds.length === 1 && /(?:\bau|jusqu.au)\s+\d{1,2}(?:er)?\s+\S+\s+\d{4}/i.test(a.titre);
    a.debut = seulFin ? a.signature : ds.length >= 1 ? o.debutJour(ds[0]) : null;
    a.fin = seulFin ? o.finJour(ds[0]) : ds.length >= 2 ? o.finJour(ds[ds.length - 1]) : null;
    a.prs = o.prDansTexte(a.titre);
    a.source = a.debut ? "sommaire" : null;
    a.routes = o.routesDansTexte(a.titre);
    a.aRelire = !a.debut;
  }
  if (arretes.some((a) => a.aRelire)) await relireParOcr(o, octets, arretes);
  return { fichier, url, numero: Number((fichier.match(/numero-(\d+)/) || [])[1]) || null, enLigne: enLigne ? o.debutJour(enLigne) : null, lu: new Date().toISOString(), arretes };
}

// OCR des pages d'arrêtés scannées (serveur seulement). o.ocr commence toujours à la page 1 :
// on lui demande jusqu'à la dernière page utile et on découpe le résultat page par page.
async function relireParOcr(o, octets, arretes) {
  if (!o.ocrDisponible) return;
  const cibles = arretes.filter((a) => a.aRelire && a.pagesPdf);
  if (!cibles.length) return;
  const derniere = Math.max(...cibles.map((a) => a.pagesPdf[1]));
  const brut = o.ocr(octets, { pagesMax: derniere, dpi: 250 });
  if (!brut) return;
  const pages = brut.split("\n\f\n");
  for (const a of cibles) {
    const texte = pages.slice(a.pagesPdf[0] - 1, a.pagesPdf[1]).join("\n");
    if (texte.replace(/\s/g, "").length < 200) continue;
    const r = analyserOcr(o, texte, a.signature);
    a.ocr = { prs: r.prs, limites: r.limites, nature: r.nature, extrait: r.extrait };
    if (r.debut) { a.debut = r.debut; a.fin = r.fin; a.source = "ocr"; a.aRelire = false; }
    else a.ocrSansDate = true; // lu mais aucune période reconnue : ne pas relire chaque nuit
    if (a.ocrSansDate) a.aRelire = false;
  }
}

// ── Collecte ──────────────────────────────────────────────────────────────────
export async function collecter(o) {
  const mem = o.memoire;
  const maintenant = Date.now();
  const html = await o.requete(LISTE);
  const liens = [...new Set([...(html || "").matchAll(/href="(https:\/\/www\.yvelines\.fr\/app\/uploads\/sites\/2\/(\d{4})\/(\d{2})\/(bulletin-officiel-numero-\d+[^"]*?\.pdf))"/gi)].map((m) => m[1]))];
  if (!html || !liens.length) console.error("  ! 78 : liste des bulletins illisible ou vide — entrées de la veille conservées");
  const limite = new Date(); limite.setMonth(limite.getMonth() - FENETRE_MOIS); limite.setDate(1);
  for (const url of liens) {
    const [, a, m, fichier] = url.match(/\/(\d{4})\/(\d{2})\/([^/]+)$/);
    if (new Date(Number(a), Number(m) - 1, 1) < limite) continue;
    const cle = "bo:" + fichier;
    const deja = mem.get(cle);
    if (deja && !(o.ocrDisponible && deja.arretes.some((x) => x.aRelire && x.pagesPdf))) continue;
    if (deja) { // serveur avec OCR : on relit les arrêtés restés sans période
      const octets = await o.requete(url, { type: "octets", delaiMs: 120000 });
      if (octets && String.fromCharCode(...octets.slice(0, 5)) === "%PDF-") { await relireParOcr(o, octets, deja.arretes); mem.set(cle, deja); }
      else console.error(`  ! 78 : ${fichier} : page HTML au lieu du PDF, relecture OCR reportée`);
      continue;
    }
    const b = await lireBulletin(o, url, fichier);
    if (b.erreur) { console.error(`  ! 78 : ${fichier} : ${b.erreur}`); continue; }
    mem.set(cle, b);
  }
  // Purge : arrêtés terminés depuis plus de 30 jours, arrêtés restés sans date 4 mois après signature,
  // bulletins sortis de la fenêtre et vidés.
  for (const cle of mem.cles().filter((k) => k.startsWith("bo:"))) {
    const b = mem.get(cle);
    b.arretes = b.arretes.filter((x) => (x.fin ? new Date(x.fin).getTime() >= maintenant - 30 * JOUR : !x.signature || new Date(x.signature).getTime() >= maintenant - 120 * JOUR));
    const [, a, m] = (b.url.match(/\/(\d{4})\/(\d{2})\//) || []);
    if (!b.arretes.length && new Date(Number(a), Number(m) - 1, 1) < limite) mem.oublier(cle); else mem.set(cle, b);
  }
  // Entrées : un arrêté daté = une entrée par route citée.
  const bulletins = mem.cles().filter((k) => k.startsWith("bo:")).map((k) => mem.get(k));
  const routes = [...new Set(bulletins.flatMap((b) => b.arretes.filter((x) => x.debut).flatMap((x) => x.routes)))];
  await o.chargerPR(routes);
  const out = [];
  for (const b of bulletins) for (const x of b.arretes) {
    if (!x.debut && !x.fin) continue;
    const communes = await communesDe(o, x.titre);
    const lesRoutes = x.routes.length ? x.routes : [null];
    for (const r of lesRoutes) {
      let lat = null, lon = null, trace = null, approx = false;
      const prs = x.ocr?.prs?.length ? x.ocr.prs : x.prs || [];
      if (r && prs.length >= 2) {
        trace = o.tracePR(r, prs[0], prs[prs.length - 1]);
        if (trace) { const pts = trace[0]; [lat, lon] = pts[Math.floor(pts.length / 2)]; }
      }
      if (lat == null && r && prs.length === 1) { const p = o.positionPR(r, prs[0].pr, prs[0].plus); if (p) [lat, lon] = p; }
      if (lat == null && r) for (const c of communes) { const p = o.prProche(r, c.c); if (p) { [lat, lon] = p; break; } }
      if (lat == null && communes[0]) { [lat, lon] = communes[0].c; approx = true; }
      if (lat == null) continue;
      const lim = x.ocr?.limites?.length ? " — limites : " + x.ocr.limites.join(", ") : "";
      const mesure = x.ocr?.nature && x.ocr.nature !== "Travaux" ? x.ocr.nature : o.natureDansTexte(x.titre);
      const sig = x.signature ? new Date(x.signature).toLocaleDateString("fr-FR") : "?";
      const e = o.entree({
        id: `78-${x.ad.replace(/\s+/g, "")}-${r || "x"}`,
        lat, lon, trace, route: r, type: mesure,
        texte: `${mesure} — ${r ? r.replace(/^D/, "RD ") : "route non précisée"} — ${communes.map((c) => c.nom).join(", ") || "commune non reconnue"}${lim} — ${x.ad} du ${sig} : ${x.titre}${x.source === "ocr" ? " (période lue par OCR du scan)" : ""}`,
        debut: x.debut, fin: x.fin,
        docs: [{ titre: `Bulletin officiel n°${b.numero ?? "?"}${x.pagesPdf ? ", p. " + x.pagesPdf[0] : ""}`, href: b.url + (x.pagesPdf ? "#page=" + x.pagesPdf[0] : "") }],
        approx,
      });
      if (e) out.push(e);
    }
  }
  const aRelire = bulletins.reduce((n, b) => n + b.arretes.filter((x) => x.aRelire).length, 0);
  console.error(`  78 : ${bulletins.length} bulletins en mémoire, ${bulletins.reduce((n, b) => n + b.arretes.length, 0)} arrêtés, ${aRelire} à relire par OCR, ${out.length} entrées datées`);
  return out;
}
