// ============================================================================
// Service - Tirage au sort des poules
//
// Regles appliquees (cf. specification du club) :
//   D) Les joueurs presents sont regroupes par classement (plus petit
//      classement = plus fort), chaque groupe tire au sort separement
//      (egalites departagees aleatoirement) puis concatenes du plus fort au
//      plus faible : ce classement global (rang 1..N) est ensuite reparti
//      en poules selon la technique du SERPENT (boustrophedon) — la ligne 0
//      (rangs 1..nombrePoules) remplit la position 1 de chaque poule dans
//      l'ordre, la ligne 1 (rangs suivants) remplit la position 2 en ordre
//      INVERSE, la ligne 2 repart dans l'ordre normal, etc. C'est ce
//      va-et-vient qui garantit un niveau equilibre entre poules (contrairement
//      a un simple remplissage modulo, toujours dans le meme sens).
//   A) Pas deux joueurs de la meme famille dans la meme poule.
//   B) Pas deux joueurs du meme club dans la meme poule (dans la mesure du
//      possible). Quand c'est vraiment impossible a eviter, les deux
//      joueurs du meme club sont places en positions 1/2 de la poule pour
//      s'affronter en tout premier (cf. placerConflitsClubEnPremier).
//   C) Pas deux femmes dans la meme poule.
//   D2) Pas deux joueurs du MEME classement dans la meme poule, dans la
//      mesure du possible (best-effort, jamais au prix de A/B/C) — le
//      serpent equilibre bien le niveau global, mais un classement tres
//      represente (ex. 13 joueurs a 90 sur 34) peut par hasard se retrouver
//      double dans une poule pendant qu'une autre poule cumule un doublon du
//      classement le plus fort restant.
//   E) Les joueurs de meme club/famille, ET les femmes entre elles, sont
//      repartis dans des poules dont les NUMEROS sont aussi eloignes que
//      possible dans l'arborescence du tableau final, pour se rencontrer le
//      plus tard possible s'ils/elles terminent tous 1er de leur poule
//      (finale pour 2 joueurs, demi-finale pour 4, etc.) — reutilise le meme
//      algorithme de repartition en groupes de puissance de 2 que le tableau
//      final. Priorite explicite entre groupes a isoler (demande du club) :
//      FEMMES d'abord, puis CLUB, puis FAMILLE — un joueur deja isole par un
//      groupe de priorite superieure n'est plus jamais deplace par un groupe
//      traite ensuite (cf. reparerIsolementGroupesLies). PRIORITE ABSOLUE,
//      superieure meme a cet isolement : la position 1 de la poule K
//      (meilleur classement de cette poule) reste TOUJOURS le Ke meilleur
//      joueur du tirage, issu du serpent (regle D) — la regle E ne peut
//      echanger entre poules que les occupants des positions 2/3/4, jamais
//      cette "ancre" (cf. ancreDeLaPoule).
//
// Les violations qui n'ont pas pu etre reparees (cas d'exception, ex. plus de
// joueuses que de poules) sont retournees pour etre affichees a
// l'organisateur, qui peut ensuite ajuster manuellement (redistributionService).
//
// composerPoules essaie plusieurs tirages en interne (ESSAIS_TIRAGE) et
// retient le meilleur au sens des priorites ci-dessus (cf. scoreTirage) :
// le tirage propose en premier est deja le meilleur atteignable, pas un
// essai aleatoire unique.
//
// EXCEPTION 2nd TOUR (cf. composerPoulesUneFois, seedingService) : quand un
// ordre de tete de serie du tour precedent est impose, ce n'est PLUS un
// tirage au sort — demande explicite de l'organisateur. Seule la regle D
// (serpent, avec la notion de poules de 3/4) s'applique, a partir de ce
// classement plutot que du classement federal ; les regles A/B/C/D2/E
// (club, famille, sexe, doublon de classement, isolement dans
// l'arborescence) ne sont PLUS appliquees du tout pour ce tour — un
// eventuel regroupement club/famille/sexe qui en resulte n'est jamais
// corrige, seulement signale (comme les autres avertissements). Le 1er tour
// reste, lui, un tirage au sort classique avec toutes ces regles.
// ============================================================================

const { obtenirNombrePoulesMax, obtenirReferencePlacement } = require('./placementQualifiesReference');
const categorieService = require('./categorieService');
const { nomComplet } = require('./texteService');

// Classement utilise pour TOUTE la composition des poules du 1er tour
// (regroupement/tri rang D, ecarts, doublons, isolement club/famille...) :
// le classement AJUSTE d'une femme (+15, 95-D vaut 110 — cf.
// categorieService.calculerClassementAjuste), jamais le classement reel tel
// quel. Le classement reel, lui, reste strictement reserve a l'affichage
// (feuilles de poules/matchs, classements PDF — jamais touche ici).
function classementTirage(joueur) {
  return categorieService.calculerClassementAjuste(joueur.sexe, joueur.classement);
}

// Melange une portion de tableau (Fisher-Yates) - utilise uniquement pour
// departager aleatoirement les joueurs de meme classement.
function melanger(tableau) {
  const copie = [...tableau];
  for (let i = copie.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [copie[i], copie[j]] = [copie[j], copie[i]];
  }
  return copie;
}

// Trie les joueurs du plus fort au plus faible (convention du club : plus le
// classement est petit, plus le joueur est fort) ; les joueurs de meme
// classement sont melanges aleatoirement entre eux.
function trierAvecAleaSurEgalite(joueurs) {
  const groupes = new Map();
  joueurs.forEach((j) => {
    const cle = classementTirage(j);
    const liste = groupes.get(cle) || [];
    liste.push(j);
    groupes.set(cle, liste);
  });

  const classementsDuPlusFortAuPlusFaible = [...groupes.keys()].sort((a, b) => a - b);
  return classementsDuPlusFortAuPlusFaible.flatMap((classement) => melanger(groupes.get(classement)));
}

// Regle D : remplissage en serpent (boustrophedon). Le rang k (0-indexe) est
// place a la "ligne" floor(k / nombrePoules) ; les lignes paires se
// remplissent poule 1 -> poule N, les lignes impaires en sens inverse
// (poule N -> poule 1). Exemple pour 20 joueurs / 5 poules :
//   Poule 1 : rangs 1, 10, 11, 20 — Poule 2 : rangs 2, 9, 12, 19 — etc.
//
// La derniere "ligne" (partielle, quand nombreJoueurs n'est pas un multiple
// exact de nombrePoules) est traitee a part : elle est TOUJOURS affectee aux
// PREMIERES poules (numero le plus petit d'abord), quel que soit le sens
// (aller/retour) ou le serpent en serait arrive — c'est ce qui donne les
// poules de 4 en tete de liste et les poules de 3 en fin (convention du
// club), au lieu de dependre de la parite du nombre de lignes completes.
function remplirEnSerpent(joueursTries, nombrePoules) {
  const total = joueursTries.length;
  const lignesCompletes = Math.floor(total / nombrePoules);
  const reste = total % nombrePoules;
  const poules = Array.from({ length: nombrePoules }, () => []);

  for (let index = 0; index < lignesCompletes * nombrePoules; index += 1) {
    const ligne = Math.floor(index / nombrePoules);
    const positionDansLigne = index % nombrePoules;
    const numeroPoule = ligne % 2 === 0 ? positionDansLigne : nombrePoules - 1 - positionDansLigne;
    poules[numeroPoule].push(joueursTries[index]);
  }

  for (let i = 0; i < reste; i += 1) {
    poules[i].push(joueursTries[lignesCompletes * nombrePoules + i]);
  }

  return poules;
}

