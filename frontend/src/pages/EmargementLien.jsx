import { useEffect, useRef, useState } from "react";
import { useParams } from "react-router-dom";
import { api } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { CheckCircle } from "@phosphor-icons/react";
import { formatDateFR } from "@/lib/dateFormat";
import { toast } from "sonner";
import SignatureCandidat from "@/components/caces/SignatureCandidat";

// Émargement à distance par lien personnel (2026-12-29, Wilfrid) : le lien
// reçu par email (« Demander les émargements » du formateur) ouvre
// directement le cadre de signature, sans connexion — les apprenants CACES
// n'ont pas de mot de passe. Backend : routers/emargements.py
// (/emargement-lien/{token}).
export default function EmargementLien() {
  const { token } = useParams();
  const [info, setInfo] = useState(null);
  const [erreur, setErreur] = useState(null);
  const [busy, setBusy] = useState(false);
  const [fait, setFait] = useState(false);
  const sigRef = useRef(null);

  useEffect(() => {
    api.get(`/emargement-lien/${token}`)
      .then((r) => { setInfo(r.data); setFait(r.data.signe); })
      .catch((e) => setErreur(e.response?.data?.detail || "Lien d'émargement invalide"));
  }, [token]);

  const signer = async () => {
    const signature = sigRef.current?.dataUrl();
    if (!signature) return toast.error("Signez dans le cadre");
    setBusy(true);
    try {
      await api.post(`/emargement-lien/${token}/signer`, { signature_data_url: signature });
      setFait(true);
    } catch (e) {
      toast.error(e.response?.data?.detail || "Signature non enregistrée — réessayez");
    } finally {
      setBusy(false);
    }
  };

  let contenu;
  if (erreur) contenu = <p className="text-center text-gray-600 py-16">{erreur}</p>;
  else if (!info) contenu = <p className="text-center text-gray-400 py-16">Chargement…</p>;
  else if (fait) {
    contenu = (
      <div className="rounded-lg p-6 text-center bg-green-50 text-green-800" data-testid="emargement-lien-ok">
        <CheckCircle size={56} className="mx-auto" weight="fill" />
        <p className="font-display text-2xl font-bold mt-2">Émargement signé</p>
        <p className="text-sm mt-2">Merci {info.student_name}, votre présence est enregistrée.</p>
      </div>
    );
  } else {
    contenu = (
      <div className="bg-white rounded-lg border border-gray-200 p-4 space-y-3">
        <div>
          <p className="font-medium">{info.student_name}</p>
          <p className="text-sm text-gray-600">
            {info.formation_titre}{info.lieu_ville ? ` — ${info.lieu_ville}` : ""}<br />
            Session du {formatDateFR(info.session_date)} · {info.periode}
          </p>
        </div>
        {info.signable ? (
          <>
            <SignatureCandidat ref={sigRef} label="Votre signature" testid="emargement-lien-pad" />
            <Button className="w-full py-6 text-base bg-[#0a0a0a] hover:bg-[#1a1a1a] text-white" disabled={busy} onClick={signer}
              data-testid="emargement-lien-signer">
              Signer mon émargement
            </Button>
          </>
        ) : (
          <p className="text-sm text-amber-800 bg-amber-50 border border-amber-200 rounded-md p-3">
            L'émargement de cette session n'est pas ouvert{info.message ? ` : ${info.message}` : ""}. Rapprochez-vous de votre formateur.
          </p>
        )}
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gray-50">
      <header className="bg-[#0a0a0a] text-white px-4 py-3">
        <p className="text-xs uppercase tracking-widest text-gray-300">TDL Formation</p>
        <p className="font-display font-bold">Émargement</p>
      </header>
      <main className="max-w-xl mx-auto p-4 space-y-4">{contenu}</main>
    </div>
  );
}
