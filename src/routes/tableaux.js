// ============================================================================
// Route - Tableaux finaux (sorties de poules) : Haut (1ers/2emes) et Bas
// (3emes/4emes), avec placement des têtes de série
// (cas d'usage 5 : sorties de poules)
// ============================================================================

const express = require('express');
const router = express.Router();

const tournoisDb = require('../db/requetes/tournois');
const poulesDb = require('../db/requetes/poules');
const tableauxDb = require('../db/requetes/tableaux');
const matchsTableauDb = require('../db/requetes/matchsTableau');
const classementPouleService = require('../services/classementPouleService');
const sortieService = require('../services/sortieService');
const tableService = require('../services/tableService');

// Calcule le classement de chaque poule d'un tournoi (utilise pour la
// prévisualisation avant génération et pour le placement des têtes de série).
function calculerResultatsPoules(tournoiId) {
  return poulesDb.listerPoulesAvecJoueursEtPresence(tournoiId).map((poule) => {
    const { classement, pouleComplete } = classementPouleService.calculerClassementPoule(poule.joueurs);
    return { pouleId: poule.id, pouleNumero: poule.numero, classement, pouleComplete };
  });
}

// Aligne chaque avant-tour EN FACE du match du 1er tour qu'il alimente (par
// slot_cible), avec un "trou" (null) pour les 1ers tours sans avant-tour —
// sinon les deux colonnes sont juste centrees chacune de leur cote et rien
// n'indique visuellement qui alimente qui.
function alignerAvantToursSurTour1(avantTours, tour1) {
  return tour1.map((m) => avantTours.find((at) => at.slot_cible === m.slot_a || at.slot_cible === m.slot_b) || null);
}

function construireTours(tableau) {
  const positions = tableauxDb.listerPositions(tableau.id);
  const matchs = matchsTableauDb.listerMatchs(tableau.id);
  const nbTours = Math.log2(tableau.taille);
  const tours = [];
  const avantTours = matchs.filter((m) => m.tour === 0);
  const tour1 = matchs.filter((m) => m.tour === 1);
  if (avantTours.length) tours.push({ numero: 0, matchsAlignes: alignerAvantToursSurTour1(avantTours, tour1) });
  for (let tour = 1; tour <= nbTours; tour += 1) {
    tours.push({ numero: tour, matchs: matchs.filter((m) => m.tour === tour) });
  }
  return { tableau, positions, tours };
}

const TYPE_PAR_GROUPE = { adultes: 'classement', jeunes: 'age' };

// Construit les donnees d'affichage des tableaux finaux pour UN tournoi
// (categorie) donne — reutilise pour chaque categorie du groupe affiche.
function construireBlocTableau(tournoi) {
  const tournoiId = tournoi.id;
  const tableauHaut = tableauxDb.obtenirTableau(tournoiId, 'haut');

  if (!tableauHaut) {
    const resultatsPoules = calculerResultatsPoules(tournoiId);
    const toutesPoulesTerminees = resultatsPoules.length > 0 && resultatsPoules.every((p) => p.pouleComplete);
    return { tournoi, brackets: null, resultatsPoules, toutesPoulesTerminees };
  }

  const tableauBas = tableauxDb.obtenirTableau(tournoiId, 'bas');
  return {
    tournoi,
    brackets: {
      haut: construireTours(tableauHaut),
      bas: tableauBas ? construireTours(tableauBas) : null,
    },
  };
}

router.get('/', (req, res) => {
  const phase = res.locals.phaseActif;
  const groupe = res.locals.groupeActif;

  if (!phase || !groupe) {
    return res.render('tableaux/vue', { titre: 'Tableaux finaux', cheminActuel: '/tableaux', phase: null });
  }

  const typeGroupe = TYPE_PAR_GROUPE[groupe];
  const tournoisDuGroupe = tournoisDb.listerTournoisParPhase(phase.id).filter((t) => t.categorie_type === typeGroupe);
  const blocs = tournoisDuGroupe.map(construireBlocTableau);

  res.render('tableaux/vue', {
    titre: 'Tableaux finaux',
    cheminActuel: '/tableaux',
    phase,
    groupe,
    blocs,
    tablesLibres: tableService.calculerTablesLibres(phase.id, typeGroupe),
  });
});

// Fragment HTML seul (sans layout ni <details> englobant) pour un tournoi
// donne — utilise par public/js/tableaux.js pour rafraichir un tableau en
// AJAX apres un clic Gagne/Annuler, sans recharger toute la page (cf. demande
// : le rechargement complet a chaque clic est genant).
router.get('/:tournoiId/fragment', (req, res) => {
  const tournoiId = Number(req.params.tournoiId);
  const tournoi = tournoisDb.obtenirTournoi(tournoiId);
  if (!tournoi) return res.status(404).send('Tournoi introuvable.');

  const bloc = construireBlocTableau(tournoi);
  if (!bloc.brackets) return res.status(409).send('Tableaux non generes pour ce tournoi.');

  const tablesLibres = tableService.calculerTablesLibres(tournoi.phase_id, tournoi.categorie_type);
  res.render('partials/brackets_fragment', { tournoi, brackets: bloc.brackets, tablesLibres });
});

