// ============================================================================
// Route - Pilotage : tables, prochains matchs, saisie des resultats et alertes
// sur une seule page, pour ne plus passer de Poules a Tables et Tableaux
// pendant le tournoi. Hormis "Remplir les tables libres", chaque action appelle
// la route existante avec un champ "retour" qui ramene ici.
// ============================================================================

const express = require('express');
const router = express.Router();

const { construireDonneesPilotage, remplirTablesLibres } = require('../services/pilotageService');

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

router.post('/remplir', (req, res) => {
  const phase = res.locals.phaseActif;
  const groupe = res.locals.groupeActif;
  if (phase && groupe) remplirTablesLibres(phase, TYPE_PAR_GROUPE[groupe]);
  res.redirect('/pilotage');
});

module.exports = router;
