// ============================================================================
// Service - Attribution des poules ET des matchs de tableau final aux 16
// tables de jeu.
//
// Les tables sont partagees entre toutes les categories jouees le meme tour,
// poules ET tableaux confondus (l'organisateur gere lui-meme le decalage
// horaire reel entre categories : quand une categorie passe aux tableaux,
// ses tables se liberent pour une autre catégorie encore en poules, ou pour
// un autre match de tableau). Deux cas "a eviter" mais autorises pour les
// poules :
//   - deux poules de 3 sur la meme table,
//   - une poule de 4 sur une seule table (recommande : 2 tables si la place
//     le permet).
// Un match de tableau n'occupe jamais qu'une seule table a la fois (cf.
// matchs_tableau.numero_table), et la libere automatiquement des que son
// resultat est saisi (cf. matchsTableauDb.enregistrerScoreMatch).
// ============================================================================

const affectationsTableDb = require('../db/requetes/affectationsTable');
const matchsTableauDb = require('../db/requetes/matchsTableau');
const poulesDb = require('../db/requetes/poules');
const tablesIndisponiblesDb = require('../db/requetes/tablesIndisponibles');
const classementPouleService = require('./classementPouleService');
const { nomTour } = require('./pdfService');

// Repli defensif si un appelant omet le nombre de tables (ne devrait pas
// arriver : chaque phase a desormais son propre nombre_tables, cf.
// schema.sql, configurable sur /parametrage/saisons — 16 est la capacite
// habituelle de la salle du club).
const NB_TABLES_PAR_DEFAUT = 16;

// Ensemble des numeros de table actuellement occupes (poules + matchs de
// tableau) OU rendus indisponibles (cf. tablesIndisponiblesDb), pour un
// groupe (adultes/jeunes) d'une phase donnee — utilise pour ne proposer que
// les tables reellement libres lors d'une attribution. Une table
// indisponible est traitee comme occupee pour toute NOUVELLE attribution
// (automatique ou manuelle) ; elle ne touche jamais aux occupants qu'elle
// portait deja (cf. construireGrilleTables).
function calculerTablesOccupeesGroupe(phaseId, typeGroupe) {
  const occupees = new Set();
  affectationsTableDb
    .listerAffectationsParPhase(phaseId)
    .filter((a) => a.categorie_type === typeGroupe)
    .forEach((a) => occupees.add(a.numero_table));
  matchsTableauDb
    .listerMatchsAvecTableParPhase(phaseId)
    .filter((m) => m.categorie_type === typeGroupe)
    .forEach((m) => occupees.add(m.numero_table));
  listerTablesIndisponibles(phaseId).forEach((n) => occupees.add(n));
  return occupees;
}

// Numeros des tables rendues indisponibles pour une phase. A transmettre a
// choisirTablePourPoule / planifierDemarrageToutesLesPoules : une table
// indisponible qui porte encore une poule de 3 ne doit jamais etre proposee
// au partage (tablesOccupees seul ne permet pas de la distinguer d'une table
// simplement occupee).
function listerTablesIndisponibles(phaseId) {
  return new Set(tablesIndisponiblesDb.listerIndisponibilitesParPhase(phaseId).map((i) => i.numero_table));
}

// Numeros de table (1..nombreTables) non occupes, tous statuts/categories du
// groupe confondus (poules ET matchs de tableau).
function calculerTablesLibres(phaseId, typeGroupe, nombreTables) {
  const tablesOccupees = calculerTablesOccupeesGroupe(phaseId, typeGroupe);
  const tablesLibres = [];
  for (let n = 1; n <= (nombreTables || NB_TABLES_PAR_DEFAUT); n += 1) {
    if (!tablesOccupees.has(n)) tablesLibres.push(n);
  }
  return tablesLibres;
}

// Ne garde, parmi des poules sans table assignee (cf.
// affectationsTableDb.listerPoulesNonAffecteesPhase), que celles qui ne sont
// pas encore terminees (classement pas entierement saisi) — une poule
// validee n'a plus besoin de table, inutile de continuer a la proposer dans
// les listes d'attribution.
function filtrerPoulesEnCours(poules) {
  return poules.filter((p) => {
    const joueurs = poulesDb.listerJoueursPouleAvecPresence(p.id, p.tournoi_id);
    return !classementPouleService.calculerClassementPoule(joueurs).pouleComplete;
  });
}

