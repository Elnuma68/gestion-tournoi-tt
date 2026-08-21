// Complement a l'echange htmx sur la page Clubs (cf. clubs/liste.ejs) : le
// fragment renvoye par le serveur affiche toujours l'onglet "Liste" par
// defaut (rendu cote serveur), donc sans ce script, basculer "Traité" ou
// déposer un engagement pendant que la vue "Cartes" est affichee ferait
// revenir sur "Liste" apres chaque echange. Meme principe que
// tableauxHtmx.js (Tableau Haut/Bas), applique au groupe d'onglets
// "vue-clubs" — charge APRES categorieSwitcher.js pour que sa propre
// reinitialisation ("Liste" par defaut) s'execute d'abord, avant d'etre
// eventuellement corrigee ici.
(function () {
  var carteActiveAvantEchange = false;

  document.body.addEventListener('htmx:beforeSwap', function () {
    var barre = document.querySelector('.onglets-categories[data-groupe="vue-clubs"]');
    var ongletActif = barre ? barre.querySelector('.onglet.actif[data-cible]') : null;
    carteActiveAvantEchange = Boolean(ongletActif && ongletActif.dataset.cible === 'cartes');
  });

  document.body.addEventListener('htmx:afterSwap', function () {
    if (!carteActiveAvantEchange) return;
    carteActiveAvantEchange = false;
    var nouvelOnglet = document.querySelector('.onglets-categories[data-groupe="vue-clubs"] .onglet[data-cible="cartes"]');
    if (nouvelOnglet) nouvelOnglet.click();
  });
})();
