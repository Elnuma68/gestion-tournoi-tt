// Emargement : cocher un joueur remplace toute la page (compteurs, filtres), donc
// aussi la liste defilante, qui repartait du haut. On remet sa position.
// Charge depuis l'entete, hors de #contenu : un script place dans la page
// serait reexecute par htmx a chaque clic.
(function () {
  var position = null;
  function liste() { return document.querySelector('.conteneur-table-emargement'); }

  document.body.addEventListener('htmx:beforeSwap', function (evenement) {
    var requete = evenement.detail.requestConfig;
    var element = liste();
    position = element && requete && requete.verb === 'post' ? element.scrollTop : null;
  });
  document.body.addEventListener('htmx:afterSettle', function () {
    var element = liste();
    if (position !== null && element) element.scrollTop = position;
    position = null;
  });
})();
