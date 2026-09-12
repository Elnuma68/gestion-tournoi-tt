// Reordonnancement du classement d'une poule (cf.
// partials/carte_poule_resultats.ejs) : les boutons ▲/▼ deplacent une ligne
// dans le DOM cote client, SANS aller-retour serveur (plus rapide qu'un clic
// par joueur et par place comme avant) — seul le clic sur "Valider ce
// classement" envoie l'ordre final au serveur, en une seule requete pour
// toute la poule (cf. routes/poules.js POST /:tournoiId/classement).
(function () {
  function renumeroter(liste) {
    var lignes = liste.querySelectorAll('.ligne-classement-mobile');
    lignes.forEach(function (ligne, index) {
      ligne.querySelector('.rang-badge').textContent = index + 1;
      var boutonHaut = ligne.querySelector('[data-deplacer="haut"]');
      var boutonBas = ligne.querySelector('[data-deplacer="bas"]');
      if (boutonHaut) boutonHaut.disabled = index === 0;
      if (boutonBas) boutonBas.disabled = index === lignes.length - 1;
    });
  }

  document.body.addEventListener('click', function (evenement) {
    var bouton = evenement.target.closest('[data-deplacer]');
    if (!bouton || bouton.disabled) return;
    var ligne = bouton.closest('.ligne-classement-mobile');
    var liste = bouton.closest('.liste-classement-poule');
    if (!ligne || !liste) return;
    var voisin = bouton.dataset.deplacer === 'haut' ? ligne.previousElementSibling : ligne.nextElementSibling;
    if (!voisin || !voisin.classList.contains('ligne-classement-mobile')) return;
    if (bouton.dataset.deplacer === 'haut') liste.insertBefore(ligne, voisin);
    else liste.insertBefore(voisin, ligne);
    renumeroter(liste);
  });

  // NE PAS lire l'ordre sur l'evenement natif "submit" : htmx attache son
  // propre gestionnaire de soumission DIRECTEMENT sur le <form> (pas par
  // delegation), qui se declenche AVANT un ecouteur delegue sur
  // document.body (phase de "target" avant la remontee/bubbling) — l'ordre
  // lu a ce moment-la etait donc toujours celui du champ cache d'origine
  // (vide au chargement de la page), jamais le nouvel ordre reordonne. On
  // utilise a la place l'evenement propre a htmx "htmx:configRequest", qui
  // se declenche juste avant l'envoi reel de la requete et permet de modifier
  // directement les parametres qui seront envoyes — plus de course possible.
  document.body.addEventListener('htmx:configRequest', function (evenement) {
    var form = evenement.target.closest ? evenement.target.closest('.form-valider-classement') : null;
    if (!form) return;
    var lignes = form.querySelectorAll('.ligne-classement-mobile');
    var ordre = Array.from(lignes).map(function (l) { return l.dataset.joueurId; });
    evenement.detail.parameters.ordre = ordre.join(',');
  });
})();
