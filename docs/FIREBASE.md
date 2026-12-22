# Mise en ligne sur Firebase et codes d'utilisateur

Le site **https://flocagestudio.web.app** (gratuit, formule Spark de Firebase) s'ouvre avec un **code d'utilisateur**. Les applications Windows et Android s'ouvrent sans code. L'**administration** (mot de passe administrateur, sur le site et dans les applications) crée les codes : 7 jours, 15 jours, 1 mois, 3 mois, 6 mois, 12 mois ou illimité.

Les codes sont enregistrés dans Firebase (base Cloud Firestore). Le mot de passe administrateur est enregistré uniquement dans Firebase Authentication, jamais dans le code du dépôt (le dépôt est public).

## Installation (une seule fois, environ 10 minutes)

### 1. Créer le projet Firebase
1. Ouvrir https://console.firebase.google.com avec votre compte Google, puis **Créer un projet**.
2. Nom du projet : `flocagestudio`. Sous le nom, Firebase affiche l'**identifiant du projet** : il doit être `flocagestudio` pour avoir l'adresse `flocagestudio.web.app`. S'il est différent (nom déjà pris), notez-le (voir l'étape 5).
3. Google Analytics : désactivé. **Créer le projet**. Le projet est en formule Spark (gratuite) : aucune carte bancaire n'est demandée.

### 2. Ajouter l'application Web
1. Dans la vue d'ensemble du projet, cliquer sur l'icône **</>** (Web).
2. Surnom : `Flocage Studio`. Cocher **Configurer aussi Firebase Hosting pour cette application**.
3. **Enregistrer l'application**, puis **Suivant** jusqu'à la fin (les commandes affichées ne sont pas nécessaires).

### 3. Créer la base des codes
1. Menu **Créer** (Build) > **Firestore Database** > **Créer une base de données**.
2. Emplacement : `eur3 (europe-west)`. Mode : **production**. **Créer**.

### 4. Créer le compte administrateur
1. Menu **Créer** > **Authentication** > **Commencer**.
2. Onglet **Méthode de connexion** > **E-mail/Mot de passe** > **Activer** > **Enregistrer**.
3. Onglet **Utilisateurs** > **Ajouter un utilisateur** :
   - e-mail : `admin@flocagestudio.web.app`
   - mot de passe : celui que vous choisissez (long, utilisé nulle part ailleurs). Ne l'écrivez dans aucun fichier du dépôt : il est public.
4. **Ajouter un utilisateur**.

Dans Flocage Studio, seul le mot de passe est demandé.

### 5. Autoriser GitHub à publier le site
1. Dans Firebase : roue dentée > **Paramètres du projet** > **Comptes de service** > **Générer une nouvelle clé privée** > **Générer la clé**. Un fichier `.json` est téléchargé.
2. Dans GitHub, sur le dépôt **Flocage** : **Settings** > **Secrets and variables** > **Actions** > **New repository secret**.
   - Name : `FIREBASE_SERVICE_ACCOUNT`
   - Secret : tout le contenu du fichier `.json` (ouvrir le fichier, tout sélectionner, copier, coller).
   - **Add secret**. Supprimez ensuite le fichier `.json` de votre appareil.
3. Seulement si l'identifiant du projet n'est pas `flocagestudio` : onglet **Variables** > **New repository variable**, Name `FIREBASE_PROJECT_ID`, Value l'identifiant du projet.

### 6. Mettre le site en ligne
1. GitHub > onglet **Actions** > à gauche **Site web (Firebase Hosting)** > ouvrir l'exécution la plus récente > **Re-run all jobs** (en haut à droite) > **Re-run jobs**.
2. Environ 3 minutes plus tard, le site est en ligne : **https://flocagestudio.web.app** (l'adresse s'affiche aussi à la fin de l'exécution).

Ensuite, chaque modification envoyée sur la branche met le site à jour automatiquement.

### 7. Applications Windows et Android
Les applications s'ouvrent sans code. Pour avoir l'administration dans les applications (bouton clé), publiez une nouvelle release après l'étape 6 (par exemple `v1.1.0`, voir le README).

## Utilisation

- **Ouvrir l'administration** : sur l'écran du code du site, lien **Administration** ; sur le site ouvert, bouton **clé** en haut > **Administration** ; dans les applications Windows et Android, bouton **clé** en haut. Saisir le mot de passe administrateur.
- **Créer un code** : nom du client (facultatif), validité, **Créer le code**, puis **Copier le code** ou **Copier le message** (code, date de fin et adresse du site, prêt à envoyer au client).
- La validité commence à la création du code. La liste affiche la date de fin, les jours restants et les codes expirés.
- **Supprimer un code** (corbeille) : le client est bloqué à la vérification suivante (au lancement, puis toutes les 20 minutes).
- Le client saisit son code une fois par appareil. Sans internet, un code déjà validé fonctionne jusqu'à sa date de fin.
- **Bouton clé > Changer de code** (site) : retire le code de l'appareil.
- **Changer le mot de passe administrateur** : Firebase > Authentication > Utilisateurs, supprimer `admin@flocagestudio.web.app` puis le recréer avec le nouveau mot de passe.

## En cas de problème

- **La publication échoue avec « 403 » ou « The caller does not have permission »** : console Google Cloud (https://console.cloud.google.com/iam-admin/iam, projet flocagestudio), ligne `firebase-adminsdk-…@flocagestudio.iam.gserviceaccount.com` > crayon > **Ajouter un autre rôle** > **Administrateur Firebase** > Enregistrer, puis relancer l'étape 6.
- **« Le serveur des codes n'est pas encore configuré »** : la base Firestore (étape 3) n'existe pas ou la publication (étape 6) n'est pas terminée.
- **« La connexion E-mail/Mot de passe n'est pas activée »** : étape 4.
- **« Mot de passe incorrect »** : vérifier l'e-mail exact du compte administrateur dans Authentication (étape 4).

## Limites de la formule gratuite (Spark)
- Hébergement : 10 Go stockés et 360 Mo transférés par jour. Un premier chargement de l'application pèse environ 3 à 5 Mo ; les visites suivantes utilisent le cache du navigateur.
- Firestore : 50 000 lectures par jour (une vérification de code = 1 lecture).

## Sécurité
- Les codes ne peuvent pas être listés : il faut connaître un code exact (12 caractères parmi 32 signes) pour le lire. Seul le compte administrateur peut lister, créer ou supprimer des codes (`firestore.rules`).
- Le contrôle du code se fait dans l'application : il empêche l'accès normal, mais une personne qui modifie le programme lui-même pourrait le contourner.
