// ============================================================================
// Service - Protection par mot de passe des actions destructrices
// (annuler un tirage validé, annuler un match de tableau, vider la base
// joueurs, ...). Désactivée par défaut ; activable/désactivable depuis
// Paramétrage. PAS un système de sécurité à proprement parler (mot de passe
// haché mais non salé/renforcé, stocké en clair côté client le temps d'une
// requête) : juste un frein contre une saisie malveillante quand
// l'organisateur s'absente de la table d'arbitrage.
//
// Garde-fou explicite demandé par l'organisateur : DÉSACTIVER la protection
// ne demande JAMAIS le mot de passe (cf. desactiver ci-dessous) — il ne doit
// jamais rester bloqué s'il l'a oublié. En repli, il peut désactiver puis
// réactiver avec un nouveau mot de passe.
// ============================================================================

const crypto = require('crypto');
const db = require('../db/connexion');

function hacher(motDePasse) {
  return crypto.createHash('sha256').update(String(motDePasse)).digest('hex');
}

function obtenirEtat() {
  return db.prepare('SELECT * FROM protection WHERE id = 1').get() || { active: 0, mot_de_passe_hash: null };
}

function estActive() {
  return Boolean(obtenirEtat().active);
}

// true si la protection est desactivee (rien a verifier), ou si le mot de
// passe fourni correspond au hash enregistre.
function verifierMotDePasse(motDePasse) {
  const etat = obtenirEtat();
  if (!etat.active || !etat.mot_de_passe_hash) return true;
  return Boolean(motDePasse) && hacher(motDePasse) === etat.mot_de_passe_hash;
}

// Active la protection avec un nouveau mot de passe — ne demande jamais
// l'ancien (utilise aussi bien pour la toute premiere activation que pour
// reactiver apres une desactivation "j'ai oublie mon mot de passe").
function activer(motDePasse) {
  db.prepare('UPDATE protection SET active = 1, mot_de_passe_hash = ? WHERE id = 1').run(hacher(motDePasse));
}

// Ne verifie JAMAIS le mot de passe (garde-fou explicite, cf. entete).
function desactiver() {
  db.prepare('UPDATE protection SET active = 0 WHERE id = 1').run();
}

// Change le mot de passe alors que la protection est deja active : exige
// l'ancien (protege contre une modification par une tierce personne de
// passage), contrairement a activer() ci-dessus. Retourne false si l'ancien
// mot de passe fourni est incorrect (rien n'est modifie dans ce cas).
function changerMotDePasse(ancienMotDePasse, nouveauMotDePasse) {
  if (!verifierMotDePasse(ancienMotDePasse)) return false;
  db.prepare('UPDATE protection SET mot_de_passe_hash = ? WHERE id = 1').run(hacher(nouveauMotDePasse));
  return true;
}

// Middleware Express a poser sur une route destructrice specifique (jamais
// globalement — la plupart des routes POST de l'appli sont de la
// progression normale, jamais protegee, cf. entete). Le mot de passe est
// deja verifie cote client avant meme la soumission (cf. public/js/
// protection.js, POST /parametrage/protection/verifier, pour un retour
// immediat en cas d'erreur) : ce controle serveur est le VRAI garde-fou,
// jamais confiance a un controle client seul. Rejet silencieux (redirige
// sans appliquer l'action) plutot qu'une page d'erreur : ce cas ne devrait
// normalement jamais survenir via l'interface normale (meme principe que
// les autres garde-fous de l'appli, ex. reparerViolations).
function exigerMotDePasse(req, res, next) {
  if (verifierMotDePasse(req.body.motDePasseProtection)) return next();
  res.redirect(req.get('Referer') || '/parametrage');
}

module.exports = { estActive, verifierMotDePasse, activer, desactiver, changerMotDePasse, exigerMotDePasse };
