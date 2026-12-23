// Devis par formation (2026-12-23) : modèle intégré au générateur de la
// Bibliothèque PDF (backend/services/devis_formation.py). Le contenu vient de
// la formation et de sa fiche (objectifs, programme, durée, prix) ; l'agent
// complète le bénéficiaire, la session, le financeur et le montant demandé.
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

function Champ({ label, children, full }) {
  return (
    <div className={full ? "sm:col-span-2" : ""}>
      <label className="text-xs text-gray-500 block mb-1">{label}</label>
      {children}
    </div>
  );
}

export default function DevisFormationForm({ ctx, setCtx, dossiers, onDossier }) {
  const [formations, setFormations] = useState([]);
  const [formules, setFormules] = useState([]);
  const [financeurs, setFinanceurs] = useState([]);
  const [recherche, setRecherche] = useState("");
  const [dossierId, setDossierId] = useState("");

  useEffect(() => {
    api.get("/formations", { params: { active_only: true } }).then((r) => setFormations(r.data)).catch(() => {});
  }, []);

  const set = (k) => (e) => setCtx((c) => ({ ...c, [k]: e?.target ? e.target.value : e }));

  // Changement de formation / formule : on reprend intitulé, durée, prix,
  // objectifs… de la formation (les champs du bénéficiaire sont gardés).
  const charger = async (formationId, formule) => {
    if (!formationId) return;
    const { data } = await api.get("/documents-generated/devis/valeurs", { params: { formation_id: formationId, formule: formule || undefined } });
    setFormules(data.formules || []);
    setFinanceurs(data.financeurs || []);
    setCtx((c) => ({ ...c, formation_id: formationId, formule: formule || "", ...data.valeurs,
      financeur: c.financeur || data.financeurs?.[0] || "" }));
  };

  const choisirDossier = (d) => {
    setDossierId(d.id);
    onDossier?.(d);
    const s = d.stage;
    setCtx((c) => ({
      ...c,
      candidat_nom: d.student_name || c.candidat_nom,
      candidat_email: d.student_email || c.candidat_email,
      candidat_telephone: d.student_phone || c.candidat_telephone,
      ...(s ? { date_debut: s.date_debut || "", date_fin: s.date_fin || "",
        lieu: [s.lieu_adresse, s.lieu_ville].filter(Boolean).join(", ") } : {}),
    }));
    const f = formations.find((x) => x.id === d.formation_id) || formations.find((x) => x.title === d.formation_title);
    if (f && f.id !== ctx.formation_id) charger(f.id);
  };

  const trouves = (dossiers || []).filter((d) => recherche && (d.student_name || "").toLowerCase().includes(recherche.toLowerCase())).slice(0, 8);
  const prix = parseFloat(String(ctx.prix || "").replace(",", "."));
  const finance = parseFloat(String(ctx.montant_finance || "").replace(",", "."));

  return (
    <div className="space-y-4" data-testid="devis-form">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <Champ label="Formation">
          <Select value={ctx.formation_id || ""} onValueChange={(v) => charger(v)}>
            <SelectTrigger data-testid="devis-formation"><SelectValue placeholder="Choisir la formation" /></SelectTrigger>
            <SelectContent>
              {formations.map((f) => <SelectItem key={f.id} value={f.id}>{f.title}</SelectItem>)}
            </SelectContent>
          </Select>
        </Champ>
        {formules.length > 0 && (
          <Champ label="Formule">
            <Select value={ctx.formule || "base"} onValueChange={(v) => charger(ctx.formation_id, v === "base" ? "" : v)}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="base">Tarif de base</SelectItem>
                {formules.map((f) => <SelectItem key={f.cle} value={f.cle}>{f.libelle} — {f.prix} €</SelectItem>)}
              </SelectContent>
            </Select>
          </Champ>
        )}
      </div>

      {ctx.formation_id && (
        <>
          <div>
            <label className="text-sm font-medium">Bénéficiaire</label>
            <Input className="mt-1" placeholder="Remplir depuis un dossier : rechercher un apprenant…" value={recherche} onChange={(e) => setRecherche(e.target.value)} />
            {trouves.length > 0 && (
              <div className="border border-gray-200 rounded-md divide-y mt-1 max-h-36 overflow-y-auto">
                {trouves.map((d) => (
                  <button key={d.id} type="button" onClick={() => { choisirDossier(d); setRecherche(""); }}
                    className={`w-full text-left px-3 py-1.5 text-sm hover:bg-gray-50 ${dossierId === d.id ? "bg-[#d4af37]/10" : ""}`}>
                    {d.student_name} <span className="text-xs text-gray-400">{d.formation_title}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Champ label="Nom et prénom"><Input value={ctx.candidat_nom || ""} onChange={set("candidat_nom")} data-testid="devis-candidat" /></Champ>
            <Champ label="Identifiant France Travail"><Input value={ctx.identifiant_france_travail || ""} onChange={set("identifiant_france_travail")} placeholder="ex. 1234567A" /></Champ>
            <Champ label="Date de naissance"><Input type="date" value={ctx.candidat_date_naissance || ""} onChange={set("candidat_date_naissance")} /></Champ>
            <Champ label="Téléphone"><Input value={ctx.candidat_telephone || ""} onChange={set("candidat_telephone")} /></Champ>
            <Champ label="Adresse" full><Input value={ctx.candidat_adresse || ""} onChange={set("candidat_adresse")} /></Champ>
            <Champ label="Email" full><Input value={ctx.candidat_email || ""} onChange={set("candidat_email")} /></Champ>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Champ label="Début de session"><Input type="date" value={ctx.date_debut || ""} onChange={set("date_debut")} /></Champ>
            <Champ label="Fin de session"><Input type="date" value={ctx.date_fin || ""} onChange={set("date_fin")} /></Champ>
            <Champ label="Lieu"><Input value={ctx.lieu || ""} onChange={set("lieu")} placeholder="Épinay-sur-Seine ou Creil" /></Champ>
            <Champ label="Horaires"><Input value={ctx.horaires || ""} onChange={set("horaires")} placeholder="ex. 9h-17h, du lundi au vendredi" /></Champ>
            <Champ label="Durée (heures)"><Input value={ctx.duree_heures ?? ""} onChange={set("duree_heures")} /></Champ>
            <Champ label="Modalité"><Input value={ctx.modalite || ""} onChange={set("modalite")} /></Champ>
            <Champ label="Intitulé" full><Input value={ctx.intitule || ""} onChange={set("intitule")} /></Champ>
            <Champ label="Certification / diplôme visé"><Input value={ctx.certification || ""} onChange={set("certification")} /></Champ>
            <Champ label="Code RNCP / RS (si connu)"><Input value={ctx.code_certification || ""} onChange={set("code_certification")} placeholder="ex. RS1234" /></Champ>
            <Champ label="Objectifs" full><Textarea rows={2} value={ctx.objectifs || ""} onChange={set("objectifs")} /></Champ>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Champ label="Financeur">
              <Select value={ctx.financeur || ""} onValueChange={set("financeur")}>
                <SelectTrigger data-testid="devis-financeur"><SelectValue placeholder="Choisir" /></SelectTrigger>
                <SelectContent>{financeurs.map((f) => <SelectItem key={f} value={f}>{f}</SelectItem>)}</SelectContent>
              </Select>
            </Champ>
            <Champ label="Précision (agence, conseiller…)"><Input value={ctx.financeur_detail || ""} onChange={set("financeur_detail")} /></Champ>
            <Champ label="Prix de la formation (€)"><Input value={ctx.prix ?? ""} onChange={set("prix")} data-testid="devis-prix" /></Champ>
            <Champ label="Montant demandé au financeur (€)">
              <Input value={ctx.montant_finance || ""} onChange={set("montant_finance")} placeholder={ctx.financeur === "Financement personnel" ? "0" : "vide = la totalité"} />
            </Champ>
            <Champ label="Mention sous l'intitulé"><Input value={ctx.frais_examen || ""} onChange={set("frais_examen")} placeholder="ex. frais d'examen inclus" /></Champ>
            <Champ label="Validité (jours)"><Input value={ctx.validite_jours || "30"} onChange={set("validite_jours")} /></Champ>
            <Champ label="Observations (facultatif)" full><Textarea rows={2} value={ctx.observations || ""} onChange={set("observations")} /></Champ>
          </div>
          {!Number.isNaN(prix) && (
            <p className="text-xs text-gray-500">
              Reste à charge du bénéficiaire : {(prix - (Number.isNaN(finance) ? (ctx.financeur === "Financement personnel" ? 0 : prix) : finance)).toFixed(2)} €.
              Le numéro de devis est attribué à la génération.
            </p>
          )}
        </>
      )}
    </div>
  );
}
