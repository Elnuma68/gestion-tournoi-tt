// ============================================================================
// Route - Attribution des poules aux 16 tables de jeu (partagees entre
// toutes les catégories du GROUPE actif — adultes et jeunes, joues des jours
// differents, ne partagent jamais les memes tables)
// ============================================================================

const express = require('express');
const router = express.Router();

const affectationsTableDb = require('../db/requetes/affectationsTable');
const matchsTableauDb = require('../db/requetes/matchsTableau');
const poulesDb = require('../db/requetes/poules');
const tournoisDb = require('../db/requetes/tournois');
const tableService = require('../services/tableService');
const { nomTour } = require('../services/pdfService');

const TYPE_PAR_GROUPE = { adultes: 'classement', jeunes: 'age' };

// Construit toutes les donnees d'affichage de /tables (grille + liste
// "prets a demarrer") pour un groupe (adultes/jeunes) d'une phase donnee —
// reutilise par la page complete ET par la route fragment (rafraichissement
// AJAX, cf. public/js/tables.js).
function construireDonneesTables(phaseId, typeGroupe) {
  const affectations = affectationsTableDb
    .listerAffectationsParPhase(phaseId)
    .filter((a) => a.categorie_type === typeGroupe)
    .map((a) => ({ ...a, joueurs: poulesDb.listerJoueursPoule(a.poule_id) }));
  const matchsAvecTable = matchsTableauDb
    .listerMatchsAvecTableParPhase(phaseId)
    .filter((m) => m.categorie_type === typeGroupe)
    .map((m) => ({ ...m, tourLabel: nomTour(m.tour, Math.log2(m.taille)) }));
  const grille = tableService.construireGrilleTables(affectations, matchsAvecTable);
  const avertissements = tableService.detecterAvertissements(grille);
  const poulesNonAffectees = tableService.filtrerPoulesEnCours(
    affectationsTableDb.listerPoulesNonAffecteesPhase(phaseId).filter((p) => p.categorie_type === typeGroupe)
  );
  const matchsPretsSansTable = matchsTableauDb
    .listerMatchsPretsSansTableParPhase(phaseId)
    .filter((m) => m.categorie_type === typeGroupe)
    .map((m) => ({ ...m, tourLabel: nomTour(m.tour, Math.log2(m.taille)) }));
  const tablesLibres = tableService.calculerTablesLibres(phaseId, typeGroupe);

  return { grille, avertissements, poulesNonAffectees, matchsPretsSansTable, tablesLibres };
}

router.get('/', (req, res) => {
  const phase = res.locals.phaseActif;
  const groupe = res.locals.groupeActif;

  if (!phase || !groupe) {
    return res.render('tables/vue', { titre: 'Tables', cheminActuel: '/tables', phase: null });
  }

  const donnees = construireDonneesTables(phase.id, TYPE_PAR_GROUPE[groupe]);

  res.render('tables/vue', {
    titre: 'Tables',
    cheminActuel: '/tables',
    phase,
    groupe,
    ...donnees,
  });
});

// Fragment HTML seul (sans layout) — utilise par public/js/tables.js pour
// rafraichir la page en AJAX apres un clic (demarrer/retirer), sans
// recharger toute la page (meme principe que /tableaux/:id/fragment).
router.get('/fragment', (req, res) => {
  const phase = res.locals.phaseActif;
  const groupe = res.locals.groupeActif;
  if (!phase || !groupe) return res.status(409).send('Aucun tournoi actif.');

  const donnees = construireDonneesTables(phase.id, TYPE_PAR_GROUPE[groupe]);
  res.render('partials/tables_fragment', donnees);
});

// Attribue une table a une poule. Deux modes : `numeroTable` fourni ->
// attribution explicite (utilise uniquement par le mini-formulaire "+
// ajouter une poule ici…" d'une case deja occupee, seul endroit qui permet
// encore de choisir une table precise pour partager volontairement — 2
// poules de 3, ou 2e table d'une poule de 4). `numeroTable` absent -> clic
// sur "Demarrer" : attribution entierement automatique (cf.
// tableService.choisirTablePourPoule).
router.post('/assigner', (req, res) => {
  const tournoiId = Number(req.body.tournoiId);
  const pouleId = Number(req.body.pouleId);

  if (!tournoiId || !pouleId) return res.redirect('/tables');

  if (req.body.numeroTable) {
    affectationsTableDb.assignerTable(tournoiId, pouleId, Number(req.body.numeroTable));
    return res.redirect('/tables');
  }

  const tournoi = tournoisDb.obtenirTournoi(tournoiId);
  if (!tournoi) return res.redirect('/tables');

  const typeGroupe = tournoi.categorie_type;
  const tablesOccupees = tableService.calculerTablesOccupeesGroupe(tournoi.phase_id, typeGroupe);
  const affectations = affectationsTableDb
    .listerAffectationsParPhase(tournoi.phase_id)
    .filter((a) => a.categorie_type === typeGroupe);
  const matchsAvecTable = matchsTableauDb
    .listerMatchsAvecTableParPhase(tournoi.phase_id)
    .filter((m) => m.categorie_type === typeGroupe);
  const tailleNouvellePoule = poulesDb.listerJoueursPoule(pouleId).length;

  const table = tableService.choisirTablePourPoule(tablesOccupees, tailleNouvellePoule, affectations, matchsAvecTable);
  if (table) affectationsTableDb.assignerTable(tournoiId, pouleId, table);

  res.redirect('/tables');
});

router.post('/:id/retirer', (req, res) => {
  affectationsTableDb.retirerAffectation(req.params.id);
  res.redirect('/tables');
});

module.exports = router;