router.post('/:tournoiId/generer', (req, res) => {
  const tournoiId = Number(req.params.tournoiId);
  const tournoi = tournoisDb.obtenirTournoi(tournoiId);
  if (!tournoi) return res.render('erreur', { message: 'Tournoi introuvable.', cheminActuel: req.path });

  const resultatsPoules = calculerResultatsPoules(tournoiId);
  const toutesPoulesTerminees = resultatsPoules.length > 0 && resultatsPoules.every((p) => p.pouleComplete);
  if (!toutesPoulesTerminees) {
    return res.render('erreur', { message: 'Toutes les poules doivent être terminées avant de générer les tableaux finaux.', cheminActuel: req.path });
  }

  let haut;
  let bas;
  try {
    ({ haut, bas } = sortieService.genererTableauxHautBas(resultatsPoules));
  } catch (erreur) {
    return res.render('erreur', { message: erreur.message, cheminActuel: req.path });
  }

  function persister(typeBracket, placement) {
    const tableauId = tableauxDb.creerTableau(tournoiId, typeBracket, placement.taille);
    const positionsAEnregistrer = placement.positions.map((p, index) => ({
      slot: index + 1,
      joueurId: p ? p.joueur.id : null,
      originePouleId: p ? p.pouleId : null,
      origineRang: p ? p.rangEnPoule : null,
    }));
    tableauxDb.enregistrerPositions(tableauId, positionsAEnregistrer);
    matchsTableauDb.creerMatchsVides(tableauId, placement.taille);
    if (placement.avantTours.length) matchsTableauDb.creerMatchsAvantTour(tableauId, placement.avantTours);
    const positionsEnregistrees = tableauxDb.listerPositions(tableauId);
    matchsTableauDb.recalculerTableau(tableauId, positionsEnregistrees);
  }

  const basAUnQualifie = bas.positions.some((p) => p) || bas.avantTours.some((at) => at.a || at.b);

  persister('haut', haut);
  if (basAUnQualifie) {
    persister('bas', bas); // uniquement s'il existe au moins un 3e/4e (poules de 4)
  }

  tournoisDb.modifierStatutTournoi(tournoiId, 'tableau_final');

  res.redirect('/tableaux');
});

// Declare le vainqueur d'un match du tableau final : pas de detail de score,
// juste Gagne (1) / Perdu (0) pour chaque joueur — inutile d'aller plus loin
// pour une elimination directe (contrairement aux poules, ici il n'y a
// qu'un seul match a trancher, pas un classement a plusieurs criteres).
router.post('/:tournoiId/matchs/:matchId/gagnant', (req, res) => {
  const gagnant = req.body.gagnant; // 'joueur1' | 'joueur2'
  if (gagnant !== 'joueur1' && gagnant !== 'joueur2') {
    return res.render('erreur', { message: 'Requete invalide : vainqueur non precise.', cheminActuel: req.path });
  }
  const score1 = gagnant === 'joueur1' ? 1 : 0;
  const score2 = gagnant === 'joueur2' ? 1 : 0;

  matchsTableauDb.enregistrerScoreMatch(req.params.matchId, score1, score2, null);

  const tableauId = matchsTableauDb.obtenirTableauIdDuMatch(req.params.matchId);
  const positions = tableauxDb.listerPositions(tableauId);
  matchsTableauDb.recalculerTableau(tableauId, positions);

  res.redirect('/tableaux');
});

// Annule un score errone : efface aussi, en cascade, les tours suivants qui
// en dependaient (cf. matchsTableauDb.annulerScoreMatch).
router.post('/:tournoiId/matchs/:matchId/annuler', (req, res) => {
  const tableauId = matchsTableauDb.obtenirTableauIdDuMatch(req.params.matchId);
  matchsTableauDb.annulerScoreMatch(req.params.matchId);

  const positions = tableauxDb.listerPositions(tableauId);
  matchsTableauDb.recalculerTableau(tableauId, positions);

  res.redirect('/tableaux');
});

// Attribution de table a un match du tableau final — purement indicative et
// facultative, totalement independante de la saisie du resultat (cf. routes
// gagnant/annuler ci-dessus, qui n'y touchent jamais). Clic sur "Demarrer"
// (pas de numeroTable soumis) -> attribution automatique de la meilleure
// table libre (cf. tableService.choisirMeilleureTableLibre) ; un match de
// tableau n'occupe jamais qu'une seule table, jamais de partage possible.
router.post('/:tournoiId/matchs/:matchId/table', (req, res) => {
  const tournoi = tournoisDb.obtenirTournoi(req.params.tournoiId);
  if (!tournoi) return res.redirect('/tableaux');

  const tablesOccupees = tableService.calculerTablesOccupeesGroupe(tournoi.phase_id, tournoi.categorie_type);
  const numeroTable = req.body.numeroTable ? Number(req.body.numeroTable) : tableService.choisirMeilleureTableLibre(tablesOccupees);

  if (numeroTable >= 1 && numeroTable <= 16 && !tablesOccupees.has(numeroTable)) {
    // Re-verification serveur que la table est bien encore libre au moment
    // de la soumission (defensif : la page peut etre restee ouverte pendant
    // qu'une autre table a ete attribuee entre-temps ailleurs).
    matchsTableauDb.assignerTable(req.params.matchId, numeroTable);
  }
  res.redirect('/tableaux');
});

router.post('/:tournoiId/matchs/:matchId/table/retirer', (req, res) => {
  matchsTableauDb.retirerTable(req.params.matchId);
  res.redirect('/tableaux');
});

module.exports = router;