// Secondes ecoulees depuis un horodatage SQLite ("AAAA-MM-JJ HH:MM:SS", UTC
// sans 'T' ni 'Z') — factorise (chrono d'occupation de table ET chrono
// d'indisponibilite partagent exactement ce calcul). datetime('now') de
// SQLite est en UTC, mais ce format sans 'T' ni 'Z' serait sinon interprete
// comme une heure LOCALE par new Date(...) dans la plupart des moteurs JS —
// d'ou leur ajout explicite avant de parser.
function secondesDepuis(horodatage) {
  if (!horodatage) return null;
  return Math.max(0, Math.round((Date.now() - Date.parse(`${horodatage.replace(' ', 'T')}Z`)) / 1000));
}

// Construit la grille des tables a partir des affectations de poules ET
// des matchs de tableau assignes. `partagePoulesDe3` distingue le cas
// particulier ou 2 poules de 3 partagent la meme table (autorise mais a
// signaler visuellement, cf. detecterAvertissements). `indisponibilites`
// (optionnel, cf. tablesIndisponiblesDb.listerIndisponibilitesParPhase) :
// une table indisponible reste indiquee meme si elle porte par ailleurs des
// occupants (ex. rendue indisponible en cours de match) — l'organisateur
// gere lui-meme la suite, l'application ne libere rien automatiquement.
function construireGrilleTables(affectations, matchsTableau, nombreTables, indisponibilites) {
  const grille = Array.from({ length: nombreTables || NB_TABLES_PAR_DEFAUT }, (_, i) => ({ numero: i + 1, poules: [], matchs: [], partagePoulesDe3: false, indisponible: null }));
  affectations.forEach((a) => {
    const table = grille[a.numero_table - 1];
    if (table) table.poules.push(a);
  });
  (matchsTableau || []).forEach((m) => {
    const table = grille[m.numero_table - 1];
    if (table) table.matchs.push(m);
  });
  (indisponibilites || []).forEach((i) => {
    const table = grille[i.numero_table - 1];
    if (table) table.indisponible = { motif: i.motif || '', depuisSecondes: secondesDepuis(i.depuis) };
  });
  grille.forEach((table) => {
    table.partagePoulesDe3 = table.poules.length >= 2 && table.poules.every((p) => p.taille_poule === 3);
    // Chrono du Plan de salle (cf. case_table_plan.ejs) : secondes ecoulees
    // depuis l'attribution la PLUS ANCIENNE parmi les poules/matchs de cette
    // table (rare mais possible que 2 poules de 3 partagent une table a des
    // instants differents) — representatif de depuis quand la table est
    // reellement occupee en continu.
    const horodatages = [...table.poules, ...table.matchs].map((occupant) => occupant.assigne_le).filter(Boolean);
    const plusAncien = horodatages.length ? horodatages.sort()[0] : null;
    table.chronoDepuisSecondes = secondesDepuis(plusAncien);
  });
  return grille;
}

// Avertissements non bloquants (cas "a eviter" mais autorises) — uniquement
// pour les poules, un match de tableau n'ayant pas d'equivalent (un seul
// match par table a la fois, impose par le formulaire d'attribution).
function detecterAvertissements(grille) {
  const avertissements = [];
  grille.forEach((table) => {
    if (table.poules.length >= 2) {
      const toutesDeTrois = table.poules.every((p) => p.taille_poule === 3);
      avertissements.push(
        `Table ${table.numero} : ${table.poules.length} poules partagent la même table${
          toutesDeTrois ? ' (poules de 3 — à éviter si possible)' : ''
        }.`
      );
    }
  });
  return avertissements;
}

