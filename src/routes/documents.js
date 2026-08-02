// ============================================================================
// Route - Documents PDF téléchargeables (cas d'usage 6-partiel et 7)
// (liste d'émargement, feuilles de matchs, tableaux, classement)
// ============================================================================

const express = require('express');
const router = express.Router();

const tournoisDb = require('../db/requetes/tournois');
const presencesDb = require('../db/requetes/presences');
const poulesDb = require('../db/requetes/poules');
const matchsPouleDb = require('../db/requetes/matchsPoule');
const tableauxDb = require('../db/requetes/tableaux');
const matchsTableauDb = require('../db/requetes/matchsTableau');
const affectationsTableDb = require('../db/requetes/affectationsTable');
const categoriesDb = require('../db/requetes/categories');
const phasesDb = require('../db/requetes/phases');
const resultatsPointsDb = require('../db/requetes/resultatsPoints');
const classementPouleService = require('../services/classementPouleService');
const pointsService = require('../services/pointsService');
const pdfService = require('../services/pdfService');
const { CLASSEMENTS_VALIDES } = require('../db/classementsValides');

// "Echelon" de la feuille de match officielle : liste des classements valides
// de la categorie, du plus fort au plus faible numeriquement (ex. categorie
// "80-75-70" -> "70, 75 et 80"). Sans objet pour les categories d'age
// (jeunes) : on affiche alors simplement le nom de la categorie.
function formaterEchelon(tournoi) {
  if (tournoi.categorie_type !== 'classement') return tournoi.categorie_nom;
  const categorie = categoriesDb.obtenirCategorie(tournoi.categorie_id);
  const valeurs = CLASSEMENTS_VALIDES.filter(
    (v) =>
      (categorie.borne_forte === null || categorie.borne_forte === undefined || v >= categorie.borne_forte) &&
      (categorie.borne_faible === null || categorie.borne_faible === undefined || v <= categorie.borne_faible)
  ).sort((a, b) => a - b);
  if (valeurs.length <= 1) return String(valeurs[0] ?? '');
  return `${valeurs.slice(0, -1).join(', ')} et ${valeurs[valeurs.length - 1]}`;
}

function chargerTournoi(req, res) {
  const tournoi = tournoisDb.obtenirTournoi(req.params.tournoiId);
  if (!tournoi) {
    res.status(404).render('erreur', { message: 'Tournoi introuvable.' });
    return null;
  }
  return tournoi;
}

router.get('/', (req, res) => {
  const tournoisDisponibles = tournoisDb.listerTousTournois();
  res.render('documents/vue', { titre: 'Documents', cheminActuel: req.path, tournoisDisponibles });
});

// --- Liste d'émargement -------------------------------------------------------
router.get('/emargement/:tournoiId', (req, res) => {
  const tournoi = chargerTournoi(req, res);
  if (!tournoi) return;
  const joueurs = presencesDb.listerPresencesTournoiParClub(tournoi.id, tournoi.competition_id, tournoi.categorie_id);
  pdfService.genererListeEmargement(res, tournoi, joueurs);
});

// --- Feuilles de matchs de poule (avec numéro(s) de table) --------------------
router.get('/feuilles-poules/:tournoiId', (req, res) => {
  const tournoi = chargerTournoi(req, res);
  if (!tournoi) return;
  const affectations = affectationsTableDb.listerAffectationsParPhase(tournoi.phase_id);
  const poules = poulesDb.listerPoulesAvecJoueurs(tournoi.id).map((poule) => ({
    ...poule,
    matchs: matchsPouleDb.listerMatchsPoule(poule.id),
    tables: affectations.filter((a) => a.poule_id === poule.id).map((a) => a.numero_table),
  }));
  const tournoiPourPdf = {
    ...tournoi,
    echelon: formaterEchelon(tournoi),
    categorieLabel: tournoi.categorie_type === 'classement' ? 'Adultes' : 'Jeunes',
  };
  pdfService.genererFeuillesPoules(res, tournoiPourPdf, poules);
});

// --- Tableaux finaux (Haut et/ou Bas, imprimables independamment) ---------------
function construireTours(tableau) {
  const matchs = matchsTableauDb.listerMatchs(tableau.id);
  const nbTours = Math.log2(tableau.taille);
  const tours = [];
  const avantTours = matchs.filter((m) => m.tour === 0);
  if (avantTours.length) tours.push({ numero: 0, matchs: avantTours });
  for (let tour = 1; tour <= nbTours; tour += 1) {
    tours.push({ numero: tour, matchs: matchs.filter((m) => m.tour === tour) });
  }
  return tours;
}

