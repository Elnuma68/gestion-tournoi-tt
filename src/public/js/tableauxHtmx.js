// Complement a l'echange htmx sur #brackets-<tournoiId> (cf.
// partials/case_match_tableau.ejs) : le fragment renvoye par le serveur
// affiche toujours l'onglet "Tableau Haut" par defaut (cf.
// brackets_fragment.ejs), donc sans ce script un clic sur "Gagne"/"Annuler"
// pendant que "Tableau Bas" est affiche ferait revenir sur "Haut" apres
// chaque echange. On memorise l'onglet actif juste avant l'echange puis on
// le restaure juste apres.
(function () {
  var idBasActifAvantEchange = null;

  document.body.addEventListener('htmx:beforeSwap', function (evenement) {
    idBasActifAvantEchange = null;
    var cible = evenement.detail.target;
    if (!cible || !/^brackets-\d+$/.test(cible.id)) return;
    var barre = cible.querySelector('.onglets-categories[data-groupe="bracket-' + cible.id.slice('brackets-'.length) + '"]');
    var ongletActif = barre ? barre.querySelector('.onglet.actif[data-cible]') : null;
    if (ongletActif && ongletActif.dataset.cible === 'bas') idBasActifAvantEchange = cible.id;
  });

  document.body.addEventListener('htmx:afterSwap', function () {
    if (!idBasActifAvantEchange) return;
    var conteneur = document.getElementById(idBasActifAvantEchange);
    var nouvelOnglet = conteneur && conteneur.querySelector('.onglet[data-cible="bas"]');
    if (nouvelOnglet) nouvelOnglet.click();
    idBasActifAvantEchange = null;
  });
})();
