// ============================================================================
// Service - Reprise des inscrits du tour precedent (2nd tour <- 1er tour).
//
// Ne fait que PROPOSER une liste : rien n'est inscrit tant que l'organisateur
// n'a pas coche les joueurs et valide (cf. routes/joueurs.js, POST
// /inscriptions/masse). Le report automatique a ete retire a sa demande : des
// joueurs du 1er tour apparaissaient a tort deja inscrits au 2nd.
// ============================================================================

const phasesDb = require('../db/requetes/phases');
const presencesDb = require('../db/requetes/presences');
const joueursDb = require('../db/requetes/joueurs');
const inscriptionsDb = require('../db/requetes/inscriptions');
const categorieService = require('./categorieService');

const TYPE_PAR_GROUPE = { adultes: 'classement', jeunes: 'age' };

/**
 * Inscrits du tour precedent pour le groupe actif, regroupes par club.
 * La categorie proposee est recalculee sur la fiche ACTUELLE du joueur (son
 * classement a pu changer entre les deux tours).
 * @returns {null|{phasePrecedente: Object, clubs: Array<{nom: string, joueurs: Array}>}}
 *   null si la phase n'a pas de tour precedent.
 */
function construireReprise(phase, groupe, saison, categories) {
  const phasePrecedente = phase.phase_precedente_id ? phasesDb.obtenirPhase(phase.phase_precedente_id) : null;
  if (!phasePrecedente) return null;

  const type = TYPE_PAR_GROUPE[groupe];
  const dejaInscrits = new Set(
    inscriptionsDb.listerInscriptionsParPhase(phase.id).filter((i) => i.categorie_type === type).map((i) => i.joueur_id)
  );

  const joueurs = new Map();
  presencesDb.listerPresencesPhase(phasePrecedente.id).filter((l) => l.categorie_type === type).forEach((ligne) => {
    const connu = joueurs.get(ligne.joueur_id);
    if (connu) {
      connu.categoriesPrecedentes.push(ligne.categorie_nom);
      connu.present = connu.present || Boolean(ligne.present);
      connu.absent = connu.absent && Boolean(ligne.absent);
      return;
    }
    const joueur = joueursDb.obtenirJoueur(ligne.joueur_id);
    joueurs.set(joueur.id, {
      ...joueur,
      categoriesPrecedentes: [ligne.categorie_nom],
      categories: categorieService.calculerCategoriesJoueurPourGroupe(joueur, saison, categories, groupe).map((c) => c.nom),
      present: Boolean(ligne.present),
      absent: Boolean(ligne.absent),
      dejaInscrit: dejaInscrits.has(joueur.id),
    });
  });

  const parClub = new Map();
  [...joueurs.values()]
    .sort((a, b) => `${a.nom} ${a.prenom}`.localeCompare(`${b.nom} ${b.prenom}`, 'fr'))
    .forEach((j) => {
      j.changeCategorie = j.categories.some((c) => !j.categoriesPrecedentes.includes(c));
      j.selectionnable = !j.dejaInscrit && j.categories.length > 0;
      const nom = j.club_nom || '';
      if (!parClub.has(nom)) parClub.set(nom, []);
      parClub.get(nom).push(j);
    });

  const clubs = [...parClub.entries()]
    .map(([nom, liste]) => ({ nom: nom || 'Sans club', sansClub: !nom, joueurs: liste }))
    .sort((a, b) => a.sansClub - b.sansClub || a.nom.localeCompare(b.nom, 'fr'));

  return { phasePrecedente, clubs };
}

module.exports = { construireReprise };
