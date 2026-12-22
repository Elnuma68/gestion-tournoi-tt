// ============================================================================
// Connexion a la base SQLite et application du schema au demarrage.
//
// Particularite "cle USB" : une fois packagee avec pkg, l'application tourne
// depuis un systeme de fichiers virtuel en lecture seule (snapshot). Le
// fichier .sqlite (qui doit rester ecrivable) est donc toujours place a cote
// de l'executable (ou du projet en mode developpement), jamais dans le
// snapshot pkg.
// ============================================================================

const path = require('path');
const fs = require('fs');
const Database = require('better-sqlite3');
const { dossierDonnees, cheminBase } = require('./cheminsBase');
const { creerInstantaneDemarrage } = require('./instantane');

if (!fs.existsSync(dossierDonnees)) {
  fs.mkdirSync(dossierDonnees, { recursive: true });
}
// Dossier contenant cheminBase : distinct de dossierDonnees en mode
// production (cf. cheminsBase.js — la base active vit sous tech/, pas dans
// data/), identique en developpement. new Database(...) ne cree jamais son
// dossier parent tout seul, contrairement a mkdirSync.
const dossierBaseSqlite = path.dirname(cheminBase);
if (!fs.existsSync(dossierBaseSqlite)) {
  fs.mkdirSync(dossierBaseSqlite, { recursive: true });
}

const cheminSchema = path.join(__dirname, '..', '..', 'data', 'schema.sql');

const baseExistante = fs.existsSync(cheminBase) && fs.statSync(cheminBase).size > 0;
const db = new Database(cheminBase);
// Mode DELETE (par defaut SQLite) plutot que WAL : WAL garde les ecritures
// recentes dans un fichier -wal SEPARE du .sqlite principal, reconcilie plus
// tard ("checkpoint"). Le dossier data/ vit potentiellement dans un dossier
// synchronise par un service cloud (OneDrive, ...), qui synchronise chaque
// fichier independamment sans savoir qu'ils forment un seul etat coherent —
// si les deux fichiers se desynchronisent (sync partielle, conflit, ...), la
// base peut "revenir en arriere" au dernier checkpoint, avec perte silencieuse
// des ecritures plus recentes restees seulement dans le .wal. En mode DELETE,
// chaque transaction validee est ecrite directement dans le fichier principal
// (avec un .journal temporaire supprime des la validation) : un seul fichier
// fait foi a tout instant, rien a desynchroniser. Le gain de concurrence de
// WAL (lecteurs non bloquants pendant une ecriture) est inutile ici (un seul
// utilisateur, un seul processus) — sa fragilite ne se justifie pas.
db.pragma('journal_mode = DELETE');
db.pragma('foreign_keys = ON');

// Avant le schema et toutes les migrations ci-dessous.
if (baseExistante) creerInstantaneDemarrage(db);

// Applique le schema (idempotent : CREATE TABLE IF NOT EXISTS) a chaque demarrage
const schema = fs.readFileSync(cheminSchema, 'utf8');
db.exec(schema);

// CREATE TABLE IF NOT EXISTS ne modifie jamais une table deja existante : les
// colonnes ajoutees au schema apres la premiere installation doivent etre
// migrees explicitement, ici de facon idempotente (verifie si la colonne
// existe deja avant de l'ajouter).
const colonnesPresences = db.prepare('PRAGMA table_info(presences)').all().map((c) => c.name);
if (!colonnesPresences.includes('absent')) {
  db.exec('ALTER TABLE presences ADD COLUMN absent INTEGER NOT NULL DEFAULT 0');
}

// Nombre de tables disponibles, configurable par tour (cf. tableService) —
// 16 par defaut pour les phases existantes (salle habituelle du club).
const colonnesPhases = db.prepare('PRAGMA table_info(phases)').all().map((c) => c.name);
if (!colonnesPhases.includes('nombre_tables')) {
  db.exec('ALTER TABLE phases ADD COLUMN nombre_tables INTEGER NOT NULL DEFAULT 16');
}

