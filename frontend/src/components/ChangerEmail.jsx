import { useState } from "react";
import { api } from "@/lib/api";
import { useAuth } from "@/contexts/AuthContext";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import PasswordInput from "@/components/PasswordInput";
import { EnvelopeSimple } from "@phosphor-icons/react";
import { toast } from "sonner";

// Changement de l'adresse email du compte, dans tous les espaces (2026-12-14)
// — backend services/email_change.py : mot de passe demandé, lien de
// confirmation envoyé à la nouvelle adresse, l'ancienne est prévenue.
export default function ChangerEmail({ className = "" }) {
  const { user } = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [sending, setSending] = useState(false);
  const [envoye, setEnvoye] = useState(null);

  const submit = async (e) => {
    e.preventDefault();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) return toast.error("Adresse email invalide");
    if (!password) return toast.error("Saisissez votre mot de passe pour confirmer");
    setSending(true);
    try {
      const { data } = await api.post("/auth/email/demande", { new_email: email.trim(), password });
      setEnvoye(data.new_email);
      setEmail("");
      setPassword("");
    } catch (err) {
      toast.error(err.response?.data?.detail || "Demande impossible");
    } finally {
      setSending(false);
    }
  };

  return (
    <div className={`space-y-3 ${className}`} data-testid="changer-email">
      <div>
        <h2 className="font-display text-lg font-bold flex items-center gap-2"><EnvelopeSimple size={18} /> Adresse email</h2>
        <p className="text-sm text-gray-500">Adresse actuelle : <b>{user?.email}</b></p>
      </div>
      {envoye ? (
        <div className="rounded-md border border-green-200 bg-green-50 p-3 text-sm text-green-900" data-testid="changer-email-envoye">
          Un lien de confirmation a été envoyé à <b>{envoye}</b>. Cliquez dessus (valable 24 h) pour que le changement
          soit pris en compte. Pensez à regarder dans les courriers indésirables.
          <button type="button" className="block mt-2 underline text-xs" onClick={() => setEnvoye(null)}>Faire une autre demande</button>
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-3">
          <div className="space-y-1.5">
            <label className="text-sm font-medium" htmlFor="changer-email-nouvelle">Nouvelle adresse email</label>
            <Input id="changer-email-nouvelle" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="prenom.nom@exemple.fr" autoComplete="email" data-testid="changer-email-input" />
          </div>
          <div className="space-y-1.5">
            <label className="text-sm font-medium">Mot de passe actuel (pour confirmer que c'est bien vous)</label>
            <PasswordInput value={password} onChange={(e) => setPassword(e.target.value)} data-testid="changer-email-password" />
          </div>
          <Button type="submit" disabled={sending} variant="outline" className="w-full" data-testid="changer-email-submit">
            {sending ? "Envoi…" : "Recevoir le lien de confirmation"}
          </Button>
          <p className="text-xs text-gray-400">L'adresse ne change qu'après le clic sur le lien reçu à la nouvelle adresse. L'ancienne adresse est prévenue.</p>
        </form>
      )}
    </div>
  );
}
