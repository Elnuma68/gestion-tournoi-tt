// Evite le rechargement complet de la page a chaque clic sur "Demarrer" /
// retirer une table sur /tables : on soumet le formulaire en arriere-plan,
// puis on ne remplace que le fragment de la page (liste "prets a demarrer" +
// grille) au lieu de recharger toute la page — meme principe que
// public/js/tableaux.js.
(function () {
  var RE_ACTION = /^\/(tables\/(assigner|\d+\/retirer)|tableaux\/\d+\/matchs\/\d+\/table(\/retirer)?)$/;

  document.addEventListener('submit', function (evenement) {
    var formulaire = evenement.target;
    if (!(formulaire instanceof HTMLFormElement)) return;

    var action = formulaire.getAttribute('action') || '';
    if (!RE_ACTION.test(action)) return; // pas une action de table connue : comportement normal

    var conteneur = document.getElementById('tables-fragment');
    if (!conteneur) return;

    evenement.preventDefault();
    var boutons = formulaire.querySelectorAll('button');
    boutons.forEach(function (b) { b.disabled = true; });

    // Le serveur ne comprend que application/x-www-form-urlencoded (cf.
    // express.urlencoded dans server.js).
    var donnees = new URLSearchParams();
    new FormData(formulaire).forEach(function (valeur, cle) { donnees.append(cle, valeur); });

    fetch(action, { method: 'POST', body: donnees, redirect: 'manual' })
      .then(function (reponse) {
        // Avec redirect:'manual', une reponse reussie (redirection 302) est
        // "opaque" (ok=false, type='opaqueredirect') : ce n'est PAS une
        // erreur. Seule une vraie reponse d'erreur (400, 500…) doit
        // interrompre le flux.
        if (reponse.type !== 'opaqueredirect' && !reponse.ok) {
          throw new Error('Echec de la requete (' + reponse.status + ')');
        }
        return fetch('/tables/fragment');
      })
      .then(function (reponse) {
        if (!reponse.ok) throw new Error('Echec du rafraichissement (' + reponse.status + ')');
        return reponse.text();
      })
      .then(function (html) {
        conteneur.outerHTML = html;
      })
      .catch(function (erreur) {
        console.error(erreur);
        // Repli : comportement normal (rechargement complet) si l'AJAX echoue.
        formulaire.submit();
      });
  });
})();
