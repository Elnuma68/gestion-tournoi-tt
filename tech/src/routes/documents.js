// ============================================================================
// Route - Documents PDF téléchargeables (cas d'usage 6-partiel et 7)
// (liste d'émargement, feuilles de matchs, tableaux, classement)
// ============================================================================

const fs = require('fs');
const path = require('path');
const express = require('express');
const router = express.Router();

const { dossierRestitution } = require('../db/cheminsBase');
const tournoisDb = require('../db/requetes/tournois');
const competitionsDb = require('../db/requetes/competitions');
const presencesDb = require('../db/requetes/presences');
const poulesDb = require('../db/requetes/poules');
const matchsPouleDb = require('../db/requetes/matchsPoule');
const tableauxDb = require('../db/requetes/tableaux');
const matchsTableauDb = require('../db/requetes/matchsTableau');
const affectationsTableDb = require('../db/requetes/affectationsTable');
const phasesDb = require('../db/requetes/phases');
const resultatsPointsDb = require('../db/requetes/resultatsPoints');
const classementPouleService = require('../services/classementPouleService');
const pointsService = require('../services/pointsService');
const { categorieEntierementTerminee } = require('../services/arbreTableauService');
const pdfService = require('../services/pdfService');
const { envoyerErreur } = require('../services/erreurService');
const { formaterEchelon } = pdfService;

function chargerTournoi(req, res) {
  const tournoi = tournoisDb.obtenirTournoi(req.params.tournoiId);
  if (!tournoi) {
    envoyerErreur(req, res, 'Tournoi introuvable.', 404);
    return null;
  }
  return tournoi;
}

// N'affiche/ne propose a l'export QUE les documents reellement exploitables
// a l'instant T (demande explicite de l'organisateur — un lien vers un
// tableau final vide ou un classement partiel avant l'heure preterait a
// confusion) : mêmes conditions que celles deja appliquees cote serveur pour
// bloquer un telechargement direct par URL (categorieEntierementTerminee,
// cf. GET /classement ci-dessous), etendues ici aux feuilles/resultats de
// poules et aux tableaux.
function enrichirDocumentsTournoi(t) {
  return {
    ...t,
    // Poules generees (tirage valide) : des ce moment, feuilles ET resultats
    // de poules ont un sens (meme si les poules ne sont pas encore terminees).
    pouleGeneree: t.statut !== 'preparation',
    // "Phases eliminatoires" = tableau final, atteint une fois TOUTES les
    // poules terminees (cf. routes/poules.js POST /:tournoiId/classement) —
    // le squelette Haut/Bas existe en base des la validation du tirage, mais
    // ne represente rien d'exploitable avant ce statut.
    phaseEliminatoire: t.statut === 'tableau_final',
    aTableauBas: t.statut === 'tableau_final' && Boolean(tableauxDb.obtenirTableau(t.id, 'bas')),
    categorieTerminee: categorieEntierementTerminee(t.id),
  };
}

router.get('/', (req, res) => {
  const tournoisDisponibles = tournoisDb.listerTousTournois().map(enrichirDocumentsTournoi);
  const competitionsDisponibles = competitionsDb.listerCompetitions();

  // Regroupement par "serie" (une competition x une categorie, tous tours
  // confondus) pour le bouton d'export complet d'une serie — reprend
  // simplement l'ordre deja trie de listerTousTournois (competition, puis
  // ordre de phase, puis ordre de categorie).
  const seriesParCle = new Map();
  tournoisDisponibles.forEach((t) => {
    const cle = `${t.competition_id}-${t.categorie_id}`;
    if (!seriesParCle.has(cle)) {
      seriesParCle.set(cle, {
        competitionId: t.competition_id,
        categorieId: t.categorie_id,
        competitionNom: t.competition_nom,
        categorieNom: t.categorie_nom,
        tournois: [],
      });
    }
    seriesParCle.get(cle).tournois.push(t);
  });
  const series = [...seriesParCle.values()];

  let messageFlash = null;
  if (req.query.exportTout === 'ok') messageFlash = `${req.query.nombre} classement(s) exporté(s) dans ${req.query.dossier}.`;
  else if (req.query.exportTour === 'ok') messageFlash = `${req.query.nombre} document(s) exporté(s) dans ${req.query.dossier}.`;
  else if (req.query.exportSerie === 'ok') messageFlash = `${req.query.nombre} document(s) exporté(s) (série complète) dans ${req.query.dossier}.`;

  res.render('documents/vue', {
    titre: 'Documents',
    cheminActuel: req.originalUrl,
    tournoisDisponibles,
    series,
    competitionsDisponibles,
    messageFlash,
    messageFlashType: 'succes',
  });
});

