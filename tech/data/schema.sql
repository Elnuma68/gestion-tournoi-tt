-- ============================================================================
-- Schema SQLite - Gestion de tournois de tennis de table
-- Toutes les creations sont idempotentes (IF NOT EXISTS) : ce script peut
-- etre relance sans danger a chaque demarrage de l'application.
--
-- Tournoi = 2 tours lies par saison, pas de finale departementale. 8
-- categories fixes et unisexes (4 adultes par classement, 4 jeunes par age).
-- ============================================================================

PRAGMA foreign_keys = ON;

-- Clubs des joueurs
CREATE TABLE IF NOT EXISTS clubs (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  nom       TEXT NOT NULL UNIQUE,
  referent  TEXT
);

-- Categories fixes du club (4 adultes + 4 jeunes), unisexes : hommes et
-- femmes evoluent dans la meme categorie/poules (seule la regle "pas deux
-- femmes dans la meme poule" les distingue). Calculees automatiquement pour
-- chaque joueur (categorieService), jamais choisies a la main.
--   type='classement' : categorie adulte, bornes exprimees en classement.
--   type='age'        : categorie jeune, bornes exprimees en age (annees).
-- Convention du club : plus petit classement = plus fort. borne_forte = seuil
-- le plus fort (petit nombre), borne_faible = seuil le plus faible (grand
-- nombre) ; NULL = illimite (NC pour un classement, pas de limite haute pour
-- un age).
CREATE TABLE IF NOT EXISTS categories (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  code          TEXT NOT NULL UNIQUE,
  nom           TEXT NOT NULL,
  ordre         INTEGER NOT NULL DEFAULT 0,
  type          TEXT NOT NULL CHECK (type IN ('classement', 'age')),
  borne_forte   INTEGER,
  borne_faible  INTEGER,
  seuil_joueurs INTEGER
);

-- Joueurs. Deux joueurs peuvent parfaitement partager le meme nom + prenom
-- (homonymes) : l'identifiant fiable et unique d'un joueur est son numero de
-- licence FFTT (numero_licence), jamais son nom. groupe_familial est un tag
-- manuel libre : deux joueurs partageant le meme numero sont consideres
-- comme membres d'une meme famille (le nom de famille seul n'est pas
-- fiable, ex. conjoints avec des noms differents).
-- annee_naissance sert au calcul automatique des categories jeunes ; un
-- jeune peut avoir a la fois une categorie d'age ET une categorie de
-- classement valides (double inscription possible sur un meme tour).
-- classement : echelle fermee a 17 valeurs (95=NC le plus faible, 15 le plus
-- fort, par pas de 5). 95 (NC) est la valeur par defaut d'un joueur non
-- encore classe.
CREATE TABLE IF NOT EXISTS joueurs (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  numero_licence   TEXT NOT NULL UNIQUE,
  nom              TEXT NOT NULL,
  prenom           TEXT NOT NULL,
  sexe             TEXT NOT NULL CHECK (sexe IN ('H', 'F')),
  classement       INTEGER NOT NULL DEFAULT 95
                   CHECK (classement IN (95, 90, 85, 80, 75, 70, 65, 60, 55, 50, 45, 40, 35, 30, 25, 20, 15)),
  club_id          INTEGER REFERENCES clubs(id) ON DELETE SET NULL,
  groupe_familial  INTEGER,
  annee_naissance  INTEGER
);

-- Une saison sportive (01/09/annee_debut au 31/08/annee_debut+1). Sert de
-- point d'ancrage pour generer automatiquement la structure standard de
-- competition (saisonService). Les dates et lieux varient par PHASE (le 1er
-- tour et le 2nd tour n'ont generalement pas lieu au meme endroit ni a la
-- meme date) : ils sont donc portes par la table `phases`, pas ici.
CREATE TABLE IF NOT EXISTS saisons (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  libelle       TEXT NOT NULL,
  annee_debut   INTEGER NOT NULL UNIQUE,
  date_debut    TEXT NOT NULL,
  date_fin      TEXT NOT NULL
);

