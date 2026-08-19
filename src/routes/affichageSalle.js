// ============================================================================
// Route - Écran salle : affichage public (TV/vidéoprojecteur) des catégories
// actuellement en cours (poules ou tableau final), pour que les joueurs
// retrouvent eux-mêmes leur poule/table/match sans avoir à demander à
// l'arbitre. INDÉPENDANT du tournoi actif de l'arbitre (cookies
// phaseActifId/groupeActif) : cet écran tourne sur un second appareil, il ne
// doit pas sauter de catégorie chaque fois que l'arbitre change d'onglet
// pour son propre travail — il balaie donc TOUTES les catégories de TOUTES
// les compétitions/tours, indépendamment de ce que l'arbitre regarde.
//
// Chaque catégorie peut produire PLUSIEURS diapositives (une grande
// catégorie en poules est paginée ; un tableau final avec Haut ET Bas actifs
// en même temps donne une diapo par bracket) — la route calcule donc
// directement une liste À PLAT de diapositives prêtes à afficher, plutôt
// qu'une liste de catégories que la vue devrait elle-même sous-découper.
// ============================================================================

const express = require('express');
const router = express.Router();

const tournoisDb = require('../db/requetes/tournois');
const poulesDb = require('../db/requetes/poules');
const presencesDb = require('../db/requetes/presences');
const affectationsTableDb = require('../db/requetes/affectationsTable');
const matchsTableauDb = require('../db/requetes/matchsTableau');
const classementPouleService = require('../services/classementPouleService');
const { nomTour } = require('../services/pdfService');

// Une catégorie est à montrer dès qu'elle a quitté l'étape de préparation —
// c'est-à-dire dès que l'arbitre a validé un tirage (cf. POST
// /poules/:id/valider, qui fait passer le statut à "poules_en_cours") : ce
// changement de statut EST déjà le signal de démarrage, pas besoin d'un
// bouton dédié pour ça. masque_ecran_salle est le complément manuel (cf.
// POST /poules/:id/affichage-salle/basculer) : permet à l'arbitre de
// retarder l'apparition publique d'une catégorie déjà validée.
function categorieAAfficher(tournoi) {
  return tournoi.statut !== 'preparation' && !tournoi.masque_ecran_salle;
}

// Se fie au statut texte du tournoi plutot qu'a la simple presence d'une
// ligne dans la table "tableaux" : cette ligne est creee ET le statut passe
// a "tableau_final" dans la MEME action (cf. routes/tableaux.js, POST
// /:tournoiId/generer), mais rien ne supprime la ligne "tableaux" si
// l'arbitre revient ensuite en arriere sur les poules (cf.
// /poules/:id/annuler-validation) — verifie sur la base de dev reelle, ou un
// tournoi "poules_en_cours" avait quand meme un vieux tableau orphelin. Le
// statut, lui, est toujours remis a jour de façon coherente a chaque etape.
function determinerEtape(tournoi) {
  return tournoi.statut === 'tableau_final' ? 'tableau' : 'poules';
}

// Nombre de poules detaillees (nom + table + joueurs) affichables sur un seul
// ecran sans devenir illisible — au-dela, la categorie est etalee sur
// plusieurs diapositives successives plutot que de tout compresser.
const POULES_PAR_PAGE = 6;

// Une categorie en poules devient une ou plusieurs diapositives "poules" —
// meme niveau de detail (nom des joueurs, table) quelle que soit la taille de
// la categorie, cf. discussion : le numero de poule seul ne suffit pas, un
// joueur doit pouvoir reconnaitre son propre nom.
function construireDiaposPoules(tournoi) {
  const poules = poulesDb.listerPoulesAvecJoueursEtPresence(tournoi.id);
  if (!poules.length) {
    return [{ type: 'attente', tournoi, message: 'En attente de la génération des poules.', duree: 8000 }];
  }

  const affectationsParPoule = new Map();
  affectationsTableDb.listerAffectationsParTournoi(tournoi.id).forEach((a) => {
    const liste = affectationsParPoule.get(a.poule_id) || [];
    liste.push(a);
    affectationsParPoule.set(a.poule_id, liste);
  });
  const poulesDetail = poules.map((poule) => {
    const { classement, pouleComplete } = classementPouleService.calculerClassementPoule(poule.joueurs);
    return { ...poule, classement, pouleComplete, tables: affectationsParPoule.get(poule.id) || [] };
  });

  const pages = [];
  for (let i = 0; i < poulesDetail.length; i += POULES_PAR_PAGE) {
    pages.push(poulesDetail.slice(i, i + POULES_PAR_PAGE));
  }
  return pages.map((poulesPage, index) => ({
    type: 'poules',
    tournoi,
    poules: poulesPage,
    page: index + 1,
    totalPages: pages.length,
    duree: 12000,
  }));
}

// Un tableau final peut avoir Haut ET Bas actifs simultanement : chacun
// devient sa propre diapositive (independante), plutot que de tout melanger
// dans une seule liste sans distinction. Se limite pour l'instant aux matchs
// REELLEMENT en train de se jouer sur une table — jamais plus que le nombre
// de tables physiques du tournoi, quelle que soit la taille du tableau (cf.
// discussion). La bascule vers l'arbre complet quand le tableau redevient
// petit (quarts/demies) arrive dans une tache suivante.
function construireDiaposTableau(tournoi) {
  const matchsEnCoursTous = matchsTableauDb
    .listerMatchsAvecTableParPhase(tournoi.phase_id)
    .filter((m) => m.tournoi_id === tournoi.id);
  const matchsEnAttenteTous = matchsTableauDb
    .listerMatchsPretsSansTableParPhase(tournoi.phase_id)
    .filter((m) => m.tournoi_id === tournoi.id);

  const brackets = ['haut', 'bas']
    .map((type) => {
      const matchsEnCours = matchsEnCoursTous
        .filter((m) => m.type_bracket === type)
        .map((m) => ({ ...m, tourLabel: nomTour(m.tour, Math.log2(m.taille)) }));
      const nbEnAttente = matchsEnAttenteTous.filter((m) => m.type_bracket === type).length;
      return { type, libelle: type === 'haut' ? 'Tableau Haut' : 'Tableau Bas', matchsEnCours, nbEnAttente };
    })
    .filter((bracket) => bracket.matchsEnCours.length || bracket.nbEnAttente);

  if (!brackets.length) {
    return [{ type: 'attente', tournoi, message: 'Tableau final en cours — aucun match en attente pour le moment.', duree: 8000 }];
  }
  return brackets.map((bracket) => ({ type: 'tableau-liste', tournoi, bracket, duree: 10000 }));
}

router.get('/', (req, res) => {
  const diapos = tournoisDb
    .listerTousTournois()
    .filter(categorieAAfficher)
    .flatMap((tournoi) =>
      determinerEtape(tournoi) === 'tableau' ? construireDiaposTableau(tournoi) : construireDiaposPoules(tournoi)
    );

  res.render('affichage/salle', { diapos });
});

module.exports = router;
