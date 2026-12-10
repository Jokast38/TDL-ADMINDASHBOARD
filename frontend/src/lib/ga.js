import { hasConsent } from "@/lib/consent";

// Évènements GA4 (2026-12-10), envoyés au tag unique chargé par
// AnalyticsLoader (ID dans Paramètres, aucun second tag). À marquer comme
// « évènements clés » dans GA4 (Admin → Évènements) pour compter les
// conversions :
// - formulaire_inscription : formulaire envoyé (inscription, demande de
//   rappel, contact), voir trackLead / trackCompleteRegistration (metaPixel.js)
// - appel : clic sur un numéro de téléphone (lien tel:), voir AnalyticsLoader
// No-op sans consentement « mesure d'audience » ou si le tag n'est pas chargé.
export function gaEvent(nom, params = {}) {
  if (typeof window === "undefined" || typeof window.gtag !== "function") return;
  if (!hasConsent("analytics")) return;
  try {
    window.gtag("event", nom, params);
  } catch {
    // le suivi ne doit jamais bloquer le parcours
  }
}

export const gaFormulaire = (type, params = {}) =>
  gaEvent("formulaire_inscription", { form_type: type, page_path: window.location.pathname, ...params });

export const gaAppel = (numero) =>
  gaEvent("appel", { phone_number: numero, page_path: window.location.pathname });