-- Une competition regroupe les 2 tours d'une saison.
CREATE TABLE IF NOT EXISTS competitions (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  nom         TEXT NOT NULL,
  saison_id   INTEGER REFERENCES saisons(id) ON DELETE CASCADE
);

-- Suivi "j'ai bien saisi les joueurs de ce club" — coche manuellement par
-- l'organisateur, sans lien avec le depot d'un engagement (un club peut
-- envoyer sa liste par mail/telephone sans jamais deposer de fichier, cf.
-- engagements_clubs). Propre a chaque TOUR (phase), pas a la competition
-- entiere : un club marque "traite" au 1er tour redevient "a traiter" au 2nd
-- (nouveau lot d'engagements/joueurs a verifier a chaque tour, meme
-- granularite phase_id que engagements_clubs et, desormais, inscriptions
-- ci-dessous).
CREATE TABLE IF NOT EXISTS clubs_traitement (
  club_id   INTEGER NOT NULL REFERENCES clubs(id) ON DELETE CASCADE,
  phase_id  INTEGER NOT NULL REFERENCES phases(id) ON DELETE CASCADE,
  traite    INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (club_id, phase_id)
);

-- Une phase = un tour de la competition (1er tour, 2nd tour), avec sa propre
-- date et son propre lieu. phase_precedente_id relie le 2nd tour au 1er
-- (sert au report automatique des inscriptions et au cumul des points).
CREATE TABLE IF NOT EXISTS phases (
  id                    INTEGER PRIMARY KEY AUTOINCREMENT,
  competition_id        INTEGER NOT NULL REFERENCES competitions(id) ON DELETE CASCADE,
  nom                   TEXT NOT NULL,
  ordre                 INTEGER NOT NULL DEFAULT 0,
  phase_precedente_id   INTEGER REFERENCES phases(id) ON DELETE SET NULL,
  -- `date` = date des tournois adultes (convention du club : un samedi).
  -- `date_jeunes` = date des tournois jeunes du meme tour (le lendemain,
  -- dimanche) — memes lieu/tables, calculee automatiquement a la creation
  -- de la saison (cf. saisonService), jamais saisie manuellement.
  date                  TEXT,
  date_jeunes           TEXT,
  lieu                  TEXT,
  -- Nombre de tables de jeu physiquement disponibles pour ce tour (peut
  -- varier d'une salle a l'autre) — 16 par defaut (salle habituelle du
  -- club), cf. tableService.
  nombre_tables         INTEGER NOT NULL DEFAULT 16
);

-- Un tournoi = une phase x une categorie : c'est l'unite concrete qui possede
-- ses propres poules, ses tableaux (Haut/Bas) et ses parametres.
CREATE TABLE IF NOT EXISTS tournois (
  id                     INTEGER PRIMARY KEY AUTOINCREMENT,
  phase_id               INTEGER NOT NULL REFERENCES phases(id) ON DELETE CASCADE,
  categorie_id           INTEGER NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
  statut                 TEXT NOT NULL DEFAULT 'preparation',
  taille_poule_cible     INTEGER NOT NULL DEFAULT 4,
  format_match           TEXT NOT NULL DEFAULT '3 manches gagnantes sur 5',
  bareme_points_json     TEXT,
  masque_ecran_salle     INTEGER NOT NULL DEFAULT 0,
  -- Instantane du DERNIER tirage genere automatiquement (tableau de tableaux
  -- d'ids joueurs, un sous-tableau par poule, dans l'ordre de position) —
  -- permet a l'organisateur de revenir a cette proposition d'origine apres
  -- des ajustements manuels (glisser-deposer), sans devoir regenerer un
  -- tirage totalement different (le tirage est partiellement aleatoire, cf.
  -- tirageService). Efface/remplace a chaque nouvelle generation.
  tirage_initial_json    TEXT,
  UNIQUE (phase_id, categorie_id)
);

