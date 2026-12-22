// ============================================================================
// Route - Poules : prévision, tirage au sort, redistribution manuelle,
// validation, saisie des résultats
// (cas d'usage 2, 4 et 5-partiel : préparation, génération, résultats de poule)
// ============================================================================

const express = require('express');
const router = express.Router();

const tournoisDb = require('../db/requetes/tournois');
const protectionService = require('../services/protectionService');
const { envoyerErreur } = require('../services/erreurService');
const poulesDb = require('../db/requetes/poules');
const presencesDb = require('../db/requetes/presences');
const matchsPouleDb = require('../db/requetes/matchsPoule');
const tableauxDb = require('../db/requetes/tableaux');
const affectationsTableDb = require('../db/requetes/affectationsTable');
const matchsTableauDb = require('../db/requetes/matchsTableau');
const tirageService = require('../services/tirageService');
const classementPouleService = require('../services/classementPouleService');
const redistributionService = require('../services/redistributionService');
const indicateursCategorieService = require('../services/indicateursCategorieService');
const seedingService = require('../services/seedingService');
const tableService = require('../services/tableService');
const sortieService = require('../services/sortieService');

const TYPE_PAR_GROUPE = { adultes: 'classement', jeunes: 'age' };

// Page a reafficher apres un classement : le formulaire sert aussi a la page
// Pilotage (champ cache "retour"), qui explique en plus un eventuel refus.
const depuisPilotage = (req) => req.body.retour === '/pilotage';
const pageRetour = (req, tournoiId) => (depuisPilotage(req) ? '/pilotage' : `/poules?actif=${tournoiId}`);
const pageRefus = (req, tournoiId, message) =>
  depuisPilotage(req) ? `/pilotage?erreur=${encodeURIComponent(message)}` : pageRetour(req, tournoiId);

// Remplacer les poules supprime aussi les tableaux finaux (cf.
// poulesDb.supprimerPoulesTournoi) : refuse sur un tirage valide, ex. depuis
// un onglet reste ouvert sur l'etape de preparation.
const MESSAGE_TIRAGE_DEJA_VALIDE = "Ce tirage est déjà validé : annulez d'abord sa validation avant de le modifier. Rechargez la page pour voir son état actuel.";

const MESSAGE_TABLEAU_ENTAME =
  "Un match du tableau final a déjà été joué : le classement de cette poule ne peut plus être modifié. Pour le corriger, annulez d'abord les matchs joués dans la page Tableaux (↺).";
function refuserTableauEntame(req, res, tournoiId) {
  if (depuisPilotage(req)) return res.redirect(pageRefus(req, tournoiId, MESSAGE_TABLEAU_ENTAME));
  return envoyerErreur(req, res, MESSAGE_TABLEAU_ENTAME);
}

