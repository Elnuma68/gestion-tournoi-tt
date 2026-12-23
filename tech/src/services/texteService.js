// ============================================================================
// Service - Rapprochement de textes saisis a la main (noms, clubs, licences) :
// une difference d'accent, de majuscule ou d'espace n'en est pas une.
// ============================================================================

// Sans accents, majuscules, ni difference entre espace, tiret et apostrophe :
// "helene le goff" doit trouver "LE-GOFF Hélène".
function normaliser(texte) {
  return String(texte || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[\s'’-]+/g, ' ')
    .trim();
}

// Vrai si chaque mot recherche se trouve dans la cible, dans n'importe quel
// ordre ("prenom nom" comme "nom prenom"). Une recherche vide accepte tout.
function contientTousLesMots(cible, recherche) {
  const cibleNormalisee = normaliser(cible);
  return normaliser(recherche)
    .split(' ')
    .every((mot) => cibleNormalisee.includes(mot));
}

// Un numero de licence FFTT fait toujours 7 chiffres (zero(s) inclus a
// gauche, ex. "0343862"). Si la colonne du fichier source est au format
// NOMBRE plutot que TEXTE dans Excel (frequent, notamment sur un export
// recolle/reenregistre), le 0 initial disparait silencieusement ("343862") ;
// il est aussi souvent omis a la saisie. Sans ce complement, le meme joueur
// serait cree en DOUBLON au lieu d'etre reconnu (bug constate : plusieurs
// centaines de doublons "0343862"/"343862"). Les numeros non purement
// numeriques (rares, autre federation ?) sont laisses tels quels.
function formaterNumeroLicence(valeur) {
  const nettoye = String(valeur == null ? '' : valeur).trim();
  return /^\d+$/.test(nettoye) ? nettoye.padStart(7, '0') : nettoye;
}

// Le classement d'une joueuse s'ecrit toujours avec "-D" (ex. "95-D"), a l'ecran
// comme sur les documents. Disponible dans toutes les vues (app.locals).
function formaterClassement(sexe, classement) {
  return sexe === 'F' ? `${classement}-D` : classement;
}

// Un joueur est toujours nomme avec son classement et son club, y compris dans
// un message (cf. partials/joueur.ejs pour les ecrans).
function nomComplet(joueur) {
  return `${joueur.nom} ${joueur.prenom} (${formaterClassement(joueur.sexe, joueur.classement)} · ${joueur.club_nom || 'Sans club'})`;
}

module.exports = { normaliser, contientTousLesMots, formaterNumeroLicence, formaterClassement, nomComplet };
