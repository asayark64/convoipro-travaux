# convoipro-travaux

Robot de nuit de l'appli ConvoiPro. Il lit les arrêtés de circulation que plusieurs Départements ne publient qu'en PDF (Nord, Manche, Orne, Deux-Sèvres, Gers, Yvelines…). Il les place sur la carte grâce aux points de repère de l'IGN, puis publie un fichier par département dans `sortie/`.

Il s'exécute chaque nuit (voir `.github/workflows/nuit.yml`). Les données reprises sont des actes administratifs publics ; la source de chaque entrée est donnée dans `docs`.
