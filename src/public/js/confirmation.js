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
// gestionnaire de clic que htmx attache directement sur le bouton).
var dernierBoutonAvecConfirmation = null;
document.body.addEventListener(
  'click',
  function (evenement) {
    var bouton = evenement.target.closest('[data-confirmer]');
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

  document.body.addEventListener('htmx:confirm', function (evenement) {
    var question = (dernierBoutonAvecConfirmation && dernierBoutonAvecConfirmation.dataset.confirmer) || evenement.detail.question;
    if (!question) return;
    evenement.preventDefault();
    demanderConfirmation(question, function () { evenement.detail.issueRequest(true); });
  });

  document.body.addEventListener('submit', function (evenement) {
    var form = evenement.target;
    var message = form.dataset && form.dataset.confirmer;
    if (!message) return;
    evenement.preventDefault();
    demanderConfirmation(message, function () { form.submit(); });
  });
})();