// Numero de poule (1-indexe) attribue par le serpent a chaque rang.
function poulesParRang(total, nombrePoules) {
  const resultat = [];
  remplirEnSerpent([...Array(total).keys()], nombrePoules).forEach((rangs, index) => {
    rangs.forEach((rang) => { resultat[rang] = index + 1; });
  });
  return resultat;
}

// Inverse de remplirEnSerpent : retrouve l'ordre 1..N a partir des poules.
function lireSerpent(poules) {
  const total = poules.reduce((somme, poule) => somme + poule.length, 0);
  const ordre = [];
  remplirEnSerpent([...Array(total).keys()], poules.length).forEach((rangs, index) => {
    rangs.forEach((rang, position) => { ordre[rang] = poules[index][position]; });
  });
  return ordre.filter((element) => element !== undefined);
}

// Determine si l'ajout/presence de `joueur` dans `poule` (en excluant
// eventuellement `idExclu`, utile pour tester un echange) cree un conflit.
function listerConflitsDuJoueurDansPoule(poule, joueur, idExclu) {
  const autres = poule.filter((j) => j.id !== joueur.id && j.id !== idExclu);
  const conflits = [];

  if (joueur.sexe === 'F' && autres.some((j) => j.sexe === 'F')) {
    conflits.push('sexe');
  }
  if (joueur.club_id && autres.some((j) => j.club_id === joueur.club_id)) {
    conflits.push('club');
  }
  if (joueur.groupe_familial && autres.some((j) => j.groupe_familial === joueur.groupe_familial)) {
    conflits.push('famille');
  }
  return conflits;
}

function listerToutesLesViolations(poules) {
  const violations = [];
  poules.forEach((poule, indexPoule) => {
    poule.forEach((joueur) => {
      const conflits = listerConflitsDuJoueurDansPoule(poule, joueur, null);
      conflits.forEach((type) => {
        violations.push({ indexPoule, joueur, type });
      });
    });
  });
  return violations;
}

// Tente de resoudre une violation en echangeant le joueur concerne avec un
// joueur d'une autre poule, sans creer de nouvelle violation. Parmi tous les
// echanges valides possibles, retient celui dont le classement est le plus
// PROCHE de celui du joueur deplace (ecart minimal) — sans cette preference,
// le premier echange valide trouve pouvait etre avec n'importe quel
// classement, ce qui cassait au fil des reparations l'equilibre du tirage en
// serpent (regle D) et pouvait regrouper plusieurs joueurs de meme classement
// dans une seule poule pendant qu'une autre n'en avait aucun. Retourne true
// si un echange a ete applique.
//
// Priorite absolue (cf. entete de reparerIsolementGroupesLies plus bas,
// meme regle) : l'ancre d'une poule (son meilleur classement, qui merite sa
// position 1) n'est JAMAIS celle qu'on echange, ni comme source ni comme
// cible. Une violation entre l'ancre d'une poule et un autre de ses membres
// est toujours listee DEUX FOIS par listerToutesLesViolations (une fois par
// joueur impliqué) : refuser ici l'echange cote ancre laisse
// systematiquement reparerViolations reussir via l'autre entree (l'autre
// membre du conflit, forcement un non-ancre — une poule n'a qu'une seule
// ancre). Sans ca, un ordre de tentative defavorable pouvait echanger
// l'ancre a la place (constate concretement : un joueur classe 80 devenu
// ancre d'une poule pendant que deux joueurs mieux classes, 75, se
// retrouvaient tous deux relegues dans une autre poule).
function tenterEchangePourResoudre(poules, indexPouleSource, joueur) {
  const pouleSource = poules[indexPouleSource];
  if (ancreDeLaPoule(pouleSource).id === joueur.id) return false;
  let meilleur = null; // { indexCible, candidat, ecart }

  for (let indexCible = 0; indexCible < poules.length; indexCible += 1) {
    if (indexCible === indexPouleSource) continue;

    const pouleCible = poules[indexCible];
    const ancreCible = ancreDeLaPoule(pouleCible);
    for (const candidat of pouleCible) {
      if (candidat.id === ancreCible.id) continue;
      const conflitsCandidatDansSource = listerConflitsDuJoueurDansPoule(pouleSource, candidat, joueur.id);
      const conflitsJoueurDansCible = listerConflitsDuJoueurDansPoule(pouleCible, joueur, candidat.id);

      if (conflitsCandidatDansSource.length === 0 && conflitsJoueurDansCible.length === 0) {
        const ecart = Math.abs(classementTirage(candidat) - classementTirage(joueur));
        if (!meilleur || ecart < meilleur.ecart) {
          meilleur = { indexCible, candidat, ecart };
        }
      }
    }
  }

  if (!meilleur) return false;

  const pouleCible = poules[meilleur.indexCible];
  const posSource = pouleSource.findIndex((j) => j.id === joueur.id);
  const posCible = pouleCible.findIndex((j) => j.id === meilleur.candidat.id);
  pouleSource[posSource] = meilleur.candidat;
  pouleCible[posCible] = joueur;
  return true;
}

// Passe de reparation (regles A/B/C) : tente de resoudre chaque violation
// detectee par un echange. S'arrete quand plus aucune violation n'est
// reparable (cas d'exception, ex. plus de joueuses que de poules).
//
// Une meme paire en conflit (ex. deux joueurs du meme club) apparait TOUJOURS
// deux fois dans `violations` (une fois pour chacun des deux) : echanger
// n'importe lequel des deux resout le conflit, mais echanger le plus FAIBLE
// des deux preserve le plus fort a sa place (souvent la position 1, cf.
// trierPoulesParClassement) — sans ce tri, la violation trouvee en premier
// (ordre des poules puis des positions) etait arbitrairement echangee, ce
// qui pouvait deplacer un tete de serie hors de la position 1 pendant qu'un
// joueur plus faible restait, alors qu'un autre choix aurait tout aussi bien
// resolu le conflit sans ce cout.
function reparerViolations(poules) {
  let violations = listerToutesLesViolations(poules);
  let progressePendantPasse = true;

  while (violations.length > 0 && progressePendantPasse) {
    progressePendantPasse = false;
    const violationsParFaiblesseDecroissante = [...violations].sort((a, b) => classementTirage(b.joueur) - classementTirage(a.joueur));
    for (const violation of violationsParFaiblesseDecroissante) {
      const reussi = tenterEchangePourResoudre(poules, violation.indexPoule, violation.joueur);
      if (reussi) {
        progressePendantPasse = true;
        break;
      }
    }
    violations = listerToutesLesViolations(poules);
  }

  return violations;
}

