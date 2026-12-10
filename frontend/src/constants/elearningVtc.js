// Formules de la « Formation VTC en ligne » (mise à jour du 10/12/2026) :
//   - Silver 199 €    : LMS simple (cours + quiz), géré sur formationvtc.fr ->
//                       simple redirection, pas d'inscription chez nous ni d'accès Brain.
//   - Gold 790 €      : l'ancienne formule Standard du TDL Brain (elearning_tier "standard").
//   - Platinum 1 450 €: l'ancienne formule Premium (elearning_tier "premium"),
//                       frais d'examen inclus.
// Gold et Platinum sont aussi les formules (formation.formules, clés "gold" /
// "platinum") de la fiche formation : le prix et le niveau d'accès suivent.

export const SILVER_URL = "https://formationvtc.fr/";

export const ELEARNING_TIERS = [
  {
    id: "silver",
    label: "Silver",
    price: 199,
    tagline: "L'essentiel pour réviser seul",
    externalUrl: SILVER_URL,
    cta: "Accéder à l'offre Silver",
    features: [
      "Plateforme de cours en ligne",
      "Quiz d'entraînement par module",
      "Accès 24 h/24, à votre rythme",
    ],
  },
  {
    id: "gold",
    label: "Gold",
    price: 790,
    tagline: "Autonome, avec l'assistant TDL Brain",
    cta: "Choisir Gold",
    features: [
      "Accès à tous les cours et modules en ligne",
      "Assistant Brain pour vous orienter vers le bon cours",
      "QCM d'entraînement et examen blanc illimités",
      "Suivi de votre progression (théorie, Ready Examen)",
    ],
  },
  {
    id: "platinum",
    label: "Platinum",
    price: 1450,
    tagline: "Accompagné par un formateur",
    badge: "Frais d'examen inclus",
    cta: "Choisir Platinum",
    features: [
      "Tout ce qui est inclus dans l'offre Gold",
      "Suivi humain par un formateur dédié",
      "Propositions de cours ciblées selon vos difficultés",
      "Assistant Brain sans limite de conversation",
      "Frais d'examen inclus",
    ],
  },
];

export const tierElearning = (id) => ELEARNING_TIERS.find((t) => t.id === id) || null;

export const eur = (n) => `${Number(n).toLocaleString("fr-FR")} €`;

// « À partir de 199 € » pour la formation en ligne.
export const PRIX_MIN_ELEARNING = Math.min(...ELEARNING_TIERS.map((t) => t.price));

// La fiche « Formation VTC en ligne » (slug formation-vtc-en-ligne).
export const estElearningVtc = (f) =>
  !!f && (f.slug === "formation-vtc-en-ligne" || (f.category === "VTC_TAXI" && /en ligne/i.test(f.title || "")));

// Prix affiché pour une formation : « Dès 199 € » pour la VTC en ligne.
export const prixAffiche = (f) => {
  if (estElearningVtc(f)) return `Dès ${eur(PRIX_MIN_ELEARNING)}`;
  return f?.price > 0 ? eur(f.price) : "Sur devis";
};