// --- Récapitulatif des présences par club, pour la trésorière ---------------
// Contrairement a tout le reste de /documents (scope = UN tournoi = une
// phase x une categorie), ce document est a l'echelle de la COMPETITION
// entiere : les 2 tours (1er/2nd) ET les 2 groupes (jeunes/adultes) y
// apparaissent ensemble, cote a cote par joueur — la tresoriere a besoin
// d'une vue d'ensemble par club, pas categorie par categorie.
router.get('/presences-tresoriere/:competitionId', (req, res) => {
  const competition = competitionsDb.obtenirCompetition(req.params.competitionId);
  if (!competition) return envoyerErreur(req, res, 'Compétition introuvable.', 404);

  const phases = phasesDb.listerPhasesParCompetition(competition.id);
  if (!phases.length) {
    return envoyerErreur(req, res, 'Aucun tour créé pour cette compétition.', 404);
  }

  // listerPresencesPhase ramene DEJA toutes les categories (jeunes+adultes)
  // d'une phase en une seule liste (contrairement aux routes/vues normales,
  // toujours filtrees par groupe) — exactement ce qu'il faut ici. Fusionne
  // ensuite par (joueur, categorie) : une meme inscription (au niveau
  // competition, pas phase, cf. presencesDb) peut avoir un statut de
  // presence different d'un tour a l'autre.
  // Seulement present/absent : ce recapitulatif n'a pas vocation a montrer un
  // statut "incertain" (demande explicite) — a ce stade, la presence doit
  // etre tranchee. present reste vrai tant que "potentiellement absent" n'a
  // pas ete confirme absent (cf. presencesDb.definirPotentiellementAbsent),
  // donc l'inclure ici dans "present" reste coherent avec le reste de l'appli.
  const statutLigne = (l) => {
    if (l.absent) return 'absent';
    if (l.present) return 'present';
    return null;
  };
  const parCle = new Map();
  phases.forEach((phase, indexPhase) => {
    presencesDb.listerPresencesPhase(phase.id).forEach((l) => {
      const cle = `${l.joueur_id}-${l.categorie_id}`;
      if (!parCle.has(cle)) {
        parCle.set(cle, {
          nom: l.nom,
          prenom: l.prenom,
          club_nom: l.club_nom,
          categorie_nom: l.categorie_nom,
          categorie_ordre: l.categorie_ordre,
          categorie_type: l.categorie_type,
          statuts: new Array(phases.length).fill(null),
        });
      }
      parCle.get(cle).statuts[indexPhase] = statutLigne(l);
    });
  });

  const lignes = [...parCle.values()].sort(
    (a, b) =>
      (a.club_nom || '').localeCompare(b.club_nom || '') ||
      a.categorie_ordre - b.categorie_ordre ||
      a.nom.localeCompare(b.nom)
  );

  // totalAdultes/totalJeunes : nombre de lignes (joueur x categorie) du club
  // par type de categorie, sur l'ensemble de la saison (les 2 tours sont deja
  // fusionnes ci-dessus) — affiche a cote du nom du club (cf.
  // pdfService.genererPresencesTresoriere), demande explicite de la
  // tresoriere pour voir l'effectif total d'un coup d'oeil sans compter les
  // lignes une par une.
  const clubs = [];
  lignes.forEach((l) => {
    const dernier = clubs[clubs.length - 1];
    if (dernier && dernier.club === l.club_nom) dernier.lignes.push(l);
    else clubs.push({ club: l.club_nom, lignes: [l] });
  });
  clubs.forEach((groupeClub) => {
    groupeClub.totalAdultes = groupeClub.lignes.filter((l) => l.categorie_type === 'classement').length;
    groupeClub.totalJeunes = groupeClub.lignes.filter((l) => l.categorie_type === 'age').length;
  });

  pdfService.genererPresencesTresoriere(res, competition, phases, clubs);
});

