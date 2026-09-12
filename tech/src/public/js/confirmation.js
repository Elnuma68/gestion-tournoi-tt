// Remplace les popups navigateur confirm() par un pop-up "maison"
// (partials/dialog_confirmation.ejs, inclus une seule fois dans entete.ejs,
// donc disponible sur toute page) — visible au centre, coherent avec le
// theme clair/sombre de l'appli, contrairement a la boite native du
// navigateur.
//
// Deux mecanismes geres :
// - hx-confirm="message" sur un element htmx (form ou bouton) : intercepte
//   l'evenement propre a htmx "htmx:confirm", declenche pour CHAQUE requete
//   htmx (avec question=undefined si hx-confirm est absent — on ne montre le
//   pop-up que si une question existe reellement, sinon on laisse htmx
//   poursuivre normalement). Contrairement a un ecouteur "submit" classique,
//   cet evenement est declenche PAR htmx lui-meme dans son propre pipeline de
//   requete : aucune course possible avec le gestionnaire de soumission que
//   htmx attache directement sur l'element (cf. classementPoule.js pour un
//   exemple de ce genre de course, rencontree et corrigee ailleurs).
// - data-confirmer="message" sur un <form> CLASSIQUE (sans aucun attribut
//   htmx, ex. la restauration de sauvegarde qui arrete le process derriere
//   la reponse, incompatible avec un echange en page) : intercepte
//   l'evenement natif "submit" et resoumet le formulaire via .submit() (PAS
//   .requestSubmit(), qui redeclencherait un evenement "submit" et boucler
//   indefiniment — .submit() est justement le mecanisme standard pour
//   soumettre reellement un formulaire sans repasser par ses ecouteurs).
//
// Cas particulier : un <button hx-post="..." form="autreFormulaire"> HORS du
// <form> auquel il est rattache (attribut form=) casse la collecte des
// valeurs par htmx (qui ne regarde QUE le formulaire ancetre le plus proche,
// pas l'attribut form= — cf. routes/joueurs.js, bug corrige sur "Désinscrire
// la sélection") : la solution est de laisser le <form> lui-meme porter
// hx-post (et le bouton juste un formaction= natif, htmx respecte deja les
// surcharges formaction/formmethod par bouton). Mais htmx resout alors
// hx-confirm depuis le FORMULAIRE, jamais depuis le bouton cliqué — pour
// donner a CE bouton precis son propre message (different du bouton voisin
// partageant le meme formulaire), on pose data-confirmer sur le BOUTON et on
// le retrouve ici via un ecouteur de CAPTURE (doit s'executer avant le
// gestionnaire de clic que htmx attache directement sur le bouton). Le meme
// probleme se pose pour data-protege (ex. "Supprimer les joueurs
// sélectionnés" partage form-inscription-masse avec des boutons non
// proteges) : pose sur le BOUTON lui aussi, resolu via ce meme ecouteur de
// capture puis bouton.form (proprete native qui suit l'attribut form=, sans
// egard a la position DOM reelle du bouton).
//
// Protection par mot de passe (cf. services/protectionService.js) : un
// formulaire marque data-protege declenche, EN PLUS de la confirmation
// habituelle (jamais a la place), une demande de mot de passe si la
// protection est active (window.protectionActive, injecte par entete.ejs) —
// verifiee via une requete AJAX (POST /parametrage/protection/verifier,
// retour immediat en cas d'erreur) puis injectee dans un champ cache
// (motDePasseProtection) avant de laisser la requete reelle partir : le vrai
// garde-fou reste le controle serveur (protectionService.exigerMotDePasse)
// sur chaque route protegee, ceci n'est qu'un confort d'interface. Geree ICI
// (pas dans un fichier separe) pour rester dans la MEME chaine
// confirmation -> action, sans faire courir deux ecouteurs independants sur
// les memes evenements htmx:confirm/submit.
var dernierBoutonAvecConfirmation = null;
document.body.addEventListener(
  'click',
  function (evenement) {
    var bouton = evenement.target.closest('[data-confirmer], [data-protege]');
    dernierBoutonAvecConfirmation = bouton && bouton.tagName !== 'FORM' ? bouton : null;
  },
  true
);