// Construit toutes les donnees d'affichage/preparation des poules pour UN
// tournoi (categorie) donne — reutilise pour chaque categorie du groupe
// affiche (adultes ou jeunes) sur l'ecran principal.
function construireBlocPoule(tournoi) {
  const tournoiId = tournoi.id;
  const estValide = poulesDb.tirageEstValide(tournoiId);
  const presents = presencesDb.listerJoueursPresents(tournoiId, tournoi.phase_id, tournoi.categorie_id);
  const poulesExistantes = poulesDb.listerPoulesAvecJoueursEtPresence(tournoiId);
  const exceptions = poulesExistantes.length
    ? tirageService.detecterExceptions(poulesExistantes.map((p) => p.joueurs))
    : [];
  // Avertissement (non bloquant) : contrairement a exceptions ci-dessus, ne
  // porte pas sur les REGLES de composition d'une poule mais sur le
  // PLACEMENT des poules entre elles dans le tableau final — reste
  // pertinent meme apres une redistribution manuelle (drag&drop), qui ne
  // suit aucune des regles automatiques du tirage.
  const avertissementsIsolement = poulesExistantes.length
    ? tirageService.detecterAvertissementsIsolement(poulesExistantes, poulesExistantes.length)
    : [];
  const decompositions = tirageService.calculerDecompositionsPoules(presents.length);
  // Par defaut, coche la repartition la plus proche de la taille de poule
  // cible du tournoi ET, a egalite, celle qui tient dans les tables
  // reellement disponibles pour ce tour (sans pour autant l'imposer :
  // l'organisateur peut choisir une autre repartition valide, ou un nombre
  // personnalise).
  const decompositionParDefaut = tirageService.choisirDecompositionParDefaut(
    decompositions,
    tournoi.taille_poule_cible,
    tournoi.phase_nombre_tables
  );
  // decompositions vide alors qu'il y a assez de joueurs pour des poules
  // normales (>=3) : soit trop peu (< 3, cas deja gere ailleurs), soit —
  // le cas qui nous interesse ici — meme la repartition la plus compacte
  // (poules de 4 uniquement) depasserait les 20 poules prises en charge par
  // le tableau final (cf. placementQualifiesReference.js). Alerte
  // l'organisateur avec la capacite maximale REELLE (poules ET tables, cf.
  // tirageService.capaciteMaxJoueurs) plutot que de le laisser deviner
  // pourquoi rien ne s'affiche.
  const capaciteMaxJoueurs = tirageService.capaciteMaxJoueurs(tirageService.obtenirNombrePoulesMax(), tournoi.phase_nombre_tables);
  const depassePlafondPoules = presents.length >= 3 && presents.length > capaciteMaxJoueurs;

  const { pret, erreursTailles, avertissementsAbsents } = poulesExistantes.length
    ? redistributionService.verifierPretPourValidation(poulesExistantes)
    : { pret: false, erreursTailles: [], avertissementsAbsents: [] };

  // Une fois le tirage validé, la page fusionne directement l'ancien écran
  // "résultats" (auparavant une page séparée : /:tournoiId/resultats
  // n'existe désormais que comme redirection de compatibilité) dans ce même
  // bloc — l'organisateur voit directement l'étape qui le concerne pour
  // cette catégorie (génération, ou saisie des scores), sans naviguer.
  let resultats = null;
  if (estValide) {
    const affectationsParPoule = new Map();
    affectationsTableDb.listerAffectationsParTournoi(tournoiId).forEach((a) => {
      const liste = affectationsParPoule.get(a.poule_id) || [];
      liste.push(a);
      affectationsParPoule.set(a.poule_id, liste);
    });
    const poulesResultats = poulesExistantes.map((poule) => {
      const { classement, pouleComplete } = classementPouleService.calculerClassementPoule(poule.joueurs);
      return {
        ...poule,
        classement,
        pouleComplete,
        dejaDansTableau: tableauxDb.pouleDejaResolueDansTableau(tournoiId, poule.id),
        tables: affectationsParPoule.get(poule.id) || [],
      };
    });
    // Rappel informatif du nombre de tables necessaires pour demarrer TOUTES
    // les poules en meme temps (meme formule que la preparation du tirage,
    // cf. tirageService.tablesMinimumRequises — 2 poules de 3 peuvent
    // partager une table, jamais une poule de 4). Purement indicatif,
    // demande explicite de l'organisateur : pas de verification/blocage
    // associe, juste un chiffre pour anticiper.
    const nbPoulesDe4 = poulesResultats.filter((p) => p.joueurs.length === 4).length;
    const nbPoulesDe3 = poulesResultats.filter((p) => p.joueurs.length === 3).length;
    const nbPoulesAutre = poulesResultats.length - nbPoulesDe4 - nbPoulesDe3;
    const tablesRequises = tirageService.tablesMinimumRequises(nbPoulesDe4, nbPoulesDe3) + nbPoulesAutre;

    resultats = {
      poules: poulesResultats,
      verrouille: tableauxDb.tournoiAUneEliminationJouee(tournoiId),
      // Le tableau final existe deja (genere, mais pas forcement entame) :
      // corriger un classement de poule maintenant ne le regenerera pas tout
      // seul — protege le bouton "Valider ce classement" (cf.
      // carte_poule_resultats.ejs), en plus du verrou dur ci-dessus qui ne
      // se declenche qu'une fois un match reellement joue.
      tableauGenere: tableauxDb.tournoiATableauGenere(tournoiId),
      poulesSansTable: poulesResultats.filter((p) => !p.pouleComplete && (!p.tables || !p.tables.length)),
      uneSeulePouleTerminee: poulesResultats.some((p) => p.pouleComplete),
      // Conditionne l'acces a "Sortie de poules" (cf. bouton_sortie_poules.ejs) :
      // le tableau final existe et se complete desormais automatiquement des
      // la validation du tirage (cf. sortieService.completerTableauxHautBas),
      // le lien reste donc grise non plus tant que TOUTES les poules ne sont
      // pas terminees, mais tant qu'AUCUNE rencontre n'y est encore jouable
      // (les 2 qualifies d'au moins un match connus) — sans quoi la page
      // /tableaux n'aurait rien de plus a montrer qu'ici.
      matchsJouablesEnSortie: matchsTableauDb.listerMatchsImprimablesTournoi(tournoiId).length,
      tablesRequises,
    };
  }

  return {
    tournoi,
    estValide,
    presents,
    indicateurs: indicateursCategorieService.calculerIndicateursCategorie(presents),
    poulesExistantes,
    exceptions,
    avertissementsIsolement,
    decompositions,
    decompositionParDefaut,
    depassePlafondPoules,
    capaciteMaxJoueurs,
    nombreTables: tournoi.phase_nombre_tables,
    pret,
    erreursTailles,
    avertissementsAbsents,
    // Informatif seulement : indique si un tirage a venir (ou deja fait) se
    // base sur le classement general du 1er tour plutot que sur le
    // classement federal statique (cf. seedingService).
    baseTirageSurTour1: Boolean(seedingService.construireOrdreSeedTour2(tournoi)),
    resultats,
    masqueEcranSalle: Boolean(tournoi.masque_ecran_salle),
  };
}

