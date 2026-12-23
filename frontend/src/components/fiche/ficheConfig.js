// Données communes aux fiches formation au design d'Ayoub (maquettes du
// 18/12/2026, reprises le 21/12) : centres, menu, pied de page et liste du
// formulaire « Réservez votre formation en ligne ».
import { SILVER_URL } from "@/constants/elearningVtc";

export const TEL = "01 80 90 72 49";
export const TEL_HREF = "+33180907249";

export const CENTRES = [
  {
    id: "epinay", label: "Épinay-sur-Seine (93)", name: "TDL Formation Épinay-sur-Seine",
    address: "59 Avenue Joffre, Village Auto", postalCode: "93800", city: "Épinay-sur-Seine",
    hours: "Lun–Ven 9h–18h · Sam 10h–17h", mapQuery: "59 Avenue Joffre, 93800 Épinay-sur-Seine",
    match: /[ée]pinay/i,
  },
  {
    id: "creil", label: "Creil (60)", name: "TDL Formation Creil",
    address: "27 Place Saint-Médard", postalCode: "60100", city: "Creil",
    hours: `Renseignements : ${TEL}`, mapQuery: "27 Place Saint-Médard, 60100 Creil",
    match: /creil/i,
  },
];

// Centres d'une fiche (champ « centres » du JSON, ex. CACES = Épinay seul).
export const centresDe = (ids) => (ids?.length ? CENTRES.filter((c) => ids.includes(c.id)) : CENTRES);

export const centreDeVille = (ville) => CENTRES.find((c) => c.match.test(ville || "")) || null;

// Formulaire de réservation : chaque « type » pointe vers la vraie formation
// (slug) et, s'il y a lieu, la formule. Le prix affiché vient de la base ;
// `prix` ne sert que si la formation est introuvable.
export const RESA_FORMATIONS = [
  {
    id: "vtc", tab: "VTC", title: "Formation VTC", interest: "VTC_TAXI",
    types: [
      { label: "Formation initiale VTC", slug: "formation-vtc", prix: 1650 },
      { label: "Formation VTC en ligne – Silver", externe: SILVER_URL, prix: 199 },
      { label: "Formation VTC en ligne – Gold", slug: "formation-vtc-en-ligne", formule: "gold", prix: 790 },
      { label: "Formation VTC en ligne – Platinum", slug: "formation-vtc-en-ligne", formule: "platinum", prix: 1450 },
      { label: "Formation continue VTC", slug: "formation-continue-vtc", prix: 200 },
      { label: "Passerelle Taxi → VTC", slug: "formation-passerelle-taxi-vtc", prix: 790 },
    ],
  },
  {
    id: "taxi", tab: "Taxi", title: "Formation Taxi initiale", interest: "VTC_TAXI",
    types: [
      { label: "Formation initiale Taxi", slug: "formation-taxi-initiale", prix: 1490 },
      { label: "Formation continue Taxi", slug: "formation-continue-taxi", prix: 200 },
      { label: "Passerelle VTC → Taxi", slug: "formation-passerelle-vtc-vers-taxi", prix: 790 },
      { label: "Mobilité Taxi banlieue", slug: "formation-mobilite-taxi-banlieue-60-75-92-93-95", prix: 390 },
    ],
  },
  {
    // CACES : seulement à Épinay-sur-Seine (Ayoub, 22/12/2026).
    id: "caces", tab: "CACES", title: "CACES (chariot élévateur, engins de chantier)", interest: "CACES", centres: ["epinay"],
    types: [
      { label: "R489 – Pack 1B + 3 + 5", slug: "caces-r489-cat-3-chariot-elevateur", formule: "pack_3_categories", prix: 1190 },
      { label: "R489 – 1 catégorie (1B, 3 ou 5)", slug: "caces-r489-cat-3-chariot-elevateur", formule: "une_categorie", prix: 790 },
      { label: "R489 – Recyclage", slug: "caces-r489-cat-3-chariot-elevateur", formule: "recyclage", prix: 890 },
      { label: "R482 – Engins de chantier", slug: "caces-r482-engins-de-chantier", prix: 850 },
    ],
  },
  {
    id: "ssiap", tab: "SSIAP", title: "SSIAP 1 – Agent de sécurité incendie", interest: "SSIAP",
    types: [
      { label: "SSIAP 1 – Formation initiale", slug: "ssiap-1-agent-de-securite-incendie", prix: 980 },
      { label: "SSIAP 2 – Chef d'équipe", slug: "ssiap-2-chef-dequipe-securite-incendie", prix: null },
      { label: "SSIAP 3 – Chef de service", slug: "ssiap-3-chef-de-service-securite-incendie", prix: null },
    ],
  },
  {
    id: "ecsr", tab: "ECSR", title: "ECSR – Moniteur auto-école", interest: "ECSR",
    types: [{ label: "Titre pro ECSR", slug: "ecsr-enseignant-de-la-conduite-et-de-la-securite-routiere", prix: 6990 }],
  },
  {
    id: "points", tab: "Points", title: "Récupération de points de permis", interest: "PERMIS",
    types: [
      { label: "Stage volontaire", slug: "recuperation-points-de-permis", prix: 200 },
      { label: "Stage obligatoire (lettre 48N)", slug: "recuperation-points-de-permis", prix: 200 },
    ],
  },
  {
    id: "permis", tab: "Auto-école", title: "Permis B", interest: "AUTO_ECOLE",
    types: [{ label: "Permis B", prix: null }],
  },
  {
    id: "vente", tab: "Vente", title: "Conseiller de vente", interest: "VENTE",
    types: [{ label: "Titre professionnel Conseiller de vente", slug: "titre-professionnel-conseiller-de-vente", prix: null }],
  },
];

