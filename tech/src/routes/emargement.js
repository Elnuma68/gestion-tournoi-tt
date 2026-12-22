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
const { envoyerErreur } = require('../services/erreurService');
const poulesDb = require('../db/requetes/poules');
const clubsDb = require('../db/requetes/clubs');
const categoriesDb = require('../db/requetes/categories');
const tournoisDb = require('../db/requetes/tournois');
const tirageService = require('../services/tirageService');
const indicateursCategorieService = require('../services/indicateursCategorieService');
const pdfService = require('../services/pdfService');
const { filtrerParNomOuLicence } = require('../services/rechercheJoueurService');

const TYPE_PAR_GROUPE = { adultes: 'classement', jeunes: 'age' };

// Joueurs que "Tout marquer present" peut modifier.
const sansStatut = (j) => !j.present && !j.absent && !j.potentiellement_absent;

router.get('/', (req, res) => {
  const phase = res.locals.phaseActif;
  const groupe = res.locals.groupeActif;

  if (!phase || !groupe) {
    return res.render('emargement/liste', { titre: 'Émargement', cheminActuel: req.originalUrl, phase: null });
  }

  const typeGroupe = TYPE_PAR_GROUPE[groupe];
  const joueursGroupe = presencesDb.listerPresencesPhase(phase.id).filter((j) => j.categorie_type === typeGroupe);
  const tournoisGroupe = tournoisDb.listerTournoisParPhase(phase.id).filter((t) => t.categorie_type === typeGroupe);

  // Aperçu par catégorie, AVANT confirmation des présences : indicateurs de
  // composition (H/F, plus gros club/famille) et scénario IDÉAL de
  // répartition en poules en supposant que TOUS les inscrits viennent —
  // donne une idée du nombre de poules et de tables a prevoir avant meme
  // l'émargement du jour J. La génération réelle (poules.js) repartira, elle,
  // des présents effectivement confirmés, et laisse l'organisateur choisir
  // parmi toutes les répartitions valides (pas seulement l'idéal montré ici).
  //
  // "Idéal" = la répartition qui tient dans les tables réellement
  // disponibles (nombre_tables) ET qui, parmi celles-ci, minimise le nombre
  // de poules (donc de poules de 3 à partager) — PAS simplement la
  // répartition avec le moins de poules dans l'absolu : celle-ci peut tres
  // bien depasser le nombre de tables (ex. 72 joueurs / 16 tables : la
  // repartition la plus compacte, 18 poules de 4, demanderait 18 tables,
  // alors que 20 poules — 12 de 4 + 8 de 3 partagees 2 par 2 — tiennent
  // exactement dans les 16 tables). Reutilise choisirDecompositionParDefaut
  // (page Poules) en forçant cible=4 : meme logique de priorite "tient dans
  // les tables d'abord", mais sans tenir compte de la taille de poule cible
  // du tournoi (qui n'a pas sa place dans un simple aperçu de planification).
  const categoriesApercu = tournoisGroupe.map((t) => {
    const inscritsCategorie = joueursGroupe.filter((j) => j.categorie_id === t.categorie_id);
    const decompositions = tirageService.calculerDecompositionsPoules(inscritsCategorie.length);
    const capaciteMax = tirageService.capaciteMaxJoueurs(tirageService.obtenirNombrePoulesMax(), phase.nombre_tables);
    return {
      categorieId: t.categorie_id,
      categorieNom: t.categorie_nom,
      indicateurs: indicateursCategorieService.calculerIndicateursCategorie(inscritsCategorie),
      decompositionIdeale: tirageService.choisirDecompositionParDefaut(decompositions, 4, phase.nombre_tables),
      depassePlafondPoules: inscritsCategorie.length > capaciteMax,
    };
  });

  // Filtres : club + categorie (uniquement celles du groupe actif, le
  // tournoi adulte et le tournoi jeune etant completement scindes) + statut
  // de presence (memes 3 etats que les pastilles de la colonne Statut).
  const clubId = req.query.clubId ? Number(req.query.clubId) : null;
  const categorieId = req.query.categorieId ? Number(req.query.categorieId) : null;
  const statutFiltre = ['present', 'potentiel', 'absent'].includes(req.query.statutFiltre) ? req.query.statutFiltre : null;

  const recherche = String(req.query.recherche || '').trim();

  let joueurs = filtrerParNomOuLicence(joueursGroupe, recherche);
  const clubs = clubsDb.listerClubs();
  const categoriesGroupe = categoriesDb.listerCategories().filter((c) => c.type === typeGroupe);

  if (clubId) joueurs = joueurs.filter((j) => j.club_id === clubId);
  if (categorieId) joueurs = joueurs.filter((j) => j.categorie_id === categorieId);

  // Comptes par statut CALCULES AVANT le filtre de statut lui-meme (mais
  // apres recherche/club/categorie) : affiches a cote de chaque pastille de filtre,
  // ils doivent refleter "combien si je clique ce filtre", pas le resultat
  // deja filtre. Un joueur "potentiellement absent" ne compte pas aussi
  // comme absent s'il a ensuite ete confirme absent pour de bon (meme regle
  // que statistiquesService.calculerStatsPresencePhase).
  const comptesStatut = {
    present: joueurs.filter((j) => j.present).length,
    potentiel: joueurs.filter((j) => j.potentiellement_absent && !j.absent).length,
    absent: joueurs.filter((j) => j.absent).length,
  };

  if (statutFiltre === 'present') joueurs = joueurs.filter((j) => j.present);
  else if (statutFiltre === 'potentiel') joueurs = joueurs.filter((j) => j.potentiellement_absent && !j.absent);
  else if (statutFiltre === 'absent') joueurs = joueurs.filter((j) => j.absent);

  // Tri (nom, club, catégorie ou statut de présence), ascendant/descendant —
  // par defaut par catégorie (regroupe les lignes d'une meme catégorie,
  // comme avant). Le tri par statut regroupe d'abord les non-renseignes puis
  // les potentiellement absents (les deux cas qui demandent une action de
  // l'organisateur), avant les absents et enfin les presents confirmes.
  const tri = ['nom', 'club', 'categorie', 'statut'].includes(req.query.tri) ? req.query.tri : 'categorie';
  const ordre = req.query.ordre === 'desc' ? 'desc' : 'asc';
  const RANG_STATUT = { nonRenseigne: 0, potentiel: 1, absent: 2, present: 3 };
  const rangStatut = (j) => {
    if (j.potentiellement_absent) return RANG_STATUT.potentiel;
    if (j.absent) return RANG_STATUT.absent;
    if (j.present) return RANG_STATUT.present;
    return RANG_STATUT.nonRenseigne;
  };
  const cleTri = (j) => {
    if (tri === 'club') return (j.club_nom || '').toLowerCase();
    if (tri === 'categorie') return j.categorie_ordre;
    if (tri === 'statut') return rangStatut(j);
    return `${j.nom} ${j.prenom}`.toLowerCase();
  };
  joueurs.sort((a, b) => {
    const [valA, valB] = [cleTri(a), cleTri(b)];
    const cmp = valA < valB ? -1 : valA > valB ? 1 : 0;
    return ordre === 'desc' ? -cmp : cmp;
  });

  res.render('emargement/liste', {
    titre: 'Émargement',
    cheminActuel: req.originalUrl,
    urlActuelle: req.originalUrl,
    phase,
    groupe,
    joueurs,
    clubs,
    categoriesGroupe,
    categoriesApercu,
    clubId,
    categorieId,
    statutFiltre,
    recherche,
    comptesStatut,
    tri,
    ordre,
    nbSansStatut: joueurs.filter(sansStatut).length,
    nbPresents: joueurs.filter((j) => j.present).length,
    capaciteMaxJoueurs: tirageService.capaciteMaxJoueurs(tirageService.obtenirNombrePoulesMax(), phase.nombre_tables),
  });
});

