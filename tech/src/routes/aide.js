// ============================================================================
// Route - Pages d'aide pour l'organisateur (pas une doc technique) :
// /aide        guide illustre, pas a pas, dans l'ordre reel d'un tournoi. Ses
//              images se refont avec scripts/captures-guide.js ;
// /aide/detail toutes les regles et les cas particuliers.
// ============================================================================

const express = require('express');
const router = express.Router();

const { obtenirNombrePoulesMax } = require('../services/placementQualifiesReference');

router.get('/', (req, res) => {
  res.render('aide', { titre: 'Aide', cheminActuel: req.originalUrl });
});

router.get('/detail', (req, res) => {
  res.render('aide_detail', { titre: 'Aide détaillée', cheminActuel: req.originalUrl, nombrePoulesMax: obtenirNombrePoulesMax() });
});

module.exports = router;
