// ============================================================================
// Route - Clubs : gestion (créer/modifier/supprimer), personne référente,
// suivi "joueurs saisis" et documents d'engagement déposés par club — tout
// sur une seule page (cf. discussion : plus de page "Engagements" séparée).
// ============================================================================

const express = require('express');
const router = express.Router();

const clubsDb = require('../db/requetes/clubs');
const clubsTraitementDb = require('../db/requetes/clubsTraitement');
const engagementsClubsDb = require('../db/requetes/engagementsClubs');
const engagementsClubsService = require('../services/engagementsClubsService');

router.get('/', (req, res) => {
  const phase = res.locals.phaseActif;

  const engagementsParClub = phase ? new Map(engagementsClubsDb.listerEngagementsParPhase(phase.id).map((e) => [e.club_id, e])) : null;
  const traitementsParClub = phase
    ? new Map(clubsTraitementDb.listerTraitementsParCompetition(phase.competition_id).map((t) => [t.club_id, Boolean(t.traite)]))
    : null;

  const clubs = clubsDb.listerClubs().map((c) => ({
    ...c,
    nbJoueurs: clubsDb.compterJoueursDuClub(c.id),
    engagement: engagementsParClub ? engagementsParClub.get(c.id) || null : null,
    traite: traitementsParClub ? traitementsParClub.get(c.id) || false : false,
  }));

  res.render('clubs/liste', { titre: 'Clubs', cheminActuel: req.path, clubs, phase });
});

router.post('/', (req, res) => {
  const nom = (req.body.nom || '').trim();
  if (nom) clubsDb.creerClub(nom);
  res.redirect('/clubs');
});

router.post('/:id', (req, res) => {
  const nom = (req.body.nom || '').trim();
  if (nom) clubsDb.modifierClub(req.params.id, nom, req.body.referent);
  res.redirect('/clubs');
});

router.post('/:id/supprimer', (req, res) => {
  clubsDb.supprimerClub(req.params.id);
  res.redirect('/clubs');
});

// --- Suivi "joueurs saisis" (par club x compétition active) -----------------
router.post('/:id/traite', (req, res) => {
  const phase = res.locals.phaseActif;
  if (phase) clubsTraitementDb.definirTraitement(req.params.id, phase.competition_id, req.body.traite === 'on');
  res.redirect('/clubs');
});

// --- Compatibilité : l'ancienne page dédiée "Engagements" est désormais
// fusionnée directement dans /clubs. ------------------------------------------
router.get('/engagements', (req, res) => res.redirect('/clubs'));

// --- Documents d'engagement déposés par club, pour le tour actif ------------
router.post('/:clubId/engagements', (req, res) => {
  const phase = res.locals.phaseActif;
  if (!phase) return res.redirect('/clubs');

  engagementsClubsService.uploadEngagement.single('fichier')(req, res, (erreur) => {
    if (erreur || !req.file) return res.redirect('/clubs');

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
    res.redirect('/clubs');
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
  res.redirect('/clubs');
});

module.exports = router;