// Choix automatique de la table a attribuer quand l'organisateur "demarre"
// une poule/un match (plutot que de choisir un numero a la main) : la salle
// est disposee en COLONNES de 4 tables (table 1 = colonne 1 rangee 1 [en
// haut], table 2 = colonne 1 rangee 2, ..., table 4 = colonne 1 rangee 4 [en
// bas], puis table 5 = colonne 2 rangee 1 juste a cote de la table 1, etc. —
// meme ordre que construireGrilleTables ET que la grille affichee sur
// /tables, cf. discussion). Priorite aux colonnes centrales, puis a
// l'espacement (eviter une table directement voisine, meme rangee, d'une
// table deja occupee) pour laisser de la place autour de chaque match, puis
// au numero le plus bas pour rester previsible.
function choisirMeilleureTableLibre(tablesOccupees, nombreTables) {
  const total = nombreTables || NB_TABLES_PAR_DEFAUT;
  const libres = [];
  for (let n = 1; n <= total; n += 1) if (!tablesOccupees.has(n)) libres.push(n);
  if (!libres.length) return null;

  const nbColonnes = Math.ceil(total / 4);
  const colonnesCentrales = new Set([Math.floor((nbColonnes - 1) / 2), Math.ceil((nbColonnes - 1) / 2)]);
  const colonne = (n) => Math.floor((n - 1) / 4);
  const rangee = (n) => (n - 1) % 4;
  const estColonneCentrale = (n) => colonnesCentrales.has(colonne(n));
  const voisinsOccupes = (n) => {
    const r = rangee(n);
    const c = colonne(n);
    let compte = 0;
    if (c > 0 && tablesOccupees.has((c - 1) * 4 + r + 1)) compte += 1;
    if (c < nbColonnes - 1 && tablesOccupees.has((c + 1) * 4 + r + 1)) compte += 1;
    return compte;
  };

  return [...libres].sort((a, b) => {
    const scoreA = [estColonneCentrale(a) ? 0 : 1, voisinsOccupes(a), a];
    const scoreB = [estColonneCentrale(b) ? 0 : 1, voisinsOccupes(b), b];
    for (let i = 0; i < scoreA.length; i += 1) if (scoreA[i] !== scoreB[i]) return scoreA[i] - scoreB[i];
    return 0;
  })[0];
}

// Tables occupees par UNE SEULE poule de 3 (et rien d'autre) : seules
// candidates au partage volontaire (regle club : 2 poules de 3 peuvent jouer
// sur 1 table) quand plus aucune table n'est entierement libre.
// `taille_poule` n'existe que sur les affectations de poule, donc une table
// occupee par un seul match de tableau est naturellement exclue
// (occupants[0].taille_poule est undefined, jamais 3). Une table indisponible
// (tablesIndisponibles, Set optionnel) n'est jamais partageable.
function trouverTablesPartageablesPoulesDe3(affectations, matchsTableau, tablesIndisponibles) {
  const parTable = new Map();
  affectations.forEach((a) => parTable.set(a.numero_table, [...(parTable.get(a.numero_table) || []), a]));
  (matchsTableau || []).forEach((m) => parTable.set(m.numero_table, [...(parTable.get(m.numero_table) || []), m]));

  const partageables = [];
  parTable.forEach((occupants, numero) => {
    if (tablesIndisponibles && tablesIndisponibles.has(numero)) return;
    if (occupants.length === 1 && occupants[0].taille_poule === 3) partageables.push(numero);
  });
  return partageables;
}

// Chooser complet pour demarrer une poule : une table libre en priorite,
// sinon (poule de 3 uniquement) le partage avec une poule de 3 deja seule
// sur sa table. Retourne null si vraiment aucune option n'existe.
function choisirTablePourPoule(tablesOccupees, tailleNouvellePoule, affectations, matchsTableau, nombreTables, tablesIndisponibles) {
  const libre = choisirMeilleureTableLibre(tablesOccupees, nombreTables);
  if (libre) return libre;
  if (tailleNouvellePoule !== 3) return null;
  const partageables = trouverTablesPartageablesPoulesDe3(affectations, matchsTableau, tablesIndisponibles);
  return partageables.length ? Math.min(...partageables) : null;
}