// --- Écran principal : prévision, tirage, redistribution, validation ET
// saisie des résultats — TOUT pour toutes les catégories du tournoi actif
// (tour x groupe, completement scinde), fusionnés en une seule page : plus
// besoin de naviguer vers une page séparée une fois le tirage validé, le
// bloc de chaque catégorie affiche directement l'étape qui la concerne. -----
router.get('/', (req, res) => {
  const phase = res.locals.phaseActif;
  const groupe = res.locals.groupeActif;

  if (!phase || !groupe) {
    return res.render('poules/tirage', { titre: 'Poules', cheminActuel: '/poules', phase: null, estHtmx: Boolean(req.get('HX-Request')) });
  }

  const typeGroupe = TYPE_PAR_GROUPE[groupe];
  const tournoisDuGroupe = tournoisDb.listerTournoisParPhase(phase.id).filter((t) => t.categorie_type === typeGroupe);
  const blocs = tournoisDuGroupe.map(construireBlocPoule);

  // Categorie a afficher active : celle demandee explicitement (ex. juste
  // apres avoir valide/annule/saisi un resultat POUR CETTE categorie, cf.
  // ?actif=<tournoiId> pose par les redirections ci-dessous — sans ca, un
  // echange htmx qui remplace toute la page reviendrait toujours a la
  // premiere categorie par defaut), sinon la premiere categorie NON masquee
  // (cf. navigation/masque ci-dessous) — inutile d'atterrir par defaut sur
  // une categorie que l'arbitre a justement choisi de reléguer.
  const premiereVisible = blocs.find((b) => !b.tournoi.masque_navigation) || blocs[0];
  // Un ?actif= d'un autre groupe ou tour (page rouverte via "Precedent") est ignore.
  const demandee = blocs.find((b) => b.tournoi.id === Number(req.query.actif));
  const blocActif = demandee || premiereVisible;
  const tournoiActifId = blocActif ? blocActif.tournoi.id : null;

  res.render('poules/tirage', {
    titre: 'Poules',
    cheminActuel: '/poules',
    phase,
    groupe,
    blocs,
    tournoiActifId,
    // N'emettre les copies hors-bande du bouton "Sortie de poules" (cf.
    // partials/bouton_sortie_poules.ejs) QUE pour une requete htmx : sur un
    // chargement de page normal, aucun script ne les intercepte pour les
    // repositionner par id — le navigateur les affiche telles quelles, en
    // double sous la grille des poules (bug constate).
    estHtmx: Boolean(req.get('HX-Request')),
    messageFlash: req.query.navBloque === '1' ? 'Impossible de masquer : au moins une catégorie doit rester visible dans les onglets.' : null,
    messageFlashType: 'alerte',
  });
});

// Lit les positions soumises par le formulaire de placement des nouveaux
// joueurs (cf. partials/placement_nouveaux_joueurs.ejs) — retourne null (pas
// une Map vide) si la soumission est manquante, incomplete, hors bornes ou
// contient un doublon : dans tous ces cas, le formulaire doit etre
// re-affiche plutot que d'appliquer un placement invalide. Jamais confiance
// au JS cote client seul (qui empeche deja les doublons a la saisie) — le
// vrai garde-fou est ici.
function lirePositionsNouveauxJoueurs(body, nouveauxJoueurs, totalPresents) {
  const positions = new Map();
  const valeursVues = new Set();
  for (const j of nouveauxJoueurs) {
    const valeur = Number(body[`position_${j.id}`]);
    if (!Number.isInteger(valeur) || valeur < 1 || valeur > totalPresents) return null;
    if (valeursVues.has(valeur)) return null;
    valeursVues.add(valeur);
    positions.set(j.id, valeur);
  }
  return positions;
}

