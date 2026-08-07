// ============================================================================
// Route - Clubs : gestion (créer/modifier/supprimer) et suivi des documents
// d'engagement déposés par club (centralisation, sans analyse automatique)
// ============================================================================

const express = require('express');
const router = express.Router();

const clubsDb = require('../db/requetes/clubs');
const engagementsClubsDb = require('../db/requetes/engagementsClubs');
const engagementsClubsService = require('../services/engagementsClubsService');

router.get('/', (req, res) => {
  const clubs = clubsDb.listerClubs().map((c) => ({ ...c, nbJoueurs: clubsDb.compterJoueursDuClub(c.id) }));
  res.render('clubs/liste', { titre: 'Clubs', cheminActuel: req.path, clubs });
});

router.post('/', (req, res) => {
  const nom = (req.body.nom || '').trim();
  if (nom) clubsDb.creerClub(nom);
  res.redirect('/clubs');
});

router.post('/:id', (req, res) => {
  const nom = (req.body.nom || '').trim();
  if (nom) clubsDb.modifierClub(req.params.id, nom);
  res.redirect('/clubs');
});

router.post('/:id/supprimer', (req, res) => {
  clubsDb.supprimerClub(req.params.id);
  res.redirect('/clubs');
});

// --- Suivi des engagements (documents déposés par club, pour le tour actif) --
router.get('/engagements', (req, res) => {
  const phase = res.locals.phaseActif;
  if (!phase) {
    return res.render('clubs/engagements', { titre: 'Engagements', cheminActuel: req.path, phase: null });
  }

  const clubsConcernes = clubsDb.listerClubsAvecInscriptionCompetition(phase.competition_id);
  const engagementsParClub = new Map(engagementsClubsDb.listerEngagementsParPhase(phase.id).map((e) => [e.club_id, e]));
  const clubs = clubsConcernes.map((c) => ({ ...c, engagement: engagementsParClub.get(c.id) || null }));

  res.render('clubs/engagements', {
    titre: 'Engagements',
    cheminActuel: req.path,
    phase,
    clubsAvecEngagement: clubs.filter((c) => c.engagement),
    clubsSansEngagement: clubs.filter((c) => !c.engagement),
  });
});

router.post('/:clubId/engagements', (req, res) => {
  const phase = res.locals.phaseActif;
  if (!phase) return res.redirect('/clubs/engagements');

  engagementsClubsService.uploadEngagement.single('fichier')(req, res, (erreur) => {
    if (erreur || !req.file) return res.redirect('/clubs/engagements');

    const existant = engagementsClubsDb.obtenirEngagement(req.params.clubId, phase.id);
    if (existant) engagementsClubsService.supprimerFichierEngagement(req.params.clubId, existant.nom_fichier_stocke);

    engagementsClubsDb.enregistrerEngagement({
      clubId: Number(req.params.clubId),
      phaseId: phase.id,
      nomFichierOriginal: req.file.originalname,
      nomFichierStocke: req.file.filename,
      typeMime: req.file.mimetype,
      tailleOctets: req.file.size,
    });
    res.redirect('/clubs/engagements');
  });
});

router.get('/engagements/:clubId/:phaseId/telecharger', (req, res) => {
  const engagement = engagementsClubsDb.obtenirEngagement(req.params.clubId, req.params.phaseId);
  if (!engagement) return res.render('erreur', { message: 'Document introuvable.', cheminActuel: req.path });
  res.download(engagementsClubsService.cheminComplet(req.params.clubId, engagement.nom_fichier_stocke), engagement.nom_fichier_original);
});

router.post('/engagements/:clubId/:phaseId/supprimer', (req, res) => {
  const engagement = engagementsClubsDb.obtenirEngagement(req.params.clubId, req.params.phaseId);
  if (engagement) {
    engagementsClubsService.supprimerFichierEngagement(req.params.clubId, engagement.nom_fichier_stocke);
    engagementsClubsDb.supprimerEngagement(req.params.clubId, req.params.phaseId);
  }
  res.redirect('/clubs/engagements');
});

module.exports = router;