// Valide une attribution MANUELLE (numero de table choisi explicitement par
// l'organisateur, cf. routes/tables.js POST /assigner) selon les regles du
// club : une poule de 4 (ou un match de tableau) n'accepte jamais de partage ;
// une poule de 3 peut partager sa table avec au plus UNE autre poule de 3
// (jamais une poule de 4, jamais une 3e poule). Ce n'est PAS une regle figee
// (l'organisateur peut vouloir 1 table par poule de 3 s'il en a assez) : elle
// borne seulement ce qui reste physiquement/reglementairement possible sur
// UNE table, l'organisateur choisissant librement lesquelles partager.
function verifierAffectationValide(numeroTable, tailleNouvellePoule, affectations, matchsTableau, phaseId) {
  if (phaseId && tablesIndisponiblesDb.listerIndisponibilitesParPhase(phaseId).some((i) => i.numero_table === numeroTable)) {
    return { valide: false, raison: `La table ${numeroTable} est indisponible.` };
  }

  const occupePar = (matchsTableau || []).filter((m) => m.numero_table === numeroTable);
  if (occupePar.length) {
    return { valide: false, raison: `La table ${numeroTable} est déjà occupée par un match de tableau final.` };
  }

  const occupantsPoules = (affectations || []).filter((a) => a.numero_table === numeroTable);
  if (!occupantsPoules.length) return { valide: true };

  if (tailleNouvellePoule !== 3) {
    return {
      valide: false,
      raison: `La table ${numeroTable} est déjà occupée : seules deux poules de 3 peuvent partager une table (jamais une poule de 4).`,
    };
  }
  if (occupantsPoules.length >= 2) {
    return { valide: false, raison: `La table ${numeroTable} est déjà partagée par 2 poules : une 3e poule ne peut pas s'y ajouter.` };
  }
  if (occupantsPoules[0].taille_poule !== 3) {
    return {
      valide: false,
      raison: `La table ${numeroTable} est occupée par une poule de ${occupantsPoules[0].taille_poule} : seules deux poules de 3 peuvent partager une table.`,
    };
  }
  return { valide: true };
}

// Planifie l'attribution d'une table a CHAQUE poule d'une liste (bouton
// "Demarrer toutes les poules"). Fonction pure (ne touche pas la base), pour
// rester testable independamment des routes : retourne la liste des
// attributions a appliquer, dans l'ordre.
//
// Contrairement a choisirTablePourPoule (utilisee pour UN demarrage isole,
// qui donne toujours sa propre table a la poule si possible — le partage
// entre poules de 3 y reste un pis-aller de dernier recours), cette
// planification a une vue d'ensemble de TOUTE la liste a demarrer : elle
// evite le piege du traitement poule par poule dans l'ordre (qui distribue
// une table libre a chaque poule au fil de l'eau, y compris des poules de 3,
// jusqu'a epuisement — laissant les dernieres poules de la liste sans table
// alors qu'un partage aurait suffi a toutes les demarrer). Strategie :
//   1. Reutilise d'abord toute table deja occupee par une seule poule de 3
//      preexistante (partage "gratuit" : cette table n'aurait de toute facon
//      jamais ete distribuee comme libre a une autre poule).
//   2. Calcule le deficit de tables (poules restantes moins tables encore
//      libres). S'il n'y a pas de deficit, chaque poule garde sa propre
//      table (comportement habituel, le partage reste evite quand il n'est
//      pas necessaire). S'il y a un deficit, associe par deux, en priorite,
//      juste assez de poules de 3 entre elles (jamais plus que necessaire,
//      jamais plus que ce que compte de poules de 3 restantes permet) pour
//      combler ce deficit avant de distribuer le reste.
// Les poules qui ne peuvent toujours pas etre demarrees (deficit non
// resorbable meme en partageant au maximum) sont simplement omises, comme le
// ferait une attribution individuelle ratee.
function planifierDemarrageToutesLesPoules(poulesEnAttente, tablesOccupees, affectations, matchsTableau, nombreTables, tablesIndisponibles) {
  const occupees = new Set(tablesOccupees);
  let affectationsCourantes = [...affectations];
  const attributions = [];

  function attribuer(poule, table) {
    occupees.add(table);
    affectationsCourantes = [...affectationsCourantes, { numero_table: table, taille_poule: poule.taille_poule }];
    attributions.push({ pouleId: poule.id, tournoiId: poule.tournoi_id, numeroTable: table });
  }

  const poulesDe3 = poulesEnAttente.filter((p) => p.taille_poule === 3);
  const poulesAutres = poulesEnAttente.filter((p) => p.taille_poule !== 3);

  // Etape 1 : partage "gratuit" avec une table deja occupee par une seule
  // poule de 3 preexistante (issue d'une action anterieure, hors de cette
  // liste) — ne consomme aucune table libre supplementaire.
  const de3EnAttente = [];
  poulesDe3.forEach((poule) => {
    const partageables = trouverTablesPartageablesPoulesDe3(affectationsCourantes, matchsTableau, tablesIndisponibles);
    if (partageables.length) attribuer(poule, Math.min(...partageables));
    else de3EnAttente.push(poule);
  });

  // Etape 2 : deficit de tables restant pour placer tout le monde en solo.
  const total = nombreTables || NB_TABLES_PAR_DEFAUT;
  let tablesRestantesLibres = 0;
  for (let n = 1; n <= total; n += 1) if (!occupees.has(n)) tablesRestantesLibres += 1;

  const aPlacer = poulesAutres.length + de3EnAttente.length;
  const deficit = Math.max(0, aPlacer - tablesRestantesLibres);
  const pairesDe3 = Math.min(Math.floor(de3EnAttente.length / 2), deficit);

  const de3Pariees = de3EnAttente.slice(0, pairesDe3 * 2);
  const de3Solo = de3EnAttente.slice(pairesDe3 * 2);

  for (let i = 0; i < de3Pariees.length; i += 2) {
    const table = choisirMeilleureTableLibre(occupees, nombreTables);
    if (!table) break; // ne devrait pas arriver : le deficit vient d'etre calcule a partir des tables reellement libres
    attribuer(de3Pariees[i], table);
    attribuer(de3Pariees[i + 1], table);
  }

  // Etape 3 : le reste (poules de 4 + poules de 3 restees solo) — une table
  // libre chacune, poules sans table disponible simplement omises.
  [...poulesAutres, ...de3Solo].forEach((poule) => {
    const table = choisirMeilleureTableLibre(occupees, nombreTables);
    if (table) attribuer(poule, table);
  });

  return attributions;
}

