// ============================================================================
// Route - Selection du tournoi actif : un TOUR (1er/2nd) x un GROUPE
// (Adultes/Jeunes), persistee via 2 cookies (phaseActifId + groupeActif).
//
// Le tournoi adulte et le tournoi jeune d'un meme tour sont completement
// scindes (jours differents, joueurs differents — un poussin/benjamin ne
// peut de toute facon jamais participer a un tournoi adulte, cf.
// categorieService). L'organisateur choisit donc explicitement l'un des 4
// tournois possibles par competition (1er tour Adultes, 1er tour Jeunes,
// 2nd tour Adultes, 2nd tour Jeunes) ; ce choix est ensuite applique
// automatiquement a toutes les pages sans avoir a le reselectionner.
// ============================================================================

const express = require('express');
const router = express.Router();

const phasesDb = require('../db/requetes/phases');
const tournoiActifService = require('../services/tournoiActifService');
const { envoyerErreur } = require('../services/erreurService');

const COOKIE_OPTIONS = { httpOnly: true, sameSite: 'lax', maxAge: 1000 * 60 * 60 * 24 * 365 };
const LIBELLE_GROUPE = tournoiActifService.LIBELLE_GROUPE;

router.get('/', (req, res) => {
  const saisonId = req.query.saison ? Number(req.query.saison) : null;

  res.render('tournoi_actif', {
    titre: 'Choisir le tournoi actif',
    cheminActuel: req.originalUrl,
    groupesParCompetition: tournoiActifService.construireGroupesParCompetition(saisonId),
    saisonId,
    retour: req.query.retour || '/',
  });
});

router.post('/:phaseId/:groupe', (req, res) => {
  const phase = phasesDb.obtenirPhaseDetaillee(req.params.phaseId);
  if (!phase) return envoyerErreur(req, res, 'Tour introuvable.', 404);
  if (!LIBELLE_GROUPE[req.params.groupe]) return envoyerErreur(req, res, 'Groupe invalide.');

  res.cookie('phaseActifId', String(phase.id), COOKIE_OPTIONS);
  res.cookie('groupeActif', req.params.groupe, COOKIE_OPTIONS);
  res.redirect(req.body.retour || '/');
});

// Selecteur rapide (menu deroulant directement dans le bandeau de nav, cf.
// entete.ejs) : meme effet que POST /:phaseId/:groupe mais recoit les deux
// valeurs combinees en une seule (option value="phaseId:groupe") pour rester
// un simple <select> auto-soumis, sans JS de reecriture d'URL.
router.post('/rapide', (req, res) => {
  const [phaseId, groupe] = String(req.body.choix || '').split(':');
  const phase = phasesDb.obtenirPhaseDetaillee(phaseId);
  if (!phase || !LIBELLE_GROUPE[groupe]) return res.redirect(req.body.retour || '/');

  res.cookie('phaseActifId', String(phase.id), COOKIE_OPTIONS);
  res.cookie('groupeActif', groupe, COOKIE_OPTIONS);
  res.redirect(req.body.retour || '/');
});

router.post('/effacer/tout', (req, res) => {
  res.clearCookie('phaseActifId');
  res.clearCookie('groupeActif');
  res.redirect(req.body.retour || '/');
});

module.exports = router;
