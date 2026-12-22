# Flocage Studio

Logiciel de conception de vêtements imprimés, formule **Ultra** : patron de couture à taille réelle, aperçu 3D réaliste du tissu, fichiers 3D à faire tourner, vidéos 360°, PDF photos et maquettes Illustrator pour récupérer le flocage.

Téléchargements : voir l'onglet **Releases** (installateur Windows `.exe`, version portable `.exe`, application Android `.apk`).

![Les 16 produits](docs/catalogue-16-produits.png)

## Fonctions
- **16 produits en 2 catégories**. **Textile** (9) : t-shirt manches courtes, t-shirt manches longues, sweat à capuche (capuche, poche kangourou), polo manches longues, polo manches courtes, veste zippée (manches raglan, col montant, poches passepoilées), doudoune sans manches, tote bag, casquette 6 panneaux. **Objet** (7) : mug en céramique, gobelet en plastique sans bord (opaque ou givré translucide), gourde isotherme, mètre ruban, mètre porte-clés, lunettes de soleil, clé USB pivotante. Chaque article textile est cousu et drapé par un simulateur de tissu (`tools/sim`) à partir de vrais patrons : les coordonnées du patron servent d'UV, donc ce qui est placé sur le patron tombe exactement au bon endroit sur l'article.
- **Mug et gobelet** (`tools/sim/drinkware.mjs`) : le gabarit d'impression est la surface déroulée à taille réelle (rectangle pour le mug, secteur de cône pour le gobelet), avec les repères devant / dos. Un logo déplacé sur le gobelet reste droit. Finition brillante ou mate, ou plastique givré translucide pour le gobelet (on devine en flou le fond, l'ombre et l'envers du logo ; l'impression reste couvrante), intérieur et anse du mug d'une autre couleur, visuel continu tout autour.
- **Gourde, mètres, lunettes, clé USB** (`tools/sim/objects.mjs`, `tools/sim/solids.mjs`) : seules les faces à personnaliser sont dans le gabarit, à taille réelle. Mètre ruban : une face ; mètre porte-clés : les deux faces ; lunettes : les deux branches ; clé USB : les deux faces en aluminium ; gourde : le tour complet. Le reste de l'objet (caoutchouc, acier, verres, bouchon) est modélisé en volume.
- **Finitions en volume** : boutons du polo (col, patte de boutonnage), fermeture à glissière de la doudoune et de la veste (ruban, dents, curseur), bouton de calotte et boucle de la casquette, surpiqûres, matelassage, biais, boutonnières, œillets.
- **Tissu réaliste** : mailles procédurales (jersey, côte, piqué, gaufré, filet…) et tissus chaîne et trame (nylon ripstop, toile canvas, sergé twill), relief normal + cavité, brillance « sheen », épaisseur et ourlets repliés, ombres des plis précalculées, coutures et surpiqûres, impressions plus lisses que le tissu. Chaque produit démarre dans sa matière (coton, molleton, piqué, maille sport, nylon, canvas, twill).
- **Patron de couture** : règles mm / cm / pouces, aimantation, rotation, extérieur / intérieur, continuité sur les coutures (logo de casquette à cheval sur la couture avant).
- **Visuels** : images (PNG, JPG, WebP, SVG), textes (on écrit son texte et on choisit parmi 18 polices libres affichées sur ce texte), 12 formes au choix (carré, rond, étoile, cœur, écusson, flèche…), calques, recadrage, rognage, recoloration, dégradés.
- **Outils** : demi-teinte DTF (5 styles, 5 formes de points), vectorisation, agrandissement ×2 à ×4.
- **Scène** : couleur de fond, 15 lumières projetées (fenêtre, stores, feuillage…), lumière principale, cintre.
- **Exports** (menu Exporter, 4 choix) : **fichier 3D**, une seule page HTML de 2 à 3 Mo avec le produit personnalisé, à ouvrir dans un navigateur et à faire tourner soi-même (souris ou doigt), sans Internet ni application ; **vidéo 360°** MP4 du produit qui tourne ; **PDF photos** où l'on choisit les faces (devant, dos, côtés, 3/4), de 1 à 6 photos par page ; **maquette Illustrator** (SVG à l'échelle 1:1 : patron en repères, chaque flocage en vectoriel dans un groupe nommé, cotes, vues 3D). Le logo PANO sign'service signe l'appli, le PDF et la vidéo. Les projets `.flocage` s'exportent depuis « Mes projets ».

## Site web et codes d'utilisateur
Le site **https://flocagestudio.web.app** (Firebase Hosting, gratuit) s'ouvre avec un **code d'utilisateur** ; les applications Windows et Android s'ouvrent sans code. L'**administration** (lien sur l'écran du code, ou bouton clé, mot de passe administrateur) crée les codes : 7 jours, 15 jours, 1 mois, 3 mois, 6 mois, 12 mois ou illimité, les copie pour le client et les supprime. Installation de Firebase pas à pas : [docs/FIREBASE.md](docs/FIREBASE.md).

## Développement
```bash
npm install
npm run dev          # http://localhost:5173
npm run build        # application web dans dist/
npm run garments     # resimule les vêtements (public/garments)
npm run dist:win     # .exe Windows (electron-builder)
npm run cap:sync     # projet Android (Capacitor, Node 24)
```
Chaque push compile l'APK et les EXE (onglet **Actions**, artefacts `apk` et `exe`). Pour publier une release : **Releases → Draft a new release**, tag `v1.0.0` (créé à la publication), branche cible `claude/affectionate-keller-8pvia0`, puis **Publish release**. Le workflow `.github/workflows/release.yml` se déclenche alors, recompile et attache automatiquement `FlocageStudio-1.0.0.apk`, `FlocageStudio-Setup-1.0.0.exe` et `FlocageStudio-Portable-1.0.0.exe` à la release (environ 10 minutes).

### Signature Android
Par défaut l'APK est signé avec une clé stable non secrète (`android/app/flocage-debug.keystore`), ce qui permet d'installer chaque nouvelle version par-dessus la précédente. Pour publier sur le Play Store, ajoutez vos propres secrets de dépôt : `ANDROID_KEYSTORE_B64` (keystore en base64), `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`.

Polices : SIL Open Font License (via @fontsource).
