// ============================================================================
// Route - Statistiques : vue d'ensemble de la base (joueurs/clubs) + taux de
// présence/absentéisme du tournoi actif
// ============================================================================

const express = require('express');
const router = express.Router();

const statsDb = require('../db/requetes/statistiques');
const presencesDb = require('../db/requetes/presences');
const statistiquesService = require('../services/statistiquesService');

const TYPE_PAR_GROUPE = { adultes: 'classement', jeunes: 'age' };

router.get('/', (req, res) => {
  const global = {
    joueurs: statsDb.compterJoueurs(),
    clubs: statsDb.compterClubs(),
    parClub: statsDb.compterJoueursParClub(),
    parSexe: statsDb.compterJoueursParSexe(),
  };

  const phase = res.locals.phaseActif;
  const groupe = res.locals.groupeActif;
  let statsTournoi = null;
  if (phase && groupe) {
    const typeGroupe = TYPE_PAR_GROUPE[groupe];
    const lignesPresence = presencesDb.listerPresencesPhase(phase.id).filter((l) => l.categorie_type === typeGroupe);
    statsTournoi = statistiquesService.calculerStatsPresencePhase(lignesPresence);
  }

  res.render('statistiques/vue', {
    titre: 'Statistiques',
    cheminActuel: req.path,
    global,
    phase,
    groupe,
    statsTournoi,
  });
});

module.exports = router;
