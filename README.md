# Flocage Studio

Logiciel de conception de vêtements imprimés, formule **Ultra** : patron de couture à taille réelle, aperçu 3D réaliste du tissu, rendus studio photoréalistes, vidéos 360° et fichiers prêts pour l'atelier (DTF, sérigraphie, sublimation).

Téléchargements : voir l'onglet **Releases** (installateur Windows `.exe`, version portable `.exe`, application Android `.apk`).

## Fonctions
- **15 modèles simulés** (t-shirts homme / femme / oversize / col V, manches longues, maillots sport, sweats), à plat sur cintre ou portés. Chaque vêtement est cousu et drapé par un simulateur de tissu (`tools/sim`) à partir de vrais patrons : les coordonnées du patron servent d'UV, donc ce qui est placé sur le patron tombe exactement au bon endroit sur le vêtement.
- **Tissu réaliste** : 9 mailles procédurales (jersey, côte, piqué, gaufré, filet…), relief normal + cavité, brillance « sheen », épaisseur et ourlets repliés, ombres des plis précalculées, coutures et surpiqûres, impressions plus lisses que la maille.
- **Patron de couture** : règles mm / cm / pouces, aimantation, rotation, extérieur / intérieur, continuité sur les coutures.
- **Visuels** : images (PNG, JPG, WebP, SVG), textes (18 polices libres), formes, calques, recadrage, rognage, recoloration, dégradés.
- **Outils** : demi-teinte DTF (5 styles, 5 formes de points), vectorisation, agrandissement ×2 à ×4.
- **Scène** : couleur de fond, 15 lumières projetées (fenêtre, stores, feuillage…), lumière principale, cintre.
- **Exports** : rendu catalogue en lancer de rayons jusqu'en 3840 px, vidéo 360° MP4, fichiers d'impression ZIP (PNG 300 DPI à taille réelle + SVG vectoriel + fiche technique PDF), panneaux sublimation avec fond perdu, projets `.flocage`.

## Développement
```bash
npm install
npm run dev          # http://localhost:5173
npm run build        # application web dans dist/
npm run garments     # resimule les vêtements (public/garments)
npm run dist:win     # .exe Windows (electron-builder)
npm run cap:sync     # projet Android (Capacitor, Node 24)
```
Une release est construite automatiquement par GitHub Actions à chaque tag `v*` (`.github/workflows/release.yml`).

### Signature Android
Par défaut l'APK est signé avec une clé stable non secrète (`android/app/flocage-debug.keystore`), ce qui permet d'installer chaque nouvelle version par-dessus la précédente. Pour publier sur le Play Store, ajoutez vos propres secrets de dépôt : `ANDROID_KEYSTORE_B64` (keystore en base64), `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`.

Polices : SIL Open Font License (via @fontsource).
