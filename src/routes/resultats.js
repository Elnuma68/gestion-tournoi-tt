// ============================================================================
// Route - Résultats : classement du tournoi (H/F séparés), points par tour,
// et classement cumulé sur les 2 tours (cas d'usage 6)
// ============================================================================

const express = require('express');
const router = express.Router();

const tournoisDb = require('../db/requetes/tournois');
const phasesDb = require('../db/requetes/phases');
const poulesDb = require('../db/requetes/poules');
const tableauxDb = require('../db/requetes/tableaux');
const matchsTableauDb = require('../db/requetes/matchsTableau');
const presencesDb = require('../db/requetes/presences');
const resultatsPointsDb = require('../db/requetes/resultatsPoints');
const classementPouleService = require('../services/classementPouleService');
const pointsService = require('../services/pointsService');
const { categorieEntierementTerminee } = require('../services/arbreTableauService');
const { calculerPodiumHaut, calculerPodiumBas } = require('../services/podiumService');

function calculerResultatsPoules(tournoiId) {
  return poulesDb.listerPoulesAvecJoueursEtPresence(tournoiId).map((poule) => {
    const { classement } = classementPouleService.calculerClassementPoule(poule.joueurs);
    return { pouleId: poule.id, pouleNumero: poule.numero, classement };
  });
}

function obtenirMatchsBracket(tournoiId, typeBracket) {
  const tableau = tableauxDb.obtenirTableau(tournoiId, typeBracket);
  return tableau ? matchsTableauDb.listerMatchs(tableau.id) : null;
}

const TYPE_PAR_GROUPE = { adultes: 'classement', jeunes: 'age' };

router.get('/', (req, res) => {
  const phase = res.locals.phaseActif;
  const groupe = res.locals.groupeActif;

  if (!phase || !groupe) {
    return res.render('resultats/vue', { titre: 'Résultats', cheminActuel: '/resultats', phase: null });
  }

  // Le classement se calcule categorie par categorie : on garde ici un
  // selecteur de categorie, mais restreint aux categories du groupe actif
  // (le tournoi adulte et le tournoi jeune sont completement scindes).
  const typeGroupe = TYPE_PAR_GROUPE[groupe];
  const tournoisDuPhase = tournoisDb.listerTournoisParPhase(phase.id).filter((t) => t.categorie_type === typeGroupe);
  if (!tournoisDuPhase.length) {
    return res.render('resultats/vue', { titre: 'Résultats', cheminActuel: '/resultats', phase, groupe, tournoisDuPhase: [], tournoi: null });
  }

  const categorieId = req.query.categorieId ? Number(req.query.categorieId) : tournoisDuPhase[0].categorie_id;
  const tournoi = tournoisDuPhase.find((t) => t.categorie_id === categorieId) || tournoisDuPhase[0];

  const tournoiId = tournoi.id;

  const inscritsAvecPresence = presencesDb.listerPresencesTournoi(tournoiId, tournoi.competition_id, tournoi.categorie_id);
  const poulesAvecResultats = calculerResultatsPoules(tournoiId);
  const matchsHaut = obtenirMatchsBracket(tournoiId, 'haut');
  const matchsBas = obtenirMatchsBracket(tournoiId, 'bas');

  const classement = pointsService.calculerClassementTournoi(tournoi, inscritsAvecPresence, poulesAvecResultats, matchsHaut, matchsBas);

  // Persiste les points (recalcul complet a chaque affichage : idempotent et
  // toujours a jour, necessaire pour le cumul inter-tours).
  resultatsPointsDb.enregistrerPoints(
    tournoiId,
    classement.map((c) => ({ joueurId: c.joueur.id, rang: c.rang, points: c.points, present: c.present }))
  );

  // Classement cumulé sur les 2 tours, si l'autre tour existe déjà.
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

  // Categorie terminee (Haut ET Bas s'il existe) : meme regle partagee que
  // /tableaux et /documents (cf. arbreTableauService.categorieEntierementTerminee)
  // — permet d'afficher ici le bouton "Terminer la categorie", et de
  // desactiver les boutons PDF tant que ce n'est pas fini (un classement
  // final ne doit jamais etre telechargeable avant l'heure). Les podiums,
  // eux, sont INDEPENDANTS l'un de l'autre : chacun apparait des que SA
  // PROPRE finale (Haut ou Bas) est jouee, sans attendre l'autre bracket —
  // meme regle que l'ecran salle, cf. services/podiumService.
  const categorieTerminee = categorieEntierementTerminee(tournoiId);
  const podiumHaut = calculerPodiumHaut(tournoi);
  const podiumBas = calculerPodiumBas(tournoi);

  res.render('resultats/vue', {
    titre: 'Résultats',
    cheminActuel: '/resultats',
    phase,
    groupe,
    tournoisDuPhase,
    tournoi,
    classement,
    classementHommes: classement.filter((c) => c.joueur.sexe === 'H'),
    classementFemmes: classement.filter((c) => c.joueur.sexe === 'F'),
    tableauxGeneres: Boolean(matchsHaut),
    classementCumule,
    classementCumuleHommes: classementCumule ? classementCumule.filter((c) => c.joueur.sexe === 'H') : null,
    classementCumuleFemmes: classementCumule ? classementCumule.filter((c) => c.joueur.sexe === 'F') : null,
    categorieTerminee,
    masqueEcranSalle: Boolean(tournoi.masque_ecran_salle),
    podiumHaut,
    podiumBas,
  });
});

module.exports = router;