// Regle D2 (equilibrage fin, best-effort) : evite, dans la mesure du
// possible, deux joueurs du MEME classement dans la meme poule. Le tirage en
// serpent (regle D) equilibre bien le niveau GLOBAL de chaque poule, mais
// quand un classement compte beaucoup de joueurs (ex. 13 joueurs a 90 sur
// 34), le hasard du depart-egalite (trierAvecAleaSurEgalite) peut regrouper
// 2 joueurs de ce classement dans une poule pendant qu'une autre cumule 2
// joueurs du classement le plus fort restant — signale par l'organisateur
// comme "pas tres juste" (concrètement : une poule avec 70/85/90/90 pendant
// qu'une autre a 85/95/95). Best-effort comme les regles A/B/C : un
// classement qui compte plus de joueurs que de poules laisse forcement un
// doublon quelque part (aucune exception n'est levee pour ca pour autant,
// contrairement a A/B/C — c'est un raffinement, pas une contrainte dure).
function listerDoublonsClassementDansPoule(poule) {
  const parClassement = new Map();
  poule.forEach((j) => {
    const cle = classementTirage(j);
    const liste = parClassement.get(cle) || [];
    liste.push(j);
    parClassement.set(cle, liste);
  });
  const doublons = [];
  parClassement.forEach((liste) => {
    if (liste.length >= 2) doublons.push(...liste);
  });
  return doublons;
}

// Cherche, parmi toutes les autres poules, le meilleur echange qui retire
// `joueur` de sa poule sans jamais casser les regles A/B/C NI creer un
// nouveau doublon de classement (dans la poule de depart comme d'arrivee) —
// un echange qui ne ferait que deplacer le probleme ailleurs est rejete.
// Meme preference "classement le plus proche" que tenterEchangePourResoudre :
// minimise la perturbation du reste de l'equilibre du tirage.
//
// Meme priorite absolue que tenterEchangePourResoudre (cf. son entete) :
// l'ancre d'une poule n'est jamais echangee. Quand un doublon de classement
// implique l'ancre (deux joueurs a egalite de classement, dont l'ancre —
// choisie arbitrairement parmi les ex-aequo par ancreDeLaPoule), cette
// tentative-la echoue simplement : reparerEquilibreClassement retente alors
// avec l'autre joueur du doublon (cf. listerDoublonsClassementDansPoule, qui
// liste les DEUX), qui n'est jamais l'ancre puisqu'une poule n'en a qu'une.
function tenterEchangeEquilibrage(poules, indexPouleSource, joueur) {
  const pouleSource = poules[indexPouleSource];
  if (ancreDeLaPoule(pouleSource).id === joueur.id) return false;
  let meilleur = null; // { indexCible, candidat, ecart }

  for (let indexCible = 0; indexCible < poules.length; indexCible += 1) {
    if (indexCible === indexPouleSource) continue;

    const pouleCible = poules[indexCible];
    const ancreCible = ancreDeLaPoule(pouleCible);
    for (const candidat of pouleCible) {
      if (candidat.id === ancreCible.id) continue;
      if (classementTirage(candidat) === classementTirage(joueur)) continue; // n'apporte rien

      const conflitsCandidatDansSource = listerConflitsDuJoueurDansPoule(pouleSource, candidat, joueur.id);
      const conflitsJoueurDansCible = listerConflitsDuJoueurDansPoule(pouleCible, joueur, candidat.id);
      if (conflitsCandidatDansSource.length > 0 || conflitsJoueurDansCible.length > 0) continue;

      const doublonDansCible = pouleCible.some((j) => j.id !== candidat.id && classementTirage(j) === classementTirage(joueur));
      if (doublonDansCible) continue;
      const doublonDansSource = pouleSource.some((j) => j.id !== joueur.id && classementTirage(j) === classementTirage(candidat));
      if (doublonDansSource) continue;

      const ecart = Math.abs(classementTirage(candidat) - classementTirage(joueur));
      if (!meilleur || ecart < meilleur.ecart) {
        meilleur = { indexCible, candidat, ecart };
      }
    }
  }

  if (!meilleur) return false;

  const pouleCible = poules[meilleur.indexCible];
  const posSource = pouleSource.findIndex((j) => j.id === joueur.id);
  const posCible = pouleCible.findIndex((j) => j.id === meilleur.candidat.id);
  pouleSource[posSource] = meilleur.candidat;
  pouleCible[posCible] = joueur;
  return true;
}

// Chaque echange applique par tenterEchangeEquilibrage reduit strictement
// (jamais n'augmente) le nombre total de joueurs en doublon de classement,
// donc la boucle termine forcement — le compteur de tentatives n'est qu'un
// filet de securite supplementaire, pas le mecanisme d'arret normal.
function reparerEquilibreClassement(poules) {
  let progressePendantPasse = true;
  let tentatives = 0;
  const tentativesMax = poules.length * 20;

  while (progressePendantPasse && tentatives < tentativesMax) {
    progressePendantPasse = false;
    tentatives += 1;
    for (let indexPoule = 0; indexPoule < poules.length && !progressePendantPasse; indexPoule += 1) {
      const doublons = listerDoublonsClassementDansPoule(poules[indexPoule]);
      for (const joueur of doublons) {
        if (tenterEchangeEquilibrage(poules, indexPoule, joueur)) {
          progressePendantPasse = true;
          break;
        }
      }
    }
  }
}

function prochainePuissanceDeDeux(n) {
  let puissance = 1;
  while (puissance < n) puissance *= 2;
  return puissance;
}

// Ordre standard de placement des têtes de série dans un tableau à
// élimination directe (les meilleures têtes de série se rencontrent le plus
// tard possible). ordre[slot0based] = numero de seed (1..taille).
function ordreSeedsDansTableau(taille) {
  if (taille === 1) return [1];
  const precedent = ordreSeedsDansTableau(taille / 2);
  const resultat = [];
  precedent.forEach((seed) => {
    resultat.push(seed);
    resultat.push(taille + 1 - seed);
  });
  return resultat;
}

