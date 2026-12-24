// ============================================================================
// Service - Avancement d'une categorie : quelles poules et quels matchs de
// tableau restent a jouer. Poules et tableaux se jouent en meme temps (un match
// demarre des que ses deux qualifies sont connus) : le total des matchs est donc
// donne des la validation du tirage, exempts et absents deja deduits, sans
// attendre la fin des poules. Lecture seule (cf. page Pilotage).
// ============================================================================

const tableauxDb = require('../db/requetes/tableaux');
const matchsTableauDb = require('../db/requetes/matchsTableau');
const sortieService = require('./sortieService');
const { nomTour } = require('./pdfService');

const RANGS = { haut: [1, 2], bas: [3, 4] };

function nomTourCourt(tour, nbTours) {
  const restant = nbTours - tour;
  return ['Finale', 'Demies', 'Quarts'][restant] || `${2 ** restant}es`;
}

// Avant-tours calcules depuis la reference : seule source de la poule d'origine
// d'un avant-tour, que matchs_tableau ne garde pas.
function listerAvantToursPrevus(resultatsPoules, typeBracket) {
  try {
    return sortieService.calculerPlacementBracket(resultatsPoules, ...RANGS[typeBracket]).avantTours;
  } catch {
    return []; // nombre de poules hors reference : aucun avant-tour non plus
  }
}

// Matchs qui seront vraiment joues, tour par tour : ceux dont les deux cotes
// auront un joueur, meme si on ne sait pas encore lequel.
function compterMatchs(tableau, resultatsPoules) {
  const matchs = matchsTableauDb.listerMatchs(tableau.id);
  const nbTours = Math.log2(tableau.taille);
  const pouleParId = new Map(resultatsPoules.map((p) => [p.pouleId, p]));
  // Un rang inexistant (4e d'une poule de 3) ou celui d'un absent reste vide.
  const auraUnJoueur = (pouleId, rang) => {
    const poule = pouleParId.get(pouleId);
    const entree = poule && poule.classement[rang - 1];
    return Boolean(entree && !entree.joueur.absent);
  };

  const slotOccupe = new Map(
    tableauxDb.listerPositions(tableau.id).map((p) => [p.slot, Boolean(p.joueur_id) || (Boolean(p.en_attente) && auraUnJoueur(p.origine_poule_id, p.origine_rang))])
  );
  const avantToursPrevus = matchs.some((m) => m.tour === 0) ? listerAvantToursPrevus(resultatsPoules, tableau.type_bracket) : [];
  const tours = new Map();
  const matchOccupe = new Map();

  // listerMatchs est trie par tour : les matchs precedents sont deja traites.
  matchs.forEach((m) => {
    let cotes;
    if (m.tour === 0) {
      const prevu = avantToursPrevus[m.position_dans_tour - 1];
      cotes = m.attente && prevu ? [prevu.a, prevu.b].map((c) => auraUnJoueur(c.pouleId, c.rangEnPoule)) : [Boolean(m.joueur1_id), Boolean(m.joueur2_id)];
      slotOccupe.set(m.slot_cible, cotes.some(Boolean));
    } else if (m.tour === 1) {
      cotes = [slotOccupe.get(m.slot_a), slotOccupe.get(m.slot_b)];
    } else {
      cotes = [2 * m.position_dans_tour - 1, 2 * m.position_dans_tour].map((p) => matchOccupe.get(`${m.tour - 1}:${p}`));
    }
    matchOccupe.set(`${m.tour}:${m.position_dans_tour}`, cotes.some(Boolean));
    if (!cotes.every(Boolean)) return;

    if (!tours.has(m.tour)) {
      tours.set(m.tour, { nom: nomTourCourt(m.tour, nbTours), nomLong: nomTour(m.tour, nbTours), total: 0, joues: 0, enCours: 0, prets: 0 });
    }
    const tour = tours.get(m.tour);
    tour.total += 1;
    if (m.vainqueur_id) tour.joues += 1;
    else if (m.numero_table) tour.enCours += 1;
    else if (m.joueur1_id && m.joueur2_id) tour.prets += 1;
  });

  const liste = [...tours.values()];
  const somme = (champ) => liste.reduce((total, t) => total + t[champ], 0);
  const [total, joues] = [somme('total'), somme('joues')];
  return { type: tableau.type_bracket, tours: liste, total, joues, reste: total - joues, enCours: somme('enCours'), prets: somme('prets') };
}

/**
 * @param {Object} tournoi - categorie dont le tirage est valide
 * @param {Map<number, number[]>} tablesParPoule - tables occupees par chaque poule
 */
function calculerAvancement(tournoi, tablesParPoule) {
  const resultatsPoules = sortieService.calculerResultatsPoules(tournoi.id);
  const poules = resultatsPoules.map((p) => {
    const tables = tablesParPoule.get(p.pouleId) || [];
    return { id: p.pouleId, numero: p.pouleNumero, tables, etat: p.pouleComplete ? 'finie' : tables.length ? 'en-cours' : 'attente' };
  });
  const tableaux = ['haut', 'bas']
    .map((type) => tableauxDb.obtenirTableau(tournoi.id, type))
    .filter(Boolean)
    .map((tableau) => compterMatchs(tableau, resultatsPoules))
    .filter((t) => t.total > 0);
  const poulesRestantes = poules.filter((p) => p.etat !== 'finie').length;
  const matchsRestants = tableaux.reduce((total, t) => total + t.reste, 0);
  return { tournoiId: tournoi.id, nom: tournoi.categorie_nom, poules, tableaux, poulesRestantes, matchsRestants, termine: !poulesRestantes && !matchsRestants };
}

module.exports = { calculerAvancement };
