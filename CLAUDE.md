# setup-psv — consignes pour Claude

Appli web (PWA, sans serveur ni compilation) de pilotage sous voile (swoop) : couloir à deux portes ou porte unique, point de setup, point de snap, étape de base, virage réglable, cercles de vent, étalonnage sur la carte avec historique des sauts, vents, PDF.
En ligne : https://henrinls.github.io/setup-psv/ (GitHub Pages, branche main). Auteur et utilisateur : Henri. Textes de l'appli et commentaires en français.

Ce fichier est la mémoire du projet : y ajouter chaque règle donnée par Henri et chaque piège rencontré. Le dépôt est public : jamais de jeton, de mot de passe ni d'information personnelle ici.

## Début de session
- Travailler dans le dossier durable d'Henri (un seul par appli), jamais dans une copie temporaire. Ne pas toucher à ses autres fichiers.
- `git status`, `git pull`, puis lire ce fichier. Modifications non commitées : le dire à Henri avant de continuer.
- Sur son Mac : l'accès GitHub est dans le trousseau. Push refusé = jeton sans doute expiré : le lui dire, ne jamais lui demander de le coller.
- `gh` et `node` n'y sont pas installés. Playwright s'installe dans un dossier jetable et utilise son Chrome (`channel='chrome'`) ; il contient un `node` (`playwright/driver/node`).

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
| undo.js, showmenu.js, pdfview.js, clubs.js | ↶ ↷ ; menu « Affichage » ; aperçu PDF ; liste des centres |
| sw.js | service worker : cache de l'appli (`APP_CACHE`) et des tuiles (`TILE_CACHE`, à ne pas renommer : il porte le hors-ligne) |
| vendor/ | Leaflet, leaflet-rotate, jsPDF, pdf.js : ne pas modifier |

Ordre de chargement : tous les modules **avant** app.js, sauf mypos.js et showmenu.js **après**.
Dans le code : `current` = zone ouverte, `gateA` / `gateB` = portes 1 et 2, `rec` = point de **snap** (ancien « recouvrement »), `leg` = étape de base, `profile` = manœuvre.

## Publier une version
1. Numéro : 3e chiffre = correction ; 2e = nouvelle fonction ou ergonomie visible ; 1er = refonte.
2. Changer `VERSION` (app.js), `APP_CACHE` (sw.js) et tous les `?v=` (index.html, 21 lignes). Avec A = ancien et N = nouveau numéro :
   `A=3.41.4 N=X.Y.Z; perl -pi -e "s/(\?v=|'|psv-app-v)\Q$A\E/\${1}$N/g" index.html sw.js app.js; grep -c "?v=$N" index.html`
3. Nouveau fichier JS : dans index.html (avec `?v=`) **et** dans `APP_FILES` de sw.js.
4. `node --check` sur chaque JS modifié.
5. Essai dans un navigateur sans écran (Playwright), format téléphone, service worker bloqué : comparer avant / après et relever les erreurs JS. Pas de banc d'essai dans ce dépôt.
6. Commit « vX.Y.Z : … », push sur main.
7. Vérifier la publication : `curl -s "https://api.github.com/repos/henrinls/setup-psv/actions/runs?per_page=1" | grep -E '"(head_sha|status|conclusion)"'`, puis le numéro dans `app.js` en ligne.
8. Dire à Henri : la version, ce qui a changé, la cause du bug, ce que Claude a choisi lui-même et ce qui n'a pas pu être testé.

