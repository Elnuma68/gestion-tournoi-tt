// ============================================================================
// Script ponctuel (pas integre a l'appli) - Genere un PDF listant le
// placement des qualifies pour 2 a 32 poules :
//   - 2 a 20 poules : reference officielle, reprise telle quelle depuis
//     src/services/placementQualifiesReference.js (deja transcrite et
//     verifiee avec l'organisateur).
//   - 21 a 32 poules : PROPOSITION construite par extrapolation, faute de
//     document officiel au-dela de 20 poules. Methode utilisee (differente
//     de la convention "seed scramble" du document officiel, qui n'a pas pu
//     etre retro-decouverte de facon fiable a partir de seulement 3 paliers
//     de donnees) :
//       - taille de tableau = 64 pour les 32 cas (confirme : 2*32=64 places
//         pile, et 2*21=42 < 64 donc aucun avant-tour necessaire, cf. regle
//         deja en vigueur pour 2-20 : taille = plus petite puissance de 2
//         telle que (2*N - taille) <= taille/4).
//       - poule K (1..N) -> seed K pour le rang 1 (le 1er de la poule 1 et
//         le 1er de la poule 2 ne peuvent donc se rencontrer qu'en finale,
//         1-4 qu'en demi-finales, etc. - meme principe de separation que le
//         reste de l'appli, cf. ordreSeedsDansTableau).
//       - poule K -> seed (65-K) pour le rang 2 (a l'oppose exact de son
//         propre rang 1 : les deux qualifies d'une meme poule ne peuvent se
//         rencontrer qu'en toute derniere finale, separation maximale).
//       - seeds inutilises (entre N+1 et 64-N) : exempts, regroupes au
//         centre du tableau plutot que disperses.
// A VALIDER PAR L'ORGANISATEUR avant tout usage reel - cf. message associe.
// ============================================================================

const fs = require('fs');
const path = require('path');
const PDFDocument = require('pdfkit');
const { obtenirReferencePlacement, NOMBRE_POULES_MAX_REFERENCE } = require('../src/services/placementQualifiesReference');
const { ordreSeedsDansTableau } = require('../src/services/tirageService');

function proposition2132(n) {
  const mainSize = 64;
  const slots = {};
  for (let k = 1; k <= n; k += 1) {
    slots[k] = { rang: 1, poule: k };
    slots[mainSize + 1 - k] = { rang: 2, poule: k };
  }
  for (let s = 1; s <= mainSize; s += 1) if (!slots[s]) slots[s] = null;
  return { mainSize, slots, avantTours: [] };
}

function referencePour(n) {
  if (n <= NOMBRE_POULES_MAX_REFERENCE) return { ref: obtenirReferencePlacement(n), officielle: true };
  return { ref: proposition2132(n), officielle: false };
}

function libelleContenu(c) {
  if (!c) return 'Exempt';
  return (c.rang === 1 ? '1er' : '2ème') + ' poule ' + c.poule;
}

function dessinerPage(doc, n) {
  const { ref, officielle } = referencePour(n);
  const cibleAvantTour = new Set(ref.avantTours.map((at) => at.cible));

  doc.fontSize(16).font('Helvetica-Bold').text(n + ' poules', { align: 'center' });
  doc.fontSize(10).font('Helvetica').fillColor(officielle ? '#444' : '#a33');
  doc.text(
    officielle
      ? 'Référence officielle (document club)'
      : 'PROPOSITION — extrapolation à valider, ne suit pas forcément la convention exacte du document officiel',
    { align: 'center' }
  );
  doc.fillColor('black');
  doc.moveDown(0.5);

  if (ref.avantTours.length) {
    doc.fontSize(10).font('Helvetica-Bold').text('Avant-tours (' + ref.avantTours.length + ') :');
    doc.font('Helvetica').fontSize(9);
    ref.avantTours.forEach((at) => {
      doc.text('  ' + libelleContenu(at.a) + '  VS  ' + libelleContenu(at.b) + '   →   vainqueur en seed ' + at.cible);
    });
    doc.moveDown(0.3);
  }

  // Tableau seed -> contenu, 2 colonnes de seeds pour tenir sur la page.
  const startY = doc.y;
  const colWidth = 260;
  const rowH = 12.2;
  const half = Math.ceil(ref.mainSize / 2);
  doc.fontSize(8).font('Helvetica');
  for (let i = 0; i < half; i += 1) {
    const s1 = i + 1;
    const s2 = half + i + 1;
    const y = startY + i * rowH;
    if (y > 760) break; // securite, ne devrait pas arriver a cette taille de police
    let texte1 = 'seed ' + s1 + ' : ';
    texte1 += cibleAvantTour.has(s1) ? 'vainqueur avant-tour →' : libelleContenu(ref.slots[s1]);
    doc.text(texte1, 40, y, { width: colWidth });
    if (s2 <= ref.mainSize) {
      let texte2 = 'seed ' + s2 + ' : ';
      texte2 += cibleAvantTour.has(s2) ? 'vainqueur avant-tour →' : libelleContenu(ref.slots[s2]);
      doc.text(texte2, 40 + colWidth + 20, y, { width: colWidth });
    }
  }
  doc.y = startY + half * rowH + 8;

  // Liste des matchs du 1er tour (paires seed a seed, ordre standard).
  const ordre = ordreSeedsDansTableau(ref.mainSize);
  const lignesMatch = [];
  for (let i = 0; i < ordre.length; i += 2) {
    const sa = ordre[i];
    const sb = ordre[i + 1];
    const ca = ref.slots[sa];
    const cb = ref.slots[sb];
    if (!ca && !cb && !cibleAvantTour.has(sa) && !cibleAvantTour.has(sb)) continue; // 2 exempts : rien a jouer
    lignesMatch.push('seed' + sa + ' (' + (cibleAvantTour.has(sa) ? 'AT' : libelleContenu(ca)) + ')  vs  seed' + sb + ' (' + (cibleAvantTour.has(sb) ? 'AT' : libelleContenu(cb)) + ')');
  }
  doc.fontSize(9).font('Helvetica-Bold').text('Matchs du 1er tour :');
  doc.font('Helvetica').fontSize(8);
  lignesMatch.forEach((l) => doc.text('  ' + l));
}

function main() {
  const doc = new PDFDocument({ size: 'A4', margin: 36 });
  const cheminSortie = path.join(__dirname, '..', 'template', 'placement_qualifies_2_a_32_poules_PROPOSITION.pdf');
  doc.pipe(fs.createWriteStream(cheminSortie));

  doc.fontSize(18).font('Helvetica-Bold').text('Placement des qualifiés (par poule) — 2 à 32 poules', { align: 'center' });
  doc.fontSize(10).font('Helvetica').moveDown(0.5);
  doc.text(
    "Ce document reprend a l'identique le placement officiel du club pour 2 a 20 poules, et propose une extrapolation pour 21 a 32 poules (avec 16 tables x 2 poules de 3 par table, jusqu'a 96 joueurs / 32 poules). " +
      "Les pages 21 a 32 sont marquees PROPOSITION et doivent etre validees, corrigees ou rejetees par l'organisateur avant tout usage reel — voir la methode detaillee en tete du script scripts/genererPropositionPlacement2132.js.",
    { align: 'left' }
  );

  for (let n = 2; n <= 32; n += 1) {
    doc.addPage();
    dessinerPage(doc, n);
  }

  doc.end();
  console.log('Genere :', cheminSortie);
}

main();
