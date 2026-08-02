// ============================================================================
// Route - Émargement : confirmation de présence des joueurs le jour J
// (cas d'usage 3) — le tournoi actif (tour x groupe) determine seul les
// categories affichees : le tournoi adulte et le tournoi jeune sont
// completement scindes, toutes les categories du groupe actif sont
// affichees en meme temps. Saisie multiple par cases a cocher. Permet aussi
// de taguer un joueur "potentiellement absent" en amont (avertissement si 2
// dans la meme poule, visible sur la page Poules).
//
// Note : les inscriptions sont au niveau compétition+catégorie (pas par
// phase), donc un joueur inscrit au 1er tour apparaît automatiquement comme
// inscrit au 2nd tour (même compétition, même catégorie) — aucun report
// manuel n'est nécessaire. Seule la présence (par tournoi/phase) est propre
// à chaque tour, ce qui permet à un joueur d'être présent au 1er tour et
// absent au 2nd (ou l'inverse, en s'inscrivant directement au 2nd tour).
// ============================================================================

const express = require('express');
const router = express.Router();

const presencesDb = require('../db/requetes/presences');
const poulesDb = require('../db/requetes/poules');
const clubsDb = require('../db/requetes/clubs');
const categoriesDb = require('../db/requetes/categories');
const tournoisDb = require('../db/requetes/tournois');
const tirageService = require('../services/tirageService');
const indicateursCategorieService = require('../services/indicateursCategorieService');

const TYPE_PAR_GROUPE = { adultes: 'classement', jeunes: 'age' };

router.get('/', (req, res) => {
  const phase = res.locals.phaseActif;
  const groupe = res.locals.groupeActif;

  if (!phase || !groupe) {
    return res.render('emargement/liste', { titre: 'Émargement', cheminActuel: req.path, phase: null });
  }

  const typeGroupe = TYPE_PAR_GROUPE[groupe];
  const joueursGroupe = presencesDb.listerPresencesPhase(phase.id).filter((j) => j.categorie_type === typeGroupe);
  const tournoisGroupe = tournoisDb.listerTournoisParPhase(phase.id).filter((t) => t.categorie_type === typeGroupe);

  // Aperçu par catégorie, AVANT confirmation des présences : indicateurs de
  // composition (H/F, plus gros club/famille) et proposition de répartition
  // en poules en supposant que TOUS les inscrits viennent — donne une idée
  // du nombre de poules et de tables a prevoir avant meme l'émargement du
  // jour J. La génération réelle (poules.js) repartira, elle, des présents
  // effectivement confirmés.
  const categoriesApercu = tournoisGroupe.map((t) => {
    const inscritsCategorie = joueursGroupe.filter((j) => j.categorie_id === t.categorie_id);
    const decompositions = tirageService.calculerDecompositionsPoules(inscritsCategorie.length);
    return {
      categorieId: t.categorie_id,
      categorieNom: t.categorie_nom,
      indicateurs: indicateursCategorieService.calculerIndicateursCategorie(inscritsCategorie),
      decompositionParDefaut: tirageService.choisirDecompositionParDefaut(decompositions, t.taille_poule_cible),
    };
  });

  // Filtres : club + categorie (uniquement celles du groupe actif, le
  // tournoi adulte et le tournoi jeune etant completement scindes).
  const clubId = req.query.clubId ? Number(req.query.clubId) : null;
  const categorieId = req.query.categorieId ? Number(req.query.categorieId) : null;

  let joueurs = joueursGroupe;
  const clubs = clubsDb.listerClubs();
  const categoriesGroupe = categoriesDb.listerCategories().filter((c) => c.type === typeGroupe);

  if (clubId) joueurs = joueurs.filter((j) => j.club_id === clubId);
  if (categorieId) joueurs = joueurs.filter((j) => j.categorie_id === categorieId);

  // Tri (nom, club ou catégorie), ascendant/descendant — par defaut par
  // catégorie (regroupe les lignes d'une meme catégorie, comme avant).
  const tri = ['nom', 'club', 'categorie'].includes(req.query.tri) ? req.query.tri : 'categorie';
  const ordre = req.query.ordre === 'desc' ? 'desc' : 'asc';
  const cleTri = (j) => {
    if (tri === 'club') return (j.club_nom || '').toLowerCase();
    if (tri === 'categorie') return j.categorie_ordre;
    return `${j.nom} ${j.prenom}`.toLowerCase();
  };
  joueurs.sort((a, b) => {
    const [valA, valB] = [cleTri(a), cleTri(b)];
    const cmp = valA < valB ? -1 : valA > valB ? 1 : 0;
    return ordre === 'desc' ? -cmp : cmp;
  });

  res.render('emargement/liste', {
    titre: 'Émargement',
    cheminActuel: req.path,
    phase,
    groupe,
    joueurs,
    clubs,
    categoriesGroupe,
    categoriesApercu,
    clubId,
    categorieId,
    tri,
    ordre,
    nbPresents: joueurs.filter((j) => j.present).length,
  });
});

// Sauvegarde immediate au clic d'un seul signal (present / potentiel /
// absent) pour un seul joueur — remplace l'ancienne saisie groupee avec
// bouton "Enregistrer" en bas de page (gênant sur une longue liste). Repond
// en JSON avec l'etat exact des 3 signaux apres ecriture : une action peut en
// affecter une autre cote base (ex. taguer "potentiellement absent" force
// present=1, cf. presencesDb), le client doit donc relire plutot que deviner.
router.post('/statut', (req, res) => {
  const tournoiId = Number(req.body.tournoiId);
  const joueurId = Number(req.body.joueurId);
  const champ = req.body.champ;
  const valeur = Boolean(req.body.valeur);

  if (champ === 'present') {
    presencesDb.definirPresence(tournoiId, joueurId, valeur);
  } else if (champ === 'potentiel') {
    presencesDb.definirPotentiellementAbsent(tournoiId, joueurId, valeur);
  } else if (champ === 'absent') {
    presencesDb.definirAbsent(tournoiId, joueurId, valeur);
    if (valeur) poulesDb.retirerJoueurDesPoulesNonValidees(tournoiId, joueurId);
  } else {
    return res.status(400).json({ erreur: 'Champ inconnu.' });
  }

  res.json(presencesDb.obtenirPresenceJoueur(tournoiId, joueurId));
});

module.exports = router;