// --- Liste d'émargement -------------------------------------------------------
router.get('/emargement/:tournoiId', (req, res) => {
  const tournoi = chargerTournoi(req, res);
  if (!tournoi) return;
  const joueurs = presencesDb.listerPresencesTournoiParClub(tournoi.id, tournoi.phase_id, tournoi.categorie_id);
  pdfService.genererListeEmargement(res, tournoi, joueurs);
});

// --- Feuilles de matchs de poule (avec numéro(s) de table) --------------------
router.get('/feuilles-poules/:tournoiId', (req, res) => {
  const tournoi = chargerTournoi(req, res);
  if (!tournoi) return;
  const affectations = affectationsTableDb.listerAffectationsParPhase(tournoi.phase_id);
  const poules = poulesDb.listerPoulesAvecJoueurs(tournoi.id).map((poule) => ({
    ...poule,
    matchs: matchsPouleDb.listerMatchsPoule(poule.id),
    tables: affectations.filter((a) => a.poule_id === poule.id).map((a) => a.numero_table),
  }));
  const tournoiPourPdf = {
    ...tournoi,
    echelon: formaterEchelon(tournoi),
    categorieLabel: tournoi.categorie_type === 'classement' ? 'Adultes' : 'Jeunes',
  };
  pdfService.genererFeuillesPoules(res, tournoiPourPdf, poules);
});

// --- Résultats des poules (classement déjà saisi, distinct des feuilles vierges ci-dessus) --
router.get('/resultats-poules/:tournoiId', (req, res) => {
  const tournoi = chargerTournoi(req, res);
  if (!tournoi) return;

  const affectationsParPoule = new Map();
  affectationsTableDb.listerAffectationsParTournoi(tournoi.id).forEach((a) => {
    const liste = affectationsParPoule.get(a.poule_id) || [];
    liste.push(a);
    affectationsParPoule.set(a.poule_id, liste);
  });

  const poules = poulesDb.listerPoulesAvecJoueursEtPresence(tournoi.id).map((poule) => {
    const { classement } = classementPouleService.calculerClassementPoule(poule.joueurs);
    return { ...poule, classement, tables: affectationsParPoule.get(poule.id) || [] };
  });

  pdfService.genererResultatsPoulesPdf(res, tournoi, poules);
});

// --- Tableaux finaux (Haut et/ou Bas, imprimables independamment) ---------------
function construireTours(tableau) {
  const matchs = matchsTableauDb.listerMatchs(tableau.id);
  const nbTours = Math.log2(tableau.taille);
  const tours = [];
  const avantTours = matchs.filter((m) => m.tour === 0);
  if (avantTours.length) tours.push({ numero: 0, matchs: avantTours });
  for (let tour = 1; tour <= nbTours; tour += 1) {
    tours.push({ numero: tour, matchs: matchs.filter((m) => m.tour === tour) });
  }
  return tours;
}