// Regle E : ordre des numeros de poule (1..nombrePoules) du plus "isole" au
// moins isole les uns des autres dans l'arborescence du tableau final.
//
// IMPORTANT : le placement reel des qualifies dans le tableau final ne suit
// PAS l'identite "poule N = seed N" (cf. placementQualifiesReference.js,
// document officiel du club — poule 3 peut tres bien occuper le seed 2,
// poule 7 le seed 3, etc., selon un ordre propre au club). Une premiere
// version de cette fonction supposait cette identite et produisait donc un
// ordre d'isolement theorique DECONNECTE du tableau reel : deux joueurs
// lies (club/famille) pouvaient se retrouver "isoles" selon ce calcul tout
// en occupant des seeds reels voisins, et donc s'affronter des le 2e tour au
// lieu des demi-finales. Corrige en passant par la VRAIE correspondance
// poule -> seed du document officiel (rang 1, i.e. le/la 1er/1ere de poule —
// c'est le cas concret signale : deux joueurs lies premiers de leur poule).
// Les seeds 1, 2, 3, 4... sont par construction repartis dans des branches
// differentes du tableau (seed1/seed2 ne se rencontrent qu'en finale, seeds
// 1-4 qu'en demi-finales, etc.) : parcourir les seeds dans CET ORDRE (pas
// l'ordre de remplissage des slots) et retenir la poule correspondante donne
// directement l'ordre de priorite d'isolement reel.
function ordrePoulesIsolees(nombrePoules) {
  const reference = obtenirReferencePlacement(nombrePoules);
  const tailleReference = reference ? reference.mainSize : prochainePuissanceDeDeux(nombrePoules);

  // pouleDuSeed[seed] = numero de la poule dont le 1er occupe ce seed.
  const pouleDuSeed = new Array(tailleReference + 1).fill(null);
  if (reference) {
    Object.entries(reference.slots).forEach(([seedTexte, contenu]) => {
      if (contenu && contenu.rang === 1 && contenu.poule <= nombrePoules) {
        pouleDuSeed[Number(seedTexte)] = contenu.poule;
      }
    });
  } else {
    // Repli theorique si aucune reference officielle (ne devrait pas arriver
    // en pratique, le tirage est deja plafonne a obtenirNombrePoulesMax()).
    for (let p = 1; p <= nombrePoules; p += 1) pouleDuSeed[p] = p;
  }

  const poulesIsolees = [];
  const dejaVues = new Set();
  for (let seed = 1; seed < pouleDuSeed.length; seed += 1) {
    const poule = pouleDuSeed[seed];
    if (poule != null && !dejaVues.has(poule)) {
      dejaVues.add(poule);
      poulesIsolees.push(poule);
    }
  }
  // Filet de securite : une poule absente des seeds de rang 1 (ne devrait
  // pas arriver, chaque poule a un 1er) est ajoutee en fin de liste plutot
  // que silencieusement omise.
  for (let p = 1; p <= nombrePoules; p += 1) {
    if (!dejaVues.has(p)) poulesIsolees.push(p);
  }
  return poulesIsolees;
}

// Regroupe les joueurs par club, par famille, et l'ensemble des femmes entre
// elles (groupes de taille >= 2) — ce sont les 3 groupes a isoler le plus
// possible dans l'arborescence du tableau final (regle E). Les femmes sont
// deja garanties de ne jamais partager une poule (regle C) ; ce groupe sert
// uniquement a rapprocher leurs poules respectives des slots de bracket les
// plus eloignes, pas a eviter un conflit de poule qui n'existe deja plus.
//
// ORDRE = priorite explicite du club (femmes, puis club, puis famille) :
// reparerIsolementGroupesLies traite les groupes dans CET ordre et protege
// un joueur deja isole par un groupe traite plus tot contre tout echange
// ulterieur — sans cette priorite, le groupe traite EN DERNIER "avait la
// main" sur le placement final (cf. reparerIsolementGroupesLies), et les
// femmes etaient jusqu'ici traitees en dernier : un club ou une famille
// pouvait donc reclamer les poules les plus isolees en premier et laisser
// les femmes sans bon emplacement disponible — constate concretement (deux
// femmes 1eres de poule retrouvees dans la meme moitie de tableau).
// Chaque groupe est tague d'un `type` ('femmes'|'club'|'famille') : reutilise
// aussi bien par reparerIsolementGroupesLies (tirage automatique) que par
// detecterAvertissementsIsolement (avertissement apres redistribution
// manuelle, cf. plus bas) — une seule source de verite pour "quels groupes
// doivent etre isoles", peu importe qui appelle.
function trouverGroupesAIsoler(joueurs) {
  const groupes = [];

  const femmes = joueurs.filter((j) => j.sexe === 'F');
  if (femmes.length >= 2) groupes.push({ type: 'femmes', joueurs: femmes });

  const parClub = new Map();
  const parFamille = new Map();
  joueurs.forEach((j) => {
    if (j.club_id) {
      const liste = parClub.get(j.club_id) || [];
      liste.push(j);
      parClub.set(j.club_id, liste);
    }
    if (j.groupe_familial) {
      const liste = parFamille.get(j.groupe_familial) || [];
      liste.push(j);
      parFamille.set(j.groupe_familial, liste);
    }
  });

  parClub.forEach((liste) => { if (liste.length >= 2) groupes.push({ type: 'club', joueurs: liste }); });
  parFamille.forEach((liste) => { if (liste.length >= 2) groupes.push({ type: 'famille', joueurs: liste }); });

  return groupes;
}

function numeroPouleDuJoueur(poules, joueurId) {
  for (let i = 0; i < poules.length; i += 1) {
    if (poules[i].some((j) => j.id === joueurId)) return i + 1;
  }
  return null;
}

// La position 1 d'une poule (cf. trierPoulesParClassement, appelee en toute
// fin de composerPoules) est TOUJOURS occupee par le meilleur classement de
// cette poule — priorite absolue, non negociable, rappelee explicitement par
// l'organisateur : "la position 1 de la poule 1 est reservee au meilleur
// joueur, la position 1 de la poule 2 au 2e meilleur, etc." Cette passe (et
// elle seule, les regles A/B/C dures gardent la main si un conflit ne peut
// vraiment pas etre resolu autrement) ne doit donc JAMAIS deplacer ce
// "meilleur de la poule" (ni comme joueur a isoler, ni comme candidat
// d'echange) : seuls les occupants des positions 2/3/4 (les autres membres
// de la poule) peuvent etre echanges entre poules pour ameliorer
// l'isolement — cf. ancreDeLaPoule ci-dessous.
function ancreDeLaPoule(poule) {
  return poule.reduce((meilleur, j) => (classementTirage(j) < classementTirage(meilleur) ? j : meilleur));
}

