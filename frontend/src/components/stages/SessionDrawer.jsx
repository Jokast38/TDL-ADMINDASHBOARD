import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { toast } from "sonner";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import { Calendar, MapPin, Users, PencilSimple, Trash, Lock, LockOpen, FolderOpen, Copy, PenNib, ChalkboardTeacher } from "@phosphor-icons/react";
import FillGauge from "./FillGauge";
import EmargementPanel from "./EmargementPanel";
import FormateursDialog from "./FormateursDialog";
import { extractCreneau, placesRestantes, fillRatio, displayStatus } from "./stageHelpers";
import SessionBilan from "./SessionBilan";

const STATUT_LABELS = { planifie: "Planifié", en_cours: "En cours", complet: "Complet", termine: "Terminé", annule: "Annulé" };


// Panneau de détail d'une session, presque plein écran depuis le 2026-12-07 :
// infos + actions à gauche, compte rendu des inscrits (SessionBilan) à droite.
// Le bouton "Modifier" délègue au formulaire existant (onEdit), qui reste la
// même Dialog qu'avant (aucune logique métier réécrite).
export default function SessionDrawer({ stage, onClose, animateurs, onEdit, onToggleLock, onDelete, onDuplicate, onDownloadAnts, onStageUpdated }) {
  const [deleting, setDeleting] = useState(false);
  const [acces, setAcces] = useState(null);
  const [savingAcces, setSavingAcces] = useState(false);
  const [emargementOpen, setEmargementOpen] = useState(false);
  const [formateursOpen, setFormateursOpen] = useState(false);

  useEffect(() => { setAcces(stage?.acces_formateur || null); }, [stage]);

  // Accès formateur (backend core/session_access.py) : l'équipe ouvre ou
  // ferme la session pour aujourd'hui ; sinon ouverture à 8h30, fermeture à
  // 16h45 (heure de Paris).
  const setFormateurAccess = async (action) => {
    setSavingAcces(true);
    try {
      const { data } = await api.post(`/stages/${stage.id}/acces`, { action });
      setAcces(data);
      toast.success(action === "ouvrir" ? "Session ouverte aux formateurs" : "Session fermée aux formateurs");
    } catch (e) {
      toast.error(e.response?.data?.detail || "Erreur");
    } finally {
      setSavingAcces(false);
    }
  };

  if (!stage) return null;
  const s = stage;
  const creneau = s.creneau || extractCreneau(s.notes);
  const rest = placesRestantes(s);
  const ratio = fillRatio(s);
  const status = displayStatus(s);
  const locked = s.statut === "complet";
  const isPast = (s.date_fin || s.date_debut) < new Date().toISOString().slice(0, 10);
  const animNames = (s.animateur_ids?.length ? s.animateur_ids : (s.animateur_id ? [s.animateur_id] : []))
    .map((id) => animateurs.find((a) => a.id === id)?.name)
    .filter(Boolean);

  return (
    <Sheet open={!!stage} onOpenChange={(v) => !v && onClose()}>
      <SheetContent className="w-full sm:max-w-[min(1280px,96vw)] overflow-y-auto" data-testid="stage-drawer">
        <SheetHeader>
          <SheetTitle className="pr-6">{s.formation_titre}</SheetTitle>
        </SheetHeader>

        <div className="grid lg:grid-cols-[300px_minmax(0,1fr)] gap-6 mt-4">
          <div className="space-y-4 text-sm print:hidden">
          <div className="flex items-center flex-wrap gap-1.5">
            <Badge variant="outline">{STATUT_LABELS[status] || status}</Badge>
            {creneau && <Badge variant="outline">{creneau === "JOUR" ? "☀️ Jour" : "🌙 Soir"} {s.heure_debut}–{s.heure_fin}</Badge>}
          </div>

          <p className="flex items-center gap-1.5 text-gray-600"><Calendar size={14} /> {s.date_debut} → {s.date_fin}</p>
          <p className="flex items-center gap-1.5 text-gray-600"><MapPin size={14} /> {s.lieu_ville || "Lieu non précisé"}</p>

          <FillGauge inscrits={s.nb_inscrits || 0} capacite={s.capacite_max || 0} ratio={ratio} enAttente={s.nb_en_attente || 0} />
          <p className="text-xs text-gray-500">{rest} place(s) restante(s){s.external_reserved ? ` (${s.external_reserved} réservée(s) ailleurs)` : ""}</p>

          <div className="flex items-center justify-between gap-2">
            <p className="text-xs text-gray-600">Formateur(s) : {animNames.length ? animNames.join(", ") : (s.animateur_ids?.length ? `${s.animateur_ids.length} placé(s)` : "aucun")}</p>
            <Button size="sm" variant="outline" className="h-7 text-xs shrink-0" onClick={() => setFormateursOpen(true)} data-testid="stage-drawer-formateurs">
              <ChalkboardTeacher size={13} className="mr-1" /> Changer
            </Button>
          </div>

          {acces && (
            <div className={`border rounded-md p-3 space-y-2 ${acces.ouvert ? "border-[#0B7238] bg-[#0B7238]/5" : "border-gray-200 bg-gray-50"}`} data-testid="stage-drawer-acces">
              <p className="flex items-center gap-1.5 text-xs font-semibold">
                <ChalkboardTeacher size={14} /> Accès formateur :
                <span className={acces.ouvert ? "text-[#0B7238]" : "text-gray-600"}>{acces.ouvert ? "ouvert" : "fermé"}</span>
              </p>
              <p className="text-xs text-gray-500">
                {acces.message}{acces.par ? ` (par ${acces.par})` : ""}
              </p>
              {["en_attente", "ouverte_auto", "ouverte_agent", "fermee_agent"].includes(acces.raison) && (
                <div className="flex gap-2">
                  {!acces.ouvert ? (
                    <Button size="sm" onClick={() => setFormateurAccess("ouvrir")} disabled={savingAcces}
                      className="bg-[#0B7238] hover:bg-[#0a5e2e] text-white" data-testid="stage-drawer-acces-ouvrir">
                      <LockOpen size={13} className="mr-1" /> Ouvrir la session
                    </Button>
                  ) : (
                    <Button size="sm" variant="outline" onClick={() => setFormateurAccess("fermer")} disabled={savingAcces}
                      data-testid="stage-drawer-acces-fermer">
                      <Lock size={13} className="mr-1" /> Fermer la session
                    </Button>
                  )}
                </div>
              )}
            </div>
          )}

          <div className="flex flex-wrap gap-2 pt-2 border-t border-gray-100">
            <Button size="sm" variant="outline" onClick={() => setEmargementOpen(true)} data-testid="stage-drawer-emargement">
              <PenNib size={13} className="mr-1" /> Émargement
            </Button>
            <Button size="sm" variant="outline" onClick={() => onEdit(s)} data-testid="stage-drawer-edit">
              <PencilSimple size={13} className="mr-1" /> Modifier
            </Button>
            <Button size="sm" variant="outline" onClick={() => onDuplicate(s)} data-testid="stage-drawer-duplicate">
              <Copy size={13} className="mr-1" /> Dupliquer
            </Button>
            <Button size="sm" variant="outline" onClick={() => onToggleLock(s)} data-testid="stage-drawer-lock">
              {locked ? <LockOpen size={13} className="mr-1" /> : <Lock size={13} className="mr-1" />}
              {locked ? "Déverrouiller" : "Verrouiller"}
            </Button>
            {isPast && (
              <Button size="sm" variant="outline" onClick={() => onDownloadAnts(s)} data-testid="stage-drawer-ants">
                <FolderOpen size={13} className="mr-1" /> Dossier ANTS
              </Button>
            )}
            {/* Suppression : admin et responsable d'admission seulement (2026-12-28),
                sinon onDelete est null et le bouton n'apparaît pas. */}
            {onDelete && <AlertDialog open={deleting} onOpenChange={setDeleting}>
              <AlertDialogTrigger asChild>
                <Button size="sm" variant="outline" className="text-red-600 border-red-200 hover:bg-red-50" data-testid="stage-drawer-delete">
                  <Trash size={13} className="mr-1" /> Supprimer
                </Button>
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>Supprimer cette session ?</AlertDialogTitle>
                  <AlertDialogDescription>
                    La session et ses émargements disparaîtront du planning (une copie est archivée).
                    Impossible s'il reste des inscrits : déplace-les ou annule leur inscription d'abord.
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>Annuler</AlertDialogCancel>
                  <AlertDialogAction onClick={() => onDelete(s.id)} className="bg-red-600 hover:bg-red-700">Supprimer</AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>}
          </div>

          </div>

          <div className="min-w-0">
            <p className="flex items-center gap-1.5 text-sm font-semibold mb-3"><Users size={15} /> Compte rendu des inscrits</p>
            <SessionBilan stage={s} refreshKey={`${s.nb_inscrits}-${s.capacite_max}-${s.statut}`} />
          </div>
        </div>
      </SheetContent>

      <Dialog open={emargementOpen} onOpenChange={setEmargementOpen}>
        <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto" data-testid="stage-emargement-dialog">
          <DialogHeader><DialogTitle>Émargement — {s.formation_titre}</DialogTitle></DialogHeader>
          <p className="text-xs text-gray-500">
            Faire émarger un apprenant sur cet écran reste possible à tout moment (régularisation). La demande de signature à distance n'est possible que pendant que la session est ouverte : une fois fermée, il est trop tard pour que l'apprenant signe.
          </p>
          {emargementOpen && <EmargementPanel stage={s} today={acces?.jour} />}
        </DialogContent>
      </Dialog>
      <FormateursDialog stage={s} open={formateursOpen} onClose={() => setFormateursOpen(false)} onSaved={(updated) => onStageUpdated?.(updated)} />
    </Sheet>
  );
}