// --- Génération / régénération du tirage (brouillon) -------------------------
// Pour un tour dont le tirage se base sur le classement du tour precedent
// (cf. seedingService.construireOrdreSeedTour2), un joueur present a CE tour
// mais absent du tour precedent (nouvel inscrit, ou absent au tour precedent)
// n'a pas de tete de serie connue — demande explicite de l'organisateur :
// plutot que de le placer automatiquement en fin de liste, cette route
// affiche d'abord un formulaire lui demandant OU le placer, pour CHACUN de
// ces nouveaux joueurs (position 1 = tete de serie n°1), avant de composer
// les poules. Le formulaire de placement re-soumet a cette meme route avec
// les positions choisies ; tant qu'elles ne sont pas toutes valides, le
// formulaire est simplement re-affiche (jamais de generation partielle) —
// donc redemande a chaque generation/regeneration, jamais mis en cache,
// comme demande.
router.post('/:tournoiId/generer', (req, res) => {
  const tournoiId = Number(req.params.tournoiId);
  const tournoi = tournoisDb.obtenirTournoi(tournoiId);
  if (!tournoi) return envoyerErreur(req, res, 'Tournoi introuvable.', 404);
  if (poulesDb.tirageEstValide(tournoiId)) return envoyerErreur(req, res, MESSAGE_TIRAGE_DEJA_VALIDE);

  const presents = presencesDb.listerJoueursPresents(tournoiId, tournoi.phase_id, tournoi.categorie_id);
  // Priorite au nombre personnalise s'il est renseigne, sinon la repartition
  // choisie parmi les propositions (poules de 3/4 uniquement).
  const nombrePoulesDemande = Number(req.body.nombrePoulesPersonnalise) || Number(req.body.nombrePoules) || 1;
  const nombrePoules = Math.min(Math.max(nombrePoulesDemande, 1), Math.max(presents.length, 1));

  const ordreSeedForce = seedingService.construireOrdreSeedTour2(tournoi);
  const nouveauxJoueurs = seedingService.trouverNouveauxJoueurs(presents, ordreSeedForce);

  let ordreSeedFinal = ordreSeedForce;
  if (nouveauxJoueurs.length) {
    const positions = req.body.placementNouveauxSoumis
      ? lirePositionsNouveauxJoueurs(req.body, nouveauxJoueurs, presents.length)
      : null;
    if (!positions) {
      return res.render('poules/placement_nouveaux', {
        titre: 'Placer les nouveaux joueurs',
        cheminActuel: req.originalUrl,
        tournoi,
        nombrePoules,
        nouveauxJoueurs,
        totalPresents: presents.length,
        erreurPositions: Boolean(req.body.placementNouveauxSoumis),
      });
    }
    // Le point d'insertion (position choisie par l'organisateur) est relatif
    // a la liste FILTREE aux presents de ce tour, jamais a ordreSeedForce brut
    // (qui peut encore contenir des joueurs absents a ce tour — exception 1) :
    // sans ce filtrage prealable, la position finale de chaque nouveau joueur
    // se decalerait du nombre d'absents rencontres avant son insertion.
    const ordreFiltre = seedingService.filtrerOrdrePourPresents(ordreSeedForce, presents);
    ordreSeedFinal = seedingService.fusionnerOrdreAvecNouveaux(ordreFiltre, positions);
  }

  const { poules } = tirageService.composerPoules(presents, nombrePoules, ordreSeedFinal);

  // Remplace le brouillon precedent (supprime aussi, par cascade, d'eventuels
  // matchs si un tirage avait deja ete valide puis qu'on revient regenerer —
  // ce cas est bloque cote UI mais la cascade protege quand meme les donnees).
  poulesDb.supprimerPoulesTournoi(tournoiId);
  poules.forEach((joueursPoule, index) => {
    const pouleId = poulesDb.creerPoule(tournoiId, index + 1);
    joueursPoule.forEach((joueur, position) => poulesDb.ajouterJoueurPoule(pouleId, joueur.id, position + 1));
  });

  // Instantane de CETTE proposition (avant tout ajustement manuel), pour
  // pouvoir y revenir plus tard (cf. POST /:tournoiId/tirage-initial/restaurer)
  // — remplace l'instantane precedent, il n'y a qu'une seule "proposition
  // d'origine" a la fois : la plus recente generation.
  tournoisDb.enregistrerTirageInitial(tournoiId, poules.map((joueursPoule) => joueursPoule.map((j) => j.id)));

  res.redirect('/poules');
});

// Restaure la composition des poules telle que PROPOSEE par la derniere
// generation automatique (avant tout ajustement manuel via glisser-deposer)
// — demande explicite de l'organisateur : pouvoir annuler ses ajustements
// manuels pour revenir a la proposition d'origine, sans devoir regenerer un
// tirage totalement different (le tirage est partiellement aleatoire).
// Filtre defensif sur les joueurs encore presents : si l'emargement a change
// depuis la generation (rare, mais possible), un joueur devenu absent est
// simplement omis plutot que de faire echouer la restauration.
router.post('/:tournoiId/tirage-initial/restaurer', (req, res) => {
  const tournoiId = Number(req.params.tournoiId);
  const tournoi = tournoisDb.obtenirTournoi(tournoiId);
  if (!tournoi || !tournoi.tirage_initial_json) return res.redirect('/poules');
  if (poulesDb.tirageEstValide(tournoiId)) return envoyerErreur(req, res, MESSAGE_TIRAGE_DEJA_VALIDE);

  let poulesParIds;
  try {
    poulesParIds = JSON.parse(tournoi.tirage_initial_json);
  } catch (erreur) {
    return res.redirect('/poules');
  }

  const presentsParId = new Map(
    presencesDb.listerJoueursPresents(tournoiId, tournoi.phase_id, tournoi.categorie_id).map((j) => [j.id, j])
  );

  poulesDb.supprimerPoulesTournoi(tournoiId);
  poulesParIds.forEach((idsPoule, index) => {
    const idsPresents = idsPoule.filter((id) => presentsParId.has(id));
    if (!idsPresents.length) return; // toute la poule a disparu (tous absents) : rien a recreer
    const pouleId = poulesDb.creerPoule(tournoiId, index + 1);
    idsPresents.forEach((joueurId, position) => poulesDb.ajouterJoueurPoule(pouleId, joueurId, position + 1));
  });

  res.redirect('/poules');
});

