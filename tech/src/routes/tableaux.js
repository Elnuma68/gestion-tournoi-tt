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
const tableauxDb = require('../db/requetes/tableaux');
const matchsTableauDb = require('../db/requetes/matchsTableau');
const presencesDb = require('../db/requetes/presences');
const tableService = require('../services/tableService');
const pdfService = require('../services/pdfService');
const { construireTours, bracketEstTermine } = require('../services/arbreTableauService');

const TYPE_PAR_GROUPE = { adultes: 'classement', jeunes: 'age' };

// Resultat saisi ou annule depuis la page Pilotage : on y revient.
const pageRetour = (req) => (req.body.retour === '/pilotage' ? '/pilotage' : '/tableaux');

// Construit les donnees d'affichage des tableaux finaux pour UN tournoi
// (categorie) donne — reutilise pour chaque categorie du groupe affiche.
function construireBlocTableau(tournoi) {
  const tournoiId = tournoi.id;
  const tableauHaut = tableauxDb.obtenirTableau(tournoiId, 'haut');

  // Plus de generation manuelle : le tableau existe des la validation du
  // tirage (cf. routes/poules.js POST /:tournoiId/valider,
  // sortieService.completerTableauxHautBas) — s'il n'existe pas encore,
  // c'est simplement que le tirage de cette categorie n'est pas (ou plus)
  // valide.
  if (!tableauHaut) {
    return { tournoi, brackets: null };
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
    // Liste de selection du bouton "Forfait" (cf. POST /:tournoiId/forfait) —
    // uniquement les joueurs ayant actuellement un match a trancher, jamais
    // proposee une fois le tableau entierement joue (categorieTerminee).
    joueursActifs: categorieTerminee ? [] : matchsTableauDb.listerJoueursActifsTournoi(tournoiId),
  };
}

router.get('/', (req, res) => {
  const phase = res.locals.phaseActif;
  const groupe = res.locals.groupeActif;

  if (!phase || !groupe) {
    return res.render('tableaux/vue', { titre: 'Tableaux finaux', cheminActuel: '/tableaux', phase: null, estHtmx: Boolean(req.get('HX-Request')) });
  }

  const typeGroupe = TYPE_PAR_GROUPE[groupe];
  const tournoisDuGroupe = tournoisDb.listerTournoisParPhase(phase.id).filter((t) => t.categorie_type === typeGroupe);
  const blocs = tournoisDuGroupe.map(construireBlocTableau);
  // Onglet actif : la categorie demandee (?actif=, ex. depuis la recherche de
  // joueur), sinon la premiere NON masquee (cf. navigation/basculer
  // ci-dessous) — meme regle que /poules.
  const blocActif =
    blocs.find((b) => b.tournoi.id === Number(req.query.actif)) || blocs.find((b) => !b.tournoi.masque_navigation) || blocs[0];

  res.render('tableaux/vue', {
    titre: 'Tableaux finaux',
    cheminActuel: '/tableaux',
    phase,
    groupe,
    blocs,
    tournoiActifId: blocActif ? blocActif.tournoi.id : null,
    tablesLibres: tableService.calculerTablesLibres(phase.id, typeGroupe, phase.nombre_tables),
    messageFlash: req.query.navBloque === '1' ? 'Impossible de masquer : au moins une catégorie doit rester visible dans les onglets.' : null,
    messageFlashType: 'alerte',
    estHtmx: Boolean(req.get('HX-Request')),
  });
});

// Retire manuellement une categorie de l'ecran salle une fois son tableau
// final reellement termine (podium deja affiche, cf. affichageSalle.js
// construireDiapoPodium) — reutilise le meme indicateur que le masquage
// manuel depuis Poules (masque_ecran_salle, meme effet sur
// categorieAAfficher) : seul le contexte differe (ici, une fois la
// categorie effectivement finie, pas en cours de reglage du tirage).
// Redirige vers /tableaux (pas /poules) pour rester sur la page d'origine.
// "retour" (meme convention que la table d'un match ci-dessous) : permet de
// declencher cette bascule depuis /resultats (podium + bouton, cf.
// routes/resultats.js) sans etre renvoye vers /tableaux.
router.post('/:tournoiId/terminer-categorie', (req, res) => {
  tournoisDb.basculerMasqueEcranSalle(Number(req.params.tournoiId));
  res.redirect(req.body.retour || '/tableaux');
});

