import { hasConsent } from "@/lib/consent";
import { gaFormulaire } from "@/lib/ga";

// Wrapper sûr autour de window.fbq (Meta Pixel) — no-op si le pixel n'est pas
// chargé (ID pas encore configuré dans Paramètres, ou script bloqué par un
// bloqueur de pub) : les appels de tracking ne doivent jamais faire planter
// une action utilisateur (recherche, inscription...). Vérifie aussi le
// consentement "marketing" en plus de la garde déjà côté AnalyticsLoader
// (défense en profondeur : même si le script était chargé par un autre biais,
// aucun événement ne part sans consentement).
// `eventID` (optionnel) doit être identique à celui envoyé côté serveur
// (Meta Conversions API, voir backend/services/meta_capi.py) pour la même
// action réelle — c'est ce qui permet à Meta de dédupliquer l'évènement
// pixel et l'évènement CAPI au lieu de compter la conversion deux fois.
export function trackMetaEvent(eventName, params = {}, eventID = null) {
  if (typeof window === "undefined" || typeof window.fbq !== "function") return;
  if (!hasConsent("marketing")) return;
  try {
    if (eventID) window.fbq("track", eventName, params, { eventID });
    else window.fbq("track", eventName, params);
  } catch {
    // silencieux — le tracking ne doit jamais interrompre le parcours utilisateur
  }
}

// Événements standard Meta utilisés sur le site :
// - PageView          : vue de page (auto, voir AnalyticsLoader — 'init' déclenche déjà PageView)
// - ViewContent        : clic sur un CTA principal d'une landing page (bouton "recevoir le programme"...)
// - Search            : recherche d'une formation / d'une session
// - Schedule          : sélection d'une session/date sur une landing page
// - Lead              : demande de rappel / formulaire de contact (= "subscription" à une offre)
// - InitiateCheckout  : clic sur "payer maintenant" (avant redirection Stripe)
// - Purchase          : paiement confirmé (retour de Stripe Checkout)
// - CompleteRegistration : inscription finalisée
export const trackPageView = () => trackMetaEvent("PageView");
export const trackViewContent = (params) => trackMetaEvent("ViewContent", params);
export const trackSearch = (searchString) => trackMetaEvent("Search", { search_string: searchString });
export const trackSchedule = (params) => trackMetaEvent("Schedule", params);
// Formulaire envoyé : aussi compté dans GA4 (évènement formulaire_inscription).
// { ga: false } quand trackCompleteRegistration suit pour le même envoi (page
// /inscription) : sinon GA4 comptait 2 conversions par inscription (15/12/2026).
export const trackLead = (params, eventID, { ga = true } = {}) => {
  if (ga) gaFormulaire("demande", { content_name: params?.content_name });
  trackMetaEvent("Lead", params, eventID);
};
export const trackInitiateCheckout = (params) => trackMetaEvent("InitiateCheckout", params);
export const trackPurchase = (params, eventID) => trackMetaEvent("Purchase", params, eventID);
export const trackCompleteRegistration = (params) => {
  gaFormulaire("inscription", { content_name: params?.content_name });
  trackMetaEvent("CompleteRegistration", params);
};

// Génère un identifiant unique côté navigateur, à envoyer tel quel au backend
// (payload.event_id) pour que l'évènement CAPI corresponde exactement à
// l'évènement pixel de la même action.
export const newEventId = () =>
  (typeof crypto !== "undefined" && crypto.randomUUID) ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`;

function readCookie(name) {
  const match = document.cookie.match(new RegExp(`(?:^|; )${name}=([^;]*)`));
  return match ? decodeURIComponent(match[1]) : null;
}

// `_fbc`/`_fbp` sont posés automatiquement par le script du pixel Meta une
// fois chargé (voir AnalyticsLoader) — les transmettre au backend pour les
// évènements CAPI (Lead, Purchase) augmente significativement la qualité de
// correspondance (fbc: +33%, fbp: +25% d'après le Gestionnaire d'évènements).
// `_fbc` n'existe que si le visiteur est arrivé via un clic sur une pub Meta
// (paramètre fbclid dans l'URL) — normal qu'il soit souvent absent hors pub.
//
// Sur la toute première page vue après un clic pub, le script du pixel n'a
// souvent pas encore eu le temps de poser le cookie `_fbc` au moment où un
// formulaire est soumis (ou, avant l'élargissement du chargement du pixel à
// tout le site, il pouvait être totalement absent) — sans repli, ce
// premier évènement partait sans `fbc` et perdait l'attribution du clic pub
// d'origine. On reconstruit `_fbc` nous-mêmes à partir de `fbclid` dans
// l'URL selon le format documenté par Meta : `fb.1.<timestamp_ms>.<fbclid>`.
function synthesizeFbc() {
  try {
    const fbclid = new URLSearchParams(window.location.search).get("fbclid");
    if (!fbclid) return null;
    return `fb.1.${Date.now()}.${fbclid}`;
  } catch {
    return null;
  }
}

export function getFbCookies() {
  return {
    fbc: readCookie("_fbc") || synthesizeFbc(),
    fbp: readCookie("_fbp"),
  };
}