## Fichiers communs aux applis carte (comparés le 26/12/2026)
Applis : setup-psv, trace-isv, prepo-pa, vecteur-largage (dépôts henrinls/…).
- Identiques dans les 4 : clubs.js, lpmove.js, mypos.js, terrain.js, tiles.js, undo.js, windpick.js, wmm.js.
- fonds.js : identique, sauf une ligne propre à trace-isv (message « Pose d'abord la ZMT… »).
- pdfview.js : identique à prepo-pa et vecteur-largage ; trace-isv a sa version (`saSrc`, appli autonome).
- calib.js, wind.js, barb.js : identiques à prepo-pa.
- showmenu.js, bgfiles.js : identiques à prepo-pa et vecteur-largage.
- geo.js : **propre à setup-psv** (`turnGeom`, virage réglable) ; ne pas l'écraser avec celui d'une autre appli.

Avant de modifier un fichier, regarder s'il est dans cette liste. Si oui : le modifier seulement ici, puis donner à Henri le texte exact à coller dans les sessions des autres applis. Ne jamais modifier le dépôt d'une autre appli.

## Vocabulaire
- **Point de setup**, **point de snap** (jamais « point de recouvrement »), **étape de base** (jamais « branche d'approche »).
- Temps : « abattée + rotation » (`t1`), puis « recouvrement, du snap aux portes » (`t2`).
- Onglets **Manœuvre** et **Zones**. « Couloir à 2 portes » ou « Porte unique » ; portes 1 et 2.
- Un sens de poser = point cardinal en entier, puis G ou D : « Ouest · G » (`cfgLabel`). Point cardinal toujours en entier à l'écran (`cardFull`, jamais `cardOf`). Jamais A ou B à l'écran.
- Tous les caps affichés ou saisis sont magnétiques, notés « ° M » (`hdg`, `magOf`).
- « Saut » = une ligne de l'historique d'étalonnage.

## Règles de calcul à ne pas changer
- Géométrie et vents en degrés vrais ; conversion en magnétique seulement à l'affichage et à la saisie.
- Setup et snap de la manœuvre = ceux du **vent nul**. Cercles : rayon = vent de référence (5 m/s par défaut) × temps restant jusqu'aux portes, soit t1 + t2 pour le setup et t2 pour le snap.
- Le snap est toujours dans l'axe de poser : seul son déport arrière compte.
- Virage de 450° par défaut. Route de l'étape de base = cap du poser − virage (à droite) ou + virage (à gauche). À 450° ou 90°, setup du côté du virage ; à 270° ou 630°, du côté opposé. Déport latéral négatif : tout passe de l'autre côté.
- Longueur de l'étape de base = durée × vitesse, jamais saisie. Hauteurs de setup et d'entrée : aide-mémoire, sans effet sur la carte.
- La manœuvre (`PROFILE_KEYS`) est commune à **toutes** les zones, jamais propre à une zone.
- Porte unique : `gateB` n'est pas une porte, c'est la pointe de la flèche de cap, à 60 m.
- Étalonnage : valider **enregistre** le saut, sans changer la manœuvre (seul « Appliquer » la change) ni déplacer la porte de la zone. On garde les points bruts, le vent et les temps ; le vent nul est recalculé à l'affichage.
- À la création d'un couloir, seul le sens face au vent est affiché ; ensuite, ne plus toucher au choix d'Henri.
- Importer des zones = ajouter, jamais écraser. Importer une manœuvre = remplacer la manœuvre et fusionner l'historique.

## Pièges à ne pas réintroduire
- **Bandeau jaune** : `draw()` le remet à jour à chaque redessin, zoom compris. Un mode qui s'en sert sans passer par `placing` doit s'en protéger. Consigne de l'appli : `setBanner(texte, true)` ; tout autre bandeau affiché est laissé en place (`bannerHeld`, v3.41.3 : la consigne disparaissait au zoom, mais le mode prenait toujours l'appui suivant).
- **Calque Leaflet retiré puis remis** : son `<path>` est recréé. Jamais de booléen « déjà branché » : comparer l'élément (`corrHit.attachedEl === line._path`).
- **Marqueur qu'on glisse** : jamais de `setIcon` ni de `setLatLng` dessus pendant le geste (`isDragging`).
- **Colonne de boutons `#quick`** : ne pas se fier à sa largeur (Safari garde celle d'une seule colonne) ; prendre le bord droit de ses boutons.
- `offsetParent` est toujours null pour un élément `position:fixed`.
- Rotation du téléphone : attendre la fin avant de recadrer (iOS envoie plusieurs `resize`).
- iPhone : après une saisie, remettre la page en place (`focusout`), sinon les appuis tombent à côté.
- Partage de fichier : jamais de `title` dans `navigator.share` (iOS ajoute un .txt).
- Garder les `?v=` et le `no-cache` de sw.js : sans eux, page et scripts de versions différentes. Pas de rechargement automatique pendant qu'une question est affichée.
- sw.js a déjà été vidé par erreur (hors-ligne cassé jusqu'à la v3.2.2) : le relire avant de publier.
- Valeur recalculée toute seule et rangée dans la zone : l'ajouter à la liste ignorée d'undo, sinon ↶ « ne fait rien ».
- Élément d'interface changé ou supprimé : chercher (grep) les textes d'aide qui le citent.

## Manière de travailler avec Henri
- En français, franc et bref ; commentaires d'abord, livrable en dernier. Il dicte : corriger la dictée sans le dire.
- S'il veut seulement discuter : pas de code.
- Toute question ou tout arbitrage passe par un questionnaire à boutons (`AskUserQuestion`), jamais en texte libre dans la réponse : choix recommandé en premier, chaque question compréhensible seule.
- Une valeur arbitraire va dans les réglages de l'appli, pas en dur.
- Bug vu en passant : le corriger et le dire.
