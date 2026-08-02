# Gestion de tournois de tennis de table

Application locale (Node.js + Express + SQLite) pour gérer un tournoi de tennis de table en 2 tours liés par saison :
inscriptions, poules (avec règles club/famille/genre et gestion des tables de jeu), sorties de poules en deux
tableaux (Haut/Bas), classements séparés hommes/femmes, points cumulés et documents PDF.

Conçue pour fonctionner **entièrement depuis une clé USB**, sans installation sur le PC utilisé le jour du tournoi.

## Démarrage rapide (jour du tournoi)

1. Double-cliquez sur **`dist\GestionTournoi.exe`**.
2. Le navigateur s'ouvre automatiquement sur [http://localhost:3001](http://localhost:3001).
3. Toutes les données sont enregistrées dans le dossier `dist\data\tournoi.sqlite`, créé automatiquement à côté de l'exécutable.

Si `GestionTournoi.exe` ne fonctionne pas sur un PC particulier (rare, cas de restrictions antivirus), utilisez le fichier **`Lancer (secours - necessite Node.js).bat`** à la racine du projet — celui-ci nécessite que Node.js soit installé sur le PC.

## Consulter la base de données dans VS Code

Aucune installation n'est nécessaire côté serveur : ouvrez simplement `data/tournoi.sqlite` (ou `dist/data/tournoi.sqlite`) avec l'extension VS Code **[SQLite Viewer](https://marketplace.visualstudio.com/items?itemName=qwtel.sqlite-viewer)** (ou `SQLTools` + driver SQLite).

## Développement

```bash
npm install        # installe les dépendances (une seule fois)
npm run init-db    # crée/actualise le schéma + catégories par défaut
npm start           # démarre le serveur sur http://localhost:3001
```

### Reconstruire l'exécutable portable

```bash
npm run build:exe
```

Génère `dist/GestionTournoi.exe` (exécutable Windows autonome, Node.js embarqué). Le build utilise `@yao-pkg/pkg`.

> Après un `npm install` qui change les dépendances, relancez `npm run build:exe`. Si le schéma de la base a changé
> (mise à jour majeure de l'application), la base existante dans `dist/data/` doit être recréée : elle n'est jamais
> migrée automatiquement, seulement créée si absente.

## Structure du projet

```
server.js                 Point d'entrée (port 3001, ouverture auto du navigateur)
data/schema.sql           Schéma SQLite (appliqué automatiquement au démarrage)
src/db/categoriesParDefaut.js  Les 8 catégories fixes, semées automatiquement au démarrage
src/db/requetes/           Toutes les requêtes SQL, une seule couche d'accès aux données
src/services/               Logique métier pure
  categorieService.js         Catégorie(s) calculée(s) d'un joueur (classement et/ou âge)
  saisonService.js            Génère la structure standard d'une saison (2 tours x 8 catégories)
  tirageService.js            Composition des poules (règles D/A/B/C/E)
  classementPouleService.js   Classement de poule (absent = toujours dernier)
  redistributionService.js    Validation (3/4 joueurs) et détection des absents multiples
  tableService.js             Attribution des poules aux 16 tables de jeu
  sortieService.js            Placement en tableaux Haut (1ers/2èmes) et Bas (3èmes/4èmes)
  pointsService.js            Barème de points par tour + classement cumulé
  pdfService.js               Génération des documents PDF (pdfkit)
src/routes/                 Routeurs Express (un par page/domaine)
src/views/                  Templates EJS (HTML séparé du code serveur)
src/public/                 CSS et JS côté client
dist/                       Exécutable généré (GestionTournoi.exe)
```

## Fonctionnement général

### Le tournoi actif

En haut de chaque page se trouve le **tournoi actif** : on le choisit une seule fois et toutes les pages (Joueurs,
Émargement, Poules, Tables, Tableaux, Résultats, Documents) s'appliquent ensuite automatiquement à ce tournoi.

### Catégories

8 catégories fixes et **unisexes** (hommes et femmes dans la même catégorie/poules) :
- 4 catégories adultes par classement : `95-90-85`, `80-75-70`, `65-60`, `55-50`. **Convention du club : plus le
  classement est petit, plus le joueur est fort.**
- 4 catégories jeunes par âge : Poussin(e)s, Benjamin(e)s, Minimes, Cadet(te)s (bornes ajustables dans `/parametrage`).

La catégorie est toujours **calculée automatiquement**, jamais choisie à la main. Un jeune peut avoir deux catégories
valides en même temps (son âge ET son classement adulte) et s'inscrire aux deux tournois du même tour.

### Déroulé d'une saison

1. **Paramétrage → Saisons** : génère automatiquement un tournoi à 2 tours liés (le 2nd tour reporte d'office les
   inscrits du 1er, puisque l'inscription est au niveau compétition+catégorie, pas par tour) × 8 catégories = 16
   tournois. Un joueur peut aussi s'inscrire directement au 2nd tour sans avoir fait le 1er.
2. **Joueurs** : inscription des joueurs éligibles (catégorie déjà filtrée) au tournoi actif.
3. **Émargement** : confirmation des présences par cases à cocher (vue globale ou par catégorie), plus un tag
   **"potentiellement absent"** que l'on peut poser en amont (le joueur reste dans sa poule). Si 2 joueurs tagués se
   retrouvent dans la même poule, un avertissement le signale sur la page Poules.
4. **Poules** : tirage au sort respectant les règles du club — meilleurs joueurs en position 1 de chaque poule puis
   suivants (règle D), pas deux joueuses/joueurs du même club/famille dans une poule (règles A/B/C), et les joueurs
   liés (club/famille) répartis pour se rencontrer le plus tard possible s'ils gagnent leur poule (règle E). Une
   **redistribution manuelle** (déplacer un joueur vers une autre poule) reste possible jusqu'au dernier moment ; le
   lancement du tournoi est **bloqué** (indicateur rouge) tant qu'une poule n'a pas 3 ou 4 joueurs. Un joueur qui
   s'avère finalement absent après le tirage (présence retirée) reste dans sa poule mais est automatiquement classé
   dernier, sans avoir à régénérer le tirage.
5. **Tables** : attribution des poules (toutes catégories confondues du même tour) aux 16 tables physiques, partagées
   entre catégories — l'organisateur réattribue lui-même une table libérée à une autre catégorie.
6. **Tableaux** : une fois les poules terminées, génère deux tableaux à élimination directe — **Haut** (1ers et 2èmes
   de chaque poule) et **Bas** (3èmes et 4èmes). Au 1er tour de chaque tableau, un 1er affronte toujours un 2e d'une
   autre poule (jamais la sienne), de même pour 3e/4e.
7. **Résultats** : classement du tour (général + hommes + femmes séparés — une femme 3e devient 1ère en féminin) et
   classement cumulé sur les 2 tours dès que les deux existent.
8. **Documents PDF** : émargement, feuilles de matchs de poule (avec numéro de table), tableaux Haut/Bas, classement.

## Limites connues

- Le placement des 2èmes/4èmes de poule dans les tableaux (demi-tableau opposé à leur propre 1er/3ème de poule) est
  une extrapolation raisonnable de la règle E, pas une règle FFTT explicitement fournie pour ce cas précis.
- Les bornes d'âge par défaut des catégories jeunes sont indicatives : à vérifier/ajuster dans le paramétrage.
- Pas de gestion de finale départementale ni de qualification cumulée au-delà de l'affichage du classement cumulé —
  uniquement les 2 tours préliminaires pour le moment.