// Les deux tableaux ensemble (une page chacun) — conserve pour un
// telechargement complet en un clic.
router.get('/tableau/:tournoiId', (req, res) => {
  const tournoi = chargerTournoi(req, res);
  if (!tournoi) return;
  const tableauHaut = tableauxDb.obtenirTableau(tournoi.id, 'haut');
  if (!tableauHaut) return envoyerErreur(req, res, "Les tableaux finaux n'ont pas encore été générés.");
  const tableauBas = tableauxDb.obtenirTableau(tournoi.id, 'bas');

  pdfService.genererTableauxPdf(res, tournoi, {
    haut: construireTours(tableauHaut),
    bas: tableauBas ? construireTours(tableauBas) : null,
  });
});

// Tableau Haut seul, pour l'imprimer/le diffuser independamment du Bas.
router.get('/tableau/:tournoiId/haut', (req, res) => {
  const tournoi = chargerTournoi(req, res);
  if (!tournoi) return;
  const tableauHaut = tableauxDb.obtenirTableau(tournoi.id, 'haut');
  if (!tableauHaut) return envoyerErreur(req, res, "Le tableau Haut n'a pas encore été généré.");

  pdfService.genererTableauxPdf(res, tournoi, { haut: construireTours(tableauHaut), bas: null });
});

// Tableau Bas seul.
router.get('/tableau/:tournoiId/bas', (req, res) => {
  const tournoi = chargerTournoi(req, res);
  if (!tournoi) return;
  const tableauBas = tableauxDb.obtenirTableau(tournoi.id, 'bas');
  if (!tableauBas) return envoyerErreur(req, res, "Le tableau Bas n'a pas encore été généré (poules de 3 uniquement, ou pas encore généré).");

  pdfService.genererTableauxPdf(res, tournoi, { haut: null, bas: construireTours(tableauBas) });
});

// --- Classement -------------------------------------------------------------------

// Calcule (et persiste, cf. resultatsPointsDb) le classement complet d'un
// tournoi (hommes/femmes + cumul inter-tours) — extrait de la route
// GET /classement/:tournoiId pour etre reutilisee par l'export groupe
// (POST /export-tout) sans dupliquer cette logique par categorie.
function construireClassementTournoi(tournoi) {
  const inscritsAvecPresence = presencesDb.listerPresencesTournoi(tournoi.id, tournoi.phase_id, tournoi.categorie_id);
  const poulesAvecResultats = poulesDb.listerPoulesAvecJoueursEtPresence(tournoi.id).map((poule) => {
    const { classement } = classementPouleService.calculerClassementPoule(poule.joueurs);
    return { pouleId: poule.id, pouleNumero: poule.numero, classement };
  });
  const tableauHaut = tableauxDb.obtenirTableau(tournoi.id, 'haut');
  const tableauBas = tableauxDb.obtenirTableau(tournoi.id, 'bas');
  const matchsHaut = tableauHaut ? matchsTableauDb.listerMatchs(tableauHaut.id) : null;
  const matchsBas = tableauBas ? matchsTableauDb.listerMatchs(tableauBas.id) : null;

  const classement = pointsService.calculerClassementTournoi(tournoi, inscritsAvecPresence, poulesAvecResultats, matchsHaut, matchsBas);

  resultatsPointsDb.enregistrerPoints(
    tournoi.id,
    classement.map((c) => ({ joueurId: c.joueur.id, rang: c.rang, points: c.points, present: c.present }))
  );

  let classementCumule = null;
  const phasesLiees = [tournoi.phase_id, ...phasesDb.listerChainePhasesPrecedentes(tournoi.phase_id).map((p) => p.id)];
  const phaseSuivante = phasesDb.obtenirPhaseSuivante(tournoi.phase_id);
  if (phaseSuivante) phasesLiees.push(phaseSuivante.id);

  const tournoisAvecPoints = [...new Set(phasesLiees)]
    .map((phaseId) => tournoisDb.obtenirTournoiParPhaseCategorie(phaseId, tournoi.categorie_id))
    .filter(Boolean)
    .filter((t) => resultatsPointsDb.listerParTournoi(t.id).length > 0)
    .map((t) => ({ phaseNom: t.phase_nom, points: resultatsPointsDb.listerParTournoi(t.id) }));

  if (tournoisAvecPoints.length >= 2) {
    classementCumule = pointsService.calculerClassementCumule(tournoisAvecPoints);
  }

  return {
    classementHommes: classement.filter((c) => c.joueur.sexe === 'H'),
    classementFemmes: classement.filter((c) => c.joueur.sexe === 'F'),
    classementCumuleHommes: classementCumule ? classementCumule.filter((c) => c.joueur.sexe === 'H') : null,
    classementCumuleFemmes: classementCumule ? classementCumule.filter((c) => c.joueur.sexe === 'F') : null,
  };
}

