# Journal des évolutions

Ce fichier résume les évolutions apportées à l'application, dans un langage simple plutôt qu'un historique technique ligne à ligne. Les entrées les plus récentes sont en haut.

## Non publié (en cours)

- **Écran salle** : la première diapositive ("Affichage des matchs en cours") montre l'occupant réel de chaque table en direct (poule ou match de tableau, avec joueur/classement/club) — commun à toutes les catégories, utile quand deux catégories jouent en même temps sur des tables voisines ; réservée aux tables, les poules/matchs en attente d'une table apparaissent avec les autres matchs sur les diapositives suivantes (poules ou tableau). Le tableau final Haut/Bas affiche désormais le tour en cours au complet, y compris les matchs déjà terminés pendant que d'autres du même tour continuent (auparavant invisibles) — sans score affiché (la couleur du vainqueur suffit) et sans les matchs gagnés par défaut faute d'adversaire. La pastille "En cours" clignote. Un encart "Matchs à suivre" met en avant, étiquetés par leur tour (ex. "1/16", "Huitièmes de finale"), les matchs déjà joignables mais pas encore en cours — ceux du tour actuel sans table, et ceux du tour suivant dont les deux adversaires sont déjà connus. Les tours sont désormais nommés en toutes lettres jusqu'aux huitièmes de finale ("Huitièmes de finale" au lieu de "1/8"), en plus des noms déjà existants (quarts, demies, finale) — polices des noms/classements/clubs agrandies dans l'arborescence, classement et club au même niveau que le nom (plus de sous-texte réduit). Correctif : la colonne des huitièmes de finale (jusqu'à 8 matchs, la plus chargée) pouvait déborder de l'écran avec la police agrandie — sa taille s'adapte désormais au nombre de matchs de la colonne. Une fois la finale jouée, un **podium** (1er/2e/3e ex-aequo) s'affiche jusqu'à ce que la catégorie soit marquée terminée (bouton "Terminer la catégorie" sur la page Tableaux). Correctif d'un bug d'affichage qui laissait la moitié de l'écran vide sur les diapos peu chargées.
- **Poules** : une fois le tableau final généré pour une catégorie, corriger le classement d'une poule (revalider un nouvel ordre) demande désormais une confirmation — mot de passe si la protection est activée, sinon une simple confirmation — puis régénère automatiquement les tableaux Haut et Bas à partir du nouveau classement. Correctif : le bouton "Sortie de poules →" apparaissait en double (voire triple) en bas de page pour les catégories déjà validées.

## 1.5.0 — 2026-08-26

- **Émargement** : liste PDF repensée (police réduite, espaces resserrés, rappel du club en cas de saut de page) et impression par catégorie (un bouton dédié par catégorie, plus de bouton global ambigu). L'aperçu "Poules proposées" montre désormais le scénario réellement atteignable compte tenu des tables disponibles, et l'alerte de capacité maximale tient enfin compte du partage d'une table entre deux poules de 3.
- **Documents** : nouveau document "Récapitulatif des présences" — une liste par club des présents/absents pour le 1er et le 2nd tour, jeunes et adultes confondus, sur une à deux feuilles.
- **Tirage des poules** : plusieurs correctifs de fond sur l'équité et le respect des priorités du club — équilibre aussi les joueurs de même classement entre les poules ; corrige l'isolement femmes/club/famille dans le tableau final (priorité femmes puis club puis famille, plus de regroupement accidentel des meilleurs joueurs dans une seule poule) ; la position 1 d'une poule (son meilleur classement) est désormais une priorité absolue, jamais déplacée pour résoudre un autre problème ; le premier tirage proposé est maintenant le meilleur possible (plusieurs essais internes avant affichage, régénérer ne donne plus un moins bon résultat) ; un avertissement non bloquant apparaît si une redistribution manuelle (glisser-déposer) casse l'isolement d'un groupe.
- **Paramétrage** : nouveau bouton "Réinitialiser cette catégorie" sur la page d'un tournoi — supprime ses poules/tableau/résultats en conservant les joueurs et l'émargement, pour retester un tirage sans devoir vider toute la base.
- **Correctif** : un joueur trop jeune même pour la catégorie Poussins passait quand même le filtre d'éligibilité et apparaissait dans le tournoi Adulte.

## 1.4.0 — 2026-08-26

- **Écran salle** : nouvel affichage public (vidéoprojecteur/TV) montrant les catégories en cours du tournoi actif — poules paginées ou arborescence du tableau final selon ce qui est le plus lisible, défilement et actualisation automatiques, bascule manuelle d'affichage par catégorie. Résistant aux micro-coupures réseau (ne reste plus bloqué sur une page d'erreur si le réseau a un blanc au moment de l'actualisation).
- **Sauvegardes automatiques** toutes les 30 minutes (badge "Auto", 10 plus récentes conservées), en plus des sauvegardes manuelles.
- **Tableau de bord** repensé : accès rapide agrandi avec meilleures descriptions, widget "Aujourd'hui" (taux de présence, tables libres), indicateur du nombre de clubs encore "à traiter".
- **Clubs** : la page "Engagements" est fusionnée directement dans la page Clubs (plus de page séparée), avec un référent par club, une case "Traité" par compétition, et jusqu'à 4 documents d'engagement par club (adultes/jeunes × 1er/2nd tour) — dossiers nommés d'après le nom réel du club plutôt qu'un identifiant technique, correctif d'un bug d'encodage des noms de fichiers accentués.
- **Émargement** : filtre par statut de présence (présent/incertain/absent) avec compteurs à côté du filtre club ; les 3 statuts sont désormais vraiment exclusifs (confirmer "Présent" efface un tag "potentiellement absent" ou "absent" laissé par erreur, au lieu de laisser les deux affichés en même temps).
- **Tables de jeu** : deux vues au choix (Liste / Plan de salle réaliste avec passage central et numérotation par colonne), correctif de taille des tables 9 à 12 sur le plan, correctif de l'algorithme d'attribution automatique (respectait mal la disposition physique réelle de la salle).
- **Tirage des poules** : les femmes sont désormais isolées dans le tableau final au même titre que les clubs/familles (ne se rencontrent qu'au tour le plus tardif possible si elles terminent 1ères de leur poule) ; toutes les règles du tirage sont listées clairement dans la page d'aide.
- **Tableaux finaux** : les tours sont nommés par fraction (1/64, 1/32… puis Quarts de finale, Demi-finales, Finale) au lieu de "Tour 1, Tour 2…", y compris les avant-tours préliminaires. Nouveau bouton **"🖨️ Imprimer des fiches de match"** par catégorie : sélection des matchs prêts à jouer, impression par lot de 4 uniquement (raison écologique/économique), 4 fiches par feuille A4 à découper. Les boutons PDF et impression sont remontés en haut de chaque tableau Haut/Bas.
- **Correctif** : "Vider la base des joueurs" échouait dès qu'un résultat avait été saisi (poule ou tableau) — fonctionne maintenant même en fin de tournoi, comme "Vider toute la base".
- **Paramétrage** : les sections Saisons, Compétitions, Catégories et Sauvegardes sont désormais des blocs repliables directement sur la page (plus besoin de naviguer vers des sous-pages séparées).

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