// Classement final de poule saisi directement (1er/2e/3e/4e), plus de calcul
// a partir des scores de chaque match individuel (cf. classementPouleService).
const colonnesPouleJoueurs = db.prepare('PRAGMA table_info(poule_joueurs)').all().map((c) => c.name);
if (!colonnesPouleJoueurs.includes('rang')) {
  db.exec('ALTER TABLE poule_joueurs ADD COLUMN rang INTEGER');
}

// Repare d'eventuels "trous" dans la numerotation des poules (ex. 1, 2, 3, 5
// au lieu de 1, 2, 3, 4), qui pouvaient survenir avant l'ajout du
// renumerotage automatique dans poulesDb (deplacement/retrait d'un joueur
// d'une poule) — la feuille de match PDF suppose des positions 1..N sans
// trou. Renumerote systematiquement (idempotent : sans effet si deja propre).
{
  const idsPoules = db.prepare('SELECT DISTINCT poule_id FROM poule_joueurs').all();
  const majPosition = db.prepare('UPDATE poule_joueurs SET position = ? WHERE id = ?');
  idsPoules.forEach(({ poule_id: pouleId }) => {
    const lignes = db.prepare('SELECT id FROM poule_joueurs WHERE poule_id = ? ORDER BY position').all(pouleId);
    lignes.forEach((ligne, index) => majPosition.run(index + 1, ligne.id));
  });
}

// Seme les 17 categories fixes du club si elles sont absentes (INSERT OR
// IGNORE, idempotent). Indispensable : sans elles, la generation automatique
// d'une saison ne peut creer aucun tournoi. Fait au demarrage de
// l'application elle-meme (pas seulement via `npm run init-db`), pour que
// l'executable portable fonctionne des le premier lancement sur un PC neuf.
const { semerCategoriesParDefaut } = require('./categoriesParDefaut');
semerCategoriesParDefaut(db);

// Inscriptions passe de "par competition" (valable pour tous les tours d'un
// coup) a "par tour" (phase_id) : un joueur inscrit au 1er tour ne doit plus
// apparaitre automatiquement inscrit au 2nd — demande explicite de
// l'organisateur suite a un cas reel constate en cours de saison (joueurs du
// 1er tour vus comme deja inscrits au 2nd avant meme d'avoir ete
// reinscrits). SQLite ne sait pas modifier une contrainte UNIQUE existante :
// il faut recreer la table (meme pattern que clubs_traitement plus bas).
// Les inscriptions existantes sont reportees sur le PREMIER tour (ordre le
// plus bas) de leur competition — demande explicite, faite alors que la
// saison est pile entre deux tours (aucune inscription du 2nd tour n'existe
// donc encore a cette etape).
const colonnesInscriptions = db.prepare('PRAGMA table_info(inscriptions)').all().map((c) => c.name);
if (!colonnesInscriptions.includes('phase_id')) {
  db.pragma('foreign_keys = OFF');
  db.exec(`
    BEGIN TRANSACTION;
    ALTER TABLE inscriptions RENAME TO inscriptions_ancienne;
    CREATE TABLE inscriptions (
      id              INTEGER PRIMARY KEY AUTOINCREMENT,
      competition_id  INTEGER NOT NULL REFERENCES competitions(id) ON DELETE CASCADE,
      phase_id        INTEGER NOT NULL REFERENCES phases(id) ON DELETE CASCADE,
      categorie_id    INTEGER NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
      joueur_id       INTEGER NOT NULL REFERENCES joueurs(id) ON DELETE CASCADE,
      UNIQUE (phase_id, categorie_id, joueur_id)
    );
    INSERT OR IGNORE INTO inscriptions (id, competition_id, phase_id, categorie_id, joueur_id)
      SELECT a.id, a.competition_id,
        (SELECT p.id FROM phases p WHERE p.competition_id = a.competition_id ORDER BY p.ordre ASC LIMIT 1),
        a.categorie_id, a.joueur_id
      FROM inscriptions_ancienne a
      WHERE EXISTS (SELECT 1 FROM phases p WHERE p.competition_id = a.competition_id);
    DROP TABLE inscriptions_ancienne;
    CREATE INDEX IF NOT EXISTS idx_inscriptions_categorie ON inscriptions(categorie_id, competition_id);
    COMMIT;
  `);
  db.pragma('foreign_keys = ON');
}
// Index sur phase_id : cree ici (apres la migration eventuelle ci-dessus,
// pas dans schema.sql) car schema.sql s'execute AVANT cette migration — sur
// une base pas encore migree, la colonne n'existerait pas encore a ce
// moment-la. Sans effet sur une base deja a jour (IF NOT EXISTS).
db.exec('CREATE INDEX IF NOT EXISTS idx_inscriptions_phase ON inscriptions(phase_id)');

