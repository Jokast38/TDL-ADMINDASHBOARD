import { cacesLeadScore } from "./cacesLeadScore";

const Q_FIN = "disposez-vous_d'un_compte_cpf_pour_financer_votre_formation_?";
const Q_DEL = "quand_souhaitez-vous_commencer_votre_formation_?_-";
const Q_OBJ = "quel_est_votre_objectif_avec_le_caces_r489_?";
const lead = (fin, del, extra = {}) => ({
  category: "CACES",
  meta_details: { answers: { [Q_OBJ]: "renouveler_mon_caces", [Q_FIN]: fin, [Q_DEL]: del } },
  ...extra,
});

test("CPF disponible + dès que possible = 100 % rouge", () => {
  const s = cacesLeadScore(lead("oui,_j'ai_des_droits_cpf_disponibles", "dès_que_possible"));
  expect(s.pct).toBe(100);
  expect(s.level.emoji).toBe("🔴");
});

test("barème complet", () => {
  expect(cacesLeadScore(lead("oui,_mais_je_ne_connais_pas_mon_solde", "dans_les_30_prochains_jours")).pct).toBe(70);
  expect(cacesLeadScore(lead("-_non,_je_souhaite_connaître_les_autres_financements", "dans_1_à_3_mois")).pct).toBe(35);
  expect(cacesLeadScore(lead("-_non,_je_souhaite_connaître_les_autres_financements", "je_me_renseigne_pour_le_moment")).pct).toBe(20);
});

test("seuils de couleur", () => {
  expect(cacesLeadScore(lead("oui,_mais_je_ne_connais_pas_mon_solde", "dès_que_possible")).level.emoji).toBe("🔴"); // 85
  expect(cacesLeadScore(lead("oui,_mais_je_ne_connais_pas_mon_solde", "dans_les_30_prochains_jours")).level.emoji).toBe("🟠"); // 70
  expect(cacesLeadScore(lead("oui,_j'ai_des_droits_cpf_disponibles", "je_me_renseigne_pour_le_moment")).level.emoji).toBe("🟡"); // 55
  expect(cacesLeadScore(lead("-_non,_je_souhaite_connaître_les_autres_financements", "dans_1_à_3_mois")).level.emoji).toBe("🔵"); // 35
});

test("réponse multiple : la meilleure compte", () => {
  expect(cacesLeadScore(lead("-_non,_je_souhaite_connaître_les_autres_financements|oui,_j'ai_des_droits_cpf_disponibles", "je_me_renseigne_pour_le_moment|dès_que_possible")).pct).toBe(100);
});

test("pas de score hors CACES", () => {
  expect(cacesLeadScore(lead("oui,_j'ai_des_droits_cpf_disponibles", "dès_que_possible", { category: "VTC_TAXI" }))).toBeNull();
  expect(cacesLeadScore({ category: "CACES", meta_details: { answers: { [Q_OBJ]: "renouveler_mon_caces" } } })).toBeNull();
});
