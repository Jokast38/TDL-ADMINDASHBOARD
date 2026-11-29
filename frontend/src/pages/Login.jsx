import { useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "@/contexts/AuthContext";
import { Input } from "@/components/ui/input";
import PasswordInput from "@/components/PasswordInput";
import { Button } from "@/components/ui/button";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Lock, Envelope, User as UserIcon, Phone } from "@phosphor-icons/react";
import { toast } from "sonner";
import { roleHome } from "@/lib/roleHome";

export default function Login() {
  const { login, verifyTwoFaLogin, register, sessionExpired } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [tab, setTab] = useState("login");
  const [loading, setLoading] = useState(false);

  const [loginEmail, setLoginEmail] = useState("");
  const [loginPwd, setLoginPwd] = useState("");
  const [regEmail, setRegEmail] = useState("");
  const [regName, setRegName] = useState("");
  const [regPhone, setRegPhone] = useState("");
  const [regPwd, setRegPwd] = useState("");

  // Double authentification (27/11/2026) - étape 2 du login quand le compte l'a activée
  // (voir /auth/login côté backend). pendingToken valide 5 min.
  const [twoFaPendingToken, setTwoFaPendingToken] = useState(null);
  const [twoFaCode, setTwoFaCode] = useState("");

  const onLogin = async (e) => {
    e.preventDefault();
    setLoading(true);
    try {
      const result = await login(loginEmail, loginPwd);
      if (result?.needs2fa) {
        setTwoFaPendingToken(result.pendingToken);
        return;
      }
      toast.success(`Bienvenue ${result.name}`);
      navigate(location.state?.from || roleHome(result.role));
    } catch (e) {
      toast.error(e.message);
    } finally {
      setLoading(false);
    }
  };

  const onVerifyTwoFa = async (e) => {
    e.preventDefault();
    setLoading(true);
    try {
      const u = await verifyTwoFaLogin(twoFaPendingToken, twoFaCode.trim());
      toast.success(`Bienvenue ${u.name}`);
      navigate(location.state?.from || roleHome(u.role));
    } catch (e) {
      toast.error(e.message);
      setTwoFaCode("");
    } finally {
      setLoading(false);
    }
  };

  const onRegister = async (e) => {
    e.preventDefault();
    setLoading(true);
    try {
      const u = await register({ email: regEmail, password: regPwd, name: regName, phone: regPhone, role: "etudiant" });
      toast.success(`Compte créé. Bienvenue ${u.name}`);
      navigate("/espace-eleve");
    } catch (e) {
      toast.error(e.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex" data-testid="login-page">
      {/* Left visual */}
      <div className="hidden lg:flex flex-col justify-between w-1/2 bg-[#0a0a0a] text-white p-12 relative overflow-hidden">
        <div>
          <Link to="/" className="flex items-center gap-3" data-testid="login-logo">
            <img src="/logo-tdl.png" alt="TDL Formation" className="w-12 h-12 rounded object-contain bg-black border border-[#d4af37]/40" />
            <span className="font-display font-bold text-xl">TDL Formation</span>
          </Link>
        </div>
        <div className="space-y-6 max-w-md">
          <p className="overline text-white/70">Plateforme interne · 2026</p>
          <h1 className="font-display text-5xl font-bold tracking-tight leading-tight">
            Pilotez vos formations, dossiers et ventes depuis un seul tableau de bord.
          </h1>
          <p className="text-white/80 text-lg leading-relaxed">
            CACES, Permis, Auto-école, SSIAP, VTC/Taxi, KAMI STREET — tout est centralisé.
          </p>
        </div>
        <div className="absolute -bottom-32 -right-32 w-96 h-96 bg-[#d4af37]/20 rounded-full blur-3xl" />
        <div className="absolute -top-32 -left-32 w-96 h-96 bg-[#d4af37]/20 rounded-full blur-3xl" />
      </div>

      {/* Right form */}
      <div className="flex-1 flex items-center justify-center p-6 lg:p-12 bg-white">
        <div className="w-full max-w-md">
          <div className="lg:hidden mb-8">
            <Link to="/" className="flex items-center gap-2" data-testid="login-logo-mobile">
              <img src="/logo-tdl.png" alt="TDL Formation" className="w-10 h-10 rounded object-contain bg-black" />
              <span className="font-display font-bold text-lg">TDL Formation</span>
            </Link>
          </div>
          <p className="overline mb-2">Espace sécurisé</p>
          <h2 className="font-display text-3xl font-bold tracking-tight mb-1">Connexion</h2>
          <p className="text-gray-500 mb-8 text-sm">Accédez à votre tableau de bord.</p>

          {sessionExpired && (
            <p className="mb-6 rounded border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800" role="alert" data-testid="session-expired-notice">
              Votre session a expiré, veuillez vous reconnecter.
            </p>
          )}

          {twoFaPendingToken ? (
            <form onSubmit={onVerifyTwoFa} className="space-y-4" data-testid="twofa-login-form">
              <div className="space-y-1.5">
                <label className="text-sm font-medium">Code de l'application d'authentification</label>
                <div className="relative">
                  <Lock size={16} className="absolute left-3 top-3 text-gray-400" />
                  <Input
                    value={twoFaCode}
                    onChange={(e) => setTwoFaCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                    inputMode="numeric"
                    autoFocus
                    placeholder="123456"
                    className="pl-9 tracking-widest"
                    data-testid="twofa-code-input"
                  />
                </div>
              </div>
              <Button
                type="submit"
                disabled={loading || twoFaCode.length !== 6}
                className="w-full bg-[#0a0a0a] hover:bg-[#1a1a1a] text-white"
                data-testid="twofa-submit"
              >
                {loading ? "Vérification..." : "Valider"}
              </Button>
              <button
                type="button"
                onClick={() => { setTwoFaPendingToken(null); setTwoFaCode(""); }}
                className="w-full text-center text-xs text-gray-500 hover:text-[#0a0a0a]"
              >
                ← Revenir à la connexion
              </button>
            </form>
          ) : (
          <Tabs value={tab} onValueChange={setTab}>
            <TabsList className="mb-6" data-testid="login-tabs">
              <TabsTrigger value="login" data-testid="tab-login">Se connecter</TabsTrigger>
              <TabsTrigger value="register" data-testid="tab-register">Créer un compte</TabsTrigger>
            </TabsList>

            <TabsContent value="login">
              <form onSubmit={onLogin} className="space-y-4" data-testid="login-form">
                <div className="space-y-1.5">
                  <label className="text-sm font-medium">Email</label>
                  <div className="relative">
                    <Envelope size={16} className="absolute left-3 top-3 text-gray-400" />
                    <Input
                      type="email"
                      value={loginEmail}
                      onChange={(e) => setLoginEmail(e.target.value)}
                      required
                      className="pl-9"
                      data-testid="login-email"
                    />
                  </div>
                </div>
                <div className="space-y-1.5">
                  <label className="text-sm font-medium">Mot de passe</label>
                  <div className="relative">
                    <Lock size={16} className="absolute left-3 top-3 text-gray-400" />
                    <PasswordInput
                      value={loginPwd}
                      onChange={(e) => setLoginPwd(e.target.value)}
                      required
                      showLock
                      data-testid="login-password"
                    />
                  </div>
                </div>
                <Button
                  type="submit"
                  disabled={loading}
                  className="w-full bg-[#0a0a0a] hover:bg-[#1a1a1a] text-white"
                  data-testid="login-submit"
                >
                  {loading ? "Connexion..." : "Se connecter"}
                </Button>
                <p className="text-center">
                  <Link to="/forgot-password" className="text-xs text-gray-500 hover:text-[#d4af37]" data-testid="forgot-password-link">
                    Mot de passe oublié ?
                  </Link>
                </p>
              </form>
            </TabsContent>

            <TabsContent value="register">
              <form onSubmit={onRegister} className="space-y-4" data-testid="register-form">
                <div className="space-y-1.5">
                  <label className="text-sm font-medium">Nom complet</label>
                  <div className="relative">
                    <UserIcon size={16} className="absolute left-3 top-3 text-gray-400" />
                    <Input value={regName} onChange={(e) => setRegName(e.target.value)} required className="pl-9" data-testid="register-name" />
                  </div>
                </div>
                <div className="space-y-1.5">
                  <label className="text-sm font-medium">Email</label>
                  <div className="relative">
                    <Envelope size={16} className="absolute left-3 top-3 text-gray-400" />
                    <Input type="email" value={regEmail} onChange={(e) => setRegEmail(e.target.value)} required className="pl-9" data-testid="register-email" />
                  </div>
                </div>
                <div className="space-y-1.5">
                  <label className="text-sm font-medium">Téléphone</label>
                  <div className="relative">
                    <Phone size={16} className="absolute left-3 top-3 text-gray-400" />
                    <Input value={regPhone} onChange={(e) => setRegPhone(e.target.value)} className="pl-9" data-testid="register-phone" />
                  </div>
                </div>
                <div className="space-y-1.5">
                  <label className="text-sm font-medium">Mot de passe</label>
                  <div className="relative">
                    <Lock size={16} className="absolute left-3 top-3 text-gray-400" />
                    <PasswordInput value={regPwd} onChange={(e) => setRegPwd(e.target.value)} required showLock data-testid="register-password" />
                  </div>
                </div>
                <Button
                  type="submit"
                  disabled={loading}
                  className="w-full bg-[#0a0a0a] hover:bg-[#1a1a1a] text-white"
                  data-testid="register-submit"
                >
                  {loading ? "Création..." : "Créer mon compte"}
                </Button>
              </form>
            </TabsContent>
          </Tabs>
          )}

          <p className="mt-8 text-center text-xs text-gray-500">
            <Link to="/" className="hover:text-[#0a0a0a]" data-testid="back-home">← Retour au site public</Link>
          </p>
        </div>
      </div>
    </div>
  );
}
