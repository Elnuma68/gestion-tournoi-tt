// Complement a l'echange htmx sur #brackets-<tournoiId> (cf.
// partials/case_match_tableau.ejs) : le fragment renvoye par le serveur
// affiche toujours l'onglet "Tableau Haut" par defaut (cf.
// brackets_fragment.ejs), donc sans ce script un clic sur "Gagne"/"Annuler"
// pendant que "Tableau Bas" est affiche ferait revenir sur "Haut" apres
// chaque echange. On memorise l'onglet actif juste avant l'echange puis on
// le restaure juste apres.
(function () {
  var idBasActifAvantEchange = null;
  var positionScrollAvantEchange = null;

  document.body.addEventListener('htmx:beforeSwap', function (evenement) {
    idBasActifAvantEchange = null;
    positionScrollAvantEchange = null;
    var cible = evenement.detail.target;
    if (!cible || !/^brackets-\d+$/.test(cible.id)) return;

    // Remplacer TOUT le contenu du tableau (outerHTML) fait "remonter" la
    // mise en page au-dessus du point clique des qu'elle devient plus
    // compacte (ex. un match qui vient d'etre gagne passe du formulaire
    // "Gagne" a une simple etiquette, plus courte) : le navigateur garde le
    // meme scrollTop en pixels, ce qui revient visuellement a se retrouver
    // pousse plus bas dans la page (parfois jusqu'a la fin). On memorise la
    // position pour la restaurer telle quelle juste apres coup.
    positionScrollAvantEchange = window.scrollY;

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

  // "afterSettle" plutot que "afterSwap" : la restauration de l'onglet Bas
  // ci-dessus peut encore faire bouger la mise en page (bascule d'un bloc
  // masque/affiche) — on ne restaure le defilement qu'une fois tout stabilise.
  document.body.addEventListener('htmx:afterSettle', function () {
    if (positionScrollAvantEchange === null) return;
    window.scrollTo({ top: positionScrollAvantEchange, behavior: 'auto' });
    positionScrollAvantEchange = null;
  });
})();