// Passe de reparation (regle E) : pour chaque groupe a isoler (femmes, club,
// famille, dans cet ordre de priorite — cf. trouverGroupesAIsoler) deja
// separe en poules differentes (regles A/B/C), tente de rapprocher ses
// membres des numeros de poule les plus "isoles" possibles via des echanges
// qui ne cassent pas les regles A/B/C ET ne deplacent jamais l'ancre d'une
// poule (cf. ci-dessus). Best-effort : si aucun echange valide n'est trouve
// (ou si le joueur a isoler EST l'ancre de sa poule — sa position n'est
// alors plus a discuter du tout), le joueur reste ou il est.
//
// idsProteges memorise chaque joueur DEJA place par un groupe de priorite
// superieure (femmes avant club, club avant famille) : un groupe traite plus
// tard ne peut alors plus jamais le prendre comme candidat d'echange, meme
// si ca l'empeche lui-meme de s'isoler — sans cette protection, le DERNIER
// groupe traite avait la main sur le placement final et pouvait
// silencieusement defaire l'isolement d'un groupe de priorite superieure deja
// en place (constate concretement : deux femmes 1eres de poule retrouvees
// dans la meme moitie de tableau, une paire club/famille traitee avant elles
// ayant occupe entre-temps les poules les plus isolees).
function reparerIsolementGroupesLies(poules, nombrePoules) {
  const tousJoueurs = poules.flat();
  const groupesAIsoler = trouverGroupesAIsoler(tousJoueurs);
  const ordrePoules = ordrePoulesIsolees(nombrePoules);
  const idsProteges = new Set();
  // Numeros de poule deja assignes comme "poule la plus isolee" a un groupe
  // DEJA traite (femmes, ou un club/famille precedent) — persiste sur toute
  // la boucle groupesAIsoler, tous types confondus. Sans ca, CHAQUE groupe
  // (femmes, mais aussi chaque club et chaque famille pris separement)
  // recalculait poulesCibles depuis le tout debut de ordrePoules : le membre
  // le plus fort de chaque groupe visait alors systematiquement LA MEME
  // poule "la plus isolee" (typiquement la poule 1, qui recoit deja le rang
  // 1 global via le serpent) — et comme un joueur protege ne peut plus etre
  // choisi comme candidat sortant, cette poule ACCUMULAIT un occupant fort
  // par groupe traite au lieu d'en perdre un a chaque fois. Constate
  // concretement : les 3 meilleurs classements du tirage regroupes dans la
  // poule 1 apres isolement femmes + club + famille. Desormais, un groupe
  // ne peut plus viser une poule deja reservee par un groupe precedent : il
  // recoit les poules isolees SUIVANTES, disponibles, dans l'ordre de
  // priorite du club (femmes d'abord, puis chaque club, puis chaque
  // famille).
  const poulesReservees = new Set();

  groupesAIsoler.forEach(({ joueurs: groupe }) => {
    const groupeTrie = [...groupe].sort((a, b) => classementTirage(a) - classementTirage(b));
    const poulesCibles = [];
    ordrePoules.forEach((p) => {
      if (poulesCibles.length < groupeTrie.length && !poulesReservees.has(p)) poulesCibles.push(p);
    });
    // Filet de securite : plus de poules isolees disponibles (beaucoup de
    // groupes/poules deja reservees) que necessaire pour ce groupe — on
    // complete avec les poules deja reservees plutot que de laisser ce
    // groupe sans cible du tout (best-effort, cf. index >= poulesCibles.length
    // plus bas qui laisse alors les derniers membres ou ils sont).
    if (poulesCibles.length < groupeTrie.length) {
      ordrePoules.forEach((p) => {
        if (poulesCibles.length < groupeTrie.length && !poulesCibles.includes(p)) poulesCibles.push(p);
      });
    }
    poulesCibles.forEach((p) => poulesReservees.add(p));

    groupeTrie.forEach((joueur, index) => {
      // Un joueur peut appartenir a PLUSIEURS groupes a la fois (ex. une
      // femme d'un club nombreux, comme constate concretement : 2 femmes
      // isolees avec succes, mais aussi membres d'un groupe club de 8
      // personnes traite juste apres — celui-ci tentait de les redeplacer
      // vers SA propre cible, defaisant silencieusement leur isolement
      // pourtant deja correct). Si ce joueur est deja protege par un groupe
      // de priorite superieure, on ne tente MEME PAS de le deplacer ici :
      // il reste ou il est, le reste de son groupe actuel (club/famille)
      // s'isole du mieux possible autour de lui.
      if (idsProteges.has(joueur.id)) return;

      // Groupe plus grand que le nombre de poules (ex. 3 joueurs lies pour 2
      // poules) : impossible d'isoler tout le monde, on laisse ce joueur ou
      // il est plutot que de planter sur un index hors bornes.
      if (index >= poulesCibles.length) return;

      const poolCibleIndex = poulesCibles[index] - 1;
      const poolActuelIndex = numeroPouleDuJoueur(poules, joueur.id) - 1;
      if (poolActuelIndex === poolCibleIndex) {
        idsProteges.add(joueur.id);
        return;
      }

      const pouleCible = poules[poolCibleIndex];
      const pouleActuelle = poules[poolActuelIndex];

      // Priorite absolue (demande explicite de l'organisateur, cf. entete de
      // fonction) : le meilleur classement de pouleActuelle occupera la
      // position 1 de la feuille de poule — cette passe ne le deplace
      // jamais, meme si c'est LUI qui aurait le mieux isole son groupe.
      // Best-effort : ce joueur reste ou il est, le reste de son groupe
      // s'isole du mieux possible autour de lui.
      if (ancreDeLaPoule(pouleActuelle).id === joueur.id) return;
      const ancreCible = ancreDeLaPoule(pouleCible);

      let meilleurCandidat = null;
      let meilleurEcart = Infinity;
      for (const candidat of pouleCible) {
        // Meme priorite absolue cote poule cible : l'ancre de pouleCible
        // n'est jamais delogee, quel que soit le benefice d'isolement.
        if (candidat.id === ancreCible.id) continue;
        // Ne jamais deloger un joueur deja isole par un groupe de priorite
        // superieure (cf. entete de fonction) — cette poule cible restera
        // simplement hors de portee pour ce joueur-ci si c'est le seul
        // obstacle, il reste ou il est (best-effort).
        if (idsProteges.has(candidat.id)) continue;
        const conflitsCandidatDansActuelle = listerConflitsDuJoueurDansPoule(pouleActuelle, candidat, joueur.id);
        const conflitsJoueurDansCible = listerConflitsDuJoueurDansPoule(pouleCible, joueur, candidat.id);
        if (conflitsCandidatDansActuelle.length > 0 || conflitsJoueurDansCible.length > 0) continue;

        // L'ancre etant hors de portee, l'echange ne peut plus degrader le
        // meilleur classement d'aucune des deux poules : seul l'ecart de
        // classement depart le choix, pour perturber le moins possible
        // l'equilibre global du serpent (regle D).
        const ecart = Math.abs(classementTirage(candidat) - classementTirage(joueur));
        if (ecart < meilleurEcart) {
          meilleurEcart = ecart;
          meilleurCandidat = candidat;
        }
      }

      if (meilleurCandidat) {
        const posActuelle = pouleActuelle.findIndex((j) => j.id === joueur.id);
        const posCible = pouleCible.findIndex((j) => j.id === meilleurCandidat.id);
        pouleActuelle[posActuelle] = meilleurCandidat;
        pouleCible[posCible] = joueur;
        idsProteges.add(joueur.id);
      }
    });
  });
}

// Remet chaque poule dans l'ordre position 1 = joueur le plus fort, position
// 2 = 2e plus fort, etc. — invariant attendu par l'organisateur (feuille de
// poule papier), mais que les echanges de reparerViolations/
// reparerIsolementGroupesLies cassent forcement : un echange remplace un
// joueur par un autre A SA PLACE (meme position), sans egard a son
// classement relatif aux autres membres de la poule. A appliquer apres tous
// les echanges, juste avant placerConflitsClubEnPremier (seule exception
// volontaire a cet ordre, cf. plus bas). Concerne UNIQUEMENT le tirage
// classique (1er tour, seul appelant restant cf. composerPoulesUneFois) : le
// 2nd tour (ordre de tete de serie impose) n'a pas besoin de ce recalage,
// remplirEnSerpent produit deja chaque poule triee du plus fort au plus
// faible par construction, et n'est jamais retouchee ensuite.
function trierPoulesParClassement(poules) {
  poules.forEach((poule) => poule.sort((a, b) => classementTirage(a) - classementTirage(b)));
}

