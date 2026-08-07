# Journal des évolutions

Ce fichier résume les évolutions apportées à l'application, dans un langage simple plutôt qu'un historique technique ligne à ligne. Les entrées les plus récentes sont en haut.

## Non publié (en cours)

## 1.3.0 — 2026-08-07

- **Plus aucun rechargement de page dans toute l'application** : chaque bouton, chaque formulaire (paramétrage, joueurs, clubs, émargement, poules, tableaux, tables) ne met désormais à jour que la portion d'écran concernée, comme c'était déjà le cas sur Tables/Tableaux/Résultats de poule depuis la version précédente. Navigation plus fluide, position de défilement conservée, aucune installation supplémentaire requise pour les postes utilisateurs.
- Mise en place d'un journal des évolutions (ce fichier) et d'une page d'aide fonctionnelle dans l'application (`/aide`).
- Dossier de restitution (`restitution/`, à côté de l'exécutable) + bouton pour exporter en un clic le classement de toutes les catégories d'un tour.

## 1.2.0 — 2026-08-02

- **Attribution automatique des tables** : un simple bouton "▶ Démarrer" (sur les pages Tables, Poules et Tableaux) attribue automatiquement la meilleure table libre — priorité aux tables centrales, puis à l'espacement entre matchs actifs, avec repli sur le partage d'une table entre deux poules de 3 si la salle est pleine. Fini les menus déroulants pour choisir un numéro de table.
- **Saisie des résultats de poule repensée** : le classement final se fait maintenant par simples boutons (🥇🥈🥉) au lieu d'un menu déroulant. Dès qu'une poule est entièrement classée, la ou les tables qu'elle occupait se libèrent toutes seules (comme c'était déjà le cas pour un match de tableau final).
- **Plus de rechargement de page** sur les écrans Tables, Poules (résultats) et Tableaux finaux : chaque action ne met à jour que la portion concernée de l'écran.
- **Correctif** : un match "avant-tour" du tableau final dont les deux joueurs prévus étaient absents dès le départ restait bloqué indéfiniment en "En attente" (rien à saisir). Il est maintenant automatiquement traité comme un exempt, et l'adversaire passe directement au tour suivant.
- Mise en place de la sauvegarde du code sur GitHub (dépôt privé) — les données réelles des joueurs et l'exécutable ne sont jamais envoyés, seul le code de l'application est sauvegardé.

## 1.1.0 — 2026-08-01

- **Gestion des tables de jeu améliorée** : attribution d'une table directement depuis les pages Poules et Tableaux (plus besoin de passer par le menu Tables pour chaque match), limitée aux matchs non terminés. La grille des 16 tables affiche désormais des badges distinguant Poule / Tableau Haut / Tableau Bas, avec une couleur particulière quand une table est partagée par deux poules de 3.
- **Formulaire joueur** : le champ Club est maintenant une vraie liste déroulante (au lieu d'un champ texte avec suggestions).
- **Liste d'émargement (PDF)** : triée par club puis par nom de famille, avec une case à cocher par joueur pour un pointage rapide le jour J. Chaque club est présenté dans son propre petit tableau encadré, bien séparé des autres.

## 1.0.0

Version initiale : gestion des saisons/compétitions/catégories, inscription et import des joueurs, émargement, tirage et validation des poules, sortie de poules et tableaux finaux à élimination directe, classements, documents PDF (feuilles de match, tableaux, classements, émargement), sauvegarde/restauration de la base de données, gestion des clubs et de leurs documents d'engagement.
