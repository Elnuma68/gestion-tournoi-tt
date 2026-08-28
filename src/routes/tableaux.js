// ============================================================================
// Route - Tableaux finaux (sorties de poules) : Haut (1ers/2emes) et Bas
// (3emes/4emes), avec placement des têtes de série
// (cas d'usage 5 : sorties de poules)
// ============================================================================

const express = require('express');
const router = express.Router();

const tournoisDb = require('../db/requetes/tournois');
const protectionService = require('../services/protectionService');
const { envoyerErreur } = require('../services/erreurService');
const poulesDb = require('../db/requetes/poules');
const tableauxDb = require('../db/requetes/tableaux');
const matchsTableauDb = require('../db/requetes/matchsTableau');
const classementPouleService = require('../services/classementPouleService');
const sortieService = require('../services/sortieService');
const tableService = require('../services/tableService');
const pdfService = require('../services/pdfService');
const { construireTours, bracketEstTermine } = require('../services/arbreTableauService');

// Calcule le classement de chaque poule d'un tournoi (utilise pour la
// prévisualisation avant génération et pour le placement des têtes de série).
function calculerResultatsPoules(tournoiId) {
  return poulesDb.listerPoulesAvecJoueursEtPresence(tournoiId).map((poule) => {
    const { classement, pouleComplete } = classementPouleService.calculerClassementPoule(poule.joueurs);
    return { pouleId: poule.id, pouleNumero: poule.numero, classement, pouleComplete };
  });
}

const TYPE_PAR_GROUPE = { adultes: 'classement', jeunes: 'age' };

// Construit les donnees d'affichage des tableaux finaux pour UN tournoi
// (categorie) donne — reutilise pour chaque categorie du groupe affiche.
function construireBlocTableau(tournoi) {
  const tournoiId = tournoi.id;
  const tableauHaut = tableauxDb.obtenirTableau(tournoiId, 'haut');

  if (!tableauHaut) {
    const resultatsPoules = calculerResultatsPoules(tournoiId);
    const toutesPoulesTerminees = resultatsPoules.length > 0 && resultatsPoules.every((p) => p.pouleComplete);
    return { tournoi, brackets: null, resultatsPoules, toutesPoulesTerminees };
  }

  const tableauBas = tableauxDb.obtenirTableau(tournoiId, 'bas');
  const toursHaut = construireTours(tableauHaut);
  const toursBas = tableauBas ? construireTours(tableauBas) : null;
  // Condition d'affichage du bouton "Terminer la categorie" (cf. route
  // POST /:tournoiId/terminer-categorie) : n'a de sens qu'une fois le
  // tableau final reellement fini (Bas compris s'il existe) — avant ca, la
  // categorie doit rester visible sur l'ecran salle.
  const categorieTerminee = bracketEstTermine(toursHaut.tours) && (!toursBas || bracketEstTermine(toursBas.tours));

  return {
    tournoi,
    brackets: { haut: toursHaut, bas: toursBas },
    categorieTerminee,
    masqueEcranSalle: Boolean(tournoi.masque_ecran_salle),
  };
}

router.get('/', (req, res) => {
  const phase = res.locals.phaseActif;
  const groupe = res.locals.groupeActif;

  if (!phase || !groupe) {
    return res.render('tableaux/vue', { titre: 'Tableaux finaux', cheminActuel: '/tableaux', phase: null });
  }

  const typeGroupe = TYPE_PAR_GROUPE[groupe];
  const tournoisDuGroupe = tournoisDb.listerTournoisParPhase(phase.id).filter((t) => t.categorie_type === typeGroupe);
  const blocs = tournoisDuGroupe.map(construireBlocTableau);

  res.render('tableaux/vue', {
    titre: 'Tableaux finaux',
    cheminActuel: '/tableaux',
    phase,
    groupe,
    blocs,
    tablesLibres: tableService.calculerTablesLibres(phase.id, typeGroupe, phase.nombre_tables),
  });
});

// Retire manuellement une categorie de l'ecran salle une fois son tableau
// final reellement termine (podium deja affiche, cf. affichageSalle.js
// construireDiapoPodium) — reutilise le meme indicateur que le masquage
// manuel depuis Poules (masque_ecran_salle, meme effet sur
// categorieAAfficher) : seul le contexte differe (ici, une fois la
// categorie effectivement finie, pas en cours de reglage du tirage).
// Redirige vers /tableaux (pas /poules) pour rester sur la page d'origine.
router.post('/:tournoiId/terminer-categorie', (req, res) => {
  tournoisDb.basculerMasqueEcranSalle(Number(req.params.tournoiId));
  res.redirect('/tableaux');
});

