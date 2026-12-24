// Saisie du classement d'une poule (cf. partials/carte_poule_resultats.ejs) :
// toucher les joueurs dans l'ordre d'arrivee, ou ajuster avec ▲/▼. Tout se passe
// dans la page, SANS aller-retour serveur (plus rapide qu'un clic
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

  // Saisie en touchant les joueurs dans l'ordre d'arrivee. Les lignes ne
  // bougent qu'a la fin : deplacees a chaque toucher, le joueur suivant
  // glisserait sous le doigt. `places` : lignes deja touchees, dans l'ordre.
  function majSaisie(formulaire, places) {
    var liste = formulaire.querySelector('.liste-classement-poule');
    var lignes = Array.from(liste.querySelectorAll('.ligne-classement-mobile'));
    if (places.length === lignes.length - 1) {
      places = places.concat(lignes.filter(function (l) { return places.indexOf(l) === -1; }));
    }
    var complet = places.length === lignes.length;
    var enCours = places.length > 0 && !complet;
    if (complet) places.forEach(function (ligne) { liste.appendChild(ligne); });
    if (complet || !places.length) renumeroter(liste);
    else {
      lignes.forEach(function (ligne) {
        var place = places.indexOf(ligne) + 1;
        ligne.querySelector('.rang-badge').textContent = place || '?';
        ligne.querySelectorAll('[data-deplacer]').forEach(function (b) { b.disabled = true; });
      });
    }
    lignes.forEach(function (ligne) { ligne.classList.toggle('ligne-classement-placee', places.indexOf(ligne) !== -1); });
    formulaire.placesTouchees = places;
    // Un ordre a moitie saisi ne doit pas partir au serveur.
    var valider = formulaire.querySelector('button[type="submit"]');
    if (enCours && !valider.disabled) { valider.disabled = true; valider.dataset.saisieEnCours = ''; }
    if (!enCours && 'saisieEnCours' in valider.dataset) { valider.disabled = false; delete valider.dataset.saisieEnCours; }
    formulaire.querySelector('[data-recommencer]').hidden = !places.length;
  }

  document.body.addEventListener('click', function (evenement) {
    var recommencer = evenement.target.closest('[data-recommencer]');
    if (recommencer) { majSaisie(recommencer.closest('.form-valider-classement'), []); return; }
    // Toute la ligne reagit, pas seulement le nom ; sauf ▲/▼, meme grises.
    var ligne = evenement.target.closest('.ligne-classement-mobile');
    if (!ligne || evenement.target.closest('[data-deplacer]')) return;
    var nom = ligne.querySelector('[data-toucher]');
    if (!nom || nom.disabled) return;
    var formulaire = ligne.closest('.form-valider-classement');
    var places = formulaire.placesTouchees || [];
    if (places.indexOf(ligne) === -1) majSaisie(formulaire, places.concat(ligne));
  });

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

  // Verification avant enregistrement : la fenetre de confirmation (cf.
  // confirmation.js) rappelle l'ordre qui va partir, et previent si personne
  // n'a ete touche (c'est alors l'ordre du tirage). Le texte est pose sur
  // hx-confirm, que htmx lit apres ce clic (capture : avant son propre
  // gestionnaire).
  document.body.addEventListener('click', function (evenement) {
    var valider = evenement.target.closest('.form-valider-classement button[type="submit"]');
    if (!valider) return;
    var form = valider.closest('.form-valider-classement');
    var lignes = Array.from(form.querySelectorAll('.ligne-classement-mobile'));
    var ordre = lignes.map(function (l) { return l.dataset.joueurId; }).join(',');
    var jamaisTouche = !(form.placesTouchees || []).length && ordre === form.dataset.ordreInitial;
    var message = 'Poule ' + form.dataset.pouleNumero + ' : enregistrer ce classement ?\n\n' + lignes.map(function (l, i) {
      return (i + 1) + '. ' + l.querySelector('.nom-joueur').textContent.replace(/\s+/g, ' ').trim();
    }).join('\n');
    if (jamaisTouche && 'jamaisClassee' in form.dataset) {
      message += "\n\n⚠ Vous n'avez touché aucun joueur : c'est l'ordre du tirage, pas un résultat saisi.";
    }
    // Un match du tableau est deja joue : la route refusera toute correction.
    if ('definitif' in form.dataset) message += '\n\n⚠ Le tableau final a commencé : ce classement ne pourra plus être modifié ensuite.';
    if (form.dataset.avertissement) message += '\n\n⚠ ' + form.dataset.avertissement;
    form.setAttribute('hx-confirm', message);
  }, true);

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
