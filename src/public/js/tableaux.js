// Evite le rechargement complet de la page a chaque clic sur "Gagne" /
// "Annuler" dans les tableaux finaux : on soumet le formulaire en arriere-
// plan, puis on ne remplace que le fragment du tournoi concerne (au lieu de
// recharger toute la page /tableaux), ce qui conserve la position de
// defilement et l'etat ouvert/ferme des autres categories.
(function () {
  var RE_MATCH_ACTION = /^\/tableaux\/(\d+)\/matchs\/\d+\/(gagnant|annuler|table|table\/retirer)$/;

  document.addEventListener('submit', function (evenement) {
    var formulaire = evenement.target;
    if (!(formulaire instanceof HTMLFormElement)) return;

    var action = formulaire.getAttribute('action') || '';
    var correspondance = action.match(RE_MATCH_ACTION);
    if (!correspondance) return; // pas un match de tableau : comportement normal (ex. "Generer")

    evenement.preventDefault();
    var tournoiId = correspondance[1];
    var boutons = formulaire.querySelectorAll('button');
    boutons.forEach(function (b) { b.disabled = true; });

    // Le serveur ne comprend que application/x-www-form-urlencoded (cf.
    // express.urlencoded dans server.js) : envoyer un FormData brut serait
    // encode en multipart/form-data et arriverait vide cote serveur (les
    // clics "Gagne" produiraient alors un score 0-0 sans vainqueur).
    var donnees = new URLSearchParams();
    new FormData(formulaire).forEach(function (valeur, cle) { donnees.append(cle, valeur); });

    fetch(action, { method: 'POST', body: donnees, redirect: 'manual' })
      .then(function (reponse) {
        // Avec redirect:'manual', une reponse reussie (redirection 302 vers
        // /tableaux) est "opaque" (ok=false, type='opaqueredirect') : ce
        // n'est PAS une erreur. Seule une vraie reponse d'erreur (400, 500…)
        // doit interrompre le flux.
        if (reponse.type !== 'opaqueredirect' && !reponse.ok) {
          throw new Error('Echec de la requete (' + reponse.status + ')');
        }
        return fetch('/tableaux/' + tournoiId + '/fragment');
      })
      .then(function (reponse) {
        if (!reponse.ok) throw new Error('Echec du rafraichissement (' + reponse.status + ')');
        return reponse.text();
      })
      .then(function (html) {
        var conteneur = document.getElementById('brackets-' + tournoiId);
        if (!conteneur) return;
        // Preserve l'onglet Haut/Bas selectionne (le fragment renvoye par le
        // serveur affiche toujours Haut par defaut, cf. brackets_fragment.ejs).
        var barreAvant = conteneur.querySelector('.onglets-categories[data-groupe="bracket-' + tournoiId + '"]');
        var ongletActifAvant = barreAvant ? barreAvant.querySelector('.onglet.actif[data-cible]') : null;
        var cibleAvant = ongletActifAvant ? ongletActifAvant.dataset.cible : null;

        conteneur.outerHTML = html;

        if (cibleAvant === 'bas') {
          var nouvelOnglet = document.querySelector(
            '.onglets-categories[data-groupe="bracket-' + tournoiId + '"] .onglet[data-cible="bas"]'
          );
          if (nouvelOnglet) nouvelOnglet.click();
        }
      })
      .catch(function (erreur) {
        console.error(erreur);
        // Repli : comportement normal (rechargement complet) si l'AJAX echoue.
        formulaire.submit();
      });
  });
})();
