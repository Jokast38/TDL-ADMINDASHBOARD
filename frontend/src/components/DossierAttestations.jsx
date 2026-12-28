import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Certificate, Eye, DownloadSimple, Warning } from "@phosphor-icons/react";
import { formatDateFR } from "@/lib/dateFormat";

// Attestations du candidat dans son dossier (2026-12-28) : aperçu ou
// téléchargement — notamment l'attestation de stage de récupération de
// points à faire signer au stagiaire. Backend : routers/dossier_attestations.py.
export default function DossierAttestations({ dossierId }) {
  const [liste, setListe] = useState(null);
  const [apercu, setApercu] = useState(null); // { titre, url }
  const [busy, setBusy] = useState(null);

  useEffect(() => {
    setListe(null);
    api.get(`/dossiers/${dossierId}/attestations`).then((r) => setListe(r.data)).catch(() => setListe([]));
  }, [dossierId]);

  useEffect(() => () => { if (apercu?.url) URL.revokeObjectURL(apercu.url); }, [apercu]);

  const charger = async (a, telecharger) => {
    setBusy(`${a.cle}-${telecharger ? "dl" : "voir"}`);
    try {
      const r = await api.get(`/dossiers/${dossierId}/attestations/${encodeURIComponent(a.cle)}`, {
        params: { telecharger }, responseType: "blob",
      });
      const url = URL.createObjectURL(new Blob([r.data], { type: "application/pdf" }));
      if (telecharger) {
        const lien = document.createElement("a");
        lien.href = url;
        lien.download = `${a.titre.replace(/[^\p{L}\p{N}]+/gu, "_")}.pdf`;
        lien.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      } else {
        setApercu({ titre: a.titre, url });
      }
    } catch (e) {
      let detail = "Attestation indisponible";
      try { detail = JSON.parse(await e.response.data.text()).detail || detail; } catch { /* réponse non JSON */ }
      toast.error(detail);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="border border-gray-200 rounded-md p-3 sm:col-span-2" data-testid="dossier-attestations">
      <p className="text-xs font-semibold text-gray-500 flex items-center gap-1.5 mb-2"><Certificate size={13} /> Attestations</p>
      {liste === null ? <p className="text-sm text-gray-400">Chargement...</p> : !liste.length ? (
        <p className="text-sm text-gray-400">Aucune attestation pour ce candidat.</p>
      ) : (
        <div className="space-y-2">
          {liste.map((a) => (
            <div key={a.cle} className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-sm">{a.titre}{a.date ? <span className="text-gray-400"> · {formatDateFR(a.date.slice(0, 10))}</span> : null}</p>
                {a.disponible === false && <p className="text-xs text-gray-400">{a.raison}</p>}
                {a.manque?.length > 0 && a.disponible !== false && (
                  <p className="text-xs text-amber-700 flex items-center gap-1"><Warning size={12} /> À compléter dans la fiche identité : {a.manque.join(", ")}</p>
                )}
              </div>
              {a.disponible !== false && (
                <div className="flex gap-2 shrink-0">
                  <Button size="sm" variant="outline" disabled={!!busy} onClick={() => charger(a, false)} data-testid={`attestation-voir-${a.cle}`}>
                    <Eye size={14} className="mr-1" /> {busy === `${a.cle}-voir` ? "..." : "Aperçu"}
                  </Button>
                  <Button size="sm" variant="outline" disabled={!!busy} onClick={() => charger(a, true)} data-testid={`attestation-dl-${a.cle}`}>
                    <DownloadSimple size={14} className="mr-1" /> {busy === `${a.cle}-dl` ? "..." : "Télécharger"}
                  </Button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
      <Dialog open={!!apercu} onOpenChange={(v) => !v && setApercu(null)}>
        <DialogContent className="max-w-4xl h-[85vh] flex flex-col" data-testid="attestation-apercu">
          <DialogHeader><DialogTitle>{apercu?.titre}</DialogTitle></DialogHeader>
          {apercu && <iframe title={apercu.titre} src={apercu.url} className="w-full flex-1 rounded-md border border-gray-200" />}
        </DialogContent>
      </Dialog>
    </div>
  );
}
