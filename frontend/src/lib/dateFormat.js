// Formatage de dates pour l'affichage humain (front) en français : DD-MM-YYYY.
// Ne jamais utiliser pour des valeurs destinées à l'API / aux inputs date / aux clés
// de tri : celles-ci doivent rester au format ISO (YYYY-MM-DD).

// Évite toISOString() / les getters UTC (décalage d'un jour selon le fuseau horaire)
// en extrayant les composantes de la date locale, comme dans Agenda.jsx.
function toDate(dateInput) {
  if (dateInput instanceof Date) return dateInput;
  if (typeof dateInput === "number") return new Date(dateInput);
  if (typeof dateInput === "string") {
    // Date pure "YYYY-MM-DD" : construire en local pour éviter le décalage UTC.
    const m = dateInput.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (m) {
      return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    }
    return new Date(dateInput);
  }
  return null;
}

/**
 * Formate une date en "DD-MM-YYYY" (tirets).
 * Accepte une chaîne ISO (date ou date-heure), un objet Date, ou un timestamp.
 * Retourne "" si la date est invalide/absente.
 */
export function formatDateFR(dateInput) {
  if (!dateInput) return "";
  const d = toDate(dateInput);
  if (!d || isNaN(d.getTime())) return "";
  const day = String(d.getDate()).padStart(2, "0");
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const year = d.getFullYear();
  return `${day}-${month}-${year}`;
}

// Fuseau de Paris (2026-12-09) : les horodatages du serveur sont en UTC ; on les
// affiche toujours à l'heure de Paris, quel que soit le réglage de l'ordinateur.
export const FUSEAU = "Europe/Paris";
const _parisParts = new Intl.DateTimeFormat("fr-FR", {
  timeZone: FUSEAU, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});
function partsParis(dateInput) {
  const d = toDate(dateInput);
  if (!d || isNaN(d.getTime())) return null;
  const p = Object.fromEntries(_parisParts.formatToParts(d).map((x) => [x.type, x.value]));
  return { y: p.year, m: p.month, d: p.day, h: p.hour, min: p.minute };
}

/** Jour de Paris "YYYY-MM-DD" d'un horodatage (clé de regroupement / filtre). */
export function jourParis(dateInput = new Date()) {
  const p = partsParis(dateInput);
  return p ? `${p.y}-${p.m}-${p.d}` : "";
}

/** Heure de Paris "HH:MM" d'un horodatage. */
export function heureParis(dateInput) {
  const p = partsParis(dateInput);
  return p ? `${p.h}:${p.min}` : "";
}

/**
 * Formate une date-heure en "DD-MM-YYYY HH:MM" (tirets), heure de Paris.
 */
export function formatDateTimeFR(dateInput) {
  if (!dateInput) return "";
  const p = partsParis(dateInput);
  if (!p) return "";
  return `${p.d}-${p.m}-${p.y} ${p.h}:${p.min}`;
}

const JOURS_FR = ["Dimanche", "Lundi", "Mardi", "Mercredi", "Jeudi", "Vendredi", "Samedi"];
const MOIS_FR = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];

/**
 * Formate une date en "Jeudi 06 octobre 2026" — à utiliser uniquement pour du
 * texte destiné à être envoyé par email (composé côté front), jamais pour de
 * l'affichage front classique (qui doit rester en DD-MM-YYYY).
 */
export function formatDateLongFR(dateInput) {
  if (!dateInput) return "";
  const d = toDate(dateInput);
  if (!d || isNaN(d.getTime())) return "";
  const jour = JOURS_FR[d.getDay()];
  const mois = MOIS_FR[d.getMonth()];
  const day = String(d.getDate()).padStart(2, "0");
  return `${jour} ${day} ${mois} ${d.getFullYear()}`;
}
