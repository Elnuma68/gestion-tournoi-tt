// ============================================================================
// Service - Limite ce qu'un autre appareil du reseau peut faire.
//
// L'application n'a pas d'identification : sans ce filtre, n'importe quel
// appareil du meme reseau (wifi de la salle) pourrait modifier ou vider la
// base. Le serveur reste joignable, car l'ecran salle peut tourner sur une
// autre machine, mais celle-ci ne voit que l'ecran salle et le choix du
// tournoi a y afficher (de simples cookies, rien n'est ecrit en base).
//
// Refuse aussi, meme sur le PC de l'organisateur, un formulaire envoye par un
// autre site ouvert dans le navigateur (en-tete Origin different).
// ============================================================================

const CHEMINS_OUVERTS_AU_RESEAU = ['/affichage', '/tournoi-actif'];

function normaliserAdresse(adresse) {
  return String(adresse || '').replace(/^::ffff:/, '');
}

// Vrai pour localhost, et pour le PC qui se joint par sa propre adresse reseau.
function vientDeCePc(socket) {
  const distante = normaliserAdresse(socket.remoteAddress);
  return distante === '::1' || distante.startsWith('127.') || distante === normaliserAdresse(socket.localAddress);
}

function cheminOuvertAuReseau(chemin) {
  const normalise = chemin.toLowerCase();
  return CHEMINS_OUVERTS_AU_RESEAU.some((c) => normalise === c || normalise.startsWith(`${c}/`));
}

function vientDUnAutreSite(req) {
  const origine = req.get('Origin');
  if (!origine) return false;
  try {
    return new URL(origine).host !== req.get('Host');
  } catch (erreur) {
    return true; // "null" ou valeur invalide
  }
}

function limiterAccesReseau(req, res, next) {
  const lecture = req.method === 'GET' || req.method === 'HEAD';
  if (!lecture && vientDUnAutreSite(req)) {
    return res.status(403).type('text/plain; charset=utf-8').send('Action refusée : elle ne vient pas de cette application.');
  }
  if (vientDeCePc(req.socket) || cheminOuvertAuReseau(req.path)) return next();
  if (lecture) return res.redirect(req.cookies.phaseActifId ? '/affichage' : '/tournoi-actif?retour=/affichage');
  return res.status(403).type('text/plain; charset=utf-8').send("Action refusée : la gestion du tournoi se fait uniquement sur le PC qui lance l'application.");
}

module.exports = { limiterAccesReseau, vientDeCePc, cheminOuvertAuReseau };
