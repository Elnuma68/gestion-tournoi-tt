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
const tablesIndisponiblesDb = require('../db/requetes/tablesIndisponibles');
const tableService = require('../services/tableService');
const { nomTour } = require('../services/pdfService');

const TYPE_PAR_GROUPE = { adultes: 'classement', jeunes: 'age' };

// Construit toutes les donnees d'affichage de /tables (grille + liste
// "prets a demarrer") pour un groupe (adultes/jeunes) d'une phase donnee.
function construireDonneesTables(phaseId, typeGroupe, nombreTables) {
  const affectations = affectationsTableDb
    .listerAffectationsParPhase(phaseId)
    .filter((a) => a.categorie_type === typeGroupe)
    .map((a) => ({ ...a, joueurs: poulesDb.listerJoueursPoule(a.poule_id) }));
  const matchsAvecTable = matchsTableauDb
    .listerMatchsAvecTableParPhase(phaseId)
    .filter((m) => m.categorie_type === typeGroupe)
    .map((m) => ({ ...m, tourLabel: nomTour(m.tour, Math.log2(m.taille)) }));
  const indisponibilites = tablesIndisponiblesDb.listerIndisponibilitesParPhase(phaseId);
  const grille = tableService.construireGrilleTables(affectations, matchsAvecTable, nombreTables, indisponibilites);
  const avertissements = tableService.detecterAvertissements(grille);
  const poulesNonAffectees = tableService.filtrerPoulesEnCours(
    affectationsTableDb.listerPoulesNonAffecteesPhase(phaseId).filter((p) => p.categorie_type === typeGroupe)
  );
  const matchsPretsSansTable = matchsTableauDb
    .listerMatchsPretsSansTableParPhase(phaseId)
    .filter((m) => m.categorie_type === typeGroupe)
    .map((m) => ({ ...m, tourLabel: nomTour(m.tour, Math.log2(m.taille)) }));
  const tablesLibres = tableService.calculerTablesLibres(phaseId, typeGroupe, nombreTables);

  return { grille, avertissements, poulesNonAffectees, matchsPretsSansTable, tablesLibres };
}

router.get('/', (req, res) => {
  const phase = res.locals.phaseActif;
  const groupe = res.locals.groupeActif;

  if (!phase || !groupe) {
    return res.render('tables/vue', { titre: 'Tables', cheminActuel: '/tables', phase: null });
  }

  const donnees = construireDonneesTables(phase.id, TYPE_PAR_GROUPE[groupe], phase.nombre_tables);

  res.render('tables/vue', {
    titre: 'Tables',
    cheminActuel: '/tables',
    phase,
    groupe,
    // Erreur de validation d'une attribution manuelle (cf. POST /assigner
    // ci-dessous) — affichee DANS #tables-fragment (pas le bandeau
    // messageFlash habituel de entete.ejs, qui vit hors de ce fragment et ne
    // serait donc jamais visible apres un echange htmx cible sur
    // #tables-fragment).
    erreurAffectation: req.query.erreurTable || null,
    ...donnees,
  });
});

// Attribue une table a une poule. Deux modes : `numeroTable` fourni ->
// attribution manuelle explicite (soit via le selecteur "Table precise…" de
// "Poules en attente", soit via le mini-formulaire "+ ajouter une poule
// ici…" d'une case deja occupee), validee par
// tableService.verifierAffectationValide (poule de 4 jamais partagee, poule
// de 3 partagee par au plus une autre poule de 3). `numeroTable` absent ->
// clic sur "Demarrer" : attribution entierement automatique (cf.
// tableService.choisirTablePourPoule, qui respecte deja ces memes regles par
// construction).
router.post('/assigner', (req, res) => {
  const tournoiId = Number(req.body.tournoiId);
  const pouleId = Number(req.body.pouleId);

  if (!tournoiId || !pouleId) return res.redirect('/tables');

  const tournoi = tournoisDb.obtenirTournoi(tournoiId);
  if (!tournoi) return res.redirect('/tables');

  const typeGroupe = tournoi.categorie_type;
  const affectations = affectationsTableDb
    .listerAffectationsParPhase(tournoi.phase_id)
    .filter((a) => a.categorie_type === typeGroupe);
  const matchsAvecTable = matchsTableauDb
    .listerMatchsAvecTableParPhase(tournoi.phase_id)
    .filter((m) => m.categorie_type === typeGroupe);
  const tailleNouvellePoule = poulesDb.listerJoueursPoule(pouleId).length;

  if (req.body.numeroTable) {
    const numeroTable = Number(req.body.numeroTable);
    const { valide, raison } = tableService.verifierAffectationValide(numeroTable, tailleNouvellePoule, affectations, matchsAvecTable, tournoi.phase_id);
    if (!valide) return res.redirect(`/tables?erreurTable=${encodeURIComponent(raison)}`);
    affectationsTableDb.assignerTable(tournoiId, pouleId, numeroTable);
    return res.redirect('/tables');
  }

  const tablesOccupees = tableService.calculerTablesOccupeesGroupe(tournoi.phase_id, typeGroupe);
  const table = tableService.choisirTablePourPoule(
    tablesOccupees,
    tailleNouvellePoule,
    affectations,
    matchsAvecTable,
    tournoi.phase_nombre_tables,
    tableService.listerTablesIndisponibles(tournoi.phase_id)
  );
  if (table) affectationsTableDb.assignerTable(tournoiId, pouleId, table);

  res.redirect('/tables');
});

router.post('/:id/retirer', (req, res) => {
  affectationsTableDb.retirerAffectation(req.params.id);
  res.redirect('/tables');
});

// Rend une table indisponible (soleil, filet hors normes...) : reste
// indisponible tant que l'organisateur ne la remet pas explicitement en
// service, momentanement ou jusqu'a la fin du tournoi selon le cas — aucune
// difference de traitement entre les deux cote application (cf. schema.sql).
// N'affecte que l'ATTRIBUTION de table (aucune nouvelle poule/match ne
// pourra y etre demarre), jamais la composition des poules elle-meme.
router.post('/:numero/indisponible', (req, res) => {
  const phase = res.locals.phaseActif;
  const numero = Number(req.params.numero);
  if (phase && numero >= 1) {
    tablesIndisponiblesDb.marquerIndisponible(phase.id, numero, (req.body.motif || '').trim());
  }
  res.redirect('/tables');
});

router.post('/:numero/disponible', (req, res) => {
  const phase = res.locals.phaseActif;
  const numero = Number(req.params.numero);
  if (phase && numero >= 1) {
    tablesIndisponiblesDb.remettreEnService(phase.id, numero);
  }
  res.redirect('/tables');
});

// Libere d'un coup TOUTES les tables du groupe actif (poules ET matchs de
// tableau confondus) — pratique en fin de vague de matchs pour tout
// réattribuer proprement, sans avoir a retirer chaque table une par une.
// Ne touche ni aux scores/classements ni a la composition des poules,
// uniquement aux attributions de table : action reversible (il suffit de
// redémarrer), pas de mot de passe de protection requis.
router.post('/liberer-tout', (req, res) => {
  const phase = res.locals.phaseActif;
  const groupe = res.locals.groupeActif;
  if (!phase || !groupe) return res.redirect('/tables');

  const typeGroupe = TYPE_PAR_GROUPE[groupe];
  affectationsTableDb.retirerAffectationsParPhaseEtGroupe(phase.id, typeGroupe);
  matchsTableauDb.retirerTablesParPhaseEtGroupe(phase.id, typeGroupe);

  res.redirect('/tables');
});

module.exports = router;