// --- Masquage manuel dans l'onglet de cette page (cf. partials/
// onglets_categories.ejs) : jamais retiree de la barre, juste allegee
// visuellement pour une categorie qui n'a plus besoin d'attention —
// independant de l'affichage-salle ci-dessus. Garde-fou : refuse de masquer
// la DERNIERE categorie encore visible du groupe (meme regle que /poules,
// cf. routes/poules.js). --------------------------------
router.post('/:tournoiId/navigation/basculer', (req, res) => {
  const tournoiId = Number(req.params.tournoiId);
  const tournoi = tournoisDb.obtenirTournoi(tournoiId);
  if (!tournoi) return res.redirect('/tableaux');

  if (!tournoi.masque_navigation) {
    const soeurs = tournoisDb.listerTournoisParPhase(tournoi.phase_id).filter((t) => t.categorie_type === tournoi.categorie_type);
    const resteVisible = soeurs.some((t) => t.id !== tournoiId && !t.masque_navigation);
    if (!resteVisible) return res.redirect('/tableaux?navBloque=1');
  }

  tournoisDb.basculerMasqueNavigation(tournoiId);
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
  // Page restee ouverte sur un etat ancien : changer un resultat deja saisi
  // modifierait aussi les tours suivants sans qu'ils soient rejoues. Il faut
  // passer par "Annuler ce resultat", qui les efface.
  const match = matchsTableauDb.obtenirMatch(req.params.matchId);
  if (!match || !match.joueur1_id || !match.joueur2_id) {
    return envoyerErreur(req, res, "Ce match n'est plus jouable : ses deux joueurs ne sont pas connus. Rechargez la page.");
  }
  if (match.vainqueur_id) {
    if (match.vainqueur_id === match[`${gagnant}_id`]) return res.redirect(pageRetour(req)); // double clic
    return envoyerErreur(req, res, "Ce match a déjà un vainqueur. Rechargez la page, puis annulez ce résultat (↺) avant d'en saisir un autre.");
  }
  const score1 = gagnant === 'joueur1' ? 1 : 0;
  const score2 = gagnant === 'joueur2' ? 1 : 0;

  matchsTableauDb.enregistrerScoreMatch(req.params.matchId, score1, score2, null);

  const tableauId = matchsTableauDb.obtenirTableauIdDuMatch(req.params.matchId);
  const positions = tableauxDb.listerPositions(tableauId);
  matchsTableauDb.recalculerTableau(tableauId, positions);

  res.redirect(pageRetour(req));
});

// Declare un joueur forfait : tranche automatiquement par forfait le match
// qu'il avait en attente ou en cours (l'autre joueur est declare vainqueur,
// meme propagation que n'importe quel autre resultat), et le marque forfait
// pour le reste du tournoi (cf. presencesDb.definirForfait) — utilise
// ensuite par pointsService pour le classer derriere le dernier du tournoi,
// quel que soit le tour ou il a abandonne. Si le joueur n'a actuellement
// aucun match a trancher (deja elimine, ou pas encore entre en jeu), le
// marque tout de meme forfait sans toucher a aucun match.
router.post('/:tournoiId/forfait', (req, res) => {
  const tournoiId = Number(req.params.tournoiId);
  const joueurId = Number(req.body.joueurId);
  const tournoi = tournoisDb.obtenirTournoi(tournoiId);
  if (!tournoi || !joueurId) return res.redirect(pageRetour(req));

  const matchActif = matchsTableauDb.trouverMatchActifDuJoueur(tournoiId, joueurId);
  // Forfait declare depuis un match precis (Pilotage) : si ce match a ete
  // tranche entre-temps, ne pas faire perdre au joueur son match suivant.
  if (req.body.matchId && (!matchActif || matchActif.id !== Number(req.body.matchId))) {
    return envoyerErreur(req, res, "Ce match a déjà un résultat : le forfait n'a pas été enregistré. Rechargez la page.");
  }
  if (matchActif) {
    matchsTableauDb.enregistrerForfait(matchActif.id, joueurId);
    const positions = tableauxDb.listerPositions(matchActif.tableau_id);
    matchsTableauDb.recalculerTableau(matchActif.tableau_id, positions);
  }
  presencesDb.definirForfait(tournoiId, joueurId, true);

  res.redirect(pageRetour(req));
});