-- Inscription d'un joueur a une categorie d'un TOUR precis (phase_id) —
-- jamais reportee automatiquement sur l'autre tour de la meme competition :
-- l'organisateur inscrit explicitement au tour suivant quand il est pret
-- (demande explicite, suite a un cas reel ou des joueurs du 1er tour
-- apparaissaient a tort deja inscrits au 2nd). competition_id reste present
-- (denormalise depuis phase_id) pour les requetes qui agregent les deux
-- tours d'une meme competition (ex. classement cumule). Un jeune peut avoir
-- 2 inscriptions simultanees (categorie d'age + categorie de classement).
CREATE TABLE IF NOT EXISTS inscriptions (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  competition_id  INTEGER NOT NULL REFERENCES competitions(id) ON DELETE CASCADE,
  phase_id        INTEGER NOT NULL REFERENCES phases(id) ON DELETE CASCADE,
  categorie_id    INTEGER NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
  joueur_id       INTEGER NOT NULL REFERENCES joueurs(id) ON DELETE CASCADE,
  UNIQUE (phase_id, categorie_id, joueur_id)
);

-- Presence le jour J, par tournoi (phase+categorie). Trois signaux distincts :
--   potentiellement_absent = tag pose en amont (avant le jour J), incertain,
--     sans retirer le joueur de sa poule (on garde sa place au cas ou).
--   absent = confirmation DEFINITIVE qu'il ne viendra pas (par opposition a
--     "potentiellement" : on en est sur). Retire le joueur de sa poule si
--     elle n'est pas encore validee (routes/emargement.js) ; force present=0.
--   present = confirmation de presence le jour J (emargement). Si un joueur
--     s'avere non present sans avoir ete marque "absent" (poule deja
--     validee, ou tague seulement potentiellement_absent), il est traite
--     comme forfait (classementPouleService le place dernier de sa poule)
--     sans avoir besoin de regenerer le tirage.
CREATE TABLE IF NOT EXISTS presences (
  id                     INTEGER PRIMARY KEY AUTOINCREMENT,
  tournoi_id             INTEGER NOT NULL REFERENCES tournois(id) ON DELETE CASCADE,
  joueur_id              INTEGER NOT NULL REFERENCES joueurs(id) ON DELETE CASCADE,
  present                INTEGER NOT NULL DEFAULT 0,
  potentiellement_absent INTEGER NOT NULL DEFAULT 0,
  absent                 INTEGER NOT NULL DEFAULT 0,
  -- Forfait EN COURS DE TABLEAU FINAL (cf. routes/tableaux.js POST
  -- /:tournoiId/forfait) : distinct de `absent` (jamais venu) — un joueur
  -- forfait a bien joue une partie du tournoi. Pousse ce joueur derriere le
  -- dernier joueur classe du tournoi (cf. pointsService.classerParCriteres),
  -- quel que soit le tour ou il a abandonne.
  forfait                INTEGER NOT NULL DEFAULT 0,
  UNIQUE (tournoi_id, joueur_id)
);

-- Poules d'un tournoi. valide=0 tant que le tirage est un brouillon
-- (regenerable/editable librement), valide=1 une fois confirme par
-- l'organisateur (le lancement est bloque tant qu'une poule n'a pas 3 ou 4
-- joueurs, verifie par redistributionService).
CREATE TABLE IF NOT EXISTS poules (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  tournoi_id  INTEGER NOT NULL REFERENCES tournois(id) ON DELETE CASCADE,
  numero      INTEGER NOT NULL,
  valide      INTEGER NOT NULL DEFAULT 0,
  -- Horodatage (UTC) de la saisie du classement, NULL si annule (cf. page
  -- Pilotage, derniers resultats).
  classee_le  TEXT,
  UNIQUE (tournoi_id, numero)
);

CREATE TABLE IF NOT EXISTS poule_joueurs (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  poule_id   INTEGER NOT NULL REFERENCES poules(id) ON DELETE CASCADE,
  joueur_id  INTEGER NOT NULL REFERENCES joueurs(id) ON DELETE CASCADE,
  position   INTEGER NOT NULL,
  rang       INTEGER,
  UNIQUE (poule_id, joueur_id)
);

CREATE TABLE IF NOT EXISTS matchs_poule (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  poule_id    INTEGER NOT NULL REFERENCES poules(id) ON DELETE CASCADE,
  joueur1_id  INTEGER NOT NULL REFERENCES joueurs(id),
  joueur2_id  INTEGER NOT NULL REFERENCES joueurs(id),
  score1      INTEGER,
  score2      INTEGER,
  manches     TEXT
);

