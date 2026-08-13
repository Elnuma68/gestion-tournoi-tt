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

if (!fs.existsSync(dossierDonnees)) {
  fs.mkdirSync(dossierDonnees, { recursive: true });
}

const cheminSchema = path.join(__dirname, '..', '..', 'data', 'schema.sql');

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

// Repare l'ordre des matchs de poule generes avant la correction de l'ordre
// officiel des rencontres (1 vs 4 en premier pour une poule de 4, pas 1 vs
// 2) — uniquement les poules dont AUCUN score n'est encore enregistre.
const { reparerOrdreMatchsPoules } = require('./migrationOrdreMatchs');
reparerOrdreMatchsPoules(db);

module.exports = db;
