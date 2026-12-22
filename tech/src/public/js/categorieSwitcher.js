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

  // Categorie ouverte, commune a Poules et Tableaux (memes identifiants de
  // tournoi) : retrouvee en changeant de page, tant que l'onglet du navigateur
  // reste ouvert. sessionStorage peut etre refuse : on s'en passe alors.
  var CLE = 'categorieOuverte';
  function memoriser(id) { try { sessionStorage.setItem(CLE, id); } catch (e) { /* sans memoire */ } }
  function lireMemoire() { try { return sessionStorage.getItem(CLE); } catch (e) { return null; } }

  // L'onglet memorise, s'il existe pour le tournoi actif et n'est pas masque.
  function ongletMemorise(barre) {
    var id = lireMemoire();
    var onglet = id && barre.querySelector('.onglet[data-cible="' + id + '"]');
    return onglet && !onglet.closest('.onglet-masque') ? onglet : null;
  }

  // Une adresse /poules?actif=<id> doit suivre l'onglet clique, sinon
  // actualiser la page ramenerait a l'ancienne categorie.
  function suivreAdresse(id) {
    var adresse = new URL(window.location.href);
    if (!adresse.searchParams.has('actif')) return;
    adresse.searchParams.set('actif', id);
    history.replaceState(history.state, '', adresse);
  }

  document.addEventListener('click', function (evenement) {
    var onglet = evenement.target.closest('.onglet[data-cible]');
    if (!onglet) return;
    var barre = onglet.closest('.onglets-categories[data-groupe]');
    if (!barre) return;
    activerOnglet(barre, onglet.dataset.cible);
    if (barre.dataset.groupe === 'categorie') {
      memoriser(onglet.dataset.cible);
      suivreAdresse(onglet.dataset.cible);
    }
  });

  // Etat initial : n'affiche que l'onglet deja marque actif cote serveur
  // (au lieu d'empiler tous les panneaux comme en repli sans JS), pour
  // chaque groupe d'onglets present sur la page.
  function initialiserOnglets(evenement) {
    // Au chargement, une categorie demandee dans l'adresse passe avant la memoire.
    var demandee = evenement.type === 'DOMContentLoaded' && new URLSearchParams(window.location.search).has('actif');
    document.querySelectorAll('.onglets-categories[data-groupe]').forEach(function (barre) {
      var ongletActif = barre.querySelector('.onglet.actif[data-cible]');
      if (barre.dataset.groupe === 'categorie') {
        if (!demandee) ongletActif = ongletMemorise(barre) || ongletActif;
        if (demandee && ongletActif) memoriser(ongletActif.dataset.cible);
      }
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
