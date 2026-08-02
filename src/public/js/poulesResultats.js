// Evite le rechargement complet de la page a chaque clic sur un bouton de
// rang / "Demarrer" / retirer une table sur /poules/:id/resultats : on
// soumet le formulaire en arriere-plan, puis on ne remplace que la carte de
// la poule concernee (au lieu de recharger toute la page) — meme principe
// que public/js/tableaux.js pour les tableaux finaux.
(function () {
  var RE_ACTION = /^\/poules\/(\d+)\/(rang|tables\/assigner|tables\/\d+\/retirer)$/;

  // Compteur de requete par poule : des clics rapproches sur plusieurs
  // boutons d'une meme poule (ex. classer les 4 joueurs vite) declenchent
  // plusieurs rafraichissements en parallele qui peuvent revenir dans le
  // desordre — on n'applique que la reponse de la DERNIERE requete emise
  // pour cette poule, les autres sont ignorees silencieusement.
  var compteurParPoule = {};

  function rafraichirCarte(tournoiId, pouleId) {
    var carte = document.querySelector('.carte-poule[data-poule-id="' + pouleId + '"]');
    if (!carte) return Promise.resolve();

    var monId = (compteurParPoule[pouleId] = (compteurParPoule[pouleId] || 0) + 1);
    carte.querySelectorAll('button').forEach(function (b) { b.disabled = true; });

    return fetch('/poules/' + tournoiId + '/resultats/poule/' + pouleId + '/fragment')
      .then(function (reponse) {
        if (!reponse.ok) throw new Error('Echec du rafraichissement (' + reponse.status + ')');
        return reponse.text();
      })
      .then(function (html) {
        if (compteurParPoule[pouleId] !== monId) return; // une requete plus recente a deja pris le dessus
        carte.outerHTML = html;
      });
  }

  document.addEventListener('submit', function (evenement) {
    var formulaire = evenement.target;
    if (!(formulaire instanceof HTMLFormElement)) return;

    var action = formulaire.getAttribute('action') || '';
    var correspondance = action.match(RE_ACTION);
    if (!correspondance) return;

    var tournoiId = correspondance[1];
    var carte = formulaire.closest('.carte-poule');
    if (!carte) return; // pas dans une carte de poule connue : comportement normal

    evenement.preventDefault();
    var pouleId = carte.dataset.pouleId;
    carte.querySelectorAll('button').forEach(function (b) { b.disabled = true; });

    // Le serveur ne comprend que application/x-www-form-urlencoded (cf.
    // express.urlencoded dans server.js).
    var donnees = new URLSearchParams();
    new FormData(formulaire).forEach(function (valeur, cle) { donnees.append(cle, valeur); });

    fetch(action, { method: 'POST', body: donnees, redirect: 'manual' })
      .then(function (reponse) {
        // Avec redirect:'manual', une reponse reussie (redirection 302) est
        // "opaque" (ok=false, type='opaqueredirect') : ce n'est PAS une
        // erreur. Seule une vraie reponse d'erreur (403, 500…) doit
        // interrompre le flux.
        if (reponse.type !== 'opaqueredirect' && !reponse.ok) {
          throw new Error('Echec de la requete (' + reponse.status + ')');
        }
        return rafraichirCarte(tournoiId, pouleId);
      })
      .catch(function (erreur) {
        console.error(erreur);
        // Repli : comportement normal (rechargement complet) si l'AJAX echoue.
        formulaire.submit();
      });
  });

  // Resolution "potentiellement absent" (present/absent) : meme fetch qu'avant,
  // mais rafraichit uniquement la carte de la poule au lieu de recharger la page.
  document.addEventListener('click', function (evenement) {
    var bouton = evenement.target.closest('[data-resolution]');
    if (!bouton) return;
    var ligne = bouton.closest('.ligne-resolution');
    if (!ligne) return;
    var carte = bouton.closest('.carte-poule');
    if (!carte) return;

    var resolutionPresent = bouton.dataset.resolution === 'present';
    fetch('/emargement/statut', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        tournoiId: ligne.dataset.tournoiId,
        joueurId: ligne.dataset.joueurId,
        champ: resolutionPresent ? 'potentiel' : 'absent',
        valeur: resolutionPresent ? false : true,
      }),
    })
      .then(function () { return rafraichirCarte(ligne.dataset.tournoiId, carte.dataset.pouleId); })
      .catch(function () { window.location.reload(); });
  });
})();