// Corrige automatiquement les inscriptions poussin/benjamin dans une
// categorie adulte, devenues invalides (cf. migrationInscriptions.js) —
// idempotent, sans effet si la base est deja propre.
const { migrerInscriptionsAdultesInvalides } = require('./migrationInscriptions');
migrerInscriptionsAdultesInvalides(db);

// Aligne les presences deja enregistrees sur la nouvelle semantique de
// "potentiellement absent" (cf. presencesDb.definirPotentiellementAbsent) :
// ce tag ne doit jamais exclure un joueur du comptage des presents (il doit
// rester tire au sort dans sa poule, juste distingue par une couleur). Les
// lignes creees avant ce changement avaient present=0 par defaut malgre le
// tag, ce qui les sortait a tort des poules generees. Idempotent (plus aucune
// ligne ne correspond une fois corrigee).
db.exec('UPDATE presences SET present = 1 WHERE potentiellement_absent = 1 AND absent = 0 AND present = 0');

// Support des "avant-tours" (matchs preliminaires) dans les tableaux finaux,
// pour les tirages ou le nombre de qualifies ne correspond pas exactement a
// une puissance de 2 (cf. sortieService / placementQualifiesReference) : le
// vainqueur d'un match de tour 0 occupe une place precise (slot_cible) du
// tour 1, plutot que de suivre la propagation standard tour a tour.
const colonnesMatchsTableau = db.prepare('PRAGMA table_info(matchs_tableau)').all().map((c) => c.name);
if (!colonnesMatchsTableau.includes('slot_cible')) {
  db.exec('ALTER TABLE matchs_tableau ADD COLUMN slot_cible INTEGER');
}

// Attribution de table par match de tableau final (au meme titre qu'une
// poule, cf. affectations_table) — un match n'occupe jamais qu'une seule
// table a la fois, d'ou une simple colonne plutot qu'une table de jointure.
if (!colonnesMatchsTableau.includes('numero_table')) {
  db.exec('ALTER TABLE matchs_tableau ADD COLUMN numero_table INTEGER');
}

// Le nombre de tables etant devenu configurable par tour (phases.nombre_tables,
// cf. ci-dessus), la contrainte CHECK bornant autrefois numero_table a 1..16
// est devenue trop stricte. SQLite ne sait pas modifier un CHECK existant
// (ALTER TABLE ne le permet pas) : il faut recreer la table. Idempotent —
// verifie d'abord si l'ancienne borne est encore presente avant d'agir.
// affectations_table est une donnee facilement regenerable (juste des
// attributions de table courantes, pas d'historique), d'ou une migration
// live ici ; matchs_tableau (donnees de match/score historiques, risque plus
// eleve) garde volontairement sa borne 1..16 en base existante pour l'instant.
const sqlAffectationsTable = db
  .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'affectations_table'")
  .get();
if (sqlAffectationsTable && sqlAffectationsTable.sql.includes('BETWEEN 1 AND 16')) {
  // PRAGMA foreign_keys est sans effet a l'interieur d'une transaction : on le
  // desactive donc avant de l'ouvrir. Necessaire aussi pour ignorer sans
  // erreur d'eventuelles lignes orphelines (poule/tournoi deja supprime) —
  // cette table ne fait que suivre une attribution courante, une ligne
  // orpheline n'a de toute facon plus aucun sens et peut etre laissee de cote.
  db.pragma('foreign_keys = OFF');
  db.exec(`
    BEGIN TRANSACTION;
    ALTER TABLE affectations_table RENAME TO affectations_table_ancienne;
    CREATE TABLE affectations_table (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      tournoi_id    INTEGER NOT NULL REFERENCES tournois(id) ON DELETE CASCADE,
      poule_id      INTEGER NOT NULL REFERENCES poules(id) ON DELETE CASCADE,
      numero_table  INTEGER NOT NULL CHECK (numero_table BETWEEN 1 AND 99),
      UNIQUE (poule_id, numero_table)
    );
    INSERT INTO affectations_table (id, tournoi_id, poule_id, numero_table)
      SELECT a.id, a.tournoi_id, a.poule_id, a.numero_table
      FROM affectations_table_ancienne a
      WHERE EXISTS (SELECT 1 FROM tournois t WHERE t.id = a.tournoi_id)
        AND EXISTS (SELECT 1 FROM poules p WHERE p.id = a.poule_id);
    DROP TABLE affectations_table_ancienne;
    CREATE INDEX IF NOT EXISTS idx_affectations_table_tournoi ON affectations_table(tournoi_id);
    COMMIT;
  `);
  db.pragma('foreign_keys = ON');
}

