// Rotation automatique + rafraîchissement des diapositives de l'écran salle
// (cf. views/affichage/salle.ejs). Chaque diapo peut fixer sa propre duree
// via data-duree (ms) — une diapo avec plus a lire (ex. une page de poules
// detaillee) en aura besoin de plus qu'une liste de matchs. Sans data-duree,
// DUREE_PAR_DEFAUT s'applique.
(function () {
  // Rafraichissement : recharge la page entiere pour repartir des donnees a
  // jour (nouveaux scores saisis par l'arbitre, poule validee, etc.) — pas de
  // requete "en douceur" cible (ex. htmx en arriere-plan) : inutile ici, le
  // delai tolere est large (configurable depuis Parametrage), un
  // rechargement complet a cette frequence est largement assez discret sur
  // un ecran de salle regarde de loin.
  //
  // window.location.reload() direct n'est PAS utilise : si le reseau a un
  // micro-coupure PILE a ce moment (wifi de la salle, machine qui heberge
  // l'appli qui rame un instant...), la navigation echoue et le navigateur
  // affiche SA PAGE D'ERREUR — notre script ne tourne plus dessus, l'ecran
  // reste fige dessus jusqu'a intervention manuelle (c'est le "probleme de
  // rafraichissement" signale : l'heure de "Actualise a" se fige alors que
  // plus rien ne peut la remettre a jour). On verifie donc D'ABORD que le
  // serveur repond (requete legere, sans navigation) avant de recharger : si
  // ca echoue, on reessaie plus vite sans jamais quitter la page actuelle,
  // qui reste au moins affichable en attendant.
  // Configurable depuis Parametrage -> Ecran salle (cf. routes/
  // affichageSalle.js, window.ES_DELAI_RAFRAICHISSEMENT_MS pose dans le
  // <head> de salle.ejs) — 90s de repli si jamais absent/invalide.
  var DELAI_RAFRAICHISSEMENT = Number(window.ES_DELAI_RAFRAICHISSEMENT_MS) || 90000;
  var DELAI_NOUVELLE_TENTATIVE = 10000;
  function tenterRafraichissement() {
    fetch(window.location.href, { method: 'HEAD', cache: 'no-store' })
      .then(function (reponse) {
        if (reponse.ok) window.location.reload();
        else setTimeout(tenterRafraichissement, DELAI_NOUVELLE_TENTATIVE);
      })
      .catch(function () { setTimeout(tenterRafraichissement, DELAI_NOUVELLE_TENTATIVE); });
  }
  // Programme AVANT tout le reste (meme si la page n'a actuellement aucune
  // diapositive, cf. ci-dessous) : sinon un ecran affichant "Aucune categorie
  // en cours" au demarrage du tournoi resterait bloque sur ce message pour
  // toujours, sans jamais revenir verifier si une categorie a demarre entre
  // temps.
  setTimeout(tenterRafraichissement, DELAI_RAFRAICHISSEMENT);

  // Suivi rapproche, en plus du rechargement complet ci-dessus : sans lui,
  // une table marquee indisponible restait "Libre" a l'ecran jusqu'au
  // rechargement suivant (1 min 30 par defaut). La page est relue en
  // arriere-plan et seules les diapositives dont le contenu a change sont
  // remplacees sur place : la rotation en cours n'est pas perturbee, meme si
  // des resultats sont saisis en continu. Une coupure reseau est sans effet
  // visible (on reessaie au passage suivant).
  var DELAI_SUIVI = 5000;
  // Contenu tel qu'envoye par le serveur, capture AVANT toute modification
  // par ce script (defilement des textes, carrousels) : la comparaison se
  // fait toujours serveur contre serveur.
  var contenusServeur = Array.prototype.map.call(document.querySelectorAll('.es-diapo'), function (d) { return d.innerHTML; });
  var surDiapoRemplacee = function () {}; // defini plus bas, une fois la rotation en place
  function suivreChangements() {
    fetch(window.location.href, { cache: 'no-store' })
      .then(function (reponse) {
        if (!reponse.ok) throw new Error('reponse ' + reponse.status);
        return reponse.text();
      })
      .then(function (html) {
        var recu = new DOMParser().parseFromString(html, 'text/html');
        if (!recu.querySelector('.es-scene')) return; // page d'erreur : garder l'affichage actuel
        var nouvelles = recu.querySelectorAll('.es-diapo');
        // Diapositive apparue ou disparue : la rotation est a reconstruire.
        if (nouvelles.length !== contenusServeur.length) {
          window.location.reload();
          return;
        }
        var actuelles = document.querySelectorAll('.es-diapo');
        Array.prototype.forEach.call(nouvelles, function (nouvelle, i) {
          if (nouvelle.innerHTML === contenusServeur[i]) return;
          contenusServeur[i] = nouvelle.innerHTML;
          actuelles[i].innerHTML = nouvelle.innerHTML;
          actuelles[i].dataset.duree = nouvelle.dataset.duree;
          surDiapoRemplacee(actuelles[i]);
        });
        afficherHeureActualisation();
      })
      .catch(function () {})
      .then(function () { setTimeout(suivreChangements, DELAI_SUIVI); });
  }
  setTimeout(suivreChangements, DELAI_SUIVI);

  // Repere de fraicheur : rassure que l'ecran est bien vivant (pas fige/
  // plante) plutot que d'esperer que le rechargement periodique se voie tout
  // seul — avant tout le reste aussi, meme sans diapositive a montrer.
  function afficherHeureActualisation() {
    var actualise = document.getElementById('es-actualise');
    if (!actualise) return;
    var maintenant = new Date();
    actualise.textContent = 'Actualisé à ' + String(maintenant.getHours()).padStart(2, '0') + ':' + String(maintenant.getMinutes()).padStart(2, '0');
  }
  afficherHeureActualisation();

  // Bascule mode clair/sombre (cf. ecran-salle.css, :root[data-theme="light"])
  // — memorisee dans localStorage et deja appliquee AVANT ce script (cf.
  // salle.ejs, script synchrone dans <head>, pour eviter un flash au
  // chargement/rechargement). Ce bloc-ci ne fait que reagir a un clic et
  // tenir l'icone du bouton a jour.
  var boutonTheme = document.getElementById('es-bouton-theme');
  if (boutonTheme) {
    function synchroniserIcone() {
      var clair = document.documentElement.getAttribute('data-theme') === 'light';
      boutonTheme.textContent = clair ? '☀️' : '🌙';
    }
    synchroniserIcone();
    boutonTheme.addEventListener('click', function () {
      var clair = document.documentElement.getAttribute('data-theme') === 'light';
      if (clair) {
        document.documentElement.removeAttribute('data-theme');
      } else {
        document.documentElement.setAttribute('data-theme', 'light');
      }
      synchroniserIcone();
      try { localStorage.setItem('ecranSalleTheme', clair ? 'dark' : 'light'); } catch (e) {}
    });
  }

  // Horloge du bandeau (cf. entete) : posee AVANT le retour anticipe
  // ci-dessous (page sans aucune diapositive, ex. "Pas de matchs pour le
  // moment") — sinon elle ne demarrait jamais dans ce cas et restait
  // bloquee sur son texte statique "--:--" (bug constate).
  var horloge = document.getElementById('es-horloge');
  if (horloge) {
    function majHorloge() {
      var maintenant = new Date();
      horloge.textContent = String(maintenant.getHours()).padStart(2, '0') + ':' + String(maintenant.getMinutes()).padStart(2, '0');
    }
    majHorloge();
    setInterval(majHorloge, 1000);
  }

  // Grande horloge "tableau de gare" de l'ecran "Pas de matchs" (absente des
  // autres ecrans, cf. salle.ejs) : chaque case pivote a 90° (de profil,
  // invisible) pile au moment ou son chiffre change, imitant le mouvement
  // d'un vrai panneau mecanique — jamais au tout premier affichage (pas
  // d'animation avant meme d'avoir montre une valeur).
  var casesFlap = ['es-flap-h1', 'es-flap-h2', 'es-flap-m1', 'es-flap-m2']
    .map(function (id) { return document.getElementById(id); });
  if (casesFlap.every(Boolean)) {
    var dernieresValeursFlap = [null, null, null, null];
    function definirFlap(index, valeur) {
      var el = casesFlap[index];
      var precedente = dernieresValeursFlap[index];
      if (precedente === null) {
        el.textContent = valeur;
      } else if (precedente !== valeur) {
        el.classList.remove('tourner');
        void el.offsetWidth; // reflow pour pouvoir rejouer l'animation
        el.classList.add('tourner');
        setTimeout(function () { el.textContent = valeur; }, 200); // au plus profil du flip
      }
      dernieresValeursFlap[index] = valeur;
    }
    function majFlap() {
      var maintenant = new Date();
      var hh = String(maintenant.getHours()).padStart(2, '0');
      var mm = String(maintenant.getMinutes()).padStart(2, '0');
      definirFlap(0, hh[0]);
      definirFlap(1, hh[1]);
      definirFlap(2, mm[0]);
      definirFlap(3, mm[1]);
    }
    majFlap();
    setInterval(majFlap, 1000);
  }

  var DUREE_PAR_DEFAUT = 12000;
  // Cle de persistance de la position dans la rotation (cf. afficher) —
  // sessionStorage plutot que rien du tout : sans ca, CHAQUE rechargement
  // periodique ci-dessus repartirait de la toute premiere diapositive,
  // desavantageant systematiquement les categories/pages tardives dans la
  // rotation (jamais atteintes avant le rechargement suivant).
  var CLE_INDEX = 'ecranSalleIndex';

  var diapos = Array.prototype.slice.call(document.querySelectorAll('.es-diapo'));
  var pastillesConteneur = document.getElementById('es-pastilles');
  var remplissage = document.getElementById('es-remplissage');
  if (!diapos.length || !pastillesConteneur || !remplissage) return;

  // Defilement (marquee) pour un texte tronque, au lieu d'un "..." definitif
  // (cf. ecran-salle.css, .es-defile/.es-defile-interieur) : mesure le
  // debordement REEL apres rendu (scrollWidth > clientWidth) — un texte qui
  // rentre deja ne se met jamais a defiler pour rien. Ne traite que les
  // elements SANS enfant (le texte y est directement porte) : un conteneur
  // parent avec un enfant textuel (ex. .es-ligne-match-joueur qui peut
  // contenir .es-ligne-match-nom selon la diapo) est ignore, sinon double
  // traitement. Jamais si l'utilisateur prefere moins d'animation : le texte
  // reste alors simplement tronque avec "...", pas de defilement fige a mi-
  // parcours.
  var reduireAnimations = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  function activerDefilementTronque(selecteur) {
    if (reduireAnimations) return;
    document.querySelectorAll(selecteur).forEach(function (el) {
      if (el.children.length || !el.textContent.trim()) return;
      if (el.scrollWidth <= el.clientWidth + 1) return;
      var texte = el.textContent;
      el.textContent = '';
      el.classList.add('es-defile');
      var interieur = document.createElement('span');
      interieur.className = 'es-defile-interieur';
      interieur.textContent = texte + '  •  ' + texte;
      el.appendChild(interieur);
    });
  }
  var SELECTEUR_TEXTE_TRONQUE =
    '.es-joueur-nom, .es-joueur-meta, .es-ligne-match-joueur, ' +
    '.es-ligne-joueur-nom, .es-ligne-joueur-meta, .es-podium-joueur';
  window.addEventListener('load', function () { activerDefilementTronque(SELECTEUR_TEXTE_TRONQUE); });

  // Mini-carrousels "En cours / En attente / Terminés" de la diapo tableau-
  // liste (cf. ecran-salle.css, .es-carrousel) : montre 3 matchs a la fois
  // (deja le cas par defaut cote CSS, data-page="0"), fait defiler par page
  // de 3 des qu'il y en a plus d'une — demande explicite de l'organisateur
  // (un tour peut compter bien plus de matchs que la fenetre n'en montre
  // d'un coup). Tourne independamment de la rotation des diapos elle-meme
  // (cf. afficher ci-dessous) : sans effet visible tant que la diapo qui
  // les contient n'est pas active, mais deja sur une page coherente des
  // qu'elle le redevient. 4.5s jugees trop rapides pour lire (retour
  // explicite), remonte a 9s.
  var DUREE_PAGE_CARROUSEL = 9000;
  function demarrerCarrousel(fenetre) {
    var lignes = Array.prototype.slice.call(fenetre.querySelectorAll('.es-carrousel-ligne'));
    if (!lignes.length) return;
    var nbPages = Math.max.apply(null, lignes.map(function (l) { return Number(l.dataset.page); })) + 1;
    if (nbPages <= 1) return; // tient deja en une seule page, rien a faire
    var pageActive = 0;
    var defilement = setInterval(function () {
      if (!fenetre.isConnected) { clearInterval(defilement); return; } // diapo remplacee entre-temps
      pageActive = (pageActive + 1) % nbPages;
      lignes.forEach(function (l) { l.style.display = Number(l.dataset.page) === pageActive ? 'flex' : 'none'; });
    }, DUREE_PAGE_CARROUSEL);
  }
  document.querySelectorAll('.es-carrousel-fenetre').forEach(demarrerCarrousel);

  // Titre/pilule de la diapo active, recopies dans l'entete persistant (cf.
  // ecran-salle.css, .es-carte-tete masquee : sa hauteur revient au contenu
  // de la diapo plutot que d'etre repetee a chaque diapo) — lus directement
  // depuis le DOM deja rendu par le serveur (.es-carte-tete de la diapo
  // ciblee), jamais recalcules cote client.
  var enteteTitre = document.getElementById('es-entete-titre');
  var entetePilule = document.getElementById('es-entete-pilule');
  function synchroniserEntete(diapo) {
    if (!enteteTitre || !entetePilule) return;
    var carteTete = diapo.querySelector('.es-carte-tete');
    var titre = carteTete ? carteTete.querySelector('.es-titre') : null;
    var pilule = carteTete ? carteTete.querySelector('.es-pilule') : null;
    enteteTitre.className = 'es-entete-titre'; // efface un eventuel es-defile pose lors d'un tour precedent
    enteteTitre.textContent = titre ? titre.textContent : '';
    activerDefilementTronque('#es-entete-titre');
    if (pilule) {
      entetePilule.textContent = pilule.textContent;
      entetePilule.className = pilule.className; // reprend accent/alerte tel quel
      entetePilule.hidden = false;
    } else {
      entetePilule.hidden = true;
    }
  }

  var minuteur = null;
  var indexActif = 0;

  diapos.forEach(function (_, i) {
    var p = document.createElement('span');
    p.className = 'es-pastille' + (i === 0 ? ' actif' : '');
    pastillesConteneur.appendChild(p);
  });
  var pastilles = Array.prototype.slice.call(pastillesConteneur.children);

  function afficher(index) {
    var duree = Number(diapos[index].dataset.duree) || DUREE_PAR_DEFAUT;
    synchroniserEntete(diapos[index]);
    diapos.forEach(function (d, i) { d.classList.toggle('actif', i === index); });
    pastilles.forEach(function (p, i) { p.classList.toggle('actif', i === index); });
    remplissage.classList.remove('court');
    void remplissage.offsetWidth; // force le reflow pour rejouer l'animation
    remplissage.style.setProperty('--es-duree-diapo', duree + 'ms');
    remplissage.classList.add('court');
    indexActif = index;
    sessionStorage.setItem(CLE_INDEX, String(index));
    clearTimeout(minuteur);
    if (diapos.length > 1) {
      minuteur = setTimeout(function () { afficher((indexActif + 1) % diapos.length); }, duree);
    }
  }

  var indexDepart = Number(sessionStorage.getItem(CLE_INDEX)) || 0;
  if (!(indexDepart >= 0 && indexDepart < diapos.length)) indexDepart = 0;
  afficher(indexDepart);

  surDiapoRemplacee = function (diapo) {
    diapo.querySelectorAll('.es-carrousel-fenetre').forEach(demarrerCarrousel);
    activerDefilementTronque(SELECTEUR_TEXTE_TRONQUE);
    if (diapo === diapos[indexActif]) synchroniserEntete(diapo);
  };
})();
