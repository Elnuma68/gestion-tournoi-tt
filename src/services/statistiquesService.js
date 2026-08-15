// ============================================================================
// Service - Statistiques de présence/absentéisme pour un tour (phase) x
// groupe donné, à partir des lignes brutes de
// presencesDb.listerPresencesPhase (déjà filtrées sur le groupe actif par
// l'appelant, cf. routes/statistiques.js).
// ============================================================================

// Regroupe des lignes de présence par une clé (club ou catégorie), en
// comptant inscrits/présents/absents/potentiellement absents pour chaque
// groupe — même structure que statsInscriptionsParTournoi (accueil), pour
// réutiliser directement les mêmes classes CSS de barre de progression.
function agregerPresence(lignes, cleFn, libelleFn) {
  const groupes = new Map();
  lignes.forEach((l) => {
    const cle = cleFn(l);
    if (!groupes.has(cle)) {
      groupes.set(cle, { libelle: libelleFn(l), inscrits: 0, presents: 0, absents: 0, potentiels: 0 });
    }
    const g = groupes.get(cle);
    g.inscrits += 1;
    if (l.present) g.presents += 1;
    if (l.absent) g.absents += 1;
    if (l.potentiellement_absent && !l.absent) g.potentiels += 1;
  });
  return [...groupes.values()].sort((a, b) => b.presents - a.presents || b.inscrits - a.inscrits);
}

function calculerStatsPresencePhase(lignesPresence) {
  const totalInscrits = lignesPresence.length;
  const totalPresents = lignesPresence.filter((l) => l.present).length;
  const totalAbsents = lignesPresence.filter((l) => l.absent).length;
  // Un joueur "potentiellement absent" compte deja comme present (cf.
  // presencesDb) : on l'exclut ici s'il est ensuite passe absent pour de bon,
  // pour ne pas le compter deux fois dans les "a confirmer".
  const totalPotentiels = lignesPresence.filter((l) => l.potentiellement_absent && !l.absent).length;

  const tauxPresence = totalInscrits ? Math.round((totalPresents / totalInscrits) * 100) : 0;
  const tauxAbsenteisme = totalInscrits ? Math.round((totalAbsents / totalInscrits) * 100) : 0;

  const parClub = agregerPresence(
    lignesPresence,
    (l) => l.club_id || 'sans-club',
    (l) => l.club_nom || 'Sans club'
  );
  const parCategorie = agregerPresence(
    lignesPresence,
    (l) => l.categorie_id,
    (l) => l.categorie_nom
  );

  const presents = lignesPresence.filter((l) => l.present);
  const clubsPresents = agregerPresence(
    presents,
    (l) => l.club_id || 'sans-club',
    (l) => l.club_nom || 'Sans club'
  );

  return {
    totalInscrits,
    totalPresents,
    totalAbsents,
    totalPotentiels,
    tauxPresence,
    tauxAbsenteisme,
    parClub,
    parCategorie,
    clubPlusRepresente: clubsPresents[0] || null,
    nbHommesPresents: presents.filter((l) => l.sexe === 'H').length,
    nbFemmesPresentes: presents.filter((l) => l.sexe === 'F').length,
  };
}

module.exports = { calculerStatsPresencePhase };