(function () {
  function elements() {
    var dialogue = document.getElementById('dialog-confirmation');
    if (!dialogue) return null;
    return {
      dialogue: dialogue,
      message: document.getElementById('dialog-confirmation-message'),
      confirmer: document.getElementById('dialog-confirmation-confirmer'),
    };
  }

  // "close" est declenche par TOUTE fermeture du <dialog> (bouton Annuler,
  // Echap, clic sur le fond via public/js/poulesDialogs.js, ou notre propre
  // bouton Confirmer) : point de nettoyage unique, quel que soit le chemin
  // de fermeture emprunte.
  function demanderConfirmation(texte, surConfirmation) {
    var els = elements();
    if (!els) { surConfirmation(); return; }
    var confirme = false;

    function surClicConfirmer() { confirme = true; els.dialogue.close(); }
    function surFermeture() {
      els.confirmer.removeEventListener('click', surClicConfirmer);
      els.dialogue.removeEventListener('close', surFermeture);
      if (confirme) surConfirmation();
    }

    els.message.textContent = texte;
    els.confirmer.addEventListener('click', surClicConfirmer);
    els.dialogue.addEventListener('close', surFermeture);
    els.dialogue.showModal();
  }

  function elementsProtection() {
    var dialogue = document.getElementById('dialog-protection');
    if (!dialogue) return null;
    return {
      dialogue: dialogue,
      champ: document.getElementById('dialog-protection-champ'),
      erreur: document.getElementById('dialog-protection-erreur'),
      confirmer: document.getElementById('dialog-protection-confirmer'),
    };
  }

  // Demande le mot de passe de protection, le verifie par requete AJAX
  // (retour immediat en cas d'erreur, l'utilisateur peut resaisir sans
  // refermer le pop-up), puis appelle suite(motDePasse) une fois verifie.
  // N'appelle jamais suite() si l'utilisateur annule.
  function demanderMotDePasse(suite) {
    var els = elementsProtection();
    if (!els) { suite(''); return; } // pop-up absent (ne devrait pas arriver) : ne bloque pas silencieusement l'action

    els.champ.value = '';
    els.erreur.hidden = true;

    function verifier() {
      var motDePasse = els.champ.value;
      fetch('/parametrage/protection/verifier', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: 'motDePasse=' + encodeURIComponent(motDePasse),
      })
        .then(function (r) { return r.json(); })
        .then(function (reponse) {
          if (reponse && reponse.ok) {
            els.confirmer.removeEventListener('click', verifier);
            els.dialogue.close();
            suite(motDePasse);
          } else {
            els.erreur.hidden = false;
            els.champ.focus();
          }
        })
        .catch(function () { els.erreur.hidden = false; });
    }

    els.confirmer.addEventListener('click', verifier);
    els.champ.addEventListener('keydown', function surEntree(evenement) {
      if (evenement.key === 'Enter') { evenement.preventDefault(); verifier(); }
    });
    els.dialogue.showModal();
    els.champ.focus();
  }

  // Cree (si besoin) puis remplit le champ cache attendu cote serveur par
  // protectionService.exigerMotDePasse (cf. routes protegees).
  function injecterMotDePasse(form, motDePasse) {
    var champ = form.querySelector('input[name="motDePasseProtection"]');
    if (!champ) {
      champ = document.createElement('input');
      champ.type = 'hidden';
      champ.name = 'motDePasseProtection';
      form.appendChild(champ);
    }
    champ.value = motDePasse;
  }

  // Retourne le <form> protege concerne (jamais un simple booleen : appele
  // par injecterMotDePasse ensuite) — soit trouve depuis cible elle-meme
  // (cas normal, data-protege sur le form ou un ancetre), soit, si le
  // dernier bouton cliqué porte data-protege lui-meme (cas particulier
  // ci-dessus), via bouton.form.
  function estProtege(cible, boutonClique) {
    if (!window.protectionActive) return null;
    var depuisCible = cible && cible.closest && cible.closest('[data-protege]');
    if (depuisCible) return depuisCible;
    if (boutonClique && boutonClique.hasAttribute('data-protege')) return boutonClique.form || null;
    return null;
  }

  document.body.addEventListener('htmx:confirm', function (evenement) {
    var question = (dernierBoutonAvecConfirmation && dernierBoutonAvecConfirmation.dataset.confirmer) || evenement.detail.question;
    var formProtege = estProtege(evenement.target, dernierBoutonAvecConfirmation);
    if (!question && !formProtege) return;
    evenement.preventDefault();

    function proceder() {
      if (formProtege) {
        demanderMotDePasse(function (motDePasse) {
          injecterMotDePasse(formProtege, motDePasse);
          evenement.detail.issueRequest(true);
        });
      } else {
        evenement.detail.issueRequest(true);
      }
    }

    if (question) demanderConfirmation(question, proceder);
    else proceder();
  });

  document.body.addEventListener('submit', function (evenement) {
    var form = evenement.target;
    // Un formulaire htmx (hx-post/hx-get) est deja gere par le handler
    // htmx:confirm ci-dessus — l'evenement natif "submit" lui parvient AUSSI
    // (preventDefault n'arrete pas la propagation), mais data-protege ne doit
    // etre traite qu'une seule fois, jamais ici pour un formulaire htmx.
    var estHtmx = form.hasAttribute && (form.hasAttribute('hx-post') || form.hasAttribute('hx-get'));
    var message = form.dataset && form.dataset.confirmer;
    var formProtege = !estHtmx && estProtege(form, dernierBoutonAvecConfirmation);
    if (!message && !formProtege) return;
    evenement.preventDefault();

    function proceder() {
      if (formProtege) {
        demanderMotDePasse(function (motDePasse) {
          injecterMotDePasse(formProtege, motDePasse);
          form.submit();
        });
      } else {
        form.submit();
      }
    }

    if (message) demanderConfirmation(message, proceder);
    else proceder();
  });
})();