// Quand deux joueurs du meme club n'ont pas pu etre separes (regle B), ils
// doivent s'affronter en tout premier. L'ordre officiel des rencontres (cf.
// matchsPoule.ordreRencontres, aligne sur la feuille de match de la
// federation) joue 1 vs 4 en premier pour une poule de 4 (PAS 1 vs 2) — il
// suffit donc de placer la paire en positions 1/4 (poule de 4) ou 1/2 (poule
// de 3, ou 1v2 est le premier match faute d'equivalent officiel documente).
function placerConflitsClubEnPremier(poules) {
  poules.forEach((poule) => {
    for (let i = 0; i < poule.length; i += 1) {
      const conflit = poule
        .slice(i + 1)
        .find((autre) => poule[i].club_id && autre.club_id === poule[i].club_id);
      if (conflit) {
        const indexA = 0;
        const indexB = poule.length === 4 ? 3 : 1;
        const joueurA = poule[i];
        const joueurB = conflit;
        if (poule[indexA] !== joueurA && poule[indexA] !== joueurB) {
          [poule[i], poule[indexA]] = [poule[indexA], poule[i]];
        }
        const indexActuelB = poule.indexOf(joueurB);
        if (indexActuelB !== indexB) {
          [poule[indexActuelB], poule[indexB]] = [poule[indexB], poule[indexActuelB]];
        }
        break;
      }
    }
  });
}

const LIBELLES_CONFLIT = {
  sexe: 'deux joueuses dans la même poule',
  club: 'deux joueurs du même club dans la même poule',
  famille: 'deux joueurs de la même famille dans la même poule',
};

// Trie les joueurs presents selon un ordre de tete de serie impose de
// l'exterieur (ex. classement general du tour precedent, cf. seedingService)
// plutot que par leur classement federal statique. Les joueurs absents de
// cet ordre (nouveaux inscrits au tour, ou absents au tour precedent) sont
// ajoutes a la suite, triees par leur propre classement (meme repli que pour
// le tirage classique) — ils n'ont simplement aucune "tete de serie" connue.
function trierSelonOrdreForce(joueursPresents, ordreSeedForce) {
  const parId = new Map(joueursPresents.map((j) => [j.id, j]));
  const partieOrdonnee = ordreSeedForce.map((id) => parId.get(id)).filter(Boolean);
  const idsPlaces = new Set(partieOrdonnee.map((j) => j.id));
  const restants = joueursPresents.filter((j) => !idsPlaces.has(j.id));
  return [...partieOrdonnee, ...trierAvecAleaSurEgalite(restants)];
}

// Un seul essai de tirage (une seule composition possible du depart-egalite
// aleatoire entre classements identiques, cf. trierAvecAleaSurEgalite).
// Isole de composerPoules pour permettre a ce dernier d'en essayer plusieurs
// et de retenir le meilleur (cf. scoreTirage/ESSAIS_TIRAGE ci-dessous).
//
// Quand un ordre de tete de serie du tour precedent est impose (2nd tour,
// ordreSeedForce actif — cf. seedingService), le placement en poule suit
// EXCLUSIVEMENT ce classement (+ les nouveaux joueurs, inseres a la position
// choisie par l'organisateur) via le serpent (regle D) : demande explicite
// de l'organisateur, ce n'est alors plus un tirage au sort a proprement
// parler — aucune des regles A/B/C/D2/E (club, famille, sexe, doublon de
// classement, isolement dans l'arborescence) n'intervient plus, seule la
// notion de poules de 3/4 (deja decidee en amont, cf. calculerDecompositionsPoules)
// est conservee. Un eventuel regroupement club/famille/sexe qui en resulte
// n'est jamais corrige, mais reste neanmoins signale a l'organisateur (cf.
// routes/poules.js, detecterExceptions — recalcule en continu sur la page
// Poules independamment de la maniere dont les poules ont ete composees,
// aucun cablage supplementaire necessaire ici). Le 1er tour (ordreSeedForce
// absent) reste, lui, un tirage au sort classique avec toutes ces regles.
function composerPoulesUneFois(joueursPresents, nombrePoules, ordreSeedForce) {
  const seedActif = Boolean(ordreSeedForce && ordreSeedForce.length);
  const joueursTries = seedActif
    ? trierSelonOrdreForce(joueursPresents, ordreSeedForce)
    : trierAvecAleaSurEgalite(joueursPresents);
  const poules = remplirEnSerpent(joueursTries, nombrePoules);

  if (seedActif) {
    return { poules, exceptions: [] };
  }

  reparerViolations(poules);
  reparerEquilibreClassement(poules); // regle D2 : apres A/B/C (jamais casse), avant E (qui prefere deja l'ecart de classement minimal et ne devrait donc pas gravement redefaire ce lissage)
  reparerIsolementGroupesLies(poules, nombrePoules);
  const violationsRestantes = reparerViolations(poules); // filet de securite apres les echanges de la regle E
  trierPoulesParClassement(poules); // position 1 = plus fort, 2 = 2e plus fort, etc.
  placerConflitsClubEnPremier(poules); // regle B (exception) : les 2 joueurs du meme club s'affrontent en 1er (positions 1/4)

  const exceptions = violationsRestantes.map(
    (v) => `Poule ${v.indexPoule + 1} : ${nomComplet(v.joueur)} — ${LIBELLES_CONFLIT[v.type]} (exception liée au nombre de joueurs).`
  );

  return { poules, exceptions };
}

// Score un essai de tirage : plus petit = meilleur. Reprend STRICTEMENT
// l'ordre de priorite des regles du club (cf. entete de fichier) : d'abord
// les exceptions A/B/C non reparees (poids tres largement dominant — ne
// devrait quasiment jamais arriver, mais reste la priorite absolue si ca
// arrive malgre tout), puis les doublons de classement restants (regle D2),
// puis la qualite de l'isolement femmes/club/famille (regle E, cf.
// detecterAvertissementsIsolement) — chaque niveau ne depart les egalites
// du niveau precedent que sans jamais pouvoir le degrader.
function scoreTirage(resultat, nombrePoules) {
  const doublons = resultat.poules.reduce((total, poule) => total + listerDoublonsClassementDansPoule(poule).length, 0);
  const poulesAvecJoueurs = resultat.poules.map((joueurs, i) => ({ numero: i + 1, joueurs }));
  const avertissements = detecterAvertissementsIsolement(poulesAvecJoueurs, nombrePoules).length;
  return resultat.exceptions.length * 10000 + doublons * 100 + avertissements;
}

// Nombre d'essais internes tentes par composerPoules avant de retenir le
// meilleur (cf. scoreTirage) — chaque essai ne differe que par le hasard du
// depart-egalite entre classements identiques (trierAvecAleaSurEgalite),
// tout le reste du calcul etant deterministe. Reste rapide : chaque essai
// est O(n^2) sur au plus quelques dizaines de joueurs.
const ESSAIS_TIRAGE = 30;