// --- Redistribution manuelle : déplace un joueur vers une autre poule -------
// Un seul bouton "Déplacer le joueur" partagé par toute la catégorie (l'ID du
// joueur vient d'un radio coché sur sa ligne) : la poule source est donc
// retrouvée côté serveur plutôt que transmise par le formulaire. La poule
// cible peut être une poule existante ou "nouvelle" (créée à la volée, pour
// scinder une poule trop chargée sans avoir à tout régénérer).
router.post('/:tournoiId/deplacer', (req, res) => {
  const tournoiId = Number(req.params.tournoiId);
  const joueurId = Number(req.body.joueurId);
  if (!joueurId) return res.redirect('/poules');
  if (poulesDb.tirageEstValide(tournoiId)) return envoyerErreur(req, res, MESSAGE_TIRAGE_DEJA_VALIDE);

  const pouleSource = poulesDb.trouverPouleDuJoueur(tournoiId, joueurId);
  if (!pouleSource) return res.redirect('/poules');

  const pouleCibleId =
    req.body.pouleCibleId === 'nouvelle'
      ? poulesDb.creerPoule(tournoiId, poulesDb.prochainNumeroPoule(tournoiId))
      : Number(req.body.pouleCibleId);

  if (pouleSource.id !== pouleCibleId) {
    poulesDb.deplacerJoueurVersPoule(joueurId, pouleSource.id, pouleCibleId);
  }
  res.redirect('/poules');
});

// --- Reordonner manuellement la position d'un joueur au sein de SA poule ----
// (correction manuelle de l'ordre de force propose par le tirage
// automatique — position 1 = joueur le plus fort, cf. tirageService).
router.post('/:tournoiId/positions/deplacer', (req, res) => {
  if (poulesDb.tirageEstValide(Number(req.params.tournoiId))) return envoyerErreur(req, res, MESSAGE_TIRAGE_DEJA_VALIDE);
  const pouleId = Number(req.body.pouleId);
  const joueurId = Number(req.body.joueurId);
  const direction = req.body.direction === 'haut' ? 'haut' : 'bas';
  if (pouleId && joueurId) {
    poulesDb.deplacerPositionPoule(pouleId, joueurId, direction);
  }
  res.redirect('/poules');
});

// --- Validation définitive du tirage (génère les matchs de poule) ------------
router.post('/:tournoiId/valider', (req, res) => {
  const tournoiId = Number(req.params.tournoiId);
  // Valider a nouveau recreerait les tableaux finaux, scores compris.
  if (poulesDb.tirageEstValide(tournoiId)) return envoyerErreur(req, res, MESSAGE_TIRAGE_DEJA_VALIDE);
  const poules = poulesDb.listerPoulesAvecJoueursEtPresence(tournoiId);

  const { pret } = redistributionService.verifierPretPourValidation(poules);
  if (!pret) {
    return envoyerErreur(req, res, 'Certaines poules ne contiennent pas 3 ou 4 joueurs. Corrigez la répartition avant de valider.');
  }

  poules.forEach((poule) => {
    if (poule.joueurs.length >= 2) {
      matchsPouleDb.genererMatchsPoule(poule.id, poule.joueurs.map((j) => j.id));
    }
  });

  poulesDb.validerPoulesTournoi(tournoiId);
  tournoisDb.modifierStatutTournoi(tournoiId, 'poules_en_cours');

  // Cree immediatement le squelette des tableaux Haut/Bas (encore
  // entierement vide, aucune poule n'etant terminee a cet instant) — plus de
  // bouton manuel "Generer les tableaux finaux" : /tableaux affiche ce
  // squelette des maintenant pour cette categorie, et se complete tout seul
  // au fil des resultats de poule (cf. POST /:tournoiId/classement,
  // sortieService.completerTableauxHautBas).
  sortieService.creerSqueletteTableaux(tournoiId);

  res.redirect(`/poules?actif=${tournoiId}`);
});

