// ============================================================================
// Route - Page d'aide : documentation fonctionnelle pour l'organisateur
// (pas une doc technique — explique comment utiliser l'application, dans
// l'ordre reel d'un jour de tournoi).
// ============================================================================

const express = require('express');
const router = express.Router();

const { obtenirNombrePoulesMax } = require('../services/placementQualifiesReference');

router.get('/', (req, res) => {
  res.render('aide', { titre: 'Aide', cheminActuel: req.originalUrl, nombrePoulesMax: obtenirNombrePoulesMax() });
});

module.exports = router;
