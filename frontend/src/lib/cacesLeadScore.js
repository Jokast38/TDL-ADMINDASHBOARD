// Score automatique des leads CACES (15/12/2026) : calculé à partir des réponses au
// formulaire Meta « caces epinay » (meta_details.answers), pour aider les commerciaux
// à prioriser. Financement (50 max) + délai de démarrage (50 max) = 100 %.
// L'objectif de formation (devenir cariste, renouveler...) ne compte pas.
// Une réponse à choix multiples (« a|b ») garde la meilleure des deux.

const norm = (s) => String(s ?? "")
  .toLowerCase()
  .normalize("NFD").replace(/[̀-ͯ]/g, "")
  .replace(/[_|]/g, " ")
  .replace(/\s+/g, " ")
  .trim();

const FINANCEMENT = [
  { test: (v) => v.includes("solde"), points: 35, label: "CPF, solde inconnu" },
  { test: (v) => v.includes("disponible"), points: 50, label: "CPF disponible" },
  { test: (v) => v.includes("autres financements") || /^-? ?non\b/.test(v), points: 15, label: "Autres financements" },
];

const DELAI = [
  { test: (v) => v.includes("des que possible"), points: 50, label: "Dès que possible" },
  { test: (v) => v.includes("30"), points: 35, label: "Dans les 30 prochains jours" },
  { test: (v) => v.includes("1 a 3 mois"), points: 20, label: "Dans 1 à 3 mois" },
  { test: (v) => v.includes("renseigne"), points: 5, label: "Simple renseignement" },
];

const isFinancementQuestion = (q) => q.includes("cpf") || q.includes("financ");
const isDelaiQuestion = (q) => q.includes("commencer") || q.includes("demarr") || q.includes("quand");

function bestMatch(rawValue, rules) {
  let best = null;
  for (const part of String(rawValue ?? "").split("|")) {
    const v = norm(part);
    const rule = rules.find((r) => r.test(v));
    if (rule && (!best || rule.points > best.points)) best = { points: rule.points, label: rule.label };
  }
  return best;
}

export const CACES_SCORE_LEVELS = [
  { min: 85, emoji: "🔴", label: "CPF disponible ou à vérifier, démarrage rapide", cls: "bg-red-100 text-red-800 border-red-300" },
  { min: 65, emoji: "🟠", label: "Projet concret, financement ou disponibilité à confirmer", cls: "bg-orange-100 text-orange-800 border-orange-300" },
  { min: 40, emoji: "🟡", label: "Projet moins urgent ou financement à trouver", cls: "bg-yellow-100 text-yellow-800 border-yellow-300" },
  { min: 0, emoji: "🔵", label: "Faible urgence, financement incertain", cls: "bg-blue-100 text-blue-800 border-blue-300" },
];

export const cacesScoreLevel = (pct) => CACES_SCORE_LEVELS.find((l) => pct >= l.min) || CACES_SCORE_LEVELS[CACES_SCORE_LEVELS.length - 1];

function isCacesLead(lead, answers) {
  const category = String(lead?.category || "").toUpperCase();
  if (category) return category === "CACES";
  // Ancien import CSV sans catégorie : on se fie au formulaire ou aux questions.
  const form = norm(lead?.meta_details?.form_name || lead?.form_name || lead?.campaign_name || "");
  return form.includes("caces") || Object.keys(answers).some((q) => norm(q).includes("caces"));
}

// Renvoie null si ce n'est pas un lead CACES ou si aucune réponse utile n'est trouvée.
export function cacesLeadScore(lead) {
  const answers = (lead?.meta_details && lead.meta_details.answers) || lead?.answers || {};
  if (!isCacesLead(lead, answers)) return null;
  let financement = null;
  let delai = null;
  for (const [question, value] of Object.entries(answers)) {
    const q = norm(question);
    if (!financement && isFinancementQuestion(q)) financement = bestMatch(value, FINANCEMENT);
    else if (!delai && isDelaiQuestion(q)) delai = bestMatch(value, DELAI);
  }
  if (!financement && !delai) return null;
  const pct = (financement?.points || 0) + (delai?.points || 0);
  return { pct, financement, delai, level: cacesScoreLevel(pct) };
}
