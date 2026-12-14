import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api } from "@/lib/api";
import { useAuth } from "@/contexts/AuthContext";
import { Button } from "@/components/ui/button";
import { CheckCircle, WarningCircle } from "@phosphor-icons/react";

// Lien reçu à la nouvelle adresse (backend services/email_change.py, 2026-12-14).
export default function ConfirmerEmail() {
  const [params] = useSearchParams();
  const { user, refresh } = useAuth();
  const [etat, setEtat] = useState({ statut: "en_cours" });
  const fait = useRef(false);

  useEffect(() => {
    if (fait.current) return;
    fait.current = true;
    const token = params.get("token");
    if (!token) {
      setEtat({ statut: "erreur", message: "Lien incomplet." });
      return;
    }
    api.post("/auth/email/confirmer", { token })
      .then(async ({ data }) => {
        setEtat({ statut: "ok", email: data.email });
        if (user && refresh) await refresh();
      })
      .catch((e) => setEtat({ statut: "erreur", message: e.response?.data?.detail || "Confirmation impossible." }));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="min-h-screen flex items-center justify-center bg-gray-50 p-6" data-testid="confirmer-email-page">
      <div className="w-full max-w-md bg-white border border-gray-200 rounded-md p-8 text-center space-y-4">
        {etat.statut === "en_cours" && <p className="text-gray-500">Confirmation en cours…</p>}
        {etat.statut === "ok" && (
          <>
            <CheckCircle size={40} className="mx-auto text-green-600" />
            <h1 className="font-display text-2xl font-bold">Adresse email modifiée</h1>
            <p className="text-sm text-gray-600">Votre compte utilise désormais <b>{etat.email}</b>. Connectez-vous avec cette adresse à l'avenir.</p>
          </>
        )}
        {etat.statut === "erreur" && (
          <>
            <WarningCircle size={40} className="mx-auto text-red-600" />
            <h1 className="font-display text-2xl font-bold">Lien non valide</h1>
            <p className="text-sm text-gray-600">{etat.message}</p>
          </>
        )}
        {etat.statut !== "en_cours" && (
          <Button asChild className="bg-[#0a0a0a] hover:bg-[#1a1a1a] text-white">
            <Link to={user ? "/change-password" : "/login"}>{user ? "Retour à mon compte" : "Se connecter"}</Link>
          </Button>
        )}
      </div>
    </div>
  );
}
