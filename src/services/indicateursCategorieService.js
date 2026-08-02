// ============================================================================
// Service - Indicateurs de composition d'un groupe de joueurs (par categorie)
//
// Donne a l'organisateur, avant meme de tirer les poules, une idee de la
// difficulte a respecter les regles A/B/C du tirage (separation club/
// famille/sexe) : combien de femmes/hommes, et surtout la taille du plus
// gros groupe lie (club ou famille) — un club/une famille tres represente(e)
// annonce des "exceptions" probables au tirage (cf. tirageService).
// ============================================================================

function tailleDuPlusGrandGroupe(joueurs, cle) {
  const compteurs = new Map();
  joueurs.forEach((j) => {
    const valeur = j[cle];
    if (!valeur) return;
    compteurs.set(valeur, (compteurs.get(valeur) || 0) + 1);
  });
  return compteurs.size ? Math.max(...compteurs.values()) : 0;
}

function calculerIndicateursCategorie(joueurs) {
  return {
    total: joueurs.length,
    nbFemmes: joueurs.filter((j) => j.sexe === 'F').length,
    nbHommes: joueurs.filter((j) => j.sexe === 'H').length,
    clubMax: tailleDuPlusGrandGroupe(joueurs, 'club_id'),
    familleMax: tailleDuPlusGrandGroupe(joueurs, 'groupe_familial'),
  };
}

module.exports = { calculerIndicateursCategorie };
