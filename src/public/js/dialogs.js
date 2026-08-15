// Complement generique a TOUT <dialog> de l'application (pop-up de saisie
// d'une poule, pop-up de confirmation, ...), ouvert via showModal() : par
// defaut, <dialog> ne se ferme qu'a la touche Echap ou via un formulaire
// method="dialog" — pas au clic sur le fond (backdrop). Un clic dont la
// cible est le <dialog> lui-meme (et non un de ses descendants, qui recoit
// le clic en premier) vient forcement du fond. Charge globalement (cf.
// entete.ejs) : s'applique a tous les <dialog> de toutes les pages.
(function () {
  document.body.addEventListener('click', function (evenement) {
    var cible = evenement.target;
    if (cible.tagName === 'DIALOG' && cible.open) cible.close();
  });

  // Rafraichit la carte-resume d'une poule (cf. carte_poule_resume.ejs)
  // quand son pop-up se ferme — SEULE occasion ou elle redevient visible,
  // donc SEUL moment ou elle a besoin d'etre a jour (table/statut). Requete
  // htmx independante et etroitement ciblee (une carte precise), plutot que
  // hx-swap-oob="true" (essaye puis retire : cassait "Valider ce
  // tirage"/"Démarrer toutes les poules", cf. carte_poule_resume.ejs).
  // "close" ne remonte pas (bubbling) sur <dialog> : ecouteur en phase de
  // CAPTURE sur document.body, qui recoit quand meme l'evenement en
  // descendant vers sa cible, contrairement a la phase de bulle normale.
  document.body.addEventListener(
    'close',
    function (evenement) {
      var dialogue = evenement.target;
      if (!dialogue || dialogue.tagName !== 'DIALOG') return;
      var correspondance = /^dialog-poule-(\d+)$/.exec(dialogue.id);
      var tournoiId = dialogue.dataset.tournoiId;
      if (!correspondance || !tournoiId || typeof htmx === 'undefined') return;
      var idCarte = '#resume-poule-' + correspondance[1];
      htmx.ajax('GET', '/poules/' + tournoiId + '/resultats', { target: idCarte, select: idCarte, swap: 'outerHTML' });
    },
    true
  );
})();
