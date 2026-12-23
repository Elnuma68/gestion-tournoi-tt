# Gestion de tournois de tennis de table

Application locale (Node.js + Express + SQLite) pour gérer un tournoi de tennis de table en 2 tours liés par saison :
inscriptions, poules (avec règles club/famille/genre et gestion des tables de jeu), sorties de poules en deux
tableaux (Haut/Bas), classements séparés hommes/femmes, points cumulés et documents PDF.

Conçue pour fonctionner **entièrement depuis une clé USB**, sans installation sur le PC utilisé le jour du tournoi.

## Structure du dossier AGR

Le projet est scindé en 2 dossiers séparés à la racine d'`AGR/`, pour que l'utilisateur final n'ait jamais à
fouiller dans le code :

```
AGR/
  GestionTournoi.exe   Exécutable Windows autonome (double-clic pour lancer le tournoi)
  GestionTournoi.bat   Lanceur de secours (nécessite Node.js), si l'exe ne fonctionne pas
  GestionTournoi-Demo.bat  Mode démonstration : joueurs fictifs, pour répéter (données dans demo/)
  data/                Ce que VOUS consultez : documents déposés par les clubs, sauvegardes, exports
  tech/                Tout le code technique (source, dépendances) ET la base SQLite active (tech/base/)
                        — jamais à ouvrir : la base y est volontairement à l'écart de data/, pour ne
                        jamais risquer de la supprimer/déplacer par erreur en rangeant vos sauvegardes.
```

## Démarrage rapide (jour du tournoi)

1. Double-cliquez sur **`AGR\GestionTournoi.exe`** (à la racine du dossier `AGR`).
2. Le navigateur s'ouvre automatiquement sur [http://localhost:3001](http://localhost:3001).
3. Toutes les données sont enregistrées dans `AGR\tech\base\tournoi.sqlite`, créé automatiquement au premier
   lancement. Vos sauvegardes et les documents déposés par les clubs, eux, restent dans `AGR\data\`.

Si `GestionTournoi.exe` ne fonctionne pas sur un PC particulier (rare, cas de restrictions antivirus), utilisez
**`AGR\GestionTournoi.bat`** — celui-ci nécessite que Node.js soit installé sur le PC.

## Répéter avant le tournoi (mode démonstration)

Double-cliquez sur **`AGR\GestionTournoi-Demo.bat`** : l'application s'ouvre sur <http://localhost:3002> avec 10 clubs et
137 joueurs fictifs, dont 128 inscrits au 1er tour et prêts à être émargés. Un bandeau orange signale la démonstration sur chaque page.

- Tout est rangé dans `AGR\demo\` (base, sauvegardes, exports). La vraie base n'est ni lue ni modifiée, même si les deux
  applications sont ouvertes en même temps.
- « Recommencer à zéro », dans le bandeau, recrée la démonstration d'origine.
- Supprimer le dossier `AGR\demo\` enlève toute trace de la démonstration.
- En développement : `npm run demo` (données dans `tech/demo/`).

## Consulter la base de données dans VS Code

Aucune installation n'est nécessaire côté serveur : ouvrez simplement `tech/base/tournoi.sqlite` (la vraie base)
ou `tech/data/tournoi.sqlite` (base de développement) avec l'extension VS Code
**[SQLite Viewer](https://marketplace.visualstudio.com/items?itemName=qwtel.sqlite-viewer)** (ou `SQLTools` + driver SQLite).

## Développement

Toutes les commandes ci-dessous s'exécutent depuis `tech/` :

```bash
cd tech
npm install        # installe les dépendances (une seule fois)
npm run init-db    # crée/actualise le schéma + catégories par défaut (tech/data/tournoi.sqlite, base de dev)
npm start           # démarre le serveur sur http://localhost:3001
```

### Reconstruire l'exécutable portable

```bash
cd tech
npm run build:exe
```

Génère `AGR/GestionTournoi.exe` (un niveau au-dessus de `tech/`, exécutable Windows autonome, Node.js embarqué). Le
build utilise `@yao-pkg/pkg`.

Chaque exe reçoit un numéro unique, affiché en bas de toutes les pages : la version de `package.json`, puis la date et
l'heure de fabrication (ex. `v1.6.0-20261222.171500` = 22/12/2026 à 17 h 15). Rien à modifier à la main avant un build.

> Après un `npm install` qui change les dépendances, relancez `npm run build:exe`. Si le schéma de la base a changé
> (mise à jour majeure de l'application), la base existante dans `AGR/tech/base/` doit être recréée : elle n'est
> jamais migrée automatiquement, seulement créée si absente.

### Tests

`npm test` (depuis `tech/`). GitHub les lance aussi à chaque pull request et à chaque envoi sur `master`, et vérifie que
l'exe se fabrique et démarre sous Windows (`.github/workflows/tests.yml`).

## Structure du code (tech/)

```
tech/
  server.js                 Point d'entrée (port 3001, ouverture auto du navigateur)
  base/tournoi.sqlite       La VRAIE base active (production) — créée au 1er lancement, cf. src/db/cheminsBase.js
  data/schema.sql           Schéma SQLite source (appliqué automatiquement au démarrage)
  data/tournoi.sqlite       Base de DÉVELOPPEMENT (jetable) — jamais la vraie base (cf. base/ ci-dessus)
  src/db/categoriesParDefaut.js  Les 8 catégories fixes, semées automatiquement au démarrage
  src/db/requetes/           Toutes les requêtes SQL, une seule couche d'accès aux données
  src/services/               Logique métier pure
    categorieService.js         Catégorie(s) calculée(s) d'un joueur (classement et/ou âge)
    saisonService.js            Génère la structure standard d'une saison (2 tours x 8 catégories)
    tirageService.js            Composition des poules (règles D/A/B/C/E)
    classementPouleService.js   Classement de poule (absent = toujours dernier)
    redistributionService.js    Validation (3/4 joueurs) et détection des absents multiples
    tableService.js             Attribution des poules aux tables de jeu
    sortieService.js            Placement en tableaux Haut (1ers/2èmes) et Bas (3èmes/4èmes), génération et
                                 complétion automatique des tableaux finaux au fil des résultats de poule
    pointsService.js            Barème de points par tour + classement cumulé
    pdfService.js               Génération des documents PDF (pdfkit)
  src/routes/                 Routeurs Express (un par page/domaine)
  src/views/                  Templates EJS (HTML séparé du code serveur)
  src/public/                 CSS et JS côté client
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