// Annule un score errone : efface aussi, en cascade, les tours suivants qui
// en dependaient (cf. matchsTableauDb.annulerScoreMatch).
router.post('/:tournoiId/matchs/:matchId/annuler', protectionService.exigerMotDePasse, (req, res) => {
  const tableauId = matchsTableauDb.obtenirTableauIdDuMatch(req.params.matchId);
  matchsTableauDb.annulerScoreMatch(req.params.matchId);

  const positions = tableauxDb.listerPositions(tableauId);
  matchsTableauDb.recalculerTableau(tableauId, positions);

  res.redirect(pageRetour(req));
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
// proposables (cf. matchsTableauDb.listerMatchsImprimablesTournoi). N'importe
// quel nombre est accepte (au moins 1) : une feuille A4 impose toujours 4
// fiches, donc si la selection n'est pas un multiple de 4, le PDF complete
// la derniere feuille avec des fiches VIERGES (sans match assigne) plutot
// que de refuser l'impression — demande explicite de l'organisateur, pour
// ne jamais bloquer sur ce detail.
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
    nbTablesLibres: tableService.calculerTablesLibres(tournoi.phase_id, tournoi.categorie_type, tournoi.phase_nombre_tables).length,
  });
});

// Genere directement le PDF (reponse = telechargement/affichage inline,
// comme les autres documents de routes/documents.js) — pas de redirection
// intermediaire, la selection ne sert qu'une fois.
router.post('/:tournoiId/imprimer', (req, res) => {
  const tournoi = tournoisDb.obtenirTournoi(req.params.tournoiId);
  if (!tournoi) return envoyerErreur(req, res, 'Tournoi introuvable.', 404);

  const tournoiPourPdf = { ...tournoi, echelon: pdfService.formaterEchelon(tournoi), categorieLabel: categorieLabel(tournoi) };

  // Bouton dedie "4 fiches vierges" (cf. tableaux/imprimer.ejs) : une feuille
  // complete sans aucun match assigne, independamment de toute selection —
  // pratique pour avoir une reserve d'avance.
  if (req.body.viergesSeulement) {
    return pdfService.genererFeuillesMatchsTableau(res, tournoiPourPdf, [], 4);
  }

  const idsDemandes = [].concat(req.body.matchIds || []).map(Number).filter(Boolean);
  const disponibles = matchsTableauDb.listerMatchsImprimablesTournoi(tournoi.id);
  // Re-verification cote serveur (pas seulement cote client) : un match peut
  // avoir ete tranche entre l'affichage de la page de selection et la
  // confirmation — on ne retient donc que ceux encore reellement disponibles,
  // dans l'ordre du tableau (tour puis position), pas l'ordre de coche.
  let matchs = disponibles.filter((m) => idsDemandes.includes(m.id));

  if (!matchs.length) {
    return envoyerErreur(
      req,
      res,
      "Aucun des matchs sélectionnés n'est plus disponible — un ou plusieurs ont peut-être été tranchés entre-temps, merci de refaire une sélection."
    );
  }

  matchsTableauDb.marquerFeuillesImprimees(matchs.map((m) => m.id));

  // Bouton "Marquer comme traité (sans imprimer)" (cf. tableaux/imprimer.ejs)
  // — un 2e <button type=submit> du meme formulaire, distingue du bouton
  // d'impression normal par son propre name/value (seul le bouton
  // effectivement clique est inclus dans la soumission). Utile pour les
  // feuilles vierges qu'on ne compte de toute facon jamais imprimer sur
  // papier, mais qu'on veut quand meme retrouver cochees "Imprimée" dans la
  // liste plutot que de rester indefiniment a "—". Pas de PDF genere : on
  // revient simplement sur la page de selection, cases a jour.
  if (req.body.marquerSeulement) {
    return res.redirect(`/tableaux/${tournoi.id}/imprimer`);
  }

  // "Lancer et imprimer" : une table libre a chaque match qui n'en a pas, dans
  // l'ordre du tableau, pour que le numero figure sur la fiche. S'il en manque,
  // les derniers matchs s'impriment sans table, a completer a la main.
  if (req.body.lancer) {
    const occupees = tableService.calculerTablesOccupeesGroupe(tournoi.phase_id, tournoi.categorie_type);
    matchs = matchs.map((m) => {
      const table = m.numero_table || tableService.choisirMeilleureTableLibre(occupees, tournoi.phase_nombre_tables);
      if (!table || m.numero_table) return m;
      matchsTableauDb.assignerTable(m.id, table);
      occupees.add(table);
      return { ...m, numero_table: table };
    });
  }

  pdfService.genererFeuillesMatchsTableau(res, tournoiPourPdf, matchs);
});

module.exports = router;