-- Attribution des poules aux tables de jeu, partagees entre toutes les
-- categories jouees le meme tour (l'organisateur gere lui-meme le decalage
-- horaire reel entre categories). Une table peut etre partagee par 2 poules
-- de 3 (jamais par une poule de 4, jamais par 3 poules ou plus — impose par
-- l'application, cf. tableService.verifierAffectationValide, pas par une
-- contrainte SQL). La borne haute (99) est juste un garde-fou contre une
-- saisie absurde : la vraie limite est phases.nombre_tables, configurable.
CREATE TABLE IF NOT EXISTS affectations_table (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  tournoi_id    INTEGER NOT NULL REFERENCES tournois(id) ON DELETE CASCADE,
  poule_id      INTEGER NOT NULL REFERENCES poules(id) ON DELETE CASCADE,
  numero_table  INTEGER NOT NULL CHECK (numero_table BETWEEN 1 AND 99),
  -- Horodatage de l'attribution (UTC) — sert uniquement au chrono par table
  -- du Plan de salle (cf. tableService/public/js/chronoPlanSalle.js), pour
  -- reperer les poules qui trainent en longueur.
  assigne_le    TEXT DEFAULT (datetime('now')),
  UNIQUE (poule_id, numero_table)
);

-- Tables de jeu rendues indisponibles (soleil trop present, filet hors
-- normes, ...) — momentanement ou jusqu'a la fin du tournoi : pas de
-- distinction en base, l'organisateur remet simplement la table en service
-- (suppression de la ligne) quand le probleme est resolu, ou ne le fait
-- jamais si l'indisponibilite dure jusqu'a la fin. Scope par tour (phase_id,
-- comme phases.nombre_tables) : la salle et sa disposition sont propres a
-- chaque tour. `depuis` alimente le chrono ("indisponible depuis Xmin", cf.
-- tableService) — une seule ligne active par table (UNIQUE), la remettre en
-- service puis l'indisponibiliser a nouveau redemarre le chrono a zero.
CREATE TABLE IF NOT EXISTS tables_indisponibles (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  phase_id      INTEGER NOT NULL REFERENCES phases(id) ON DELETE CASCADE,
  numero_table  INTEGER NOT NULL CHECK (numero_table BETWEEN 1 AND 99),
  motif         TEXT,
  depuis        TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (phase_id, numero_table)
);

-- Tableaux a elimination directe en sortie de poules : deux par tournoi,
-- Haut (1ers + 2emes de chaque poule) et Bas (3emes + 4emes).
CREATE TABLE IF NOT EXISTS tableaux (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  tournoi_id    INTEGER NOT NULL REFERENCES tournois(id) ON DELETE CASCADE,
  type_bracket  TEXT NOT NULL CHECK (type_bracket IN ('haut', 'bas')),
  taille        INTEGER NOT NULL,
  UNIQUE (tournoi_id, type_bracket)
);

CREATE TABLE IF NOT EXISTS positions_tableau (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  tableau_id        INTEGER NOT NULL REFERENCES tableaux(id) ON DELETE CASCADE,
  slot              INTEGER NOT NULL,
  joueur_id         INTEGER REFERENCES joueurs(id),
  origine_poule_id  INTEGER REFERENCES poules(id),
  origine_rang      INTEGER,
  -- Vrai tant que la poule d'origine (origine_poule_id/origine_rang) n'est
  -- pas encore entierement classee : distinct de joueur_id NULL tout court,
  -- qui reste ambigu entre "en attente du resultat de la poule" et "exempt
  -- reglementaire confirme" (poule classee mais ce rang absent, ou aucune
  -- poule ne feed jamais ce slot). recalculerTableau (matchsTableau.js) s'en
  -- sert pour ne JAMAIS declarer un adversaire vainqueur par exempt tant que
  -- l'autre cote est simplement en attente plutot que reellement vide — cf.
  -- sortieService.completerTableauxHautBas (tableaux finaux generes et
  -- completes automatiquement des la validation du tirage, au fur et a
  -- mesure des resultats de poule).
  en_attente        INTEGER NOT NULL DEFAULT 0,
  UNIQUE (tableau_id, slot)
);

