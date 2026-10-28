// ============================================================================
// Migration - Corrige les inscriptions d'un poussin/benjamin dans une
// categorie ADULTE (classement), devenues invalides depuis la regle "un
// poussin/benjamin ne participe jamais aux tournois adultes" (cf.
// categorieService : ils gardent uniquement leur categorie d'age, jamais de
// categorie de classement, contrairement aux minimes/cadets qui gardent la
// double eligibilite).
//
// Idempotente (ne fait rien si aucune inscription invalide n'existe) et
// executee a chaque demarrage de l'application (comme le seed des
// categories), pour corriger automatiquement d'eventuelles inscriptions
// anciennes ou importees avant que la regle n'existe : l'inscription adulte
// invalide est supprimee et remplacee par l'inscription dans la bonne
// categorie d'age (Poussins ou Benjamins) de la meme competition.
// ============================================================================

const categorieService = require('../services/categorieService');

function migrerInscriptionsAdultesInvalides(db) {
  const categories = db.prepare('SELECT * FROM categories').all();

  const inscriptionsAdultes = db
    .prepare(
      `SELECT i.id AS inscription_id, i.joueur_id, i.competition_id, i.phase_id,
              j.classement, j.annee_naissance,
              s.annee_debut AS saison_annee_debut
       FROM inscriptions i
       JOIN categories c ON c.id = i.categorie_id AND c.type = 'classement'
       JOIN joueurs j ON j.id = i.joueur_id
       JOIN competitions co ON co.id = i.competition_id
       JOIN saisons s ON s.id = co.saison_id
       WHERE j.annee_naissance IS NOT NULL`
    )
    .all();

  if (!inscriptionsAdultes.length) return 0;

  const supprimer = db.prepare('DELETE FROM inscriptions WHERE id = ?');
  const inserer = db.prepare(
    'INSERT OR IGNORE INTO inscriptions (competition_id, phase_id, categorie_id, joueur_id) VALUES (?, ?, ?, ?)'
  );

  let migrees = 0;

  const transaction = db.transaction(() => {
    inscriptionsAdultes.forEach((insc) => {
      const joueur = { classement: insc.classement, annee_naissance: insc.annee_naissance };
      const saison = { annee_debut: insc.saison_annee_debut };
      const categoriesEligibles = categorieService.calculerCategoriesJoueur(joueur, saison, categories);

      // Toujours eligible a une categorie adulte (ex. minime/cadet, qui
      // garde la double eligibilite) : inscription encore valide, rien a faire.
      if (categoriesEligibles.some((c) => c.type === 'classement')) return;

      const categorieAge = categoriesEligibles.find((c) => c.type === 'age');
      if (!categorieAge) return; // pas de categorie d'age valide non plus : cas improbable, on laisse tel quel

      supprimer.run(insc.inscription_id);
      inserer.run(insc.competition_id, insc.phase_id, categorieAge.id, insc.joueur_id);
      migrees += 1;
    });
  });
  transaction();

  return migrees;
}

module.exports = { migrerInscriptionsAdultesInvalides };
