import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { LockOpen, ClockCounterClockwise } from "@phosphor-icons/react";
import { formatDateFR } from "@/lib/dateFormat";
import { toast } from "sonner";

// Réouverture d'un émargement après l'horaire (2026-12-22) : le formateur la
// demande, l'Admin CACES (sessions CACES) ou l'équipe l'accorde pour quelques
// heures. Backend : routers/emargement_reouvertures.py.

const errorDetail = (e, fallback) => e.response?.data?.detail || fallback;
const parisToday = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" });
const RAISONS_REOUVRABLES = ["fermee_auto", "fermee_agent", "terminee", "en_attente"];

function joursDe(stage) {
  const d1 = new Date(`${(stage.date_debut || "").slice(0, 10)}T12:00:00Z`);
  const d2 = new Date(`${(stage.date_fin || stage.date_debut || "").slice(0, 10)}T12:00:00Z`);
  const out = [];
  for (let d = d1; d <= d2 && out.length < 60; d = new Date(d.getTime() + 86400000)) out.push(d.toISOString().slice(0, 10));
  return out;
}

// Le formateur peut demander : session non annulée, commencée, et
// émargement fermé (après 16h45, fermée par l'équipe, ou jour passé).
export function peutDemanderReouverture(stage) {
  const acces = stage?.acces_formateur || {};
  if (!stage || stage.statut === "annule" || acces.ouvert) return false;
  return RAISONS_REOUVRABLES.includes(acces.raison) && (stage.date_debut || "").slice(0, 10) <= parisToday();
}

export function DemandeReouvertureButton({ stage, size = "sm", className = "" }) {
  const [open, setOpen] = useState(false);
  const jours = joursDe(stage).filter((j) => j <= parisToday());
  const [jour, setJour] = useState(jours[jours.length - 1] || "");
  const [motif, setMotif] = useState("");
  const [busy, setBusy] = useState(false);
  if (!jours.length) return null;

  const envoyer = async () => {
    setBusy(true);
    try {
      await api.post(`/stages/${stage.id}/reouverture-emargement`, { session_date: jour, motif: motif.trim() || null });
      toast.success("Demande envoyée — vous serez prévenu dès qu'elle est accordée");
      setOpen(false);
      setMotif("");
    } catch (e) {
      toast.error(errorDetail(e, "Demande non envoyée"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Button size={size} variant="outline" className={className} data-testid={`reouverture-demander-${stage.id}`}
        onClick={(e) => { e.stopPropagation(); setOpen(true); }}>
        <ClockCounterClockwise size={14} className="mr-1" /> Demander la réouverture de l'émargement
      </Button>
      {open && (
        <Dialog open onOpenChange={(o) => { if (!o) setOpen(false); }}>
          <DialogContent onClick={(e) => e.stopPropagation()}>
            <DialogHeader><DialogTitle className="font-display">Rouvrir l'émargement</DialogTitle></DialogHeader>
            <p className="text-sm text-gray-600">
              La demande part à {stage.category === "CACES" ? "l'Admin CACES" : "l'équipe TDL"}. Une fois accordée, vous pourrez refaire les signatures de ce jour pendant quelques heures.
            </p>
            <label className="text-xs text-gray-600">Jour à rouvrir
              <Select value={jour} onValueChange={setJour}>
                <SelectTrigger className="mt-1" data-testid="reouverture-jour"><SelectValue /></SelectTrigger>
                <SelectContent>{jours.map((j) => <SelectItem key={j} value={j}>{formatDateFR(j)}</SelectItem>)}</SelectContent>
              </Select>
            </label>
            <Textarea placeholder="Motif (ex. tablette en panne, apprenant arrivé en retard…)" value={motif} maxLength={500}
              onChange={(e) => setMotif(e.target.value)} data-testid="reouverture-motif" />
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setOpen(false)}>Annuler</Button>
              <Button disabled={busy || !jour} onClick={envoyer} className="bg-[#0a0a0a] hover:bg-[#1a1a1a] text-white" data-testid="reouverture-envoyer">
                Envoyer la demande
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}

// Demandes en attente, pour l'Admin CACES et l'équipe des sessions.
// `stageId` : seulement celles d'une session (fiche de session).
export function ReouverturesAValider({ stageId = null, onChange }) {
  const [demandes, setDemandes] = useState([]);
  const [durees, setDurees] = useState({});
  const [busy, setBusy] = useState(null);

  const load = () => api.get("/emargement-reouvertures", { params: { statut: "en_attente", ...(stageId ? { stage_id: stageId } : {}) } })
    .then((r) => setDemandes((r.data || []).filter((d) => d.peut_decider)))
    .catch(() => {});
  useEffect(() => { load(); }, [stageId]); // eslint-disable-line react-hooks/exhaustive-deps

  const decider = async (d, accepter) => {
    let reponse = null;
    if (!accepter) {
      reponse = window.prompt(`Refuser la réouverture demandée par ${d.demande_par} ? Motif (facultatif) :`, "");
      if (reponse === null) return;
    }
    setBusy(d.id);
    try {
      await api.post(`/emargement-reouvertures/${d.id}/decision`, { accepter, duree_heures: Number(durees[d.id] || 2), reponse: reponse || null });
      toast.success(accepter ? `Émargement du ${formatDateFR(d.session_date)} rouvert pour ${d.demande_par}` : "Demande refusée");
      load();
      if (onChange) onChange();
    } catch (e) {
      toast.error(errorDetail(e, "Décision non enregistrée"));
    } finally {
      setBusy(null);
    }
  };

  if (!demandes.length) return null;
  return (
    <Card className="p-4 border border-amber-300 bg-amber-50 rounded-md shadow-none space-y-3" data-testid="reouvertures-a-valider">
      <p className="font-medium text-amber-900 flex items-center gap-2">
        <ClockCounterClockwise size={16} /> Demandes de réouverture d'émargement ({demandes.length})
      </p>
      {demandes.map((d) => (
        <div key={d.id} className="flex flex-wrap items-center justify-between gap-3 border-t border-amber-200 pt-3" data-testid={`reouverture-${d.id}`}>
          <div className="text-sm min-w-0">
            <p><b>{d.demande_par}</b> — émargement du <b>{formatDateFR(d.session_date)}</b></p>
            <p className="text-xs text-gray-600">{d.formation_titre}{d.lieu_ville ? ` · ${d.lieu_ville}` : ""} · demandé le {formatDateFR((d.created_at || "").slice(0, 10))}</p>
            {d.motif && <p className="text-xs text-gray-700 italic mt-0.5">« {d.motif} »</p>}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Select value={String(durees[d.id] || 2)} onValueChange={(v) => setDurees((x) => ({ ...x, [d.id]: v }))}>
              <SelectTrigger className="w-28 h-8 bg-white"><SelectValue /></SelectTrigger>
              <SelectContent>{[1, 2, 4, 8].map((h) => <SelectItem key={h} value={String(h)}>{h} heure{h > 1 ? "s" : ""}</SelectItem>)}</SelectContent>
            </Select>
            <Button size="sm" disabled={busy === d.id} onClick={() => decider(d, true)} className="bg-[#0B7238] hover:bg-[#095c2d] text-white" data-testid={`reouverture-accepter-${d.id}`}>
              <LockOpen size={14} className="mr-1" /> Rouvrir
            </Button>
            <Button size="sm" variant="outline" disabled={busy === d.id} onClick={() => decider(d, false)}>Refuser</Button>
          </div>
        </div>
      ))}
    </Card>
  );
}
