// ============================================================================
// Echelle fermee des classements possibles pour un joueur.
// Convention du club : plus petit = plus fort. 95 = NC (non classe), la
// valeur la plus faible ; 15 = le classement le plus fort.
// Doit rester synchronise avec la contrainte CHECK de data/schema.sql.
// ============================================================================

const CLASSEMENTS_VALIDES = [95, 90, 85, 80, 75, 70, 65, 60, 55, 50, 45, 40, 35, 30, 25, 20, 15];

const CLASSEMENT_NC = 95;

// Classement feminin, ecrit "95-D" a "35-D". La base garde le nombre ecrit
// devant le "-D". Face aux joueurs, une joueuse vaut 15 de plus : 95-D (le plus
// faible) equivaut a 110, 35-D (le plus fort) a 50.
const CLASSEMENT_FEMININ_MIN = 35;
const BONUS_CLASSEMENT_FEMININ = 15;

const estClassementValide = (sexe, classement) =>
  CLASSEMENTS_VALIDES.includes(classement) && (sexe !== 'F' || classement >= CLASSEMENT_FEMININ_MIN);

module.exports = { CLASSEMENTS_VALIDES, CLASSEMENT_NC, CLASSEMENT_FEMININ_MIN, BONUS_CLASSEMENT_FEMININ, estClassementValide };
