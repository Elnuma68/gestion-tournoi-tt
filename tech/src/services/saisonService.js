// ============================================================================
// Service - Generation automatique de la structure standard d'une saison
//
// Chaque saison suit toujours le meme schema : une competition avec 2 tours
// lies (le 2nd tour reporte automatiquement les inscrits du 1er, cf.
// inscriptionService), et un tournoi par categorie x par phase (8 categories
// x 2 phases = 16 tournois). Seuls la date, le lieu et le nombre de tables
// de chaque phase changent d'une saison a l'autre : le 1er tour et le 2nd
// tour n'ont generalement pas lieu au meme endroit (ni forcement la meme
// capacite en tables de jeu), ni a la meme date.
// ============================================================================

const saisonsDb = require('../db/requetes/saisons');
const competitionsDb = require('../db/requetes/competitions');
const phasesDb = require('../db/requetes/phases');
const categoriesDb = require('../db/requetes/categories');
const tournoisDb = require('../db/requetes/tournois');

// Convention du club : les adultes jouent le samedi, les jeunes jouent le
// dimanche suivant (meme lieu, memes tables) — l'organisateur ne saisit que
// la date adultes, la date jeunes est calculee automatiquement (JJ+1).
// Constructeur `T00:00:00` explicite (plutot que `new Date(dateIso)` seul,
// interprete en UTC) pour que getDay() reflete le jour calendaire saisi,
// quel que soit le fuseau horaire du poste.
function estUnSamedi(dateIso) {
  return new Date(`${dateIso}T00:00:00`).getDay() === 6;
}

// Construit/formate entierement en UTC (Date.UTC + toISOString, jamais un
// Date local) : melanger les deux, comme `new Date(local).toISOString()`,
// decale silencieusement la date d'un jour des que le fuseau local est en
// avance sur UTC (ex. France, UTC+1/+2 — le cas constate lors des tests).
function lendemain(dateIso) {
  const [annee, mois, jour] = dateIso.split('-').map(Number);
  return new Date(Date.UTC(annee, mois - 1, jour + 1)).toISOString().slice(0, 10);
}

function genererSaisonTournoi({ anneeDebut, tour1, tour2 }) {
  const libelle = `${anneeDebut}-${anneeDebut + 1}`;

  const saisonId = saisonsDb.creerSaison({
    libelle,
    anneeDebut,
    dateDebut: `${anneeDebut}-09-01`,
    dateFin: `${anneeDebut + 1}-08-31`,
  });

  const competitionId = competitionsDb.creerCompetition({
    nom: `Tournoi ${libelle}`,
    saisonId,
  });

  const phase1Id = phasesDb.creerPhase({
    competitionId,
    nom: '1er tour',
    ordre: 1,
    date: tour1.date,
    dateJeunes: tour1.date ? lendemain(tour1.date) : null,
    lieu: tour1.lieu,
    nombreTables: tour1.nombreTables,
  });
  const phase2Id = phasesDb.creerPhase({
    competitionId,
    nom: '2nd tour',
    ordre: 2,
    phasePrecedenteId: phase1Id,
    date: tour2.date,
    dateJeunes: tour2.date ? lendemain(tour2.date) : null,
    lieu: tour2.lieu,
    nombreTables: tour2.nombreTables,
  });

  const categories = categoriesDb.listerCategories();
  const phases = [phase1Id, phase2Id];

  phases.forEach((phaseId) => {
    categories.forEach((categorie) => {
      tournoisDb.creerTournoi({ phaseId, categorieId: categorie.id });
    });
  });

  return { saisonId, competitionId, phaseIds: { phase1Id, phase2Id }, nbTournoisCrees: phases.length * categories.length };
}

module.exports = {
  genererSaisonTournoi,
  estUnSamedi,
};