export const FINANCEMENTS = ["Personnel", "CPF", "France Travail", "Employeur / OPCO", "À définir avec un conseiller"];
export const MAX_PARTICIPANTS = 10;

const lien = (slug) => `/formations/${slug}`;

export const MENU = [
  {
    id: "formations", label: "Formations",
    columns: [
      {
        title: "Transport de personnes",
        links: [
          { label: "Formation VTC", href: lien("formation-vtc") },
          { label: "Formation Taxi", href: lien("formation-taxi-initiale") },
          { label: "Formation continue VTC / Taxi", href: lien("formation-continue-vtc") },
        ],
      },
      {
        title: "Autres formations",
        links: [
          { label: "CACES", href: lien("caces-r489-cat-3-chariot-elevateur") },
          { label: "SSIAP", href: lien("ssiap-1-agent-de-securite-incendie") },
          { label: "ECSR – Moniteur auto-école", href: lien("ecsr-enseignant-de-la-conduite-et-de-la-securite-routiere") },
          { label: "Récupération de points", href: lien("recuperation-points-de-permis") },
          { label: "Conseiller de vente", href: lien("titre-professionnel-conseiller-de-vente") },
        ],
      },
    ],
    footer: { label: "Voir toutes les formations", href: "/formations" },
  },
  {
    id: "centres", label: "Nos centres",
    columns: [
      { title: "Nos centres", links: [{ label: "Épinay-sur-Seine (93)", href: "/contact" }, { label: "Creil (60)", href: "/contact" }] },
      {
        title: "Proche de chez vous",
        links: [
          { label: "Formation VTC 93", href: lien("formation-vtc") },
          { label: "Formation VTC 95", href: lien("formation-vtc") },
          { label: "Formation VTC Créteil", href: lien("formation-vtc") },
          { label: "Formation VTC Creil / Oise", href: lien("formation-vtc") },
        ],
      },
    ],
  },
  { id: "financement", label: "Financement", href: "#financement" },
  { id: "blog", label: "Blog", href: "/blog" },
  { id: "contact", label: "Contact", href: "/contact" },
];

export const PIED_FORMATIONS = [
  { label: "Formation VTC", href: lien("formation-vtc") },
  { label: "Formation Taxi initiale", href: lien("formation-taxi-initiale") },
  { label: "CACES (chariot élévateur, engins de chantier)", href: lien("caces-r489-cat-3-chariot-elevateur") },
  { label: "SSIAP 1 – Agent de sécurité incendie", href: lien("ssiap-1-agent-de-securite-incendie") },
  { label: "ECSR – Moniteur auto-école", href: lien("ecsr-enseignant-de-la-conduite-et-de-la-securite-routiere") },
  { label: "Récupération de points de permis", href: lien("recuperation-points-de-permis") },
  { label: "Permis B", href: "/contact" },
  { label: "Conseiller de vente", href: lien("titre-professionnel-conseiller-de-vente") },
];

export const PIED_VILLES = [
  { label: "Formation VTC Épinay-sur-Seine", href: lien("formation-vtc") },
  { label: "Formation VTC 93", href: lien("formation-vtc") },
  { label: "Formation VTC 95", href: lien("formation-vtc") },
  { label: "Formation VTC Creil / Oise", href: lien("formation-vtc") },
  { label: "Rattrapage de points Créteil", href: lien("recuperation-points-de-permis") },
];

// « 2027-01-11 » -> « 11 janvier 2027 »
export function dateLongue(iso) {
  if (!iso) return "";
  const d = new Date(`${iso.slice(0, 10)}T00:00:00`);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric" });
}

// Session de l'agenda (/stages/public/available) -> format des maquettes.
export function sessionFiche(s) {
  const places = typeof s.places_restantes === "number" ? s.places_restantes : null;
  return {
    id: s.id,
    start: dateLongue(s.date_debut),
    end: dateLongue(s.date_fin || s.date_debut),
    hours: s.heure_debut && s.heure_fin ? `${s.heure_debut}–${s.heure_fin}` : "",
    startISO: (s.date_debut || "").slice(0, 10),
    endISO: (s.date_fin || s.date_debut || "").slice(0, 10),
    status: places === null ? "open" : places <= 0 ? "full" : places <= 3 ? "few" : "open",
  };
}

export const libelleSession = (s) => `Du ${s.start} au ${s.end}${s.hours ? ` (${s.hours})` : ""}`;

export const euros = (n) => `${Number(n).toLocaleString("fr-FR")} €`;
