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
const { envoyerErreur } = require('../services/erreurService');

const GROUPES_VALIDES = ['adultes', 'jeunes'];

router.get('/', (req, res) => {
  const phase = res.locals.phaseActif;

  // Un club avec des adultes ET des jeunes depose 2 fichiers distincts pour
  // le meme tour — cle par "clubId-groupe", pas juste clubId.
  const engagementsParClubEtGroupe = phase
    ? new Map(engagementsClubsDb.listerEngagementsParPhase(phase.id).map((e) => [`${e.club_id}-${e.groupe}`, e]))
    : null;
  const traitementsParClub = phase
    ? new Map(clubsTraitementDb.listerTraitementsParPhase(phase.id).map((t) => [t.club_id, Boolean(t.traite)]))
    : null;

  const clubs = clubsDb.listerClubs().map((c) => ({
    ...c,
    nbJoueurs: clubsDb.compterJoueursDuClub(c.id),
    // Tient compte du tournoi actif (ce TOUR precis) — null si aucun n'est
    // selectionne, la notion d'inscription n'ayant alors pas de sens.
    nbInscrits: phase ? clubsDb.compterInscritsDuClub(c.id, phase.id) : null,
    engagementAdultes: engagementsParClubEtGroupe ? engagementsParClubEtGroupe.get(`${c.id}-adultes`) || null : null,
    engagementJeunes: engagementsParClubEtGroupe ? engagementsParClubEtGroupe.get(`${c.id}-jeunes`) || null : null,
    traite: traitementsParClub ? traitementsParClub.get(c.id) || false : false,
  }));

  res.render('clubs/liste', { titre: 'Clubs', cheminActuel: req.originalUrl, clubs, phase, clubsEnDouble: clubsDb.listerClubsEnDouble() });
});

router.post('/', (req, res) => {
  const nom = (req.body.nom || '').trim();
  const existant = clubsDb.trouverClubParNom(nom);
  if (existant) return envoyerErreur(req, res, `Ce club existe déjà : « ${existant.nom} ».`);
  if (nom) clubsDb.creerClub(nom);
  res.redirect('/clubs');
});

const CODES_FICHIER_OUVERT = ['EBUSY', 'EPERM', 'EACCES'];

// IMPORTANT : declaree avant '/:id', qui prendrait "fusionner" pour un id.
router.post('/fusionner', (req, res) => {
  try {
    const refus = engagementsClubsService.fusionnerClubs(Number(req.body.sourceId), Number(req.body.cibleId));
    if (refus) return envoyerErreur(req, res, refus);
  } catch (erreur) {
    if (!CODES_FICHIER_OUVERT.includes(erreur.code)) throw erreur;
    return envoyerErreur(req, res, "Les clubs n'ont pas été fusionnés : l'un de leurs documents est ouvert dans un autre programme. Fermez-le, puis recommencez.", 500);
  }
  res.redirect('/clubs');
});

router.post('/:id', (req, res) => {
  const nom = (req.body.nom || '').trim();
  if (nom && clubsDb.obtenirClub(req.params.id)) {
    try {
      engagementsClubsService.renommerClub(req.params.id, nom, req.body.referent);
    } catch (erreur) {
      if (erreur.code === 'SQLITE_CONSTRAINT_UNIQUE') return envoyerErreur(req, res, `Un autre club s'appelle déjà « ${nom} ».`);
      if (!CODES_FICHIER_OUVERT.includes(erreur.code)) throw erreur;
      return envoyerErreur(req, res, "Le club n'a pas été renommé : l'un de ses documents est ouvert dans un autre programme. Fermez-le, puis recommencez.", 500);
    }
  }
  res.redirect('/clubs');
});

router.post('/:id/supprimer', (req, res) => {
  clubsDb.supprimerClub(req.params.id);
  res.redirect('/clubs');
});

// --- Suivi "joueurs saisis" (par club x TOUR actif) --------------------------
router.post('/:id/traite', (req, res) => {
  const phase = res.locals.phaseActif;
  if (phase) clubsTraitementDb.definirTraitement(req.params.id, phase.id, req.body.traite === 'on');
  res.redirect('/clubs');
});

// --- Compatibilité : l'ancienne page dédiée "Engagements" est désormais
// fusionnée directement dans /clubs. ------------------------------------------
router.get('/engagements', (req, res) => res.redirect('/clubs'));

// --- Documents d'engagement déposés par club, par tour ET par groupe --------
// (adultes/jeunes) : un club avec les deux dépose 2 fichiers distincts pour
// le même tour, cf. discussion.
router.post('/:clubId/engagements/:groupe', (req, res) => {
  const phase = res.locals.phaseActif;
  const groupe = req.params.groupe;
  if (!phase || !GROUPES_VALIDES.includes(groupe)) return res.redirect('/clubs');

  engagementsClubsService.uploadEngagement.single('fichier')(req, res, (erreur) => {
    if (erreur || !req.file) return res.redirect('/clubs');

    const existant = engagementsClubsDb.obtenirEngagement(req.params.clubId, phase.id, groupe);
    if (existant) engagementsClubsService.supprimerFichierEngagement(req.params.clubId, existant.nom_fichier_stocke);

    engagementsClubsDb.enregistrerEngagement({
      clubId: Number(req.params.clubId),
      phaseId: phase.id,
      groupe,
      nomFichierOriginal: req.file.originalname,
      nomFichierStocke: req.file.filename,
      typeMime: req.file.mimetype,
      tailleOctets: req.file.size,
    });
    res.redirect('/clubs');
  });
});

router.get('/engagements/:clubId/:phaseId/:groupe/telecharger', (req, res) => {
  const engagement = engagementsClubsDb.obtenirEngagement(req.params.clubId, req.params.phaseId, req.params.groupe);
  if (!engagement) return envoyerErreur(req, res, 'Document introuvable.', 404);
  res.download(engagementsClubsService.cheminComplet(req.params.clubId, engagement.nom_fichier_stocke), engagement.nom_fichier_original);
});

router.post('/engagements/:clubId/:phaseId/:groupe/supprimer', (req, res) => {
  const engagement = engagementsClubsDb.obtenirEngagement(req.params.clubId, req.params.phaseId, req.params.groupe);
  if (engagement) {
    engagementsClubsService.supprimerFichierEngagement(req.params.clubId, engagement.nom_fichier_stocke);
    engagementsClubsDb.supprimerEngagement(req.params.clubId, req.params.phaseId, req.params.groupe);
  }
  res.redirect('/clubs');
});

module.exports = router;