// --- Annulation d'un tirage validé : retour à l'écran de préparation --------
// Garde la composition (poules/joueurs/positions) intacte — seuls les
// matchs générés et le statut "validé" sont défaits — pour permettre de
// reprendre la redistribution manuelle ou de régénérer un nouveau tirage.
// Refusée si au moins une poule a déjà un classement complet (au cas où le
// bouton, normalement désactivé côté client dans ce cas, serait quand même
// soumis) : annuler ferait alors perdre un résultat réellement saisi.
router.post('/:tournoiId/annuler-validation', protectionService.exigerMotDePasse, (req, res) => {
  const tournoiId = Number(req.params.tournoiId);
  const poules = poulesDb.listerPoulesAvecJoueursEtPresence(tournoiId);

  const uneSeulePouleTerminee = poules.some((p) => classementPouleService.calculerClassementPoule(p.joueurs).pouleComplete);
  // Un match de tableau deja joue interdit aussi l'annulation : elle supprime
  // les tableaux, donc ce resultat.
  if (uneSeulePouleTerminee || tableauxDb.tournoiAUneEliminationJouee(tournoiId)) return res.redirect(`/poules?actif=${tournoiId}`);

  poules.forEach((poule) => affectationsTableDb.retirerAffectationsPoule(poule.id));
  poulesDb.annulerValidationPoulesTournoi(tournoiId);
  tournoisDb.modifierStatutTournoi(tournoiId, 'preparation');

  res.redirect(`/poules?actif=${tournoiId}`);
});

// --- Masquage manuel sur l'écran salle (cf. routes/affichageSalle.js) : en
// complément du statut (qui rend une catégorie éligible dès la validation du
// tirage), permet à l'arbitre de retarder son apparition publique s'il
// valide à l'avance sans être encore prêt à l'exposer aux joueurs. -----------
router.post('/:tournoiId/affichage-salle/basculer', (req, res) => {
  const tournoiId = Number(req.params.tournoiId);
  tournoisDb.basculerMasqueEcranSalle(tournoiId);
  res.redirect(`/poules?actif=${tournoiId}`);
});

// --- Masquage manuel dans l'onglet de cette page (cf. partials/
// onglets_categories.ejs) : jamais retiree de la barre, juste allegee
// visuellement pour une categorie qui n'a plus besoin d'attention —
// independant de l'affichage-salle ci-dessus. Garde-fou : refuse de masquer
// la DERNIERE categorie encore visible du groupe (tour x adultes/jeunes) —
// sans ca, la barre d'onglets pourrait se retrouver entierement atenuee et
// personne ne pourrait plus s'y retrouver au premier coup d'oeil. -----------
router.post('/:tournoiId/navigation/basculer', (req, res) => {
  const tournoiId = Number(req.params.tournoiId);
  const tournoi = tournoisDb.obtenirTournoi(tournoiId);
  if (!tournoi) return res.redirect('/poules');

  if (!tournoi.masque_navigation) {
    const soeurs = tournoisDb.listerTournoisParPhase(tournoi.phase_id).filter((t) => t.categorie_type === tournoi.categorie_type);
    const resteVisible = soeurs.some((t) => t.id !== tournoiId && !t.masque_navigation);
    if (!resteVisible) return res.redirect(`/poules?actif=${tournoiId}&navBloque=1`);
  }

  tournoisDb.basculerMasqueNavigation(tournoiId);
  res.redirect(`/poules?actif=${tournoiId}`);
});

// --- Compatibilité : l'ancienne page dédiée "résultats de poule" est
// désormais fusionnée directement dans /poules (cf. construireBlocPoule,
// bloc.resultats) — cette route ne fait plus que rediriger, pour ne pas
// casser un éventuel lien/favori existant vers l'ancienne URL. ---------------
router.get('/:tournoiId/resultats', (req, res) => {
  res.redirect(`/poules?actif=${req.params.tournoiId}`);
});

