// Téléphone obligatoire partout (2026-12-09) — même règle que backend/core/phone.py :
// numéro français (06 12 34 56 78, +33…) ou international (+XX…).
const FR = /^(0[1-9]\d{8}|\+33[1-9]\d{8}|0033[1-9]\d{8})$/;
const INTL = /^\+[1-9]\d{7,14}$/;

export const nettoyerTelephone = (v) => (v || "").replace(/[\s.\-()]/g, "");
export const telephoneValide = (v) => {
  const t = nettoyerTelephone(v);
  return FR.test(t) || INTL.test(t);
};
/** Message d'erreur à afficher, ou null si le numéro est bon. */
export const erreurTelephone = (v) => {
  if (!(v || "").trim()) return "Le numéro de téléphone est obligatoire";
  if (!telephoneValide(v)) return "Numéro de téléphone invalide (ex : 06 12 34 56 78)";
  return null;
};