router.post('/:tournoiId/generer', (req, res) => {
  const tournoiId = Number(req.params.tournoiId);
  const tournoi = tournoisDb.obtenirTournoi(tournoiId);
  if (!tournoi) return envoyerErreur(req, res, 'Tournoi introuvable.', 404);

  const resultatsPoules = calculerResultatsPoules(tournoiId);
  const toutesPoulesTerminees = resultatsPoules.length > 0 && resultatsPoules.every((p) => p.pouleComplete);
  if (!toutesPoulesTerminees) {
    return envoyerErreur(req, res, 'Toutes les poules doivent être terminées avant de générer les tableaux finaux.');
  }

  let haut;
  let bas;
  try {
    ({ haut, bas } = sortieService.genererTableauxHautBas(resultatsPoules));
  } catch (erreur) {
    return envoyerErreur(req, res, erreur.message);
  }

  function persister(typeBracket, placement) {
    const tableauId = tableauxDb.creerTableau(tournoiId, typeBracket, placement.taille);
    const positionsAEnregistrer = placement.positions.map((p, index) => ({
      slot: index + 1,
      joueurId: p ? p.joueur.id : null,
      originePouleId: p ? p.pouleId : null,
      origineRang: p ? p.rangEnPoule : null,
    }));
    tableauxDb.enregistrerPositions(tableauId, positionsAEnregistrer);
    matchsTableauDb.creerMatchsVides(tableauId, placement.taille);
    if (placement.avantTours.length) matchsTableauDb.creerMatchsAvantTour(tableauId, placement.avantTours);
    const positionsEnregistrees = tableauxDb.listerPositions(tableauId);
    matchsTableauDb.recalculerTableau(tableauId, positionsEnregistrees);
  }

  const basAUnQualifie = bas.positions.some((p) => p) || bas.avantTours.some((at) => at.a || at.b);

  persister('haut', haut);
  if (basAUnQualifie) {
    persister('bas', bas); // uniquement s'il existe au moins un 3e/4e (poules de 4)
  }

  tournoisDb.modifierStatutTournoi(tournoiId, 'tableau_final');

  res.redirect('/tableaux');
});

// Declare le vainqueur d'un match du tableau final : pas de detail de score,
// juste Gagne (1) / Perdu (0) pour chaque joueur — inutile d'aller plus loin
// pour une elimination directe (contrairement aux poules, ici il n'y a
// qu'un seul match a trancher, pas un classement a plusieurs criteres).
router.post('/:tournoiId/matchs/:matchId/gagnant', (req, res) => {
  const gagnant = req.body.gagnant; // 'joueur1' | 'joueur2'
  if (gagnant !== 'joueur1' && gagnant !== 'joueur2') {
    return envoyerErreur(req, res, 'Requete invalide : vainqueur non precise.');
  }
  const score1 = gagnant === 'joueur1' ? 1 : 0;
  const score2 = gagnant === 'joueur2' ? 1 : 0;

  matchsTableauDb.enregistrerScoreMatch(req.params.matchId, score1, score2, null);

  const tableauId = matchsTableauDb.obtenirTableauIdDuMatch(req.params.matchId);
  const positions = tableauxDb.listerPositions(tableauId);
  matchsTableauDb.recalculerTableau(tableauId, positions);

  res.redirect('/tableaux');
});

// Annule un score errone : efface aussi, en cascade, les tours suivants qui
// en dependaient (cf. matchsTableauDb.annulerScoreMatch).
router.post('/:tournoiId/matchs/:matchId/annuler', protectionService.exigerMotDePasse, (req, res) => {
  const tableauId = matchsTableauDb.obtenirTableauIdDuMatch(req.params.matchId);
  matchsTableauDb.annulerScoreMatch(req.params.matchId);

  const positions = tableauxDb.listerPositions(tableauId);
  matchsTableauDb.recalculerTableau(tableauId, positions);

  res.redirect('/tableaux');
});