/**
 * Compose les poules d'un tournoi a partir des joueurs presents. Tente
 * plusieurs tirages en interne et retient le meilleur (cf. scoreTirage) —
 * demande explicite de l'organisateur : le PREMIER tirage propose doit deja
 * etre le meilleur possible selon les priorites du club, pas un essai
 * aleatoire unique livre tel quel (ce qui rend aussi une regeneration
 * rarement pire que la precedente, puisque chaque regeneration refait elle
 * aussi cette recherche du meilleur).
 * @param {Array} joueursPresents - joueurs (id, nom, prenom, sexe, classement, club_id, groupe_familial)
 * @param {number} nombrePoules
 * @param {Array<number>|null} ordreSeedForce - ids de joueurs, du plus fort
 *   au plus faible, pour imposer l'ordre de tete de serie (2nd tour : classement
 *   general du tour precedent) au lieu du classement federal statique. Absent
 *   ou vide -> comportement habituel (regle D, tri par classement).
 * @returns {{ poules: Array<Array>, exceptions: Array<string> }}
 */
function composerPoules(joueursPresents, nombrePoules, ordreSeedForce = null) {
  if (nombrePoules < 1) {
    throw new Error('Le nombre de poules doit être au moins 1.');
  }

  let meilleur = null;
  let meilleurScore = Infinity;
  for (let essai = 0; essai < ESSAIS_TIRAGE; essai += 1) {
    const resultat = composerPoulesUneFois(joueursPresents, nombrePoules, ordreSeedForce);
    const score = scoreTirage(resultat, nombrePoules);
    if (score < meilleurScore) {
      meilleur = resultat;
      meilleurScore = score;
      if (meilleurScore === 0) break; // deja parfait sur toutes les regles, inutile de continuer
    }
  }
  return meilleur;
}

// Nombre minimum de tables necessaires pour demarrer TOUTES les poules d'une
// repartition EN MEME TEMPS, dans le meilleur cas d'occupation : chaque
// poule de 4 seule sur sa table, les poules de 3 regroupees 2 par 2 sur une
// meme table (jamais une poule de 4 avec une poule de 3). Un besoin superieur
// aux tables reellement disponibles n'est pas bloquant en soi (les poules en
// trop demarreront des qu'une table se libere, ce qui arrive de toute facon
// en cours de tournoi) — sert juste a informer l'organisateur, cf.
// calculerDecompositionsPoules.
function tablesMinimumRequises(nbPoulesDe4, nbPoulesDe3) {
  return nbPoulesDe4 + Math.ceil(nbPoulesDe3 / 2);
}

// Capacite maximale REELLE de joueurs, compte tenu a la fois du plafond de
// poules (nombrePoulesMax, cf. obtenirNombrePoulesMax()) ET du nombre de
// tables disponibles (une table = 1 poule de 4, 1 poule de 3, ou 2 poules de
// 3 partagees) — PAS simplement nombrePoulesMax*4, qui suppose a tort que
// toutes les poules seraient des poules de 4 sans jamais se soucier des
// tables. Au-dela de nombreTables poules, chaque poule de 3 supplementaire
// (par paire, partagee) "coute" un joueur de moins qu'une poule de 4 mais
// libere une demi-table ; le nombre de poules de 3 minimum a introduire pour
// tenir dans les tables disponibles est 2*(N-T), d'ou la formule maximale
// 4*N - 2*(N-T) = 2*(N+T). Repli sur nombrePoulesMax*4 quand nombreTables est
// absent/nul (config non renseignee) ou suffisant a lui seul (N<=T, aucun
// partage necessaire).
function capaciteMaxJoueurs(nombrePoulesMax, nombreTables) {
  if (!nombreTables || nombrePoulesMax <= nombreTables) return nombrePoulesMax * 4;
  const nPoulesEffectif = Math.min(nombrePoulesMax, 2 * nombreTables);
  if (nPoulesEffectif <= nombreTables) return nPoulesEffectif * 4;
  return 2 * (nPoulesEffectif + nombreTables);
}

// Calcule toutes les repartitions valides d'un nombre de joueurs en poules
// de 3 et/ou 4 UNIQUEMENT (jamais de poule de 2 ni de 5+). Pour un total de
// poules P donne, x poules de 4 + (P-x) poules de 3 = 3P + x joueurs : donc
// x = nombreJoueurs - 3P doit etre compris entre 0 et P. On explore P de
// ceil(n/4) a floor(n/3) (bornes theoriques d'une poule moyenne entre 3 et 4),
// plafonne a obtenirNombrePoulesMax() (au-dela, aucun placement en tableau
// final n'existe, cf. placementQualifiesReference.js — inutile de proposer
// une repartition qui echouerait a la generation du tableau). Si meme le
// minimum theorique (ceil(n/4)) depasse cette limite, retourne un tableau
// vide : c'est le signal qu'il faut retirer des joueurs de cette categorie
// (cf. obtenirNombrePoulesMax() * 4 = capacite maximale absolue).
// Ne choisit PAS automatiquement "le plus de poules de 4 possible" : quand
// plusieurs repartitions existent (nombre total de poules different), elles
// sont TOUTES retournees pour que l'organisateur tranche lui-meme, avec le
// nombre de tables minimum necessaire par option (cf. tablesMinimumRequises)
// pour guider ce choix.
function calculerDecompositionsPoules(nombreJoueurs) {
  if (nombreJoueurs < 3) return [];

  const options = [];
  const pMin = Math.ceil(nombreJoueurs / 4);
  const pMax = Math.min(Math.floor(nombreJoueurs / 3), obtenirNombrePoulesMax());

  for (let totalPoules = pMin; totalPoules <= pMax; totalPoules += 1) {
    const nbPoulesDe4 = nombreJoueurs - 3 * totalPoules;
    const nbPoulesDe3 = totalPoules - nbPoulesDe4;
    if (nbPoulesDe4 >= 0 && nbPoulesDe3 >= 0) {
      options.push({
        totalPoules,
        nbPoulesDe3,
        nbPoulesDe4,
        tablesMinRequises: tablesMinimumRequises(nbPoulesDe4, nbPoulesDe3),
      });
    }
  }
  return options;
}

// Parmi les repartitions valides (cf. calculerDecompositionsPoules), choisit
// celle la plus proche de la taille de poule cible du tournoi — sans pour
// autant l'imposer : uniquement une proposition par defaut, l'organisateur
// reste libre de choisir une autre repartition valide. Si `nombreTables` est
// fourni, privilegie parmi les options equivalentes celles qui tiennent dans
// les tables reellement disponibles pour ce tour (cf. phases.nombre_tables) ;
// reste malgre tout SANS jamais exclure les options qui en demandent plus,
// l'organisateur peut prefer les choisir en connaissance de cause. Reutilise
// a la fois pour la generation reelle (poules.js) et pour l'apercu avant
// emargement (emargement.js, sur la base du nombre total d'inscrits en
// supposant que tout le monde vient).
function choisirDecompositionParDefaut(decompositions, taillePouleCible, nombreTables) {
  if (!decompositions.length) return null;
  const cible = taillePouleCible === 3 ? 3 : 4;
  return [...decompositions].sort((a, b) => {
    if (nombreTables) {
      const faisableA = a.tablesMinRequises <= nombreTables;
      const faisableB = b.tablesMinRequises <= nombreTables;
      if (faisableA !== faisableB) return faisableA ? -1 : 1;
    }
    const scoreA = cible === 4 ? a.nbPoulesDe4 : a.nbPoulesDe3;
    const scoreB = cible === 4 ? b.nbPoulesDe4 : b.nbPoulesDe3;
    return scoreB - scoreA || a.totalPoules - b.totalPoules;
  })[0];
}