// Fixe le classement final de TOUS les joueurs presents d'une poule en une
// seule fois (liste unique reordonnable via ▲/▼ cote client, puis "Valider",
// cf. carte_poule_resultats.ejs — plus rapide qu'un bouton de rang par
// joueur et par place).
//
// Deux cas bien distincts, selon que cette poule etait DEJA entierement
// classee avant cet appel (une CORRECTION) ou non (un classement pour la
// premiere fois) :
//   - 1ere fois : les qualifies de cette poule viennent forcement combler
//     des positions encore "en attente" du tableau final (cf.
//     sortieService.completerTableauxHautBas, jamais destructeur) — sans
//     risque quel que soit l'etat du reste du tableau (un autre match, issu
//     d'une autre poule deja terminee, peut deja etre en cours de jeu
//     ailleurs dans ce meme tournoi). Aucun garde-fou necessaire, comme
//     avant l'automatisation du tableau final.
//   - Correction : reclasse une poule qui avait deja fourni des qualifies
//     au tableau — regenere alors ENTIEREMENT les tableaux Haut/Bas (cf.
//     sortieService.genererEtPersisterTableaux), donc bloquee des qu'une
//     elimination du tableau final a deja ete jouee AILLEURS dans ce
//     tournoi (casserait un resultat deja acquis), et protegee par mot de
//     passe si le tableau est deja genere (meme garde-fou qu'avant
//     l'automatisation).
router.post('/:tournoiId/classement', (req, res) => {
  const tournoiId = Number(req.params.tournoiId);
  const pouleId = Number(req.body.pouleId);
  const ordre = (req.body.ordre || '')
    .split(',')
    .map(Number)
    .filter((id) => Number.isInteger(id) && id > 0);

  const joueursPoule = pouleId ? poulesDb.listerJoueursPouleAvecPresence(pouleId, tournoiId) : [];

  // Un joueur "potentiellement absent" doit d'abord etre confirme present ou
  // absent (cf. resolution-incertains, carte_poule_resultats.ejs) avant de
  // valider le classement — demande explicite de l'organisateur, pour ne
  // jamais figer un classement sur une incertitude. Le bouton est deja
  // desactive cote client dans ce cas ; ce controle serveur est le
  // veritable garde-fou (jamais confiance a un attribut disabled seul).
  const incertain = joueursPoule.some((j) => j.potentiellement_absent);
  if (incertain) return res.redirect(pageRefus(req, tournoiId, "Confirmez d'abord si les joueurs potentiellement absents ont joué."));

  // "Correction" (regeneration complete requise) si soit la poule est
  // actuellement classee, soit son classement precedent a deja ete
  // consomme par le tableau final avant d'etre annule (cf.
  // tableauxDb.pouleDejaResolueDansTableau : "Annuler ce classement" remet
  // les rangs a NULL sans desynchroniser le tableau, qui garde alors
  // l'ancien qualifie tant qu'une regeneration complete ne le corrige pas).
  const etaitDejaComplete =
    classementPouleService.calculerClassementPoule(joueursPoule).pouleComplete ||
    (pouleId && tableauxDb.pouleDejaResolueDansTableau(tournoiId, pouleId));
  const tableauDejaGenere = tableauxDb.tournoiATableauGenere(tournoiId);

  if (etaitDejaComplete) {
    // Correction : memes garde-fous qu'avant l'automatisation du tableau
    // final (cf. commentaires ci-dessus).
    if (tableauxDb.tournoiAUneEliminationJouee(tournoiId)) {
      return refuserTableauEntame(req, res, tournoiId);
    }
    if (tableauDejaGenere && !protectionService.verifierMotDePasse(req.body.motDePasseProtection)) {
      return res.redirect(pageRefus(req, tournoiId, 'Classement non modifié : mot de passe incorrect.'));
    }
  }

  if (pouleId && ordre.length) {
    poulesDb.definirClassementPoule(pouleId, ordre);
    // Poule desormais entierement classee -> libere automatiquement la ou
    // les tables qu'elle occupait, meme principe que la liberation
    // automatique d'un match de tableau des que son score est saisi.
    affectationsTableDb.retirerAffectationsPoule(pouleId);

    if (etaitDejaComplete && tableauDejaGenere) {
      // Correction d'une poule deja utilisee par le tableau : regeneration
      // entiere (cf. commentaire d'entete) — sans danger ici, aucune
      // elimination n'a encore ete jouee dans ce tournoi (verifie plus
      // haut), meme si d'autres poules restent encore en cours (elles
      // retombent simplement en attente dans le tableau reconstruit).
      // Echec possible en theorie seulement (categorie hors gabarit de
      // placement) : abandonne silencieusement plutot que de casser cet
      // echange htmx surgical, meme logique qu'avant.
      sortieService.genererEtPersisterTableaux(tournoiId);
    } else {
      // 1ere fois : complete le tableau final avec ce nouveau qualifie,
      // jamais destructeur (cf. entete de fonction).
      sortieService.completerTableauxHautBas(tournoiId);
    }

    // Bascule automatique vers l'etape "tableau final" (ecran salle, cf.
    // routes/affichageSalle.js determinerEtape) des que TOUTES les poules de
    // cette categorie sont terminees — remplace l'ancien declenchement
    // manuel (bouton "Generer les tableaux finaux", disparu) par la meme
    // condition, verifiee automatiquement a chaque classement de poule.
    const toutesPoulesTerminees = sortieService
      .calculerResultatsPoules(tournoiId)
      .every((p) => p.pouleComplete);
    if (toutesPoulesTerminees) tournoisDb.modifierStatutTournoi(tournoiId, 'tableau_final');
  }

  res.redirect(pageRetour(req, tournoiId));
});