// Attribution de table a un match du tableau final — purement indicative et
// facultative, totalement independante de la saisie du resultat (cf. routes
// gagnant/annuler ci-dessus, qui n'y touchent jamais). Clic sur "Demarrer"
// (pas de numeroTable soumis) -> attribution automatique de la meilleure
// table libre (cf. tableService.choisirMeilleureTableLibre) ; un match de
// tableau n'occupe jamais qu'une seule table, jamais de partage possible.
// Route partagee par DEUX pages : les cases de match de /tableaux
// (case_match_tableau.ejs, cible htmx #brackets-<id>) ET la page /tables
// (tables_fragment.ejs, cible htmx #tables-fragment — ni "Demarrer" ni le
// choix precis d'une table dans le pop-up par table libre). Chacune doit
// retomber sur SA PROPRE page apres coup, jamais toujours sur /tableaux :
// sinon l'echange htmx cible un id (#tables-fragment) absent de la reponse
// /tableaux et se retrouve vide, donnant l'impression d'être "redirige"
// vers une page qui ne correspond plus à ce qu'on regardait. Chaque
// formulaire precise donc sa page d'origine via un champ cache "retour"
// (meme convention que emargement/statut) ; repli sur /tableaux si absent.
router.post('/:tournoiId/matchs/:matchId/table', (req, res) => {
  const tournoi = tournoisDb.obtenirTournoi(req.params.tournoiId);
  if (!tournoi) return res.redirect(req.body.retour || '/tableaux');

  const tablesOccupees = tableService.calculerTablesOccupeesGroupe(tournoi.phase_id, tournoi.categorie_type);
  const numeroTable = req.body.numeroTable
    ? Number(req.body.numeroTable)
    : tableService.choisirMeilleureTableLibre(tablesOccupees, tournoi.phase_nombre_tables);

  if (numeroTable >= 1 && numeroTable <= tournoi.phase_nombre_tables && !tablesOccupees.has(numeroTable)) {
    // Re-verification serveur que la table est bien encore libre au moment
    // de la soumission (defensif : la page peut etre restee ouverte pendant
    // qu'une autre table a ete attribuee entre-temps ailleurs).
    matchsTableauDb.assignerTable(req.params.matchId, numeroTable);
  }
  res.redirect(req.body.retour || '/tableaux');
});

router.post('/:tournoiId/matchs/:matchId/table/retirer', (req, res) => {
  matchsTableauDb.retirerTable(req.params.matchId);
  res.redirect(req.body.retour || '/tableaux');
});

// Libelle "Categorie" tel qu'attendu par les feuilles de match officielles
// (memes valeurs que routes/documents.js) — Adultes/Jeunes, pas le nom fin
// de la categorie (deja porte par tournoi.categorie_nom pour l'affichage).
function categorieLabel(tournoi) {
  return tournoi.categorie_type === 'classement' ? 'Adultes' : 'Jeunes';
}

// Page de selection des matchs a imprimer (feuilles individuelles vierges du
// tableau final, cf. pdfService.genererFeuillesMatchsTableau) : seuls les
// matchs dont les 2 adversaires sont connus et non encore tranches sont
// proposables (cf. matchsTableauDb.listerMatchsImprimablesTournoi). Raison
// ecologique/economique de l'organisateur : la confirmation (POST ci-dessous)
// impose un multiple de 4, jamais moins — appliquee cote client (bouton
// desactive tant que ce n'est pas le cas) ET revalidee cote serveur.
router.get('/:tournoiId/imprimer', (req, res) => {
  const tournoi = tournoisDb.obtenirTournoi(req.params.tournoiId);
  if (!tournoi) return envoyerErreur(req, res, 'Tournoi introuvable.', 404);

  const matchs = matchsTableauDb.listerMatchsImprimablesTournoi(tournoi.id).map((m) => ({
    ...m,
    libelleTour: pdfService.nomTour(m.tour, Math.log2(m.taille)),
    libelleBracket: m.type_bracket === 'haut' ? 'Haut' : 'Bas',
  }));

  res.render('tableaux/imprimer', {
    titre: 'Imprimer des fiches de match',
    cheminActuel: req.originalUrl,
    tournoi,
    matchs,
  });
});

// Genere directement le PDF (reponse = telechargement/affichage inline,
// comme les autres documents de routes/documents.js) — pas de redirection
// intermediaire, la selection ne sert qu'une fois.
router.post('/:tournoiId/imprimer', (req, res) => {
  const tournoi = tournoisDb.obtenirTournoi(req.params.tournoiId);
  if (!tournoi) return envoyerErreur(req, res, 'Tournoi introuvable.', 404);

  const idsDemandes = [].concat(req.body.matchIds || []).map(Number).filter(Boolean);
  const disponibles = matchsTableauDb.listerMatchsImprimablesTournoi(tournoi.id);
  // Re-verification cote serveur (pas seulement cote client) : un match peut
  // avoir ete tranche entre l'affichage de la page de selection et la
  // confirmation — on ne retient donc que ceux encore reellement disponibles,
  // dans l'ordre du tableau (tour puis position), pas l'ordre de coche.
  const matchs = disponibles.filter((m) => idsDemandes.includes(m.id));

  if (!matchs.length || matchs.length % 4 !== 0) {
    return envoyerErreur(
      req,
      res,
      `L'impression nécessite un multiple de 4 matchs (4, 8, 12…). ${matchs.length} match(s) sélectionné(s) et encore disponible(s) — un ou plusieurs ont peut-être été tranchés entre-temps, merci de refaire une sélection.`
    );
  }

  const tournoiPourPdf = { ...tournoi, echelon: pdfService.formaterEchelon(tournoi), categorieLabel: categorieLabel(tournoi) };
  pdfService.genererFeuillesMatchsTableau(res, tournoiPourPdf, matchs);
});

module.exports = router;
