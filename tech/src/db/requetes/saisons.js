// ============================================================================
// Requetes SQL - Saisons sportives (01/09/annee_debut au 31/08/annee_debut+1)
// ============================================================================

const db = require('../connexion');

function listerSaisons() {
  return db.prepare('SELECT * FROM saisons ORDER BY annee_debut DESC').all();
}

function obtenirSaison(id) {
  return db.prepare('SELECT * FROM saisons WHERE id = ?').get(id);
}

function obtenirSaisonParAnnee(anneeDebut) {
  return db.prepare('SELECT * FROM saisons WHERE annee_debut = ?').get(anneeDebut);
}

function creerSaison({ libelle, anneeDebut, dateDebut, dateFin }) {
  const resultat = db
    .prepare('INSERT INTO saisons (libelle, annee_debut, date_debut, date_fin) VALUES (?, ?, ?, ?)')
    .run(libelle, anneeDebut, dateDebut, dateFin);
  return resultat.lastInsertRowid;
}

// Supprime une saison entiere : cascade (cf. schema.sql) vers ses
// competitions, phases, tournois, et tout ce qui en depend (poules,
// tableaux, resultats, inscriptions...). Action manuelle et definitive,
// demandee explicitement par l'organisateur (confirmation cote route).
function supprimerSaison(id) {
  db.prepare('DELETE FROM saisons WHERE id = ?').run(id);
}

// Nombre de tournois (toutes competitions/phases confondues) rattaches a
// cette saison — sert a determiner si une saison est "vide" (cf.
// supprimerSaisonSiVide).
function compterTournoisSaison(saisonId) {
  return db
    .prepare(
      `SELECT COUNT(*) AS n FROM tournois t
       JOIN phases p ON p.id = t.phase_id
       JOIN competitions c ON c.id = p.competition_id
       WHERE c.saison_id = ?`
    )
    .get(saisonId).n;
}

// Nettoyage automatique (demande de l'organisateur) : une saison qui ne
// contient plus AUCUN tournoi (ex. apres suppression manuelle de sa
// competition, ou de tous ses tournois un par un) n'a plus aucune utilite —
// elle est supprimee silencieusement plutot que de laisser une coquille
// vide s'accumuler dans Parametrage. Appelee apres toute suppression de
// tournoi/competition susceptible d'avoir vide une saison (cf.
// routes/parametrage.js). Retourne true si la saison a effectivement ete
// supprimee (utile pour informer l'organisateur).
function supprimerSaisonSiVide(saisonId) {
  if (!saisonId) return false;
  if (compterTournoisSaison(saisonId) > 0) return false;
  db.prepare('DELETE FROM saisons WHERE id = ?').run(saisonId);
  return true;
}

module.exports = {
  listerSaisons,
  obtenirSaison,
  obtenirSaisonParAnnee,
  creerSaison,
  supprimerSaison,
  compterTournoisSaison,
  supprimerSaisonSiVide,
};