// Impression de la feuille d'emargement — en plus du telechargement
// categorie par categorie deja possible depuis Documents (cf.
// routes/documents.js, GET /emargement/:tournoiId) : accessible directement
// depuis la page ou l'organisateur travaille le jour meme, sans naviguer
// vers Documents. Sans categorieId : toutes les categories du groupe actif,
// une par page (bouton du haut de page) — avec categorieId (bouton par
// ligne de l'apercu par categorie) : uniquement celle-la, sur une seule
// page. Meme generateur PDF dans les deux cas (une liste d'1 seule categorie
// n'est qu'un cas particulier de la liste groupee).
router.get('/imprimer', (req, res) => {
  const phase = res.locals.phaseActif;
  const groupe = res.locals.groupeActif;
  if (!phase || !groupe) return res.redirect('/emargement');

  const categorieId = req.query.categorieId ? Number(req.query.categorieId) : null;
  const typeGroupe = TYPE_PAR_GROUPE[groupe];
  const tournoisGroupe = tournoisDb
    .listerTournoisParPhase(phase.id)
    .filter((t) => t.categorie_type === typeGroupe)
    .filter((t) => !categorieId || t.categorie_id === categorieId);
  const categoriesAvecJoueurs = tournoisGroupe
    .map((t) => ({ tournoi: t, joueurs: presencesDb.listerPresencesTournoiParClub(t.id, t.phase_id, t.categorie_id) }))
    // Categorie sans aucun inscrit : rien a emarger, on ne gaspille pas une
    // page vierge a l'impression pour autant (raison ecologique/economique
    // deja explicite ailleurs dans l'appli, cf. impression des fiches de
    // match par lot de 4).
    .filter((c) => c.joueurs.length > 0);

  if (!categoriesAvecJoueurs.length) return res.redirect('/emargement');

  pdfService.genererListeEmargementGroupe(res, phase, groupe, categoriesAvecJoueurs);
});

