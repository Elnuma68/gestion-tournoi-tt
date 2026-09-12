// Pilote toutes les barres d'onglets en mode "js" de la page (categorie,
// Tableau Haut/Bas, ...) : bascule l'affichage des panneaux
// [data-panneau-groupe][data-panneau] sans recharger la page. Plusieurs
// groupes d'onglets independants peuvent coexister (chacun identifie par
// data-groupe sur sa barre, et data-panneau-groupe sur ses panneaux).
// Sans JS (ou avant chargement du script), tous les panneaux restent
// visibles empiles — degradation gracieuse, rien de casse.
(function () {
  function activerOnglet(barre, cible) {
    var groupe = barre.dataset.groupe;
    document.querySelectorAll('[data-panneau-groupe="' + groupe + '"]').forEach(function (panneau) {
      panneau.hidden = panneau.dataset.panneau !== cible;
    });
    barre.querySelectorAll('.onglet[data-cible]').forEach(function (onglet) {
      var actif = onglet.dataset.cible === cible;
      onglet.classList.toggle('actif', actif);
      onglet.setAttribute('aria-selected', actif ? 'true' : 'false');
    });
  }

  document.addEventListener('click', function (evenement) {
    var onglet = evenement.target.closest('.onglet[data-cible]');
    if (!onglet) return;
    var barre = onglet.closest('.onglets-categories[data-groupe]');
    if (!barre) return;
    activerOnglet(barre, onglet.dataset.cible);
  });

  // Etat initial : n'affiche que l'onglet deja marque actif cote serveur
  // (au lieu d'empiler tous les panneaux comme en repli sans JS), pour
  // chaque groupe d'onglets present sur la page.
  function initialiserOnglets() {
    document.querySelectorAll('.onglets-categories[data-groupe]').forEach(function (barre) {
      var ongletActif = barre.querySelector('.onglet.actif[data-cible]');
      if (ongletActif) activerOnglet(barre, ongletActif.dataset.cible);
    });
  }

  document.addEventListener('DOMContentLoaded', initialiserOnglets);
  // Necessaire en plus de DOMContentLoaded des qu'une page avec des onglets
  // "js" peut se re-echanger elle-meme via htmx (ex. /poules, dont plusieurs
  // actions redirigent desormais vers /poules?actif=... avec hx-select
  // "#contenu") : le fragment recu du serveur n'a aucun panneau marque
  // "hidden" (seul le CSS "actif" cote serveur est present), donc sans ca
  // tous les panneaux resteraient empiles/visibles jusqu'a un clic manuel.
  document.body.addEventListener('htmx:afterSwap', initialiserOnglets);
})();