// Annule le classement d'une poule marquee "Terminee" par erreur (ex.
// resultats saisis dans la mauvaise poule) : repasse la poule en "En cours"
// (cf. poulesDb.annulerClassementPoule). Meme garde-fou que la validation :
// bloque des qu'une elimination du tableau final a deja ete jouee (les
// resultats de poule ont deja servi a construire ce tableau).
router.post('/:tournoiId/classement/:pouleId/annuler', protectionService.exigerMotDePasse, (req, res) => {
  const tournoiId = Number(req.params.tournoiId);
  if (tableauxDb.tournoiAUneEliminationJouee(tournoiId)) {
    return refuserTableauEntame(req, res, tournoiId);
  }
  poulesDb.annulerClassementPoule(req.params.pouleId);
  // Retire ses qualifies du tableau final : leurs places redeviennent "en
  // attente". Sans cela, un match joue entre-temps ailleurs empechait de
  // reclasser cette poule. Aucun match n'a ete joue (verifie ci-dessus).
  sortieService.creerSqueletteTableaux(tournoiId);
  tournoisDb.modifierStatutTournoi(tournoiId, 'poules_en_cours');
  res.redirect(pageRetour(req, tournoiId));
});

// Attribution de table directement depuis la page resultats de poule
// (equivalent au menu Tables global, cf. routes/tables.js, mais sans quitter
// la categorie en cours). Purement indicatif/facultatif. Clic sur
// "Demarrer" -> attribution entierement automatique (cf.
// tableService.choisirTablePourPoule, qui gere aussi le repli "2 poules de 3
// partagent 1 table" quand plus aucune table n'est libre).
router.post('/:tournoiId/tables/assigner', (req, res) => {
  const tournoiId = Number(req.params.tournoiId);
  const pouleId = Number(req.body.pouleId);

  if (!pouleId) return res.redirect(`/poules?actif=${tournoiId}`);

  const tournoi = tournoisDb.obtenirTournoi(tournoiId);
  if (!tournoi) return res.redirect(`/poules?actif=${tournoiId}`);

  const typeGroupe = tournoi.categorie_type;
  const tablesOccupees = tableService.calculerTablesOccupeesGroupe(tournoi.phase_id, typeGroupe);
  const affectations = affectationsTableDb
    .listerAffectationsParPhase(tournoi.phase_id)
    .filter((a) => a.categorie_type === typeGroupe);
  const matchsAvecTable = matchsTableauDb
    .listerMatchsAvecTableParPhase(tournoi.phase_id)
    .filter((m) => m.categorie_type === typeGroupe);
  const tailleNouvellePoule = poulesDb.listerJoueursPoule(pouleId).length;

  const table = tableService.choisirTablePourPoule(
    tablesOccupees,
    tailleNouvellePoule,
    affectations,
    matchsAvecTable,
    tournoi.phase_nombre_tables,
    tableService.listerTablesIndisponibles(tournoi.phase_id)
  );
  if (table) affectationsTableDb.assignerTable(tournoiId, pouleId, table);

  res.redirect(`/poules?actif=${tournoiId}`);
});

// "Demarrer toutes les poules" : attribue une table a CHAQUE poule de ce
// tournoi qui n'en a pas encore (cf. tableService.planifierDemarrageToutesLesPoules),
// en une seule action apres la validation du tirage — plutot que de cliquer
// "Demarrer" poule par poule. Une poule sans table disponible est simplement
// laissee de cote (comme un clic individuel qui echouerait faute de table).
router.post('/:tournoiId/tables/demarrer-tout', (req, res) => {
  const tournoiId = Number(req.params.tournoiId);
  const tournoi = tournoisDb.obtenirTournoi(tournoiId);
  if (!tournoi) return res.redirect(`/poules?actif=${tournoiId}`);

  const typeGroupe = tournoi.categorie_type;
  const tablesOccupees = tableService.calculerTablesOccupeesGroupe(tournoi.phase_id, typeGroupe);
  const affectations = affectationsTableDb
    .listerAffectationsParPhase(tournoi.phase_id)
    .filter((a) => a.categorie_type === typeGroupe);
  const matchsAvecTable = matchsTableauDb
    .listerMatchsAvecTableParPhase(tournoi.phase_id)
    .filter((m) => m.categorie_type === typeGroupe);
  const poulesEnAttente = tableService.filtrerPoulesEnCours(
    affectationsTableDb.listerPoulesNonAffecteesPhase(tournoi.phase_id).filter((p) => p.tournoi_id === tournoiId)
  );

  const attributions = tableService.planifierDemarrageToutesLesPoules(
    poulesEnAttente,
    tablesOccupees,
    affectations,
    matchsAvecTable,
    tournoi.phase_nombre_tables,
    tableService.listerTablesIndisponibles(tournoi.phase_id)
  );
  attributions.forEach((a) => affectationsTableDb.assignerTable(a.tournoiId, a.pouleId, a.numeroTable));

  res.redirect(`/poules?actif=${tournoiId}`);
});

router.post('/:tournoiId/tables/:affectationId/retirer', (req, res) => {
  const tournoiId = Number(req.params.tournoiId);
  affectationsTableDb.retirerAffectation(req.params.affectationId);
  res.redirect(`/poules?actif=${tournoiId}`);
});

module.exports = router;
