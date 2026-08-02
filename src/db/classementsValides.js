// ============================================================================
// Echelle fermee des classements possibles pour un joueur.
// Convention du club : plus petit = plus fort. 95 = NC (non classe), la
// valeur la plus faible ; 15 = le classement le plus fort.
// Doit rester synchronise avec la contrainte CHECK de data/schema.sql.
// ============================================================================

const CLASSEMENTS_VALIDES = [95, 90, 85, 80, 75, 70, 65, 60, 55, 50, 45, 40, 35, 30, 25, 20, 15];

const CLASSEMENT_NC = 95;

module.exports = { CLASSEMENTS_VALIDES, CLASSEMENT_NC };
