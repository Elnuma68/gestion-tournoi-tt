// ============================================================================
// Route - Mode demonstration (montee uniquement dans ce mode, cf. server.js)
// ============================================================================

const express = require('express');
const router = express.Router();

const demoService = require('../services/demoService');

router.post('/recommencer', (req, res) => {
  // Rendu AVANT d'effacer : la page a besoin de la base (tournoi actif...).
  res.render('demo_recommencee', { titre: 'Démonstration remise à zéro' }, (erreur, html) => {
    demoService.effacerBaseDemo();
    res.send(erreur ? 'Demonstration remise a zero. Relancez GestionTournoi-Demo.bat.' : html);
    setTimeout(() => process.exit(demoService.CODE_RELANCE), 300);
  });
});

module.exports = router;