CREATE TABLE IF NOT EXISTS matchs_tableau (
  id                  INTEGER PRIMARY KEY AUTOINCREMENT,
  tableau_id          INTEGER NOT NULL REFERENCES tableaux(id) ON DELETE CASCADE,
  tour                INTEGER NOT NULL,
  position_dans_tour  INTEGER NOT NULL,
  slot_a              INTEGER,
  slot_b              INTEGER,
  slot_cible          INTEGER,
  joueur1_id          INTEGER REFERENCES joueurs(id),
  joueur2_id          INTEGER REFERENCES joueurs(id),
  score1              INTEGER,
  score2              INTEGER,
  manches             TEXT,
  vainqueur_id        INTEGER REFERENCES joueurs(id),
  numero_table        INTEGER CHECK (numero_table IS NULL OR numero_table BETWEEN 1 AND 99),
  -- Horodatage de l'attribution de numero_table (UTC), remis a NULL des que
  -- la table est liberee — meme usage que affectations_table.assigne_le
  -- (chrono du Plan de salle).
  assigne_le          TEXT,
  -- Horodatage (UTC) de la saisie du resultat (cf. page Pilotage, derniers
  -- resultats).
  resultat_le         TEXT,
  -- Vrai des que la feuille de match individuelle de cette rencontre a ete
  -- imprimee au moins une fois (cf. routes/tableaux.js POST /imprimer) —
  -- jamais remis a zero automatiquement (juste un repere "deja imprimee",
  -- pas un etat courant a synchroniser avec une eventuelle reimpression).
  feuille_imprimee    INTEGER NOT NULL DEFAULT 0,
  -- Renseigne UNIQUEMENT si ce match precis a ete tranche par forfait (cf.
  -- routes/tableaux.js POST /:tournoiId/forfait) — indique qui a abandonne,
  -- pour l'afficher ("forfait") plutot qu'un simple 1-0 sans explication.
  forfait_joueur_id   INTEGER REFERENCES joueurs(id),
  -- Pertinent UNIQUEMENT pour un avant-tour (tour=0, cf.
  -- matchsTableauDb.creerMatchsAvantTour) : vrai tant qu'au moins un des 2
  -- candidats attend encore le resultat de sa propre poule — meme role que
  -- positions_tableau.en_attente pour les positions de depart normales,
  -- necessaire ici aussi pour ne jamais declarer un exempt automatique tant
  -- que l'autre candidat est simplement pas encore connu (plutot que
  -- confirme absent). Sans objet pour tour>=1 (toujours 0).
  attente             INTEGER NOT NULL DEFAULT 0,
  UNIQUE (tableau_id, tour, position_dans_tour)
);

-- Points obtenus par un joueur pour un tournoi (phase+categorie) donne.
-- present=0 => points=0 (absent), independamment du rang. Le classement
-- cumule (2 tours) est calcule a l'affichage (pointsService), pas stocke.
CREATE TABLE IF NOT EXISTS resultats_points (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  tournoi_id  INTEGER NOT NULL REFERENCES tournois(id) ON DELETE CASCADE,
  joueur_id   INTEGER NOT NULL REFERENCES joueurs(id) ON DELETE CASCADE,
  rang        INTEGER,
  points      INTEGER NOT NULL DEFAULT 0,
  present     INTEGER NOT NULL DEFAULT 1,
  UNIQUE (tournoi_id, joueur_id)
);

