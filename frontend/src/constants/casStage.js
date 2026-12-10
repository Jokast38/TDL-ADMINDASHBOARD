// Cas de stage de récupération de points — doit rester synchronisé avec
// backend/core/stage_recup_points.py (texte officiel fourni par l'équipe,
// demande du 2026-11-02, jamais reformulé). Choisi par le candidat sur le
// formulaire public pour que l'attestation individuelle imprime le bon cas
// au lieu de toujours défaut sur "Cas 1 : volontaire".
export const CAS_STAGE_OPTIONS = [
  {
    value: "volontaire",
    shortName: "Stage volontaire (Cas n°1)",
    description:
      "Vous décidez de vous inscrire de votre propre initiative parce que votre solde de points est bas. " +
      "Il permet de récupérer jusqu'à 4 points (dans la limite du plafond de votre permis), à condition de ne pas " +
      "avoir suivi un autre stage similaire depuis moins d'un an de date à date.",
  },
  {
    value: "obligatoire_probatoire",
    shortName: "Stage obligatoire en période probatoire (Cas n°2)",
    description:
      "Il s'adresse aux jeunes conducteurs. Si vous commettez une infraction entraînant la perte d'au moins 3 points " +
      "durant votre période probatoire, vous recevez la lettre 48N du ministère de l'Intérieur. Vous avez alors " +
      "l'obligation de vous inscrire au stage dans un délai de 4 mois. Ce stage vous permet également de récupérer " +
      "jusqu'à 4 points et d'obtenir le remboursement de l'amende forfaitaire.",
  },
  // Cas 3 et 4 (2026-12-10) : stages imposés par la justice, sans
  // récupération de points. Texte à faire valider par l'équipe.
  {
    value: "composition_penale",
    shortName: "Alternative aux poursuites / composition pénale (Cas n°3)",
    description:
      "Le procureur de la République vous propose ce stage à la place de poursuites (alternative aux poursuites) " +
      "ou dans le cadre d'une composition pénale. Ce stage ne permet pas de récupérer de points.",
  },
  {
    value: "peine_complementaire",
    shortName: "Peine complémentaire ou obligation judiciaire (Cas n°4)",
    description:
      "Le tribunal vous a condamné à suivre ce stage, comme peine complémentaire ou comme obligation " +
      "(par exemple dans le cadre d'un sursis probatoire). Ce stage ne permet pas de récupérer de points.",
  },
];

// Numéro du cas (1 à 4) ou "" si non renseigné.
export const numeroCasStage = (value) => {
  const i = CAS_STAGE_OPTIONS.findIndex((o) => o.value === value);
  return i >= 0 ? String(i + 1) : "";
};

// Inscription / formation « stage de récupération de points ».
export const STAGE_POINTS_FORMATION_ID = "e22bcca0-6656-4335-b6a6-8a06235a2770";
export const estStagePoints = (x = {}) =>
  x.formation_id === STAGE_POINTS_FORMATION_ID || x.id === STAGE_POINTS_FORMATION_ID ||
  /r[ée]cup[ée]ration de points|stage.*points/i.test(x.formation_title || x.title || "");
