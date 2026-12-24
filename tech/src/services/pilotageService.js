// ============================================================================
// Service - Page Pilotage : reunit pour un groupe (adultes/jeunes) d'un tour
// l'etat des tables, ce qui peut demarrer, les poules a classer, les derniers
// resultats et les points a surveiller. Hormis remplirTablesLibres, lecture
// seule : les actions de la page passent par les routes deja existantes
// (tables, poules, tableaux).
// ============================================================================

const tournoisDb = require('../db/requetes/tournois');
const poulesDb = require('../db/requetes/poules');
const tableauxDb = require('../db/requetes/tableaux');
const matchsTableauDb = require('../db/requetes/matchsTableau');
const affectationsTableDb = require('../db/requetes/affectationsTable');
const tableService = require('./tableService');
const avancementService = require('./avancementService');
const classementPouleService = require('./classementPouleService');
const { nomTour } = require('./pdfService');
const { nomComplet } = require('./texteService');

const NB_DERNIERS_RESULTATS = 10;

// Un match de tableau est signale "Nouveau" pendant ses premieres minutes.
const DUREE_NOUVEAU_MATCH = 5;

// Durees d'occupation (minutes) au-dela desquelles une table est signalee.
const DUREE_MAX_MATCH = 45;
const DUREE_MAX_POULE_DE_3 = 90;
const DUREE_MAX_POULE_DE_4 = 150;

function dureeMaxTable(table) {
  const dureePoules = table.poules.reduce((total, p) => total + (p.taille_poule >= 4 ? DUREE_MAX_POULE_DE_4 : DUREE_MAX_POULE_DE_3), 0);
  return dureePoules || DUREE_MAX_MATCH;
}

function formaterDuree(minutes) {
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, '0')}`;
}

// Part de la duree d'alerte deja ecoulee (100 = duree de l'alerte atteinte).
function calculerRythme(table) {
  if ((!table.poules.length && !table.matchs.length) || table.chronoDepuisSecondes === null) return null;
  const dureeMax = dureeMaxTable(table);
  const pourcentage = Math.min(100, Math.round((table.chronoDepuisSecondes / 60 / dureeMax) * 100));
  return { pourcentage, dureeMax: formaterDuree(dureeMax), etat: pourcentage >= 100 ? 'depasse' : pourcentage >= 80 ? 'proche' : 'normal' };
}

// Matchs de tableau dont les deux joueurs sont connus, le dernier arrive en
// tete : ils peuvent demarrer meme si d'autres poules jouent encore.
function listerMatchsPrets(matchs) {
  return matchs
    .map((m) => {
      const secondes = tableService.secondesDepuis(matchsTableauDb.obtenirPretDepuis(m));
      const minutes = secondes === null ? null : Math.floor(secondes / 60);
      return { ...m, minutes, attente: minutes ? formaterDuree(minutes) : null, nouveau: minutes !== null && minutes < DUREE_NOUVEAU_MATCH };
    })
    .sort((a, b) => (a.minutes ?? Infinity) - (b.minutes ?? Infinity) || 0);
}

function decrireOccupants(table) {
  return [
    ...table.poules.map((p) => `${p.categorie_nom}, poule ${p.poule_numero}`),
    ...table.matchs.map((m) => `${m.categorie_nom}, ${m.tourLabel}`),
  ].join(' et ');
}

// Poules validees d'une categorie dont le classement reste a saisir.
function listerPoulesAClasser(tournoi) {
  if (!poulesDb.tirageEstValide(tournoi.id)) return [];
  const verrouille = tableauxDb.tournoiAUneEliminationJouee(tournoi.id);
  const tableauGenere = tableauxDb.tournoiATableauGenere(tournoi.id);
  return poulesDb
    .listerPoulesAvecJoueursEtPresence(tournoi.id)
    .map((poule) => ({ ...poule, ...classementPouleService.calculerClassementPoule(poule.joueurs), tables: [] }))
    .filter((poule) => !poule.pouleComplete)
    .map((poule) => ({
      tournoi,
      verrouille,
      tableauGenere,
      poule: { ...poule, dejaDansTableau: tableauxDb.pouleDejaResolueDansTableau(tournoi.id, poule.id) },
    }));
}

function construireAlertes(tournois, grille, poulesAClasser) {
  const alertes = [];
  grille.forEach((table) => {
    if (!table.poules.length && !table.matchs.length) return;
    if (table.indisponible) {
      alertes.push({ texte: `Table ${table.numero} indisponible mais encore occupée (${decrireOccupants(table)}).`, lien: `#table-${table.numero}` });
    }
    const minutes = Math.floor((table.chronoDepuisSecondes || 0) / 60);
    if (minutes >= dureeMaxTable(table)) {
      alertes.push({ texte: `Table ${table.numero} occupée depuis ${formaterDuree(minutes)} (${decrireOccupants(table)}).`, lien: `#table-${table.numero}` });
    }
  });
  poulesAClasser.forEach(({ tournoi, poule }) => {
    const nomPoule = `${tournoi.categorie_nom}, poule ${poule.numero}`;
    const incertains = poule.joueurs.filter((j) => j.potentiellement_absent);
    if (incertains.length) {
      alertes.push({ texte: `${nomPoule} : présence à confirmer pour ${incertains.map(nomComplet).join(', ')}.`, dialogue: `dialog-classement-${poule.id}` });
    }
    if (poule.dejaDansTableau) {
      alertes.push({ texte: `${nomPoule} : classement annulé, à ressaisir avant de lancer les matchs de ses qualifiés.`, dialogue: `dialog-classement-${poule.id}` });
    }
  });
  tournois.forEach((tournoi) => {
    if (poulesDb.listerPoulesTournoi(tournoi.id).length && !poulesDb.tirageEstValide(tournoi.id)) {
      alertes.push({ texte: `${tournoi.categorie_nom} : tirage pas encore validé, ses poules ne peuvent pas démarrer.`, lien: `/poules?actif=${tournoi.id}` });
    }
  });
  return alertes;
}