// Les deux tableaux ensemble (une page chacun) — conserve pour un
// telechargement complet en un clic.
router.get('/tableau/:tournoiId', (req, res) => {
  const tournoi = chargerTournoi(req, res);
  if (!tournoi) return;
  const tableauHaut = tableauxDb.obtenirTableau(tournoi.id, 'haut');
  if (!tableauHaut) return res.status(400).render('erreur', { message: 'Les tableaux finaux n\'ont pas encore été générés.' });
  const tableauBas = tableauxDb.obtenirTableau(tournoi.id, 'bas');

  pdfService.genererTableauxPdf(res, tournoi, {
    haut: construireTours(tableauHaut),
    bas: tableauBas ? construireTours(tableauBas) : null,
  });
});

// Tableau Haut seul, pour l'imprimer/le diffuser independamment du Bas.
router.get('/tableau/:tournoiId/haut', (req, res) => {
  const tournoi = chargerTournoi(req, res);
  if (!tournoi) return;
  const tableauHaut = tableauxDb.obtenirTableau(tournoi.id, 'haut');
  if (!tableauHaut) return res.status(400).render('erreur', { message: 'Le tableau Haut n\'a pas encore été généré.' });

  pdfService.genererTableauxPdf(res, tournoi, { haut: construireTours(tableauHaut), bas: null });
});

// Tableau Bas seul.
router.get('/tableau/:tournoiId/bas', (req, res) => {
  const tournoi = chargerTournoi(req, res);
  if (!tournoi) return;
  const tableauBas = tableauxDb.obtenirTableau(tournoi.id, 'bas');
  if (!tableauBas) return res.status(400).render('erreur', { message: 'Le tableau Bas n\'a pas encore été généré (poules de 3 uniquement, ou pas encore généré).' });

  pdfService.genererTableauxPdf(res, tournoi, { haut: null, bas: construireTours(tableauBas) });
});

// --- Classement -------------------------------------------------------------------
router.get('/classement/:tournoiId', (req, res) => {
  const tournoi = chargerTournoi(req, res);
  if (!tournoi) return;

  const inscritsAvecPresence = presencesDb.listerPresencesTournoi(tournoi.id, tournoi.competition_id, tournoi.categorie_id);
  const poulesAvecResultats = poulesDb.listerPoulesAvecJoueursEtPresence(tournoi.id).map((poule) => {
    const { classement } = classementPouleService.calculerClassementPoule(poule.joueurs);
    return { pouleId: poule.id, pouleNumero: poule.numero, classement };
  });
  const tableauHaut = tableauxDb.obtenirTableau(tournoi.id, 'haut');
  const tableauBas = tableauxDb.obtenirTableau(tournoi.id, 'bas');
  const matchsHaut = tableauHaut ? matchsTableauDb.listerMatchs(tableauHaut.id) : null;
  const matchsBas = tableauBas ? matchsTableauDb.listerMatchs(tableauBas.id) : null;

  const classement = pointsService.calculerClassementTournoi(tournoi, inscritsAvecPresence, poulesAvecResultats, matchsHaut, matchsBas);

  resultatsPointsDb.enregistrerPoints(
    tournoi.id,
    classement.map((c) => ({ joueurId: c.joueur.id, rang: c.rang, points: c.points, present: c.present }))
  );

  let classementCumule = null;
  const phasesLiees = [tournoi.phase_id, ...phasesDb.listerChainePhasesPrecedentes(tournoi.phase_id).map((p) => p.id)];
  const phaseSuivante = phasesDb.obtenirPhaseSuivante(tournoi.phase_id);
  if (phaseSuivante) phasesLiees.push(phaseSuivante.id);

  const tournoisAvecPoints = [...new Set(phasesLiees)]
    .map((phaseId) => tournoisDb.obtenirTournoiParPhaseCategorie(phaseId, tournoi.categorie_id))
    .filter(Boolean)
    .filter((t) => resultatsPointsDb.listerParTournoi(t.id).length > 0)
    .map((t) => ({ phaseNom: t.phase_nom, points: resultatsPointsDb.listerParTournoi(t.id) }));

  if (tournoisAvecPoints.length >= 2) {
    classementCumule = pointsService.calculerClassementCumule(tournoisAvecPoints);
  }

  pdfService.genererClassementPdf(
    res,
    tournoi,
    classement.filter((c) => c.joueur.sexe === 'H'),
    classement.filter((c) => c.joueur.sexe === 'F'),
    classementCumule ? classementCumule.filter((c) => c.joueur.sexe === 'H') : null,
    classementCumule ? classementCumule.filter((c) => c.joueur.sexe === 'F') : null
  );
});

module.exports = router;
