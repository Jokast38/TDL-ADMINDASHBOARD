// Export CSV des tableaux (Inscriptions, Prospects, Meta, Cosmosia — demande
// du 2026-12-07) : TOUTES les colonnes enregistrées, pas seulement celles
// affichées. Format pensé pour Excel en français : séparateur « ; », BOM UTF-8
// (accents corrects), dates en jj/mm/aaaa hh:mm, téléphones gardés tels quels
// (le 0 de tête et le « + » ne sont pas mangés).
import { api } from "./api";

// Libellés français des champs les plus courants ; un champ absent d'ici
// garde son nom technique (rien n'est perdu).
const LIBELLES = {
  id: "Identifiant",
  name: "Nom",
  first_name: "Prénom",
  last_name: "Nom de famille",
  email: "Email",
  phone: "Téléphone",
  ville: "Ville",
  interest: "Intérêt",
  category: "Catégorie",
  source: "Source",
  sources: "Sources",
  campaign: "Campagne",
  campaign_name: "Campagne",
  meta_account: "Compte Meta",
  statut: "Statut",
  status: "Statut (ancien)",
  qualification: "Qualification",
  contacted: "Contacté",
  relance_count: "Nb relances",
  notes: "Notes",
  tags: "Étiquettes",
  assigned_to: "Assigné à",
  created_at: "Créé le",
  updated_at: "Modifié le",
  created_time: "Date Meta",
  cosmosia_created_at: "Demande Cosmosia le",
  student_name: "Apprenant",
  student_email: "Email apprenant",
  student_phone: "Téléphone apprenant",
  formation_title: "Formation",
  formation_id: "ID formation",
  price: "Prix",
  amount_paid: "Montant payé",
  payment_status: "Paiement",
  paid_at: "Payé le",
  contact_status: "Suivi",
  processed_by_name: "Traité par",
  processed_by: "ID traité par",
  session_month: "Mois de session",
  lieu_ville: "Lieu",
  center: "Centre",
  stage_id: "ID session",
  dossier_status: "Statut dossier",
  dossier_id: "ID dossier",
  cma: "CMA",
  cma_dossier_number: "N° dossier CMA",
  cpf: "CPF",
};

const ISO_DATE_HEURE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const TELEPHONE = /^\+?\d[\d .-]{7,}$/;

const deux = (n) => String(n).padStart(2, "0");

function dateFr(v) {
  if (ISO_DATE.test(v)) {
    const [a, m, j] = v.split("-");
    return `${j}/${m}/${a}`;
  }
  const d = new Date(String(v).replace(/([+-]\d{2})(\d{2})$/, "$1:$2"));
  if (Number.isNaN(d.getTime())) return v;
  // Heure de Paris (2026-12-09), quel que soit le fuseau de l'ordinateur.
  const p = Object.fromEntries(new Intl.DateTimeFormat("fr-FR", {
    timeZone: "Europe/Paris", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(d).map((x) => [x.type, x.value]));
  return `${p.day}/${p.month}/${p.year} ${p.hour}:${p.minute}`;
}

// Une note / un historique : « date — auteur : texte » plutôt que du JSON.
function elementListe(x) {
  if (x === null || x === undefined) return "";
  if (typeof x !== "object") return String(x);
  const texte = x.text ?? x.note ?? x.content ?? x.message;
  if (texte !== undefined) {
    const quand = x.created_at || x.date || x.at;
    const qui = x.author_name || x.author || x.by_name || x.user_name;
    return [quand ? dateFr(String(quand)) : "", qui ? `${qui} :` : "", texte].filter(Boolean).join(" ");
  }
  return JSON.stringify(x);
}

function aplatir(obj, prefixe = "", out = {}) {
  Object.entries(obj || {}).forEach(([k, v]) => {
    const cle = prefixe ? `${prefixe}.${k}` : k;
    if (v && typeof v === "object" && !Array.isArray(v)) aplatir(v, cle, out);
    else out[cle] = v;
  });
  return out;
}

function valeur(v) {
  if (v === null || v === undefined) return "";
  if (typeof v === "boolean") return v ? "oui" : "non";
  if (Array.isArray(v)) return v.map(elementListe).filter(Boolean).join(" | ");
  const s = String(v);
  if (ISO_DATE_HEURE.test(s) || ISO_DATE.test(s)) return dateFr(s);
  // Téléphone : forcé en texte pour Excel (sinon 0612… devient 612…).
  if (TELEPHONE.test(s.trim())) return `="${s.trim()}"`;
  // Une cellule qui commence par = + - @ serait lue comme une formule.
  if (/^[=+\-@\t\r]/.test(s)) return `'${s}`;
  return s;
}

const cellule = (s) => (/[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);

export function lignesCsv(lignes, colonnesEnPremier = []) {
  const plates = lignes.map((l) => aplatir(l));
  const cles = [];
  const vues = new Set();
  [...colonnesEnPremier, ...plates.flatMap((p) => Object.keys(p))].forEach((k) => {
    if (!vues.has(k) && k !== "_id" && plates.some((p) => k in p)) { vues.add(k); cles.push(k); }
  });
  const entete = cles.map((k) => cellule(LIBELLES[k] || k)).join(";");
  const corps = plates.map((p) => cles.map((k) => cellule(valeur(p[k]))).join(";"));
  return [entete, ...corps].join("\r\n");
}

export function telechargerCsv(nom, lignes, colonnesEnPremier) {
  const contenu = "﻿" + lignesCsv(lignes, colonnesEnPremier);
  const url = URL.createObjectURL(new Blob([contenu], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  const jour = new Date();
  a.download = `${nom}-${jour.getFullYear()}-${deux(jour.getMonth() + 1)}-${deux(jour.getDate())}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// Récupère toutes les pages d'une liste paginée ({items, pages}) avec les
// filtres en cours — l'export porte sur toute la sélection, pas la page vue.
export async function toutesLesPages(url, params, taillePage = 200) {
  const premiere = (await api.get(url, { params: { ...params, page: 1, page_size: taillePage } })).data;
  const items = [...(premiere.items || [])];
  const reste = [];
  for (let p = 2; p <= (premiere.pages || 1); p += 1) reste.push(p);
  // 4 pages à la fois : rapide sans surcharger le serveur.
  for (let i = 0; i < reste.length; i += 4) {
    const lot = await Promise.all(reste.slice(i, i + 4).map((p) =>
      api.get(url, { params: { ...params, page: p, page_size: taillePage } }).then((r) => r.data.items || [])));
    lot.forEach((l) => items.push(...l));
  }
  return items;
}

// Jour (AAAA-MM-JJ, heure de Paris) d'une date ISO ou Meta (« …+0000 »).
export function jourParis(valeur) {
  if (!valeur) return "";
  const s = String(valeur).replace(/([+-]\d{2})(\d{2})$/, "$1:$2");
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? s.slice(0, 10) : d.toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" });
}

// Filtre « Du / Au » côté écran (bornes incluses, vides = pas de limite).
export function dansPeriode(valeur, du, au) {
  if (!du && !au) return true;
  const j = jourParis(valeur);
  if (!j) return false;
  return (!du || j >= du) && (!au || j <= au);
}
