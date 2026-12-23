// ============================================================================
// Service - Presences d'une competition entiere, par club : les tours (1er/2nd)
// ET les groupes (adultes/jeunes) ensemble. Sert au recapitulatif de la
// tresoriere (PDF) et au classeur Excel.
// ============================================================================

const presencesDb = require('../db/requetes/presences');

const SANS_CLUB = 'Sans club';

// Seulement present/absent : a ce stade, la presence doit etre tranchee.
// `present` reste vrai tant que "potentiellement absent" n'a pas ete confirme
// absent (cf. presencesDb.definirPotentiellementAbsent). null = emargement pas
// encore fait pour ce tour.
function statutLigne(l) {
  if (l.absent) return 'absent';
  if (l.present) return 'present';
  return null;
}

// Une ligne par (joueur, categorie), avec son statut a chaque tour (null si non
// inscrit ou non emarge) : [{ ...joueur, statuts, inscrit: [bool par tour] }].
function listerLignes(phases) {
  const parCle = new Map();
  phases.forEach((phase, indexPhase) => {
    presencesDb.listerPresencesPhase(phase.id).forEach((l) => {
      const cle = `${l.joueur_id}-${l.categorie_id}`;
      if (!parCle.has(cle)) {
        parCle.set(cle, { ...l, club_nom: l.club_nom || SANS_CLUB, statuts: phases.map(() => null), inscrit: phases.map(() => false) });
      }
      parCle.get(cle).statuts[indexPhase] = statutLigne(l);
      parCle.get(cle).inscrit[indexPhase] = true;
    });
  });
  return [...parCle.values()].sort(
    (a, b) => a.club_nom.localeCompare(b.club_nom) || a.categorie_ordre - b.categorie_ordre || a.nom.localeCompare(b.nom)
  );
}

// Detail nominatif, groupe par club, avec le nombre d'inscrits de chaque groupe.
function grouperParClub(lignes) {
  const clubs = [];
  lignes.forEach((l) => {
    const dernier = clubs[clubs.length - 1];
    if (dernier && dernier.club === l.club_nom) dernier.lignes.push(l);
    else clubs.push({ club: l.club_nom, lignes: [l] });
  });
  return clubs.map((c) => ({
    ...c,
    totalAdultes: c.lignes.filter((l) => l.categorie_type === 'classement').length,
    totalJeunes: c.lignes.filter((l) => l.categorie_type === 'age').length,
  }));
}

// Joueurs reellement PRESENTS par club, une colonne par tour et par groupe, et
// total general : { colonnes, clubs: [{ club, nombres, total }], nombres, total }.
function compterPresents(phases, lignes) {
  const colonnes = phases.flatMap((phase, indexPhase) => [
    { titre: `${phase.nom} Adultes`, indexPhase, type: 'classement' },
    { titre: `${phase.nom} Jeunes`, indexPhase, type: 'age' },
  ]);
  const compter = (sousListe) => {
    const nombres = colonnes.map((c) => sousListe.filter((l) => l.categorie_type === c.type && l.statuts[c.indexPhase] === 'present').length);
    return { nombres, total: nombres.reduce((somme, n) => somme + n, 0) };
  };
  return {
    colonnes: colonnes.map((c) => c.titre),
    clubs: grouperParClub(lignes).map((c) => ({ club: c.club, ...compter(c.lignes) })),
    ...compter(lignes),
  };
}

module.exports = { listerLignes, grouperParClub, compterPresents };