// Construit toutes les donnees d'affichage de /tables et /pilotage (grille + liste
// "prets a demarrer") pour un groupe (adultes/jeunes) d'une phase donnee.
function construireDonneesTables(phaseId, typeGroupe, nombreTables) {
  const affectations = affectationsTableDb
    .listerAffectationsParPhase(phaseId)
    .filter((a) => a.categorie_type === typeGroupe)
    .map((a) => ({ ...a, joueurs: poulesDb.listerJoueursPoule(a.poule_id) }));
  const matchsAvecTable = matchsTableauDb
    .listerMatchsAvecTableParPhase(phaseId)
    .filter((m) => m.categorie_type === typeGroupe)
    .map((m) => ({ ...m, tourLabel: nomTour(m.tour, Math.log2(m.taille)) }));
  const indisponibilites = tablesIndisponiblesDb.listerIndisponibilitesParPhase(phaseId);
  const grille = construireGrilleTables(affectations, matchsAvecTable, nombreTables, indisponibilites);
  const avertissements = detecterAvertissements(grille);
  const poulesNonAffectees = filtrerPoulesEnCours(
    affectationsTableDb.listerPoulesNonAffecteesPhase(phaseId).filter((p) => p.categorie_type === typeGroupe)
  );
  const matchsPretsSansTable = matchsTableauDb
    .listerMatchsPretsSansTableParPhase(phaseId)
    .filter((m) => m.categorie_type === typeGroupe)
    .map((m) => ({ ...m, tourLabel: nomTour(m.tour, Math.log2(m.taille)) }));
  const tablesLibres = calculerTablesLibres(phaseId, typeGroupe, nombreTables);

  return { grille, avertissements, poulesNonAffectees, matchsPretsSansTable, tablesLibres };
}

module.exports = {
  construireDonneesTables,
  NB_TABLES_PAR_DEFAUT,
  calculerTablesOccupeesGroupe,
  listerTablesIndisponibles,
  secondesDepuis,
  calculerTablesLibres,
  filtrerPoulesEnCours,
  construireGrilleTables,
  detecterAvertissements,
  choisirMeilleureTableLibre,
  trouverTablesPartageablesPoulesDe3,
  choisirTablePourPoule,
  verifierAffectationValide,
  planifierDemarrageToutesLesPoules,
};