// "2026-12-22 14:05:09.123" (UTC, cf. SQLite) -> "15:05" a l'heure du PC.
function heureLocale(horodatage) {
  // Pas de toLocaleTimeString : le Node de l'exe ne connait pas le francais.
  const date = new Date(`${horodatage.replace(' ', 'T')}Z`);
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

function listerDerniersResultats(phaseId, typeGroupe) {
  const matchs = matchsTableauDb.listerDerniersResultatsParPhase(phaseId, typeGroupe, NB_DERNIERS_RESULTATS).map((m) => {
    const coteVainqueur = m.vainqueur_id === m.joueur1_id ? 1 : 2;
    return { type: 'match', ...m, coteVainqueur, le: m.resultat_le, tourLabel: nomTour(m.tour, Math.log2(m.taille)) };
  });
  const poules = poulesDb.listerDernieresPoulesClassees(phaseId, typeGroupe, NB_DERNIERS_RESULTATS).map((p) => {
    const { classement } = classementPouleService.calculerClassementPoule(poulesDb.listerJoueursPouleAvecPresence(p.id, p.tournoi_id));
    return {
      type: 'poule',
      ...p,
      le: p.classee_le,
      ordre: classement.filter((s) => !s.joueur.absent),
      // Meme verrou que la route d'annulation (cf. routes/poules.js).
      annulable: !tableauxDb.tournoiAUneEliminationJouee(p.tournoi_id),
    };
  });
  return [...matchs, ...poules]
    .sort((a, b) => (a.le < b.le ? 1 : -1))
    .slice(0, NB_DERNIERS_RESULTATS)
    .map((r) => ({ ...r, heure: heureLocale(r.le) }));
}

function construireDonneesPilotage(phase, typeGroupe) {
  const { grille, poulesNonAffectees, matchsPretsSansTable, tablesLibres } = tableService.construireDonneesTables(
    phase.id,
    typeGroupe,
    phase.nombre_tables
  );
  const tournois = tournoisDb.listerTournoisParPhase(phase.id).filter((t) => t.categorie_type === typeGroupe);
  const poulesAClasser = tournois.flatMap(listerPoulesAClasser);
  const joueursParPoule = new Map(poulesAClasser.map(({ poule }) => [poule.id, poule.joueurs]));

  // Un tirage encore en brouillon ne peut pas demarrer (cf. alerte dediee).
  const poulesEnAttente = poulesNonAffectees.filter((p) => p.valide).map((p) => ({ ...p, joueurs: joueursParPoule.get(p.id) || [] }));
  // Plus aucune table libre : une poule de 3 peut encore rejoindre une autre
  // poule de 3 (cf. tableService.choisirTablePourPoule).
  const partagePossible = grille.some((t) => !t.indisponible && !t.matchs.length && t.poules.length === 1 && t.poules[0].taille_poule === 3);

  // Categorie masquee (meme reglage que l'oeil des pages Poules et Tableaux) :
  // rien n'y est propose, mais ses matchs prets restent comptes. Ses tables
  // occupees, ses alertes et ses resultats restent affiches.
  const masquees = new Set(tournois.filter((t) => t.masque_navigation).map((t) => t.id));
  const matchsVisibles = matchsPretsSansTable.filter((m) => !masquees.has(m.tournoi_id));

  const attenteParCategorie = tournois
    .filter((t) => !masquees.has(t.id))
    .map((t) => ({
      nom: t.categorie_nom,
      poules: poulesEnAttente.filter((p) => p.tournoi_id === t.id),
      matchs: matchsPretsSansTable.filter((m) => m.tournoi_id === t.id),
    }))
    .filter((c) => c.poules.length || c.matchs.length);

  const tablesParPoule = new Map();
  grille.forEach((t) => t.poules.forEach((p) => tablesParPoule.set(p.poule_id, [...(tablesParPoule.get(p.poule_id) || []), t.numero])));

  return {
    grille: grille.map((t) => ({ ...t, rythme: calculerRythme(t) })),
    avancement: tournois
      .filter((t) => poulesDb.tirageEstValide(t.id))
      .map((t) => ({ ...avancementService.calculerAvancement(t, tablesParPoule), masquee: masquees.has(t.id) })),
    masquable: tournois.length - masquees.size > 1,
    matchsPrets: listerMatchsPrets(matchsVisibles),
    tablesLibres,
    partagePossible,
    attenteParCategorie,
    nbEnAttente: attenteParCategorie.reduce((total, c) => total + c.poules.length + c.matchs.length, 0),
    poulesAClasser,
    alertes: construireAlertes(tournois, grille, poulesAClasser),
    derniersResultats: listerDerniersResultats(phase.id, typeGroupe),
  };
}

// Donne une table libre a chaque poule et match en attente, dans l'ordre affiche
// ("Prochains matchs"), tant qu'il en reste. Jamais de table partagee : c'est a
// l'organisateur de le decider, au cas par cas. Une categorie masquee n'est pas
// servie.
function remplirTablesLibres(phase, typeGroupe) {
  const { attenteParCategorie } = construireDonneesPilotage(phase, typeGroupe);
  const occupees = tableService.calculerTablesOccupeesGroupe(phase.id, typeGroupe);
  const enAttente = attenteParCategorie.flatMap((c) => [
    ...c.poules.map((p) => (table) => affectationsTableDb.assignerTable(p.tournoi_id, p.id, table)),
    ...c.matchs.map((m) => (table) => matchsTableauDb.assignerTable(m.id, table)),
  ]);
  enAttente.forEach((attribuer) => {
    const table = tableService.choisirMeilleureTableLibre(occupees, phase.nombre_tables);
    if (!table) return;
    attribuer(table);
    occupees.add(table);
  });
}

module.exports = { construireDonneesPilotage, remplirTablesLibres };
