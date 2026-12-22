// Ouvre automatiquement le <details> cible par l'ancre de l'URL (#saisons,
// #sauvegardes, ...) — necessaire car htmx (hx-push-url) met a jour l'URL
// via l'API History, ce qui NE declenche PAS le comportement natif du
// navigateur qui ouvrirait un <details> ferme cible par le fragment (ce
// comportement natif ne s'applique qu'a une vraie navigation/changement de
// hash). Sans ce script, une action a l'interieur d'une section repliee
// (ex. "Créer une sauvegarde") rafraichirait la page SANS jamais montrer le
// resultat, puisque la section resterait fermee par defaut.
// Sur DOMContentLoaded (chargement normal) ET htmx:afterSwap (echange htmx).
(function () {
  function ouvrirDepuisHash() {
    if (!location.hash) return;
    var cible = document.querySelector(location.hash);
    if (!cible) return;
    var details = cible.tagName === 'DETAILS' ? cible : cible.closest('details');
    if (details) details.open = true;
  }
  // Une section ouverte a la main (sans ancre dans l'URL) le reste apres une
  // action : l'ancre d'une redirection est perdue par htmx.
  var idsOuverts = [];
  document.body.addEventListener('htmx:beforeSwap', function () {
    idsOuverts = Array.prototype.map.call(document.querySelectorAll('details[id][open]'), function (d) { return d.id; });
  });
  document.body.addEventListener('htmx:afterSwap', function () {
    idsOuverts.forEach(function (id) {
      var details = document.getElementById(id);
      if (details) details.open = true;
    });
  });
  document.addEventListener('DOMContentLoaded', ouvrirDepuisHash);
  document.body.addEventListener('htmx:afterSwap', ouvrirDepuisHash);
})();
