// ============================================================================
// Requetes - Reference (editable) de placement des qualifies de poule dans
// le tableau final a elimination directe. Un blob JSON par nombre de poules,
// toujours lu/ecrit en un seul bloc (jamais interroge slot par slot) -- cf.
// placementQualifiesReference.js pour le contrat consomme par
// sortieService/tirageService, et src/routes/placementsQualifies.js pour
// l'edition.
// ============================================================================

const db = require('../connexion');

function ligneVersReference(ligne) {
  if (!ligne) return null;
  return {
    mainSize: ligne.main_size,
    slots: JSON.parse(ligne.slots_json),
    avantTours: JSON.parse(ligne.avant_tours_json),
  };
}

function listerConfigs() {
  return db
    .prepare('SELECT nombre_poules, main_size, slots_json, avant_tours_json FROM placements_qualifies ORDER BY nombre_poules')
    .all()
    .map((ligne) => ({ nombrePoules: ligne.nombre_poules, ...ligneVersReference(ligne) }));
}

function obtenirConfig(nombrePoules) {
  const ligne = db
    .prepare('SELECT main_size, slots_json, avant_tours_json FROM placements_qualifies WHERE nombre_poules = ?')
    .get(nombrePoules);
  return ligneVersReference(ligne);
}

function enregistrerConfig({ nombrePoules, mainSize, slots, avantTours }) {
  db.prepare(
    `INSERT INTO placements_qualifies (nombre_poules, main_size, slots_json, avant_tours_json)
     VALUES (?, ?, ?, ?)
     ON CONFLICT (nombre_poules) DO UPDATE SET main_size = excluded.main_size, slots_json = excluded.slots_json, avant_tours_json = excluded.avant_tours_json`
  ).run(nombrePoules, mainSize, JSON.stringify(slots), JSON.stringify(avantTours || []));
}

function supprimerConfig(nombrePoules) {
  db.prepare('DELETE FROM placements_qualifies WHERE nombre_poules = ?').run(nombrePoules);
}

function obtenirNombrePoulesMax() {
  const { max } = db.prepare('SELECT MAX(nombre_poules) AS max FROM placements_qualifies').get();
  return max || 0;
}

module.exports = {
  listerConfigs,
  obtenirConfig,
  enregistrerConfig,
  supprimerConfig,
  obtenirNombrePoulesMax,
};
