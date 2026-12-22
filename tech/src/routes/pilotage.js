// ============================================================================
// Route - Pilotage : tables, prochains matchs, saisie des resultats et alertes
// sur une seule page, pour ne plus passer de Poules a Tables et Tableaux
// pendant le tournoi. Affichage seul : chaque action appelle la route existante
// avec un champ "retour" qui ramene ici.
// ============================================================================

const express = require('express');
const router = express.Router();

const { construireDonneesPilotage } = require('../services/pilotageService');

const TYPE_PAR_GROUPE = { adultes: 'classement', jeunes: 'age' };

router.get('/', (req, res) => {
  const phase = res.locals.phaseActif;
  const groupe = res.locals.groupeActif;
  const commun = { titre: 'Pilotage', cheminActuel: '/pilotage' };

  if (!phase || !groupe) return res.render('pilotage/vue', { ...commun, phase: null });

  res.render('pilotage/vue', {
    ...commun,
    phase,
    erreur: req.query.erreur || null,
    ...construireDonneesPilotage(phase, TYPE_PAR_GROUPE[groupe]),
  });
});

module.exports = router;