// Le classement (officiel H/F comme general) n'est telechargeable qu'une
// fois la categorie reellement terminee (Haut ET Bas s'il existe) — avant
// ca, un PDF "final" telechargeable serait trompeur (les boutons
// correspondants sont d'ailleurs desactives sur /resultats tant que ce
// n'est pas le cas, cf. resultats/vue.ejs). Un acces direct par URL (lien
// partage, favori...) reste donc lui aussi bloque, pas seulement le bouton.
router.get('/classement/:tournoiId', (req, res) => {
  const tournoi = chargerTournoi(req, res);
  if (!tournoi) return;

  if (!categorieEntierementTerminee(tournoi.id)) {
    return pdfService.genererMessageCategorieNonTerminee(res, tournoi, 'classement', 'Classement');
  }

  const { classementHommes, classementFemmes, classementCumuleHommes, classementCumuleFemmes } = construireClassementTournoi(tournoi);

  pdfService.genererClassementPdf(res, tournoi, classementHommes, classementFemmes, classementCumuleHommes, classementCumuleFemmes);
});

// Classement general (tous sexes confondus) — purement informatif, en plus
// des classements masculin/feminin ci-dessus (ne les remplace pas, cf.
// pointsService.calculerClassementGeneralTournoi).
router.get('/classement-general/:tournoiId', (req, res) => {
  const tournoi = chargerTournoi(req, res);
  if (!tournoi) return;

  if (!categorieEntierementTerminee(tournoi.id)) {
    return pdfService.genererMessageCategorieNonTerminee(res, tournoi, 'classement-general', 'Classement général');
  }

  const inscritsAvecPresence = presencesDb.listerPresencesTournoi(tournoi.id, tournoi.phase_id, tournoi.categorie_id);
  const poulesAvecResultats = poulesDb.listerPoulesAvecJoueursEtPresence(tournoi.id).map((poule) => {
    const { classement } = classementPouleService.calculerClassementPoule(poule.joueurs);
    return { pouleId: poule.id, pouleNumero: poule.numero, classement };
  });
  const tableauHaut = tableauxDb.obtenirTableau(tournoi.id, 'haut');
  const tableauBas = tableauxDb.obtenirTableau(tournoi.id, 'bas');
  const matchsHaut = tableauHaut ? matchsTableauDb.listerMatchs(tableauHaut.id) : null;
  const matchsBas = tableauBas ? matchsTableauDb.listerMatchs(tableauBas.id) : null;

  const classementGeneral = pointsService.calculerClassementGeneralTournoi(tournoi, inscritsAvecPresence, poulesAvecResultats, matchsHaut, matchsBas);

  pdfService.genererClassementGeneralPdf(res, tournoi, classementGeneral);
});

// --- Export groupe des classements (dossier de restitution) -----------------------
// Enleve tout caractere non sur pour un nom de fichier/dossier Windows.
// Express 4 ne rattrape pas l'echec d'une route async : sans cela, un seul
// fichier impossible a ecrire (ex. PDF encore ouvert sous Windows) arreterait
// toute l'application en plein tournoi.
function exporterSansArreter(route) {
  return async (req, res) => {
    try {
      await route(req, res);
    } catch (erreur) {
      console.error("Erreur pendant l'export :", erreur);
      const fichier = erreur.path ? ` « ${path.basename(erreur.path)} »` : '';
      const message = CODES_FICHIER_BLOQUE.includes(erreur.code)
        ? `Export interrompu : le fichier${fichier} ne peut pas être remplacé. S'il est ouvert dans un lecteur PDF, fermez-le puis relancez l'export.`
        : `Export interrompu : ${erreur.message}`;
      envoyerErreur(req, res, message, 500);
    }
  };
}
const CODES_FICHIER_BLOQUE = ['EBUSY', 'EPERM', 'EACCES', 'EISDIR'];

