// ============================================================================
// Route - Statistiques : vue d'ensemble de la base (joueurs/clubs) + taux de
// présence/absentéisme du tour actif.
//
// Volontairement COMMUNE aux groupes (Adultes/Jeunes) et à toutes les
// catégories — seuls le tour (phase) et la saison font varier les chiffres,
// pas le groupe actuellement sélectionné dans le bandeau (contrairement aux
// autres pages de l'appli). On utilise donc phaseActif mais on ignore
// groupeActif pour le calcul : presencesDb.listerPresencesPhase(phase.id)
// renvoie deja les deux groupes confondus.
// ============================================================================

const express = require('express');
const router = express.Router();

const statsDb = require('../db/requetes/statistiques');
const presencesDb = require('../db/requetes/presences');
const phasesDb = require('../db/requetes/phases');
const statistiquesService = require('../services/statistiquesService');

router.get('/', (req, res) => {
  const global = {
    joueurs: statsDb.compterJoueurs(),
    clubs: statsDb.compterClubs(),
    parClub: statsDb.compterJoueursParClub(),
    parSexe: statsDb.compterJoueursParSexe(),
  };

  const phase = res.locals.phaseActif;
  let statsTournoi = null;
  let comparaisonToursPrecedents = null;
  let phasePrecedente = null;

  if (phase) {
    const lignesPresence = presencesDb.listerPresencesPhase(phase.id);
    statsTournoi = statistiquesService.calculerStatsPresencePhase(lignesPresence);

    // Comparaison avec le tour precedent (ex. 1er tour -> 2nd tour) si la
    // phase active en a un — sans objet pour un 1er tour isole.
    if (phase.phase_precedente_id) {
      phasePrecedente = phasesDb.obtenirPhaseDetaillee(phase.phase_precedente_id);
      if (phasePrecedente) {
        const lignesPrecedentes = presencesDb.listerPresencesPhase(phasePrecedente.id);
        comparaisonToursPrecedents = statistiquesService.calculerComparaisonDeuxTours(lignesPresence, lignesPrecedentes);
      }
    }
  }

  res.render('statistiques/vue', {
    titre: 'Statistiques',
    cheminActuel: req.originalUrl,
    global,
    phase,
    statsTournoi,
    phasePrecedente,
    comparaisonToursPrecedents,
  });
});

module.exports = router;
