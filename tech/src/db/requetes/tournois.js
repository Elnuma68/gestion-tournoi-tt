// ============================================================================
// Requetes SQL - Tournois (unite concrete = une phase x une categorie)
// ============================================================================

const db = require('../connexion');

// phase_date : la date des tournois ADULTES (p.date) et celle des tournois
// JEUNES (p.date_jeunes) different d'un jour (convention du club : samedi
// puis dimanche, cf. saisonService) — ce tournoi-ci a une categorie precise
// (c.type), donc une seule des deux s'applique reellement a lui. Choisie ici
// une fois pour toutes (CASE) plutot que de laisser chaque consommateur
// (PDF, affichage...) refaire ce choix independamment.
const SELECT_DETAILLE = `
  SELECT t.*, p.nom AS phase_nom, p.ordre AS phase_ordre, p.competition_id,
         p.phase_precedente_id,
         CASE WHEN c.type = 'age' THEN COALESCE(p.date_jeunes, p.date) ELSE p.date END AS phase_date,
         p.lieu AS phase_lieu,
         p.nombre_tables AS phase_nombre_tables,
         c.nom AS categorie_nom, c.code AS categorie_code, c.type AS categorie_type,
         co.nom AS competition_nom, co.saison_id
  FROM tournois t
  JOIN phases p ON p.id = t.phase_id
  JOIN categories c ON c.id = t.categorie_id
  JOIN competitions co ON co.id = p.competition_id
`;

function listerTournoisParCompetition(competitionId) {
  return db
    .prepare(`${SELECT_DETAILLE} WHERE p.competition_id = ? ORDER BY p.ordre, c.ordre`)
    .all(competitionId);
}

// Tous les tournois, tous compétitions confondues — alimente le sélecteur
// rapide de tournoi affiché en entête (cas d'usage "multi-catégories" :
// switcher facilement entre catégories).
function listerTousTournois() {
  return db.prepare(`${SELECT_DETAILLE} ORDER BY co.nom, p.ordre, c.ordre`).all();
}

// Tous les tournois d'une meme phase (utilise par tableService pour
// l'attribution globale des tables, partagees entre toutes les categories).
function listerTournoisParPhase(phaseId) {
  return db.prepare(`${SELECT_DETAILLE} WHERE t.phase_id = ? ORDER BY c.ordre`).all(phaseId);
}

function obtenirTournoi(id) {
  return db.prepare(`${SELECT_DETAILLE} WHERE t.id = ?`).get(id);
}

function obtenirTournoiParPhaseCategorie(phaseId, categorieId) {
  return db
    .prepare(`${SELECT_DETAILLE} WHERE t.phase_id = ? AND t.categorie_id = ?`)
    .get(phaseId, categorieId);
}

function creerTournoi({ phaseId, categorieId, taillePouleCible, formatMatch }) {
  const resultat = db
    .prepare(
      `INSERT INTO tournois (phase_id, categorie_id, taille_poule_cible, format_match)
       VALUES (?, ?, ?, ?)`
    )
    .run(phaseId, categorieId, taillePouleCible || 4, formatMatch || '3 manches gagnantes sur 5');
  return resultat.lastInsertRowid;
}

function modifierParametresTournoi(id, { taillePouleCible, formatMatch, baremePointsJson }) {
  db.prepare(
    `UPDATE tournois
     SET taille_poule_cible = ?, format_match = ?, bareme_points_json = ?
     WHERE id = ?`
  ).run(taillePouleCible, formatMatch, baremePointsJson || null, id);
}

function modifierStatutTournoi(id, statut) {
  db.prepare('UPDATE tournois SET statut = ? WHERE id = ?').run(statut, id);
}

// Bascule le masquage manuel sur l'ecran salle (cf. routes/affichageSalle.js)
// — complement au statut, pour retarder l'apparition publique d'une
// categorie deja validee.
function basculerMasqueEcranSalle(id) {
  db.prepare('UPDATE tournois SET masque_ecran_salle = 1 - masque_ecran_salle WHERE id = ?').run(id);
}

// Bascule le masquage manuel dans les onglets des pages Poules/Tableaux
// (cf. partials/onglets_categories.ejs) et dans la page Pilotage — independant de masque_ecran_salle
// ci-dessus, qui ne concerne que l'affichage public.
function basculerMasqueNavigation(id) {
  db.prepare('UPDATE tournois SET masque_navigation = 1 - masque_navigation WHERE id = ?').run(id);
}

function supprimerTournoi(id) {
  db.prepare('DELETE FROM tournois WHERE id = ?').run(id);
}

// Enregistre l'instantane du tirage qui vient d'etre genere automatiquement
// (cf. schema.sql) — poulesParIds : tableau de tableaux d'ids joueurs, un
// sous-tableau par poule, dans l'ordre de position. Remplace tout instantane
// precedent (une seule "proposition d'origine" a la fois, la plus recente).
function enregistrerTirageInitial(id, poulesParIds) {
  db.prepare('UPDATE tournois SET tirage_initial_json = ? WHERE id = ?').run(JSON.stringify(poulesParIds), id);
}

// Efface l'instantane (ex. reinitialisation complete de la categorie, cf.
// reinitialisationDb) — sans poules, une "proposition d'origine" n'a plus de
// sens.
function effacerTirageInitial(id) {
  db.prepare('UPDATE tournois SET tirage_initial_json = NULL WHERE id = ?').run(id);
}

module.exports = {
  listerTournoisParCompetition,
  listerTousTournois,
  listerTournoisParPhase,
  obtenirTournoi,
  obtenirTournoiParPhaseCategorie,
  creerTournoi,
  modifierParametresTournoi,
  modifierStatutTournoi,
  basculerMasqueEcranSalle,
  basculerMasqueNavigation,
  supprimerTournoi,
  enregistrerTirageInitial,
  effacerTirageInitial,
};
