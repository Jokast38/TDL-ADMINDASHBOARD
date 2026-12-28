import { Input } from "@/components/ui/input";

// NOM et Prénom séparés dans les formulaires d'inscription de l'équipe
// (2026-12-28) : un seul champ « Nom prénom » mélangeait l'ordre et créait
// des erreurs dans les dossiers, les attestations et les cartes. Le nom est
// enregistré « Prénom NOM » (NOM en majuscules), comme les formulaires du
// site et la correction d'identité CACES (routers/caces_cartes.py).

export const NOM_PRENOM_VIDE = { nom: "", prenom: "" };

const espaces = (s) => (s || "").split(/\s+/).filter(Boolean).join(" ");

export function formaterPrenom(p) {
  return espaces(p)
    .split(" ")
    .map((mot) => mot.split("-").map((x) => (x ? x[0].toUpperCase() + x.slice(1).toLowerCase() : x)).join("-"))
    .join(" ");
}

export function formaterNom(n) {
  return espaces(n).toUpperCase();
}

export function nomComplet(form) {
  return `${formaterPrenom(form.prenom)} ${formaterNom(form.nom)}`.trim();
}

export function erreurNomPrenom(form) {
  if (!espaces(form.nom)) return "Le NOM est requis";
  if (!espaces(form.prenom)) return "Le prénom est requis";
  return null;
}

// Pré-remplissage depuis un nom déjà saisi d'un bloc (lead, rappel) : les
// mots tout en majuscules sont pris pour le NOM, le reste pour le prénom ;
// sans majuscules, premier mot = prénom. L'agent vérifie et corrige.
export function separerNom(complet, prenom = "", nom = "") {
  if (prenom || nom) return { prenom: prenom || "", nom: nom || "" };
  const mots = espaces(complet).split(" ").filter(Boolean);
  if (!mots.length) return { ...NOM_PRENOM_VIDE };
  const maj = mots.filter((m) => m.length > 1 && m === m.toUpperCase() && /[A-ZÀ-Ý]/.test(m));
  if (maj.length && maj.length < mots.length) {
    return { nom: maj.join(" "), prenom: mots.filter((m) => !maj.includes(m)).join(" ") };
  }
  return { prenom: mots[0], nom: mots.slice(1).join(" ") };
}

export default function NomPrenomChamps({ form, onChange, testid = "insc" }) {
  return (
    <div className="grid grid-cols-2 gap-3">
      <div>
        <label className="text-sm font-medium">NOM *</label>
        <Input value={form.nom || ""} onChange={(e) => onChange({ nom: e.target.value })}
          placeholder="DUPONT" autoComplete="family-name" data-testid={`${testid}-nom`} />
      </div>
      <div>
        <label className="text-sm font-medium">Prénom *</label>
        <Input value={form.prenom || ""} onChange={(e) => onChange({ prenom: e.target.value })}
          placeholder="Jean" autoComplete="given-name" data-testid={`${testid}-prenom`} />
      </div>
    </div>
  );
}
