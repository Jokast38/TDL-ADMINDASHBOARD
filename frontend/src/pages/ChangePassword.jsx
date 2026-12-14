import { useEffect, useState } from "react";
import { useNavigate, useLocation } from "react-router-dom";
import { api } from "@/lib/api";
import { useAuth } from "@/contexts/AuthContext";
import { Input } from "@/components/ui/input";
import PasswordInput from "@/components/PasswordInput";
import { Button } from "@/components/ui/button";
import { Lock, ShieldCheck, DeviceMobile } from "@phosphor-icons/react";
import { toast } from "sonner";
import { roleHome } from "@/lib/roleHome";
import ChangerEmail from "@/components/ChangerEmail";

// Double authentification (27/11/2026) - section indépendante du changement de mot de
// passe ci-dessous, sur la même page "Sécurité du compte" pour ne pas multiplier les
// écrans. Chaque utilisateur active/désactive la sienne (voir routers/auth.py 2fa/*).
function TwoFactorSection({ onEnabled }) {
  const [enabled, setEnabled] = useState(null); // null = chargement
  const [enrolling, setEnrolling] = useState(false);
  const [qrCode, setQrCode] = useState(null);
  const [secret, setSecret] = useState(null);
  const [code, setCode] = useState("");
  const [currentPwd, setCurrentPwd] = useState("");
  const [loading, setLoading] = useState(false);

  const load = () => api.get("/auth/2fa/status").then(({ data }) => setEnabled(data.enabled)).catch(() => setEnabled(false));
  useEffect(() => { load(); }, []);

  const startEnrollment = async () => {
    setLoading(true);
    try {
      const { data } = await api.post("/auth/2fa/setup");
      setQrCode(data.qr_code);
      setSecret(data.secret);
      setEnrolling(true);
    } catch (e) {
      toast.error(e.response?.data?.detail || "Erreur lors de la génération du QR code");
    } finally {
      setLoading(false);
    }
  };

  const confirmEnrollment = async (e) => {
    e.preventDefault();
    setLoading(true);
    try {
      await api.post("/auth/2fa/enable", { code: code.trim() });
      toast.success("Double authentification activée");
      setEnrolling(false);
      setQrCode(null);
      setCode("");
      load();
      onEnabled?.();
    } catch (e) {
      toast.error(e.response?.data?.detail || "Code incorrect");
    } finally {
      setLoading(false);
    }
  };

  const disable = async (e) => {
    e.preventDefault();
    setLoading(true);
    try {
      await api.post("/auth/2fa/disable", { current_password: currentPwd });
      toast.success("Double authentification désactivée");
      setCurrentPwd("");
      load();
    } catch (e) {
      toast.error(e.response?.data?.detail || "Mot de passe incorrect");
    } finally {
      setLoading(false);
    }
  };

  if (enabled === null) return null;

  return (
    <div className="mt-8 pt-6 border-t border-gray-200">
      <div className="flex items-center gap-2 mb-1">
        <DeviceMobile size={18} className="text-[#d4af37]" />
        <h2 className="font-display text-lg font-bold">Double authentification (2FA)</h2>
      </div>
      <p className="text-sm text-gray-500 mb-4">
        {enabled
          ? "Activée - un code de ton application (Google Authenticator, Authy...) est demandé à chaque connexion."
          : "Recommandée pour tous les comptes administrateurs : ajoute un code à usage unique en plus du mot de passe."}
      </p>

      {!enabled && !enrolling && (
        <Button type="button" variant="outline" className="w-full" onClick={startEnrollment} disabled={loading}>
          Activer la double authentification
        </Button>
      )}

      {enrolling && (
        <form onSubmit={confirmEnrollment} className="space-y-3">
          <p className="text-xs text-gray-500">Scanne ce QR code avec ton application d'authentification :</p>
          {qrCode && <img src={qrCode} alt="QR code 2FA" className="mx-auto w-40 h-40 border border-gray-200 rounded" />}
          <p className="text-xs text-gray-400 text-center">
            Ou saisis la clé manuellement : <code className="bg-gray-100 px-1 rounded">{secret}</code>
          </p>
          <Input
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
            inputMode="numeric"
            placeholder="Code à 6 chiffres"
            className="text-center tracking-widest"
          />
          <Button type="submit" disabled={loading || code.length !== 6} className="w-full bg-[#0a0a0a] hover:bg-[#1a1a1a] text-white">
            Confirmer l'activation
          </Button>
          <button type="button" onClick={() => { setEnrolling(false); setQrCode(null); setCode(""); }} className="w-full text-xs text-gray-400 hover:text-gray-600">
            Annuler
          </button>
        </form>
      )}

      {enabled && (
        <form onSubmit={disable} className="space-y-3">
          <label className="text-sm font-medium">Mot de passe actuel (pour désactiver)</label>
          <PasswordInput value={currentPwd} onChange={(e) => setCurrentPwd(e.target.value)} showLock />
          <Button type="submit" variant="outline" disabled={loading || !currentPwd} className="w-full text-red-600 border-red-200 hover:bg-red-50">
            Désactiver la double authentification
          </Button>
        </form>
      )}
    </div>
  );
}

