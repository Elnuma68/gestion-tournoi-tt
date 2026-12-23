// ============================================================================
// Requetes SQL - Clubs
// ============================================================================

const db = require('../connexion');
const { normaliser } = require('../../services/texteService');

function listerClubs() {
  return db.prepare('SELECT * FROM clubs ORDER BY nom').all();
}

function obtenirClub(id) {
  return db.prepare('SELECT * FROM clubs WHERE id = ?').get(id);
}

// Club de meme nom a une majuscule, un accent, un tiret ou un espace pres
// (le nom exact d'abord, au cas ou deux clubs proches existeraient deja).
function trouverClubParNom(nom) {
  const cle = normaliser(nom);
  if (!cle) return null;
  const clubs = listerClubs();
  return clubs.find((c) => c.nom === nom.trim()) || clubs.find((c) => normaliser(c.nom) === cle) || null;
}

// Clubs dont les noms ne different que par la casse, les accents ou les
// espaces : [[club, club], ...], pour proposer de les fusionner.
function listerClubsEnDouble() {
  const parCle = new Map();
  listerClubs().forEach((c) => {
    const cle = normaliser(c.nom);
    parCle.set(cle, [...(parCle.get(cle) || []), c]);
  });
  return [...parCle.values()].filter((groupe) => groupe.length > 1);
}

// Retrouve un club par son nom ou le cree s'il n'existe pas encore.
// Pratique pour la saisie rapide d'un joueur sans ecran de gestion separe.
function obtenirOuCreerClubParNom(nom) {
  const nomNettoye = (nom || '').trim();
  if (!nomNettoye) return null;

  const existant = trouverClubParNom(nomNettoye);
  if (existant) return existant.id;

  const resultat = db.prepare('INSERT INTO clubs (nom) VALUES (?)').run(nomNettoye);
  return resultat.lastInsertRowid;
}

function creerClub(nom) {
  const resultat = db.prepare('INSERT INTO clubs (nom) VALUES (?)').run((nom || '').trim());
  return resultat.lastInsertRowid;
}

function modifierClub(id, nom, referent) {
  db.prepare('UPDATE clubs SET nom = ?, referent = ? WHERE id = ?').run((nom || '').trim(), (referent || '').trim() || null, id);
}

function supprimerClub(id) {
  db.prepare('DELETE FROM clubs WHERE id = ?').run(id);
}

// Nombre de joueurs actuellement rattaches a ce club — affiche avant
// suppression (la FK club_id est ON DELETE SET NULL : la suppression ne
// bloque jamais, elle detache silencieusement ces joueurs, d'ou l'avertissement).
function compterJoueursDuClub(id) {
  return db.prepare('SELECT COUNT(*) AS n FROM joueurs WHERE club_id = ?').get(id).n;
}

// Nombre de joueurs du club INSCRITS au TOUR actif (phase_id) — cf.
// routes/clubs.js, colonne "Inscrits" (tient compte du tournoi actif,
// contrairement a nbJoueurs ci-dessus qui est toute la base).
function compterInscritsDuClub(clubId, phaseId) {
  return db
    .prepare(
      `SELECT COUNT(DISTINCT i.joueur_id) AS n
       FROM inscriptions i
       JOIN joueurs j ON j.id = i.joueur_id
       WHERE j.club_id = ? AND i.phase_id = ?`
    )
    .get(clubId, phaseId).n;
}

// Clubs ayant au moins un joueur inscrit a cette competition (les deux
// tours confondus, cf. inscriptions.competition_id) — definit le perimetre
// "concerne par ce tournoi" pour le tableau de bord des engagements.
function listerClubsAvecInscriptionCompetition(competitionId) {
  return db
    .prepare(
      `SELECT DISTINCT cl.*
       FROM clubs cl
       JOIN joueurs j ON j.club_id = cl.id
       JOIN inscriptions i ON i.joueur_id = j.id
       WHERE i.competition_id = ?
       ORDER BY cl.nom`
    )
    .all(competitionId);
}

module.exports = {
  listerClubs,
  obtenirClub,
  trouverClubParNom,
  listerClubsEnDouble,
  obtenirOuCreerClubParNom,
  creerClub,
  modifierClub,
  supprimerClub,
  compterJoueursDuClub,
  compterInscritsDuClub,
  listerClubsAvecInscriptionCompetition,
};