// Personne referente d'un club (texte libre : mail, telephone, ou les deux)
// — affichee/modifiable sur la page Clubs.
const colonnesClubs = db.prepare('PRAGMA table_info(clubs)').all().map((c) => c.name);
if (!colonnesClubs.includes('referent')) {
  db.exec('ALTER TABLE clubs ADD COLUMN referent TEXT');
}

// Un club avec des adultes ET des jeunes doit pouvoir deposer 2 fichiers
// d'engagement distincts pour le meme tour (un par groupe) — l'ancien schema
// (UNIQUE club_id+phase_id, sans groupe) ne permettait qu'un seul fichier,
// le second depot ecrasant silencieusement le premier. Recree la table plutot
// qu'un simple ALTER (SQLite ne sait pas modifier une contrainte UNIQUE) —
// sans perte reelle : verifie qu'aucune ligne n'existe encore en base de dev
// ni de production au moment de ce changement (fonctionnalite tres recente).
const colonnesEngagements = db.prepare('PRAGMA table_info(engagements_clubs)').all().map((c) => c.name);
if (colonnesEngagements.length && !colonnesEngagements.includes('groupe')) {
  db.exec(`
    DROP TABLE engagements_clubs;
    CREATE TABLE engagements_clubs (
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
  `);
}

// Masquage manuel d'une categorie sur l'ecran salle (cf. affichageSalle.js) :
// en complement du statut (qui determine automatiquement QUAND une categorie
// devient eligible a l'affichage), permet a l'arbitre de retarder son
// apparition publique s'il valide un tirage a l'avance sans etre encore pret
// a l'exposer aux joueurs.
const colonnesTournois = db.prepare('PRAGMA table_info(tournois)').all().map((c) => c.name);
if (!colonnesTournois.includes('masque_ecran_salle')) {
  db.exec('ALTER TABLE tournois ADD COLUMN masque_ecran_salle INTEGER NOT NULL DEFAULT 0');
}

// Masquage manuel d'une categorie dans les onglets des pages Poules et
// Tableaux (independant de masque_ecran_salle ci-dessus, qui ne concerne
// que l'affichage public) : reduit l'encombrement des onglets pour une
// categorie qui n'a plus besoin d'attention (ex. deja terminee) sans la
// retirer completement — reste accessible en un clic pour la reafficher.
if (!colonnesTournois.includes('masque_navigation')) {
  db.exec('ALTER TABLE tournois ADD COLUMN masque_navigation INTEGER NOT NULL DEFAULT 0');
}

// Date des tournois JEUNES d'un tour, distincte de celle des adultes
// (convention du club : adultes le samedi, jeunes le dimanche suivant) — cf.
// saisonService, qui la calcule automatiquement a partir de la date adultes.
const colonnesPhasesDateJeunes = db.prepare('PRAGMA table_info(phases)').all().map((c) => c.name);
if (!colonnesPhasesDateJeunes.includes('date_jeunes')) {
  db.exec('ALTER TABLE phases ADD COLUMN date_jeunes TEXT');
}

// Instantane du dernier tirage genere automatiquement (cf. schema.sql) —
// permet de revenir a la proposition d'origine apres des ajustements
// manuels (glisser-deposer).
if (!colonnesTournois.includes('tirage_initial_json')) {
  db.exec('ALTER TABLE tournois ADD COLUMN tirage_initial_json TEXT');
}

