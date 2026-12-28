import { useEffect, useState } from "react";
import NomPrenomChamps, { erreurNomPrenom, formaterNom, formaterPrenom, nomComplet, separerNom } from "@/components/NomPrenomChamps";
import { api } from "@/lib/api";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import { erreurTelephone } from "@/lib/telephone";
import FormulePicker, { formulesDe, formuleChoisie } from "@/components/FormulePicker";
import CasStagePicker from "@/components/CasStagePicker";
import { estStagePoints } from "@/constants/casStage";
import CacesCategoriesPicker, { isCacesR489 } from "@/components/caces/CacesCategoriesPicker";

// « Inscrire à une formation » depuis une liste de prospects (Leads, Prospects
// Cosmosia — demande du 2026-12-11). Crée l'inscription puis passe le prospect
// en « Inscrit » (qualification), comme le menu de qualification.
export default function LeadEnrollDialog({ open, onOpenChange, lead, source, onEnrolled }) {
  const [formations, setFormations] = useState([]);
  const [form, setForm] = useState({});
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open || formations.length) return;
    api.get("/formations", { params: { active_only: true } }).then(({ data }) => setFormations(data || [])).catch(() => {});
  }, [open, formations.length]);

  useEffect(() => {
    if (open && lead) {
      setForm({
        formation_id: "", ...separerNom(lead.name, lead.prenom || lead.first_name, lead.nom || lead.last_name), email: lead.email || "", phone: lead.phone || "", notes: "",
        formule: "", cas_stage: "", caces_categories: [], date_naissance: "",
      });
    }
  }, [open, lead]);

  const formation = formations.find((f) => f.id === form.formation_id);
  const caces = isCacesR489(formation);
  const points = estStagePoints(formation);

  const submit = async () => {
    if (!form.formation_id) return toast.error("Choisissez une formation");
    const errNom = erreurNomPrenom(form);
    if (errNom) return toast.error(errNom);
    if (!form.email.trim()) return toast.error("Un email est requis pour créer l'inscription");
    const errTel = erreurTelephone(form.phone);
    if (errTel) return toast.error(errTel);
    if (points && !form.cas_stage) return toast.error("Indiquez le cas du stage (n°1 à n°4)");
    if (caces && !form.caces_categories.length) return toast.error("Choisissez au moins une catégorie CACES");
    setSaving(true);
    try {
      await api.post("/inscriptions", {
        formation_id: form.formation_id,
        student_name: nomComplet(form),
        student_nom: formaterNom(form.nom),
        student_prenom: formaterPrenom(form.prenom),
        student_email: form.email.trim(),
        student_phone: form.phone || null,
        notes: form.notes,
        source: source || undefined,
        formule: form.formule || undefined,
        cas_stage: points ? form.cas_stage : undefined,
        caces_categories: caces ? form.caces_categories : undefined,
        date_naissance: form.date_naissance || undefined,
      });
      toast.success(`${nomComplet(form)} inscrit(e) — ${formation?.title || "formation"}`);
      try {
        await api.put(`/leads/${lead.id}`, { qualification: "inscrit" });
      } catch {
        toast.warning("Inscription créée, mais le prospect n'a pas pu être passé en « Inscrit »");
      }
      onOpenChange(false);
      onEnrolled?.();
    } catch (e) {
      toast.error(e.response?.data?.detail || "Erreur lors de l'inscription");
    } finally {
      setSaving(false);
    }
  };

  const set = (patch) => setForm((f) => ({ ...f, ...patch }));

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader><DialogTitle>Inscrire {lead?.name} à une formation</DialogTitle></DialogHeader>
        <div className="space-y-3 mt-2">
          <div>
            <label className="text-sm font-medium">Formation <span className="text-red-500">*</span></label>
            <Select value={form.formation_id || ""} onValueChange={(v) => set({ formation_id: v, formule: "", cas_stage: "", caces_categories: [] })}>
              <SelectTrigger data-testid="lead-enroll-formation"><SelectValue placeholder="Choisir une formation" /></SelectTrigger>
              <SelectContent>
                {formations.map((f) => <SelectItem key={f.id} value={f.id}>{f.title}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          {formulesDe(formation).length > 0 && (
            <div>
              <label className="text-sm font-medium">Formule</label>
              <div className="mt-1"><FormulePicker formation={formation} value={form.formule} onChange={(v) => set({ formule: v })} testId="lead-enroll-formule" /></div>
            </div>
          )}
          {points && (
            <CasStagePicker value={form.cas_stage} onChange={(v) => set({ cas_stage: v })} id="lead-enroll-cas" testId="lead-enroll-cas" label="Cas du stage" />
          )}
          {caces && (
            <>
              <div>
                <label className="text-sm font-medium">Catégories CACES passées <span className="text-red-500">*</span></label>
                <div className="mt-1"><CacesCategoriesPicker value={form.caces_categories} onChange={(v) => set({ caces_categories: v })} formule={formuleChoisie(formation, form.formule)} testId="lead-enroll-caces" /></div>
              </div>
              <div>
                <label className="text-sm font-medium">Date de naissance</label>
                <Input type="date" value={form.date_naissance} onChange={(e) => set({ date_naissance: e.target.value })} />
              </div>
            </>
          )}
          <NomPrenomChamps form={form} onChange={set} testid="lead-dialog" />
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-sm font-medium">Email <span className="text-red-500">*</span></label>
              <Input value={form.email || ""} onChange={(e) => set({ email: e.target.value })} />
              <p className="text-xs text-gray-400 mt-1">Requis pour créer l'inscription et envoyer la confirmation.</p>
            </div>
            <div>
              <label className="text-sm font-medium">Téléphone <span className="text-red-500">*</span></label>
              <Input value={form.phone || ""} onChange={(e) => set({ phone: e.target.value })} />
            </div>
          </div>
          <div>
            <label className="text-sm font-medium">Notes</label>
            <Textarea rows={2} value={form.notes || ""} onChange={(e) => set({ notes: e.target.value })} />
          </div>
        </div>
        <div className="flex justify-end gap-2 mt-4">
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>Annuler</Button>
          <Button onClick={submit} disabled={saving} className="bg-[#0a0a0a] hover:bg-[#1a1a1a] text-white" data-testid="lead-enroll-submit">
            {saving ? "Inscription..." : "Inscrire"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
