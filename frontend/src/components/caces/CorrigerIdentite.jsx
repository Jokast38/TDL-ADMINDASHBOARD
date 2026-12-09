import { useState } from "react";
import { api } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PencilSimple } from "@phosphor-icons/react";
import { toast } from "sonner";

// Correction du nom / prénom d'un candidat par le formateur ou le testeur de
// la session (demande du 2026-12-09) — backend : PUT
// /caces/sessions/{sid}/candidats/{iid}/identite. Repris sur l'inscription,
// la fiche de l'apprenant, son dossier et sa carte CACES.

// « Ruben Stanie DOS SANTOS » -> nom « DOS SANTOS », prénom « Ruben Stanie » :
// les mots en majuscules forment le nom ; sinon, le dernier mot.
export function separerNom(complet) {
  const mots = (complet || "").trim().split(/\s+/).filter(Boolean);
  if (!mots.length) return { nom: "", prenom: "" };
  const maj = mots.filter((m) => m.length > 1 && m === m.toUpperCase() && /[A-Z]/.test(m));
  if (maj.length && maj.length < mots.length) {
    return { nom: maj.join(" "), prenom: mots.filter((m) => !maj.includes(m)).join(" ") };
  }
  return { nom: mots.slice(-1).join(" "), prenom: mots.slice(0, -1).join(" ") };
}

export default function CorrigerIdentite({ stageId, candidat, onSaved, testId }) {
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ nom: "", prenom: "" });
  const [saving, setSaving] = useState(false);

  const ouvrir = () => { setForm(separerNom(candidat.student_name)); setOpen(true); };

  const save = async () => {
    if (!form.nom.trim() || !form.prenom.trim()) return toast.error("Nom et prénom obligatoires");
    setSaving(true);
    try {
      const { data } = await api.put(`/caces/sessions/${stageId}/candidats/${candidat.inscription_id}/identite`, form);
      toast.success(`Nom corrigé : ${data.student_name}`);
      setOpen(false);
      onSaved?.(data);
    } catch (e) {
      toast.error(e.response?.data?.detail || "Correction non enregistrée");
    } finally {
      setSaving(false);
    }
  };

  if (!open) {
    return (
      <Button size="sm" variant="ghost" onClick={ouvrir} className="text-[#0052CC] h-7 px-2" data-testid={testId}>
        <PencilSimple size={13} className="mr-1" /> Corriger nom / prénom
      </Button>
    );
  }
  return (
    <div className="flex flex-wrap items-end gap-2 w-full" data-testid={testId ? `${testId}-form` : undefined}>
      <label className="text-xs text-gray-600">Nom
        <Input value={form.nom} onChange={(e) => setForm({ ...form, nom: e.target.value })} className="h-8 w-44 uppercase" autoFocus />
      </label>
      <label className="text-xs text-gray-600">Prénom(s)
        <Input value={form.prenom} onChange={(e) => setForm({ ...form, prenom: e.target.value })} className="h-8 w-44" />
      </label>
      <Button size="sm" disabled={saving} onClick={save} className="bg-[#0a0a0a] hover:bg-[#1a1a1a] text-white h-8">Enregistrer</Button>
      <Button size="sm" variant="ghost" onClick={() => setOpen(false)} className="h-8">Annuler</Button>
      <p className="text-[11px] text-gray-500 w-full">Comme sur la pièce d'identité. Repris sur l'émargement, l'attestation et la carte CACES.</p>
    </div>
  );
}