function assainirNomFichier(nom) {
  return String(nom).replace(/[\\/:*?"<>|]/g, '-').trim();
}

const TYPE_PAR_GROUPE = { adultes: 'classement', jeunes: 'age' };

router.post('/export-tout', exporterSansArreter(async (req, res) => {
  const phase = res.locals.phaseActif;
  const groupe = res.locals.groupeActif;
  if (!phase || !groupe) return res.redirect('/documents');

  const typeGroupe = TYPE_PAR_GROUPE[groupe];
  const tournoisDuGroupe = tournoisDb.listerTournoisParPhase(phase.id).filter((t) => t.categorie_type === typeGroupe);
  if (!tournoisDuGroupe.length) return res.redirect('/documents');

  const sousDossier = assainirNomFichier(`${tournoisDuGroupe[0].competition_nom} - ${phase.nom} - ${groupe}`);
  const dossierCible = path.join(dossierRestitution, sousDossier);
  fs.mkdirSync(dossierCible, { recursive: true });

  for (const tournoi of tournoisDuGroupe) {
    const { classementHommes, classementFemmes, classementCumuleHommes, classementCumuleFemmes } = construireClassementTournoi(tournoi);
    const cheminFichier = path.join(dossierCible, `classement-${assainirNomFichier(tournoi.categorie_nom)}.pdf`);
    await pdfService.genererClassementPdfVersFichier(cheminFichier, tournoi, classementHommes, classementFemmes, classementCumuleHommes, classementCumuleFemmes);
  }

  res.redirect(`/documents?exportTout=ok&nombre=${tournoisDuGroupe.length}&dossier=${encodeURIComponent(dossierCible)}`);
}));

// --- Export "tout ce qui est exploitable" d'un tournoi (un tour d'une serie) --
// Reutilise par /export-tour (un seul tournoi) et /export-serie (tous les
// tournois d'une meme serie, un sous-dossier par tour) — n'ecrit QUE les
// documents actuellement exploitables, memes conditions que la liste
// affichee sur /documents (cf. enrichirDocumentsTournoi ci-dessus) : jamais
// un tableau ou un classement premature/vide.
async function exporterDocumentsTournoi(tournoi, dossierCible) {
  fs.mkdirSync(dossierCible, { recursive: true });
  let nombre = 0;

  const joueursEmargement = presencesDb.listerPresencesTournoiParClub(tournoi.id, tournoi.phase_id, tournoi.categorie_id);
  await pdfService.genererListeEmargementVersFichier(path.join(dossierCible, 'emargement.pdf'), tournoi, joueursEmargement);
  nombre += 1;

  if (tournoi.statut !== 'preparation') {
    const affectations = affectationsTableDb.listerAffectationsParPhase(tournoi.phase_id);
    const poulesFeuilles = poulesDb.listerPoulesAvecJoueurs(tournoi.id).map((poule) => ({
      ...poule,
      matchs: matchsPouleDb.listerMatchsPoule(poule.id),
      tables: affectations.filter((a) => a.poule_id === poule.id).map((a) => a.numero_table),
    }));
    const tournoiPourPdf = { ...tournoi, echelon: formaterEchelon(tournoi), categorieLabel: tournoi.categorie_type === 'classement' ? 'Adultes' : 'Jeunes' };
    await pdfService.genererFeuillesPoulesVersFichier(path.join(dossierCible, 'feuilles-poules.pdf'), tournoiPourPdf, poulesFeuilles);
    nombre += 1;

    const affectationsParPoule = new Map();
    affectationsTableDb.listerAffectationsParTournoi(tournoi.id).forEach((a) => {
      const liste = affectationsParPoule.get(a.poule_id) || [];
      liste.push(a);
      affectationsParPoule.set(a.poule_id, liste);
    });
    const poulesResultats = poulesDb.listerPoulesAvecJoueursEtPresence(tournoi.id).map((poule) => {
      const { classement } = classementPouleService.calculerClassementPoule(poule.joueurs);
      return { ...poule, classement, tables: affectationsParPoule.get(poule.id) || [] };
    });
    await pdfService.genererResultatsPoulesPdfVersFichier(path.join(dossierCible, 'resultats-poules.pdf'), tournoi, poulesResultats);
    nombre += 1;
  }

  if (tournoi.statut === 'tableau_final') {
    const tableauHaut = tableauxDb.obtenirTableau(tournoi.id, 'haut');
    if (tableauHaut) {
      const tableauBas = tableauxDb.obtenirTableau(tournoi.id, 'bas');
      await pdfService.genererTableauxPdfVersFichier(path.join(dossierCible, 'tableaux.pdf'), tournoi, {
        haut: construireTours(tableauHaut),
        bas: tableauBas ? construireTours(tableauBas) : null,
      });
      nombre += 1;
    }
  }

  if (categorieEntierementTerminee(tournoi.id)) {
    const { classementHommes, classementFemmes, classementCumuleHommes, classementCumuleFemmes } = construireClassementTournoi(tournoi);
    await pdfService.genererClassementPdfVersFichier(path.join(dossierCible, 'classement.pdf'), tournoi, classementHommes, classementFemmes, classementCumuleHommes, classementCumuleFemmes);
    nombre += 1;
  }

  return nombre;
}

// Bouton "Exporter les résultats de ce tour" (un seul tournoi = une seule
// ligne du tableau /documents).
router.post('/export-tour/:tournoiId', exporterSansArreter(async (req, res) => {
  const tournoi = chargerTournoi(req, res);
  if (!tournoi) return;

  const sousDossier = assainirNomFichier(`${tournoi.competition_nom} - ${tournoi.phase_nom} - ${tournoi.categorie_nom}`);
  const dossierCible = path.join(dossierRestitution, sousDossier);
  const nombre = await exporterDocumentsTournoi(tournoi, dossierCible);

  res.redirect(`/documents?exportTour=ok&nombre=${nombre}&dossier=${encodeURIComponent(dossierCible)}`);
}));

// Bouton "Exporter toute la série" (une compétition x une catégorie, TOUS
// les tours confondus — 1er ET 2nd tour dès qu'ils existent) : un
// sous-dossier par tour, dans un dossier commun a la serie.
router.post('/export-serie/:competitionId/:categorieId', exporterSansArreter(async (req, res) => {
  const competitionId = Number(req.params.competitionId);
  const categorieId = Number(req.params.categorieId);
  const tournoisSerie = tournoisDb
    .listerTousTournois()
    .filter((t) => t.competition_id === competitionId && t.categorie_id === categorieId);
  if (!tournoisSerie.length) return res.redirect('/documents');

  const dossierSerie = path.join(
    dossierRestitution,
    assainirNomFichier(`${tournoisSerie[0].competition_nom} - ${tournoisSerie[0].categorie_nom} (série complète)`)
  );

  let nombre = 0;
  for (const tournoi of tournoisSerie) {
    const dossierTour = path.join(dossierSerie, assainirNomFichier(tournoi.phase_nom));
    nombre += await exporterDocumentsTournoi(tournoi, dossierTour);
  }

  res.redirect(`/documents?exportSerie=ok&nombre=${nombre}&dossier=${encodeURIComponent(dossierSerie)}`);
}));

module.exports = router;
