// Passe de nuit : chaque module de depts/ collecte ses arrêtés, et sortie/<dd>.json est réécrit avec
// les chantiers en cours ou à venir. Un département en échec garde le fichier de la veille : l'appli
// continue d'afficher ce qui était connu plutôt qu'une liste vide.
// Usage : node run.mjs [dd,dd,...]
process.env.TZ = "Europe/Paris";
import { readdirSync, writeFileSync, existsSync, readFileSync } from "node:fs";
import { outils } from "./lib/commun.mjs";

const filtre = (process.argv[2] || "").split(",").filter(Boolean);
const modules = readdirSync("depts").filter((f) => /^\w+\.mjs$/.test(f)).filter((f) => !filtre.length || filtre.includes(f.replace(".mjs", "")));
const minuit = new Date(); minuit.setHours(0, 0, 0, 0);
const bilan = [];
for (const f of modules) {
  const t0 = Date.now();
  const mod = await import(`./depts/${f}`);
  const { dept, nom, source } = mod.info;
  const o = outils(dept);
  try {
    const brut = (await mod.collecter(o)).filter(Boolean);
    // En cours ou à venir seulement ; une entrée sans aucune date ne dit pas si elle est en vigueur.
    const items = brut.filter((x) => (x.fin ? new Date(x.fin) >= minuit : x.debut && new Date(x.debut) >= new Date(minuit.getTime() - 60 * 86400000)));
    o.memoire.enregistrer();
    writeFileSync(`sortie/${dept}.json`, JSON.stringify({ dept, nom, source, maj: new Date().toISOString(), nb: items.length, items }));
    bilan.push(`${dept} ${nom} : ${items.length} en cours ou à venir (${brut.length} lus), ${Math.round((Date.now() - t0) / 1000)} s`);
  } catch (e) {
    console.error(e);
    // Ce qui a déjà été lu reste acquis : une coupure en pleine première passe ne perd pas tout.
    try { o.memoire.enregistrer(); } catch {}
    const ancien = existsSync(`sortie/${dept}.json`) ? JSON.parse(readFileSync(`sortie/${dept}.json`, "utf8")) : null;
    bilan.push(`${dept} ${nom} : ÉCHEC (${e.message}) — ${ancien ? "fichier de la veille conservé" : "aucun fichier"}`);
  }
}
console.log(bilan.join("\n"));
// Bilan lisible sans compte GitHub (le journal des Actions ne l'est pas) : une passe complète seulement.
if (!filtre.length) writeFileSync("sortie/bilan.json", JSON.stringify({ maj: new Date().toISOString(), lignes: bilan }, null, 1));
