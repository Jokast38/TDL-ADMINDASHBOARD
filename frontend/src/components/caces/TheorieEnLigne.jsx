import { useEffect, useRef, useState } from "react";
import { api } from "@/lib/api";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { QrCode, Copy, DownloadSimple, ArrowsOut, Broadcast, Stop, Timer } from "@phosphor-icons/react";
import { toast } from "sonner";

// Théorie CACES en ligne (2026-12-22) : le testeur ouvre la théorie, montre
// le QR code (ou envoie le lien), chaque candidat choisit son nom sur son
// téléphone et voit son résultat à la soumission. Backend :
// routers/caces_theorie_en_ligne.py.

const errorDetail = async (e, fallback) => {
  const data = e.response?.data;
  if (data instanceof Blob) {
    try { return JSON.parse(await data.text()).detail || fallback; } catch { return fallback; }
  }
  return data?.detail || fallback;
};

export function dureeFR(secondes) {
  if (secondes === null || secondes === undefined) return "—";
  const m = Math.floor(secondes / 60);
  if (m >= 60) return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")} min`;
  return `${m} min ${String(Math.floor(secondes % 60)).padStart(2, "0")} s`;
}

const heure = (iso) => (iso ? new Date(iso).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Paris" }) : "");

export default function TheorieEnLigneCard({ stage, state, isTesteur, onChange }) {
  const enLigne = state.theorie_en_ligne;
  // Testeur ou formateur de la session (demande d'Anas du 2026-12-23).
  const peutOuvrir = state.peut_theorie_en_ligne ?? isTesteur;
  const actif = !!enLigne?.active;
  const [busy, setBusy] = useState(false);
  const [qrUrl, setQrUrl] = useState(null);
  const [grand, setGrand] = useState(false);
  const candidats = state.candidats || [];
  const copies = candidats.filter((c) => c.copie);
  const termines = copies.filter((c) => c.copie.en_ligne?.soumis_le);
  const enCours = copies.filter((c) => c.copie.en_ligne?.debut_le && !c.copie.en_ligne?.soumis_le);

  // Suivi en direct pendant l'épreuve : rechargement toutes les 15 s et
  // notification à chaque copie soumise.
  useEffect(() => {
    if (!actif && !enCours.length) return undefined;
    const t = setInterval(onChange, 15000);
    return () => clearInterval(t);
  }, [actif, enCours.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const vus = useRef(null);
  useEffect(() => {
    const ids = new Set(termines.map((c) => c.copie.id));
    if (vus.current) {
      termines.filter((c) => !vus.current.has(c.copie.id)).forEach((c) => {
        const r = c.copie.resultat || {};
        toast.success(`${c.student_name} a terminé la théorie : ${r.passed ? "réussie" : "échouée"} (${r.pct} %) en ${dureeFR(c.copie.en_ligne.duree_secondes)}`, { duration: 10000 });
      });
    }
    vus.current = ids;
  }, [termines.map((c) => c.copie.id).join(",")]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!enLigne?.url) return undefined;
    let url = null;
    api.get(`/caces/sessions/${stage.id}/theorie/en-ligne/qr.png`, { params: { taille: 16 }, responseType: "blob" })
      .then((r) => { url = URL.createObjectURL(r.data); setQrUrl(url); })
      .catch(() => setQrUrl(null));
    return () => { if (url) URL.revokeObjectURL(url); };
  }, [stage.id, enLigne?.url]);

  const basculer = async (active) => {
    if (!active && enCours.length && !window.confirm(`${enCours.length} candidat(s) n'ont pas encore soumis. Fermer quand même ? Ils pourront encore soumettre leur copie commencée.`)) return;
    setBusy(true);
    try {
      await api.put(`/caces/sessions/${stage.id}/theorie/en-ligne`, { active });
      toast.success(active ? "Théorie en ligne ouverte : montrez le QR code aux candidats" : "Théorie en ligne fermée");
      onChange();
    } catch (e) {
      toast.error(await errorDetail(e, "Action impossible"));
    } finally {
      setBusy(false);
    }
  };

  const copier = () => {
    navigator.clipboard.writeText(enLigne.url);
    toast.success("Lien copié");
  };
  const telecharger = () => {
    const a = document.createElement("a");
    a.href = qrUrl;
    a.download = `qr_theorie_caces_${(stage.date_debut || "").slice(0, 10)}.png`;
    a.click();
  };

  if (!copies.length && !enLigne) {
    return (
      <Card className="p-3 border border-gray-200 shadow-none text-sm text-gray-500" data-testid="caces-en-ligne">
        <QrCode size={16} className="inline mr-1" /> Théorie en ligne : générez d'abord les questionnaires, puis ouvrez l'épreuve en ligne (lien et QR code).
      </Card>
    );
  }

  return (
    <Card className={`p-4 border shadow-none space-y-3 ${actif ? "border-green-300 bg-green-50/40" : "border-gray-200"}`} data-testid="caces-en-ligne">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="text-sm">
          <p className="font-medium flex items-center gap-2">
            <QrCode size={16} /> Théorie en ligne
            <Badge className={actif ? "bg-green-100 text-green-700 hover:bg-green-100" : "bg-gray-100 text-gray-600 hover:bg-gray-100"}>{actif ? "Ouverte" : "Fermée"}</Badge>
          </p>
          <p className="text-xs text-gray-500 mt-1">
            Chaque candidat scanne le QR code, choisit son nom et répond. Il ne voit pas son résultat : il s'affiche ici dès qu'il soumet. Le testeur garde la correction et le rattrapage.
          </p>
          {enLigne?.ouverte_le && (
            <p className="text-xs text-gray-500">
              {actif ? `Ouverte à ${heure(enLigne.ouverte_le)}${enLigne.ouverte_par ? ` par ${enLigne.ouverte_par}` : ""}` : enLigne.fermee_le ? `Fermée à ${heure(enLigne.fermee_le)}${enLigne.fermee_par ? ` par ${enLigne.fermee_par}` : ""}` : ""}
              {" "}· {termines.length}/{copies.length} terminé(s){enCours.length ? ` · ${enCours.length} en cours` : ""}
            </p>
          )}
        </div>
        {peutOuvrir && (
          actif ? (
            <Button size="sm" variant="outline" disabled={busy} onClick={() => basculer(false)} data-testid="caces-en-ligne-fermer">
              <Stop size={14} className="mr-1" /> Fermer l'épreuve en ligne
            </Button>
          ) : (
            <Button size="sm" disabled={busy || !copies.length} onClick={() => basculer(true)} className="bg-[#0B7238] hover:bg-[#095c2d] text-white" data-testid="caces-en-ligne-ouvrir">
              <Broadcast size={14} className="mr-1" /> {enLigne ? "Rouvrir l'épreuve en ligne" : "Ouvrir l'épreuve en ligne"}
            </Button>
          )
        )}
      </div>
      {enLigne?.url && (
        <div className="flex flex-wrap items-center gap-4">
          {qrUrl && (
            <button type="button" onClick={() => setGrand(true)} title="Afficher en grand" className="shrink-0">
              <img src={qrUrl} alt="QR code de l'épreuve théorique" className="w-32 h-32 border border-gray-200 rounded bg-white" data-testid="caces-en-ligne-qr" />
            </button>
          )}
          <div className="space-y-2 min-w-0">
            <p className="text-xs font-mono break-all text-gray-700" data-testid="caces-en-ligne-url">{enLigne.url}</p>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" onClick={() => setGrand(true)} disabled={!qrUrl}><ArrowsOut size={14} className="mr-1" /> Afficher en grand</Button>
              <Button size="sm" variant="outline" onClick={telecharger} disabled={!qrUrl}><DownloadSimple size={14} className="mr-1" /> Télécharger le QR code</Button>
              <Button size="sm" variant="ghost" onClick={copier}><Copy size={14} className="mr-1" /> Copier le lien</Button>
            </div>
          </div>
        </div>
      )}
      {grand && (
        <Dialog open onOpenChange={(o) => { if (!o) setGrand(false); }}>
          <DialogContent className="max-w-[96vw] w-[96vw] h-[94vh] flex flex-col items-center justify-center gap-4">
            <DialogHeader><DialogTitle className="font-display text-2xl sm:text-4xl text-center">Épreuve théorique CACES® — scannez pour commencer</DialogTitle></DialogHeader>
            {qrUrl && <img src={qrUrl} alt="QR code de l'épreuve théorique" className="max-h-[70vh] max-w-full aspect-square bg-white" />}
            <p className="text-sm sm:text-lg font-mono break-all text-center">{enLigne.url}</p>
          </DialogContent>
        </Dialog>
      )}
    </Card>
  );
}

// Ligne de suivi d'un candidat (onglet Théorie) : début, durée, résultat,
// et « Libérer » si son téléphone l'a lâché en cours d'épreuve.
export function EnLigneSuivi({ stage, candidat, isTesteur, onChange }) {
  const e = candidat.copie?.en_ligne;
  const [, setTick] = useState(0);
  const enCours = e?.debut_le && !e?.soumis_le;
  useEffect(() => {
    if (!enCours) return undefined;
    const t = setInterval(() => setTick((x) => x + 1), 30000);
    return () => clearInterval(t);
  }, [enCours]);
  if (!e?.debut_le) return null;
  const liberer = async () => {
    if (!window.confirm(`Libérer la copie de ${candidat.student_name} ? Il pourra recommencer sur un autre appareil ; les réponses déjà cochées en ligne ne sont pas gardées.`)) return;
    try {
      await api.post(`/caces/sessions/${stage.id}/theorie/copies/${candidat.copie.id}/en-ligne/liberer`);
      toast.success("Copie libérée");
      onChange();
    } catch (err) {
      toast.error(await errorDetail(err, "Action impossible"));
    }
  };
  const ecoule = enCours ? Math.max(0, (Date.now() - new Date(e.debut_le).getTime()) / 1000) : null;
  return (
    <p className={`text-xs flex flex-wrap items-center gap-1 ${enCours ? "text-amber-700" : "text-gray-600"}`} data-testid={`caces-en-ligne-suivi-${candidat.inscription_id}`}>
      <Timer size={12} />
      {enCours
        ? <>En ligne : commencée à {heure(e.debut_le)}, en cours depuis {dureeFR(ecoule)}</>
        : <>En ligne : {heure(e.debut_le)} → {heure(e.soumis_le)}, temps passé {dureeFR(e.duree_secondes)}</>}
      {enCours && isTesteur && <button type="button" className="underline ml-1" onClick={liberer}>Libérer</button>}
    </p>
  );
}