// Horodatage de l'attribution d'une table (chrono du Plan de salle, cf.
// tableService/public/js/chronoPlanSalle.js). SQLite refuse un DEFAULT non
// constant (datetime('now')) sur un ALTER TABLE ADD COLUMN (contrairement a
// CREATE TABLE, cf. schema.sql) : la colonne est donc ajoutee sans DEFAULT
// ici — les affectations existantes gardent simplement assigne_le=NULL (pas
// de chrono affiche pour elles, cf. tableService), sans consequence reelle.
const colonnesAffectationsTable = db.prepare('PRAGMA table_info(affectations_table)').all().map((c) => c.name);
if (!colonnesAffectationsTable.includes('assigne_le')) {
  db.exec('ALTER TABLE affectations_table ADD COLUMN assigne_le TEXT');
}
const colonnesMatchsTableauChrono = db.prepare('PRAGMA table_info(matchs_tableau)').all().map((c) => c.name);
if (!colonnesMatchsTableauChrono.includes('assigne_le')) {
  db.exec('ALTER TABLE matchs_tableau ADD COLUMN assigne_le TEXT');
}

// Seuil d'inscrits (facultatif) au-dela duquel une categorie est signalee
// comme complete sur la page Joueurs (cf. routes/joueurs.js) — aucune
// alerte affichee tant que l'organisateur n'a pas defini ce seuil.
const colonnesCategoriesSeuil = db.prepare('PRAGMA table_info(categories)').all().map((c) => c.name);
if (!colonnesCategoriesSeuil.includes('seuil_joueurs')) {
  db.exec('ALTER TABLE categories ADD COLUMN seuil_joueurs INTEGER');
}

// Repare l'ordre des matchs de poule generes avant la correction de l'ordre
// officiel des rencontres (1 vs 4 en premier pour une poule de 4, pas 1 vs
// 2) — uniquement les poules dont AUCUN score n'est encore enregistre.
const { reparerOrdreMatchsPoules } = require('./migrationOrdreMatchs');
reparerOrdreMatchsPoules(db);

// clubs_traitement passe de "par competition" a "par tour" (phase_id) — un
// club marque "traite" au 1er tour redevient "a traiter" au 2nd (nouveau
// lot d'engagements/joueurs a chaque tour), meme granularite que
// engagements_clubs (cf. schema.sql). SQLite ne sait pas modifier une cle
// primaire existante : il faut recreer la table (meme pattern que
// affectations_table plus haut). D'eventuelles lignes existantes (aucune
// en pratique a ce jour) sont reportees sur le DERNIER tour de leur
// competition, a defaut de mieux — une simple case a cocher de suivi, sans
// consequence si elle doit etre recochee manuellement dans un cas limite.
const sqlClubsTraitement = db
  .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'clubs_traitement'")
  .get();
if (sqlClubsTraitement && sqlClubsTraitement.sql.includes('competition_id')) {
  db.pragma('foreign_keys = OFF');
  db.exec(`
    BEGIN TRANSACTION;
    ALTER TABLE clubs_traitement RENAME TO clubs_traitement_ancienne;
    CREATE TABLE clubs_traitement (
      club_id   INTEGER NOT NULL REFERENCES clubs(id) ON DELETE CASCADE,
      phase_id  INTEGER NOT NULL REFERENCES phases(id) ON DELETE CASCADE,
      traite    INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (club_id, phase_id)
    );
    INSERT OR IGNORE INTO clubs_traitement (club_id, phase_id, traite)
      SELECT a.club_id, (SELECT p.id FROM phases p WHERE p.competition_id = a.competition_id ORDER BY p.ordre DESC LIMIT 1), a.traite
      FROM clubs_traitement_ancienne a
      WHERE EXISTS (SELECT 1 FROM phases p WHERE p.competition_id = a.competition_id);
    DROP TABLE clubs_traitement_ancienne;
    COMMIT;
  `);
  db.pragma('foreign_keys = ON');
}

// Forfait en cours de tableau final (cf. routes/tableaux.js POST
// /:tournoiId/forfait) — distinct de la colonne `absent` deja existante
// (jamais venu du tout).
if (!colonnesPresences.includes('forfait')) {
  db.exec('ALTER TABLE presences ADD COLUMN forfait INTEGER NOT NULL DEFAULT 0');
}