// Sauvegarde immediate au clic d'un seul signal (present / potentiel /
// absent) pour un seul joueur — remplace l'ancienne saisie groupee avec
// bouton "Enregistrer" en bas de page (gênant sur une longue liste).
// Formulaire classique (pas de JSON) : appele aussi bien depuis les
// pastilles d'emargement/liste.ejs que depuis les boutons de resolution
// "potentiellement absent" de carte_poule_resultats.ejs — chacun renvoie son
// propre champ "retour" pour revenir sur la bonne page, dont htmx extrait
// ensuite (hx-select) uniquement le fragment qui le concerne.
router.post('/statut', (req, res) => {
  const tournoiId = Number(req.body.tournoiId);
  const joueurId = Number(req.body.joueurId);
  const champ = req.body.champ;
  const valeur = req.body.valeur === '1';

  if (champ === 'present') {
    presencesDb.definirPresence(tournoiId, joueurId, valeur);
  } else if (champ === 'potentiel') {
    presencesDb.definirPotentiellementAbsent(tournoiId, joueurId, valeur);
  } else if (champ === 'absent') {
    presencesDb.definirAbsent(tournoiId, joueurId, valeur);
    if (valeur) poulesDb.retirerJoueurDesPoulesNonValidees(tournoiId, joueurId);
  } else {
    return envoyerErreur(req, res, 'Champ inconnu.');
  }

  res.redirect(req.body.retour || '/emargement');
});

// Bouton "Tout marquer present" : marque present tous les joueurs
// actuellement affiches (donc filtres par recherche/club/categorie comme la liste
// elle-meme) en une seule ecriture, plutot que l'ancienne boucle de clics
// simules cote client. Un joueur deja marque absent ou potentiellement absent
// n'est jamais modifie : seule sa propre pastille peut changer son statut.
router.post('/tout-present', (req, res) => {
  const phase = res.locals.phaseActif;
  const groupe = res.locals.groupeActif;
  if (!phase || !groupe) return res.redirect('/emargement');

  const typeGroupe = TYPE_PAR_GROUPE[groupe];
  const clubId = req.body.clubId ? Number(req.body.clubId) : null;
  const categorieId = req.body.categorieId ? Number(req.body.categorieId) : null;
  const statutFiltre = ['present', 'potentiel', 'absent'].includes(req.body.statutFiltre) ? req.body.statutFiltre : null;

  let joueurs = presencesDb.listerPresencesPhase(phase.id).filter((j) => j.categorie_type === typeGroupe);
  joueurs = filtrerParNomOuLicence(joueurs, req.body.recherche);
  if (clubId) joueurs = joueurs.filter((j) => j.club_id === clubId);
  if (categorieId) joueurs = joueurs.filter((j) => j.categorie_id === categorieId);
  if (statutFiltre === 'present') joueurs = joueurs.filter((j) => j.present);
  else if (statutFiltre === 'potentiel') joueurs = joueurs.filter((j) => j.potentiellement_absent && !j.absent);
  else if (statutFiltre === 'absent') joueurs = joueurs.filter((j) => j.absent);

  joueurs = joueurs.filter(sansStatut);

  // Regroupe par tournoi (une categorie peut avoir un tournoi_id different
  // des autres si jamais elles ne sont pas toutes rattachees a la meme
  // phase — ici toujours la meme, mais on reste generique).
  const joueursParTournoi = new Map();
  joueurs.forEach((j) => {
    const liste = joueursParTournoi.get(j.tournoi_id) || [];
    liste.push(j.joueur_id);
    joueursParTournoi.set(j.tournoi_id, liste);
  });
  joueursParTournoi.forEach((joueurIds, tournoiId) => presencesDb.definirPresenceMasse(tournoiId, joueurIds));

  res.redirect(req.body.retour || '/emargement');
});

module.exports = router;