1. **Paramétrage → Saisons** : génère automatiquement un tournoi à 2 tours liés × 8 catégories = 16
   tournois. L'inscription est propre à chaque tour : rien n'est reporté d'office au 2nd. Un joueur peut aussi s'inscrire directement au 2nd tour sans avoir fait le 1er.
2. **Joueurs** : inscription des joueurs éligibles (catégorie déjà filtrée) au tournoi actif. Au 2nd tour, **« Reprendre les
   inscrits du tour précédent »** propose la liste des inscrits du 1er, par club : seuls les joueurs cochés sont inscrits.
3. **Émargement** : confirmation des présences par cases à cocher (vue globale ou par catégorie), plus un tag
   **"potentiellement absent"** que l'on peut poser en amont (le joueur reste dans sa poule). Si 2 joueurs tagués se
   retrouvent dans la même poule, un avertissement le signale sur la page Poules.
4. **Poules** — **1er tour** : tirage au sort respectant les règles du club — meilleurs joueurs en position 1 de
   chaque poule puis suivants (règle D, technique du serpent), pas deux joueuses/joueurs du même club/famille dans
   une poule (règles A/B/C), et les joueurs liés (club/famille) répartis pour se rencontrer le plus tard possible
   s'ils gagnent leur poule (règle E). **2nd tour** : ce n'est plus un tirage au sort — le placement suit
   exclusivement la position de chaque joueur au classement général du 1er tour (même technique du serpent, sans
   aucune des règles A/B/C/D2/E) ; un joueur absent au 2nd tour est simplement retiré (les suivants remontent), et un
   joueur présent au 2nd tour mais pas au 1er est inséré par le juge-arbitre dans le serpent affiché en entier, avec
   l'aperçu des poules (places reprises à la régénération). Un éventuel regroupement club/famille/sexe qui en résulterait n'est jamais
   corrigé automatiquement, seulement signalé. Une **redistribution manuelle** (déplacer un joueur vers une autre
   poule) reste possible jusqu'au dernier moment, aux deux tours ; le lancement du tournoi est **bloqué** (indicateur
   rouge) tant qu'une poule n'a pas 3 ou 4 joueurs. Un joueur qui s'avère finalement absent après le tirage (présence
   retirée) reste dans sa poule mais est automatiquement classé dernier, sans avoir à régénérer le tirage.
5. **Tables** : attribution des poules (toutes catégories confondues du même tour) aux 16 tables physiques, partagées
   entre catégories — l'organisateur réattribue lui-même une table libérée à une autre catégorie.
6. **Tableaux** : dès la validation du tirage, deux tableaux à élimination directe sont créés — **Haut** (1ers et
   2èmes de chaque poule) et **Bas** (3èmes et 4èmes), vides au départ — puis se complètent automatiquement au fil
   des résultats de poule (aucune génération manuelle). Au 1er tour de chaque tableau, un 1er affronte toujours un
   2e d'une autre poule (jamais la sienne), de même pour 3e/4e.
7. **Résultats** : classement du tour (général + hommes + femmes séparés — une femme 3e devient 1ère en féminin) et
   classement cumulé sur les 2 tours dès que les deux existent.
8. **Documents PDF** : émargement, feuilles de matchs de poule (avec numéro de table), tableaux Haut/Bas, classement.

## Limites connues

- Le placement des 2èmes/4èmes de poule dans les tableaux (demi-tableau opposé à leur propre 1er/3ème de poule) est
  une extrapolation raisonnable de la règle E, pas une règle FFTT explicitement fournie pour ce cas précis.
- Les bornes d'âge par défaut des catégories jeunes sont indicatives : à vérifier/ajuster dans le paramétrage.
- Pas de gestion de finale départementale ni de qualification cumulée au-delà de l'affichage du classement cumulé —
  uniquement les 2 tours préliminaires pour le moment.