export default function ChangePassword() {
  const { user, refresh, logout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [current, setCurrent] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [loading, setLoading] = useState(false);

  const forced = !!user?.must_change_password;
  // Double authentification : non obligatoire pour le moment (décision du 27/11/2026,
  // voir App.js) - require2fa ne peut donc plus venir que d'une redirection explicite,
  // ce qui ne se produit plus actuellement. Gardé pour pouvoir la rendre obligatoire à
  // nouveau plus tard sans retravailler cette page.
  const require2fa = !!location.state?.require2fa;

  const onSubmit = async (e) => {
    e.preventDefault();
    if (password.length < 6) return toast.error("6 caractères minimum");
    if (password !== confirm) return toast.error("Les mots de passe ne correspondent pas");
    setLoading(true);
    try {
      await api.post("/auth/change-password", { current_password: current, new_password: password });
      toast.success("Mot de passe mis à jour");
      await refresh();
      if (forced) {
        const fallback =
          user.role === "etudiant" ? "/espace-eleve" :
          user.role === "animateur" ? "/espace-animateur" :
          user.role === "commercial" ? "/admin/leads" :
          "/admin";
        navigate(fallback);
      } else {
        navigate(-1);
      }
    } catch (e) {
      toast.error(e.response?.data?.detail || "Erreur lors du changement de mot de passe");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-gray-50 p-6" data-testid="change-password-page">
      <div className="w-full max-w-md bg-white border border-gray-200 rounded-md p-8 shadow-sm">
        <div className="flex items-center gap-2 mb-8">
          <img src="/logo-tdl.png" alt="TDL Formation" className="w-10 h-10 rounded object-contain bg-black" />
          <span className="font-display font-bold text-lg">TDL Formation</span>
        </div>

        {forced && (
          <div className="bg-amber-50 border border-amber-200 rounded p-3 text-xs text-amber-900 mb-6 flex items-start gap-2" data-testid="forced-change-notice">
            <ShieldCheck size={16} className="mt-0.5 shrink-0" />
            Pour votre sécurité, vous devez choisir un nouveau mot de passe avant de continuer.
          </div>
        )}
        {require2fa && (
          <div className="bg-amber-50 border border-amber-200 rounded p-3 text-xs text-amber-900 mb-6 flex items-start gap-2" data-testid="forced-2fa-notice">
            <ShieldCheck size={16} className="mt-0.5 shrink-0" />
            La double authentification est obligatoire pour les comptes administrateurs. Active-la ci-dessous pour continuer.
          </div>
        )}

        <h1 className="font-display text-2xl font-bold tracking-tight mb-1">Changer mon mot de passe</h1>
        <p className="text-sm text-gray-500 mb-6">
          {forced ? "Ceci remplace le mot de passe temporaire reçu par email." : "Mettez à jour votre mot de passe."}
        </p>

        <form onSubmit={onSubmit} className="space-y-4" data-testid="change-password-form">
          <div className="space-y-1.5">
            <label className="text-sm font-medium">Mot de passe actuel</label>
            <div className="relative">
              <Lock size={16} className="absolute left-3 top-3 text-gray-400" />
              <PasswordInput value={current} onChange={(e) => setCurrent(e.target.value)} required showLock data-testid="change-password-current" />
            </div>
          </div>
          <div className="space-y-1.5">
            <label className="text-sm font-medium">Nouveau mot de passe</label>
            <div className="relative">
              <Lock size={16} className="absolute left-3 top-3 text-gray-400" />
              <PasswordInput value={password} onChange={(e) => setPassword(e.target.value)} required showLock data-testid="change-password-new" />
            </div>
          </div>
          <div className="space-y-1.5">
            <label className="text-sm font-medium">Confirmer le nouveau mot de passe</label>
            <div className="relative">
              <Lock size={16} className="absolute left-3 top-3 text-gray-400" />
              <PasswordInput value={confirm} onChange={(e) => setConfirm(e.target.value)} required showLock data-testid="change-password-confirm" />
            </div>
          </div>
          <Button type="submit" disabled={loading} className="w-full bg-[#0a0a0a] hover:bg-[#1a1a1a] text-white" data-testid="change-password-submit">
            {loading ? "Mise à jour..." : "Mettre à jour le mot de passe"}
          </Button>
          {!forced && (
            <Button type="button" variant="outline" className="w-full" onClick={() => navigate(-1)}>
              Annuler
            </Button>
          )}
          {forced && (
            <button type="button" onClick={logout} className="w-full text-xs text-gray-400 hover:text-gray-600">
              Se déconnecter
            </button>
          )}
        </form>

        {(!forced || require2fa) && (
          <TwoFactorSection
            onEnabled={async () => {
              await refresh();
              if (require2fa && !forced) navigate(location.state?.from || roleHome(user.role), { replace: true });
            }}
          />
        )}

        {!forced && !require2fa && <ChangerEmail className="mt-8 pt-6 border-t border-gray-200" />}
      </div>
    </div>
  );
}