-- Document d'engagement (fiche d'inscription papier/PDF envoyee par le club)
-- depose et centralise, SANS analyse automatique de son contenu — un seul
-- document par club, par tour ET PAR GROUPE (un club avec des adultes ET des
-- jeunes depose 2 fichiers distincts pour le meme tour, redeposer pour le
-- meme (club, tour, groupe) remplace le precedent, pas d'historique). Le
-- fichier lui-meme est stocke sur disque a cote de l'executable (jamais
-- dans la base), cf. engagementsClubsService.
CREATE TABLE IF NOT EXISTS engagements_clubs (
  id                     INTEGER PRIMARY KEY AUTOINCREMENT,
  club_id                INTEGER NOT NULL REFERENCES clubs(id) ON DELETE CASCADE,
  phase_id               INTEGER NOT NULL REFERENCES phases(id) ON DELETE CASCADE,
  groupe                 TEXT NOT NULL,
  nom_fichier_original   TEXT NOT NULL,
  nom_fichier_stocke     TEXT NOT NULL,
  type_mime              TEXT,
  taille_octets          INTEGER,
  date_depot             TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (club_id, phase_id, groupe)
);

-- Protection par mot de passe des actions destructrices (annuler un tirage
-- valide, annuler un match de tableau, vider la base joueurs, ...) — jamais
-- des actions de progression normale (saisir un resultat, valider un
-- tirage/une poule, consulter les tableaux). Desactivee par defaut. Une
-- seule ligne (id=1) : pas de notion multi-utilisateurs, juste un frein
-- contre une saisie malveillante quand l'organisateur s'absente de la table
-- d'arbitrage — PAS un systeme de securite a proprement parler (mot de passe
-- hashe mais jamais salte/renforce). Desactiver la protection ne demande
-- JAMAIS le mot de passe (garde-fou explicite : l'organisateur ne doit
-- jamais rester bloque s'il l'a oublie), cf. protectionService.
CREATE TABLE IF NOT EXISTS protection (
  id                  INTEGER PRIMARY KEY CHECK (id = 1),
  active              INTEGER NOT NULL DEFAULT 0,
  mot_de_passe_hash   TEXT
);
INSERT OR IGNORE INTO protection (id, active, mot_de_passe_hash) VALUES (1, 0, NULL);

-- Reglages de l'ecran salle (affichage public TV/videoprojecteur) — une
-- seule ligne (id=1), meme convention que "protection" ci-dessus. Pour
-- l'instant, uniquement le delai de rafraichissement complet de la page
-- (cf. public/js/ecranSalle.js), configurable depuis Parametrage.
CREATE TABLE IF NOT EXISTS parametres_ecran_salle (
  id                               INTEGER PRIMARY KEY CHECK (id = 1),
  delai_rafraichissement_minutes   REAL NOT NULL DEFAULT 1.5
);
INSERT OR IGNORE INTO parametres_ecran_salle (id, delai_rafraichissement_minutes) VALUES (1, 1.5);

-- Reference (editable) du placement des qualifies de poule dans le tableau
-- final a elimination directe -- une ligne par nombre de poules pris en
-- charge. Remplace l'ancien objet fige PLACEMENT_QUALIFIES code en dur (cf.
-- src/services/placementQualifiesReference.js) : editable depuis
-- Parametrage sans reconstruire l'executable. slots_json/avant_tours_json
-- gardent exactement le meme format que l'ancien objet JS (indexe par SEED,
-- pas par position physique dans l'arbre -- cf. sortieService/tirageService
-- qui en dependent), toujours lu/ecrit en un seul bloc.
CREATE TABLE IF NOT EXISTS placements_qualifies (
  nombre_poules     INTEGER PRIMARY KEY,
  main_size         INTEGER NOT NULL,
  slots_json        TEXT NOT NULL,
  avant_tours_json  TEXT NOT NULL DEFAULT '[]'
);

-- Index utiles pour les recherches frequentes
CREATE INDEX IF NOT EXISTS idx_joueurs_club ON joueurs(club_id);
CREATE INDEX IF NOT EXISTS idx_inscriptions_categorie ON inscriptions(categorie_id, competition_id);
CREATE INDEX IF NOT EXISTS idx_tournois_phase ON tournois(phase_id);
CREATE INDEX IF NOT EXISTS idx_poules_tournoi ON poules(tournoi_id);
CREATE INDEX IF NOT EXISTS idx_engagements_phase ON engagements_clubs(phase_id);
CREATE INDEX IF NOT EXISTS idx_resultats_tournoi ON resultats_points(tournoi_id);
CREATE INDEX IF NOT EXISTS idx_affectations_table_tournoi ON affectations_table(tournoi_id);
