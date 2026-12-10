import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { UserPlus, MagnifyingGlass } from "@phosphor-icons/react";
import { api } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

const sansAccents = (s) => (s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

function aujourdhui() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

// Inscrits d'une session, dans « Modifier la session » (2026-12-10) :
// permet d'ajouter un inscrit oublié (venu sur place sans être saisi), même
// quand la session est passée. Le serveur le place alors directement, sans
// quota ni convocation (voir assign_inscription_stage).
export default function AjouterInscritsSession({ stage, onChange }) {
  const [inscriptions, setInscriptions] = useState([]);
  const [q, setQ] = useState("");
  const [enCours, setEnCours] = useState(null);

  const charger = useCallback(() => {
    if (!stage?.id) return;
    api.get(`/stages/${stage.id}/inscrits`).then((r) => setInscriptions(r.data || [])).catch(() => {});
  }, [stage?.id]);
  useEffect(() => { charger(); }, [charger]);

  const passee = (stage?.date_fin || stage?.date_debut || "9999").slice(0, 10) < aujourdhui();
  const actives = inscriptions.filter((i) => i.status !== "annule" && i.status !== "annulee");
  const surSession = actives.filter((i) => i.stage_id === stage?.id);
  const candidats = useMemo(() => {
    const t = sansAccents(q.trim());
    if (t.length < 2) return [];
    const chiffres = q.replace(/\D/g, "");
    return actives
      .filter((i) => i.stage_id !== stage?.id)
      .filter((i) => sansAccents(i.student_name).includes(t) || sansAccents(i.student_email).includes(t)
        || (chiffres.length >= 4 && (i.student_phone || "").replace(/\D/g, "").includes(chiffres)))
      .slice(0, 8);
  }, [q, actives, stage?.id]);

  const ajouter = async (i) => {
    if (i.stage_id && !window.confirm(`${i.student_name} est déjà sur une autre session (${i.stage_titre || "autre date"}). Le déplacer sur celle-ci ?`)) return;
    setEnCours(i.id);
    try {
      await api.put(`/inscriptions/${i.id}/stage`, { stage_id: stage.id });
      toast.success(`${i.student_name} ajouté(e) à la session`);
      setQ("");
      charger();
      onChange?.();
    } catch (e) {
      toast.error(e.response?.data?.detail || "Erreur");
    } finally {
      setEnCours(null);
    }
  };

  if (!stage) return null;
  return (
    <div className="sm:col-span-2 border-t border-gray-200 pt-4 mt-1" data-testid="stage-inscrits">
      <label className="text-sm font-medium flex items-center gap-1.5"><UserPlus size={14} /> Inscrits de la session ({surSession.length})</label>
      <p className="text-xs text-gray-400 mb-2">
        Un inscrit a été oublié (venu sur place sans être saisi) ? Cherchez-le et ajoutez-le
        {passee ? " : la session est passée, il est ajouté sans quota et sans convocation." : "."}
        {" "}S'il n'a pas encore d'inscription, créez-la d'abord dans Inscriptions → « Inscrire sur place ».
      </p>
      {surSession.length > 0 && (
        <div className="flex flex-wrap gap-1.5 mb-3">
          {surSession.map((i) => (
            <span key={i.id} className="text-xs px-2 py-1 rounded-md border border-gray-200 bg-gray-50">{i.student_name}</span>
          ))}
        </div>
      )}
      <div className="relative">
        <MagnifyingGlass size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400" />
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Nom, email ou téléphone de l'inscrit..." className="pl-8" data-testid="stage-inscrits-recherche" />
      </div>
      {q.trim().length >= 2 && (
        <div className="mt-2 border border-gray-200 rounded-md divide-y divide-gray-100">
          {candidats.map((i) => (
            <div key={i.id} className="flex items-center justify-between gap-2 px-3 py-2 text-sm">
              <div className="min-w-0">
                <p className="font-medium truncate">{i.student_name}</p>
                <p className="text-xs text-gray-500 truncate">
                  {[i.student_phone, i.student_email?.endsWith(".invalid") ? null : i.student_email].filter(Boolean).join(" · ")}
                  {i.stage_id ? ` · déjà sur une autre session` : " · sans session"}
                </p>
              </div>
              <Button type="button" size="sm" variant="outline" disabled={enCours === i.id} onClick={() => ajouter(i)} data-testid={`stage-ajouter-${i.id}`}>
                {enCours === i.id ? "..." : "Ajouter"}
              </Button>
            </div>
          ))}
          {!candidats.length && (
            <p className="px-3 py-2 text-xs text-gray-500">Aucune inscription trouvée pour cette formation. Créez-la d'abord dans Inscriptions → « Inscrire sur place », puis revenez ici.</p>
          )}
        </div>
      )}
    </div>
  );
}
