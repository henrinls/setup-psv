# setup-psv — consignes pour Claude

Appli web (PWA, sans serveur ni compilation) de pilotage sous voile (swoop) : couloir à deux portes ou porte unique, point de setup, point de snap, étape de base, virage réglable, cercles de vent, étalonnage sur la carte avec historique des sauts, vents, PDF.
En ligne : https://henrinls.github.io/setup-psv/ (GitHub Pages, branche main). Auteur et utilisateur : Henri. Textes de l'appli et commentaires en français.

Ce fichier porte ce qui est propre à setup-psv. Les règles communes aux applis d'Henri (début de session, fichiers, pièges et règles communs aux applis carte, étapes pour publier, outils du Mac, manière de travailler avec lui) sont dans le `CLAUDE.md` du dossier « 07-Applis para (conception) » de son Mac, chargé tout seul quand le dépôt est à sa place : `Setup PSV/setup-psv`. Dépôt cloné ailleurs, sans ce fichier : le dire à Henri avant toute modification.
Ajouter ici chaque règle propre à l'appli donnée par Henri et chaque piège rencontré (court, vérifié dans le code). Le dépôt est public : jamais de jeton, de mot de passe ni d'information personnelle.

## Rôle des fichiers
| Fichier | Rôle |
|---|---|
| index.html | page unique ; charge les scripts dans un ordre imposé |
| app.js | toute l'appli à l'écran (~1 700 lignes) : zones, portes, carte, dessin, cadrage, mesure, PDF, export / import, historique d'étalonnage |
| geo.js | géométrie pure : `compute()` (setup, snap, étape de base, rayons), `turnGeom()` (virage) |
| calib.js | pose des points et fenêtre du vent de l'étalonnage (le calcul et l'historique sont dans app.js) |
| wind.js, windpick.js, barb.js | prévision et tableau des vents ; vents en un point choisi ; barbule du vent au sol |
| wmm.js | déclinaison magnétique (WMM2025, valable jusqu'en 2029) |
| fonds.js, bgfiles.js, terrain.js, tiles.js | fonds de carte et photos géoréférencées ; import GeoTIFF / MBTiles ; projections ; découpage en tuiles |
| lpmove.js | menu « Déplacer » après un appui long, et place des bandeaux jaunes |
| mypos.js | point bleu, « Ma position » |
| undo.js, showmenu.js, pdfview.js, clubs.js | ↶ ↷ ; menu « Affichage », avec les fonds de carte (`#bgBox`, rangé dans `#bgHold`) ; aperçu PDF ; liste des centres |
| sw.js | service worker : cache de l'appli (`APP_CACHE`) et des tuiles (`TILE_CACHE`) |
| vendor/ | Leaflet, leaflet-rotate, jsPDF, pdf.js |

Dans le code : `current` = zone ouverte, `gateA` / `gateB` = portes 1 et 2, `rec` = point de **snap** (ancien « recouvrement »), `leg` = étape de base, `profile` = manœuvre.

## Publier une version (ce qui est propre à setup-psv)
Les étapes sont dans le `CLAUDE.md` du dossier parent. Ici :
- Numéro : `VERSION` (app.js), `APP_CACHE` (sw.js, `psv-app-v…`) et tous les `?v=` (index.html, 21 lignes). Avec A = ancien et N = nouveau numéro :
  `A=3.42.1 N=X.Y.Z; perl -pi -e "s/(\?v=|'|psv-app-v)\Q$A\E/\${1}$N/g" index.html sw.js app.js; grep -c "?v=$N" index.html`
- Pas de banc d'essai dans ce dépôt : essai Playwright, format téléphone, service worker bloqué, en comparant avant / après et en relevant les erreurs JS.

## Fichiers communs : ce qui est propre à setup-psv
La liste des fichiers communs aux 4 applis carte et la marche à suivre sont dans le `CLAUDE.md` du dossier parent. Ici :
- geo.js : **propre à setup-psv** (`turnGeom`, virage réglable) ; ne jamais l'écraser avec celui d'une autre appli.

## Vocabulaire
- **Point de setup**, **point de snap** (jamais « point de recouvrement »), **étape de base** (jamais « branche d'approche »).
- Temps : « abattée + rotation » (`t1`), puis « recouvrement, du snap aux portes » (`t2`).
- Onglets **Manœuvre** et **Zones**. « Couloir à 2 portes » ou « Porte unique » ; portes 1 et 2.
- Un sens de poser = point cardinal en entier, puis G ou D : « Ouest · G » (`cfgLabel`). Point cardinal toujours en entier à l'écran (`cardFull`, jamais `cardOf`). Jamais A ou B à l'écran.
- Caps et points cardinaux (règle commune) : `hdg`, `magOf`, `cardFull`. Exception : `calEdit` compare les sauts d'avant la v3.39.0 sur le cap vrai, comme leur nom d'origine.
- « Saut » = une ligne de l'historique d'étalonnage.

## Règles de calcul à ne pas changer
- Setup et snap de la manœuvre = ceux du **vent nul**. Cercles : rayon = vent de référence (5 m/s par défaut) × temps restant jusqu'aux portes, soit t1 + t2 pour le setup et t2 pour le snap.
- Le snap est toujours dans l'axe de poser : seul son déport arrière compte.
- Virage de 450° par défaut. Route de l'étape de base = cap du poser − virage (à droite) ou + virage (à gauche). À 450° ou 90°, setup du côté du virage ; à 270° ou 630°, du côté opposé. Déport latéral négatif : tout passe de l'autre côté.
- Longueur de l'étape de base = durée × vitesse, jamais saisie. Hauteurs de setup et d'entrée : aide-mémoire, sans effet sur la carte.
- Réglages communs à toutes les zones (règle commune) : ici, la manœuvre.
- Porte unique : `gateB` n'est pas une porte, c'est la pointe de la flèche de cap, à 60 m.
- Étalonnage : valider **enregistre** le saut, sans changer la manœuvre (seul « Appliquer » la change) ni déplacer la porte de la zone. On garde les points bruts, le vent et les temps ; le vent nul est recalculé à l'affichage.
- À la création d'un couloir, seul le sens face au vent est affiché ; ensuite, ne plus toucher au choix d'Henri.
- Importer une manœuvre = remplacer la manœuvre et fusionner l'historique.

## Pièges à ne pas réintroduire
Les pièges et règles communs aux applis carte sont dans le `CLAUDE.md` du dossier parent ; « règle commune » y renvoie, avec ici le seul détail propre à l'appli.
- **Bandeau jaune** (règle commune) : corrigé en v3.41.3.
- **Rechargement après mise à jour** (règle commune) : `busyNow()`, `BUSY_WINS`, étalonnage compris (v3.41.5).
- **Calque retiré puis remis** (règle commune) : `corrHit.attachedEl === line._path`.
- sw.js a déjà été vidé par erreur (hors-ligne cassé jusqu'à la v3.2.2) : le relire avant de publier.
- Aides du déport latéral et de l'étape de base (index.html) : le côté et la direction dépendent de l'angle du virage. Jamais « du côté du virage » sans dire à quel angle : faux à 270° (corrigé en v3.41.4).
