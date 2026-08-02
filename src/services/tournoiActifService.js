// ============================================================================
// Service - Construit la liste des tournois actifs possibles (phase x
// groupe), regroupee par competition — reutilise a la fois par la page
// dediee /tournoi-actif et par le selecteur rapide du bandeau de nav
// (cf. entete.ejs), pour ne pas dupliquer le regroupement.
// ============================================================================

const phasesDb = require('../db/requetes/phases');

const LIBELLE_GROUPE = { adultes: 'Adultes', jeunes: 'Jeunes' };

function construireGroupesParCompetition(saisonId) {
  let phases = phasesDb.listerToutesPhasesDetaillees();
  if (saisonId) phases = phases.filter((p) => p.saison_id === saisonId);

  const groupesParCompetition = new Map();
  phases.forEach((p) => {
    if (!groupesParCompetition.has(p.competition_nom)) groupesParCompetition.set(p.competition_nom, []);
    ['adultes', 'jeunes'].forEach((groupe) => {
      groupesParCompetition.get(p.competition_nom).push({ phase: p, groupe, libelleGroupe: LIBELLE_GROUPE[groupe] });
    });
  });
  return [...groupesParCompetition.entries()];
}

module.exports = { construireGroupesParCompetition, LIBELLE_GROUPE };