// Redetecte les violations non reparees a partir d'une composition de poules
// deja persistee (utilise pour reafficher les exceptions sur la page de
// tirage sans avoir a regenerer le tirage a chaque affichage).
function detecterExceptions(poules) {
  const violations = listerToutesLesViolations(poules);
  return violations.map(
    (v) => `Poule ${v.indexPoule + 1} : ${nomComplet(v.joueur)} — ${LIBELLES_CONFLIT[v.type]} (exception liée au nombre de joueurs).`
  );
}

// A quel tour (1 = 1er tour, plus haut = plus tardif, jusqu'a log2(mainSize)
// = la finale) 2 poules se rencontreraient-elles si leurs 1ers (ou 3emes,
// meme placement pour le tableau bas) gagnent tous leurs matchs jusque la —
// s'appuie sur le meme placement officiel que le reste du tirage (regle E).
// Retourne null si l'une des 2 poules n'a pas de 1er identifiable dans ce
// placement (nombrePoules hors plage, ou numero de poule invalide — ex.
// apres une redistribution manuelle ayant cree une poule au-dela du nombre
// de poules connu du tableau final).
function calculerTourDeRencontre(nombrePoules, pouleA, pouleB) {
  const reference = obtenirReferencePlacement(nombrePoules);
  if (!reference) return null;
  const mainSize = reference.mainSize;
  const ordre = ordreSeedsDansTableau(mainSize);
  const positionDuSeed = new Map(ordre.map((seed, position) => [seed, position]));

  function seedDuRang1(poule) {
    for (let seed = 1; seed <= mainSize; seed += 1) {
      const contenu = reference.slots[seed];
      if (contenu && contenu.rang === 1 && contenu.poule === poule) return seed;
    }
    return null;
  }

  const seedA = seedDuRang1(pouleA);
  const seedB = seedDuRang1(pouleB);
  if (seedA === null || seedB === null) return null;
  const posA = positionDuSeed.get(seedA);
  const posB = positionDuSeed.get(seedB);

  let tour = 1;
  while (Math.floor(posA / 2 ** tour) !== Math.floor(posB / 2 ** tour)) tour += 1;
  return tour;
}

// Meilleur "pire tour de rencontre" atteignable EN THEORIE pour un groupe de
// `tailleGroupe` joueurs lies (isolement parfait, les poules les plus
// isolees de ordrePoulesIsolees) — sert de reference pour juger si un
// placement REEL (tirage automatique degrade par la contention entre
// groupes, ou redistribution manuelle libre) est significativement en
// dessous de ce qui serait possible.
function meilleurPireTourPourGroupe(nombrePoules, tailleGroupe) {
  const poulesIdeales = ordrePoulesIsolees(nombrePoules).slice(0, tailleGroupe);
  let pire = Infinity;
  for (let a = 0; a < poulesIdeales.length; a += 1) {
    for (let b = a + 1; b < poulesIdeales.length; b += 1) {
      const tour = calculerTourDeRencontre(nombrePoules, poulesIdeales[a], poulesIdeales[b]);
      if (tour !== null) pire = Math.min(pire, tour);
    }
  }
  return pire === Infinity ? null : pire;
}

function libelleTourPourAvertissement(tour, totalTours) {
  const restant = totalTours - tour;
  if (restant === 0) return 'la finale';
  if (restant === 1) return 'les demi-finales';
  if (restant === 2) return 'les quarts de finale';
  return `les 1/${2 ** restant} de finale`;
}

const LIBELLE_TYPE_GROUPE = { femmes: 'des femmes', club: 'de joueurs du même club', famille: 'de joueurs de la même famille' };

// Avertissement (PAS un blocage, contrairement a detecterExceptions) : pour
// l'etat ACTUEL des poules — apres tirage automatique OU redistribution
// manuelle (drag&drop, qui ne suit aucune des regles A/B/C/E du tirage) —
// signale les groupes lies (femmes/club/famille) dont 2 membres se
// rencontreraient significativement plus tot que l'isolement ideal ne le
// permettrait s'ils terminent tous deux 1ers de leur poule. Demande
// explicite de l'organisateur : la meme alerte doit apparaitre apres une
// redistribution manuelle, ou rien ne garantit plus l'isolement.
//
// poulesAvecJoueurs : [{ numero, joueurs: [{ id, nom, prenom, sexe,
// classement, club_id, groupe_familial }] }] (cf.
// poulesDb.listerPoulesAvecJoueursEtPresence — numero REEL de la poule, pas
// un index de tableau, pour rester correct meme apres une redistribution
// qui a pu creer une poule hors de l'ordre d'origine).
function detecterAvertissementsIsolement(poulesAvecJoueurs, nombrePoules) {
  const reference = obtenirReferencePlacement(nombrePoules);
  if (!reference || poulesAvecJoueurs.length < 2) return [];
  const totalTours = Math.log2(reference.mainSize);

  const pouleDuJoueur = new Map();
  poulesAvecJoueurs.forEach((p) => p.joueurs.forEach((j) => pouleDuJoueur.set(j.id, p.numero)));
  const tousJoueurs = poulesAvecJoueurs.flatMap((p) => p.joueurs);

  const avertissements = [];
  trouverGroupesAIsoler(tousJoueurs).forEach(({ type, joueurs: groupe }) => {
    const ideal = meilleurPireTourPourGroupe(nombrePoules, groupe.length);
    if (ideal === null) return;

    let pire = null;
    let pirePaire = null;
    for (let a = 0; a < groupe.length; a += 1) {
      for (let b = a + 1; b < groupe.length; b += 1) {
        const pouleA = pouleDuJoueur.get(groupe[a].id);
        const pouleB = pouleDuJoueur.get(groupe[b].id);
        if (!pouleA || !pouleB || pouleA === pouleB) continue; // meme poule : deja couvert par les exceptions A/B/C
        const tour = calculerTourDeRencontre(nombrePoules, pouleA, pouleB);
        if (tour === null) continue;
        if (pire === null || tour < pire) {
          pire = tour;
          pirePaire = [groupe[a], groupe[b], pouleA, pouleB];
        }
      }
    }

    if (pire !== null && pire < ideal) {
      const [j1, j2, pouleA, pouleB] = pirePaire;
      avertissements.push(
        `Isolement ${LIBELLE_TYPE_GROUPE[type]} : ${nomComplet(j1)}, poule ${pouleA}, et ${nomComplet(j2)}, poule ${pouleB}, ` +
          `pourraient se rencontrer dès ${libelleTourPourAvertissement(pire, totalTours)} s'ils/elles terminent tous deux 1ers de leur poule.`
      );
    }
  });
  return avertissements;
}

module.exports = {
  composerPoules,
  poulesParRang,
  lireSerpent,
  classementTirage,
  calculerDecompositionsPoules,
  choisirDecompositionParDefaut,
  tablesMinimumRequises,
  capaciteMaxJoueurs,
  detecterExceptions,
  detecterAvertissementsIsolement,
  ordreSeedsDansTableau,
  prochainePuissanceDeDeux,
  obtenirNombrePoulesMax,
};