// Repere, sur LE match precis tranche par forfait, quel joueur a abandonne
// (affichage "forfait" sur ce match plutot qu'un simple 1-0) — distinct du
// flag presences.forfait ci-dessus (qui vaut pour tout le reste du tournoi
// de ce joueur, pas seulement ce match).
const colonnesMatchsTableauForfait = db.prepare('PRAGMA table_info(matchs_tableau)').all().map((c) => c.name);
if (!colonnesMatchsTableauForfait.includes('forfait_joueur_id')) {
  db.exec('ALTER TABLE matchs_tableau ADD COLUMN forfait_joueur_id INTEGER REFERENCES joueurs(id)');
}

// Leve les forfaits annules avant que l'annulation ne s'en charge elle-meme
// (cf. matchsTableauDb.annulerScoreMatch) : le match n'a plus de resultat, ou
// a ete rejoue et gagne par ce joueur. Idempotent.
db.exec(`
  UPDATE presences SET forfait = 0
   WHERE forfait = 1 AND EXISTS (
     SELECT 1 FROM matchs_tableau m JOIN tableaux t ON t.id = m.tableau_id
      WHERE t.tournoi_id = presences.tournoi_id AND m.forfait_joueur_id = presences.joueur_id
        AND (m.score1 IS NULL OR m.vainqueur_id = m.forfait_joueur_id));
  UPDATE matchs_tableau SET forfait_joueur_id = NULL
   WHERE forfait_joueur_id IS NOT NULL AND (score1 IS NULL OR vainqueur_id = forfait_joueur_id);
`);

// Tableaux finaux generes et completes automatiquement des la validation du
// tirage (plus de bouton manuel "Generer les tableaux finaux", cf.
// routes/poules.js POST /:tournoiId/valider et POST /:tournoiId/classement,
// sortieService.completerTableauxHautBas) : ces deux colonnes distinguent
// "en attente du resultat d'une poule" de "exempt confirme", indispensable
// pour ne jamais declarer un adversaire vainqueur par erreur avant que sa
// poule ne soit reellement terminee.
const colonnesPositionsTableau = db.prepare('PRAGMA table_info(positions_tableau)').all().map((c) => c.name);
if (!colonnesPositionsTableau.includes('en_attente')) {
  db.exec('ALTER TABLE positions_tableau ADD COLUMN en_attente INTEGER NOT NULL DEFAULT 0');
}
if (!colonnesMatchsTableauForfait.includes('attente')) {
  db.exec('ALTER TABLE matchs_tableau ADD COLUMN attente INTEGER NOT NULL DEFAULT 0');
}

// Repere "feuille de match deja imprimee" par rencontre du tableau final
// (cf. routes/tableaux.js POST /:tournoiId/imprimer) — jamais remis a zero
// automatiquement, juste un indicateur informatif pour l'organisateur.
const colonnesMatchsTableauImpression = db.prepare('PRAGMA table_info(matchs_tableau)').all().map((c) => c.name);
if (!colonnesMatchsTableauImpression.includes('feuille_imprimee')) {
  db.exec('ALTER TABLE matchs_tableau ADD COLUMN feuille_imprimee INTEGER NOT NULL DEFAULT 0');
}

// Horodatage des resultats saisis (cf. page Pilotage, "Derniers résultats") :
// les resultats anterieurs a cette colonne restent simplement sans heure.
if (!colonnesMatchsTableauImpression.includes('resultat_le')) {
  db.exec('ALTER TABLE matchs_tableau ADD COLUMN resultat_le TEXT');
}
const colonnesPoules = db.prepare('PRAGMA table_info(poules)').all().map((c) => c.name);
if (!colonnesPoules.includes('classee_le')) {
  db.exec('ALTER TABLE poules ADD COLUMN classee_le TEXT');
}

// Amorce la reference (editable) de placement des qualifies avec les 19
// configs officielles (2 a 20 poules) si la table est encore vide -- cf.
// migrationPlacementsQualifies.js / placementQualifiesReference.js.
const { semerPlacementsQualifies } = require('./migrationPlacementsQualifies');
semerPlacementsQualifies(db);

module.exports = db;
