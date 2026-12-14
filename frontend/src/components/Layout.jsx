import { useEffect, useRef, useState } from "react";
import { Link, NavLink, useNavigate, useLocation } from "react-router-dom";
import { useAuth } from "@/contexts/AuthContext";
import { api } from "@/lib/api";
import NotificationBell from "@/components/NotificationBell";
import {
  House, GraduationCap, Folders, Users, Storefront,
  Robot, Gear, SignOut, List, X, ChartBar, ShoppingCart, IdentificationCard, Article,
  CalendarCheck, FilePdf, FileText, UsersThree, Key, TrendUp, Archive, Question, Student,
  ClipboardText, PenNib, CalendarBlank, Books, EnvelopeSimple, CaretLeft, CaretRight, Headset, CreditCard, PhoneCall, Certificate,
  SteeringWheel, CalendarDots,
} from "@phosphor-icons/react";

// Exporté pour être réutilisé par le sélecteur de pages autorisées sur la
// page Employés (voir pages/Employees.jsx) — une seule source de vérité pour
// "quelles pages existent dans le dashboard", évite que les deux listes
// dérivent l'une de l'autre au fil des ajouts de pages.
export const navAll = [
  // Limité aux rôles ayant réellement accès à GET /api/dashboard/stats côté
  // backend (voir require_role dans routers/dashboard.py) — responsable_admission
  // et agent_admin pouvaient auparavant ouvrir cette page depuis le menu mais
  // recevaient une erreur "Accès refusé" au chargement des statistiques,
  // faute d'autorisation backend. Leur page d'accueil est /admin/accueil
  // (voir lib/roleHome.js et pages/EmployeeHome.jsx).
  { to: "/admin", label: "Dashboard", icon: House, roles: ["admin", "employe", "responsable_commercial"], end: true },
  { to: "/admin/accueil", label: "Accueil", icon: House, roles: ["responsable_admission", "agent_admin", "agent_telephonique"], end: true },
  // Seul lien de retour vers l'espace animateur depuis le reste du dashboard —
  // sans ça, un formateur qui clique sur Agenda/Assistant IA/Centre d'aide
  // n'avait aucun moyen de revenir à /espace-animateur (pas de "Dashboard"
  // dans son menu, contrairement aux autres rôles).
  { to: "/espace-animateur", label: "Accueil", icon: House, roles: ["animateur"], end: true },
  { to: "/admin/formations", label: "Formations", icon: GraduationCap, roles: ["admin", "employe", "responsable_admission"] },
  { to: "/admin/stages", label: "Sessions de formation", icon: CalendarCheck, roles: ["admin", "employe", "responsable_admission", "agent_admin", "agent_telephonique"] },
  { to: "/admin/agenda", label: "Agenda", icon: CalendarBlank, roles: ["admin", "employe", "responsable_admission", "agent_admin", "commercial", "responsable_commercial", "agent_telephonique", "animateur"] },
  { to: "/admin/agenda-appel", label: "Agenda d'appel", icon: Headset, roles: ["admin", "employe", "responsable_admission", "agent_admin", "commercial", "responsable_commercial", "agent_telephonique"] },
  { to: "/admin/centre-appel", label: "Centre d'appel", icon: PhoneCall, roles: ["admin", "responsable_admission", "agent_telephonique"] },
  { to: "/admin/paiement-personnalise", label: "Paiement personnalisé", icon: CreditCard, roles: ["admin", "employe", "responsable_admission", "agent_admin", "commercial", "responsable_commercial", "agent_telephonique"] },
  { to: "/admin/modules", label: "Modules de formation", icon: Books, roles: ["admin", "responsable_admission"] },
  { to: "/admin/formateurs", label: "Formateurs", icon: PenNib, roles: ["admin", "responsable_admission", "agent_admin"] },
  { to: "/admin/inscriptions", label: "Inscriptions", icon: IdentificationCard, roles: ["admin", "employe", "responsable_admission", "agent_admin", "commercial", "responsable_commercial", "agent_telephonique"] },
  { to: "/admin/apprenants", label: "Apprenants", icon: Student, roles: ["admin", "employe", "responsable_admission", "agent_admin", "agent_telephonique"] },
  { to: "/admin/dossiers", label: "Dossiers (Kanban)", icon: Folders, roles: ["admin", "employe", "responsable_admission", "agent_admin"] },
  { to: "/admin/examens", label: "Examens", icon: ClipboardText, roles: ["admin", "employe", "responsable_admission", "agent_admin"] },
  { to: "/admin/caces", label: "CACES", icon: Certificate, roles: ["admin", "employe", "responsable_admission", "agent_admin"] },
  { to: "/admin/rdv", label: "Créneaux pratique / examen", icon: SteeringWheel, roles: ["admin", "employe", "responsable_admission", "agent_admin"] },
  // Suivi des rendez-vous du CRM (cahier des charges du 2026-11-10).
  { to: "/admin/rendez-vous", label: "Rendez-vous", icon: CalendarDots, roles: ["admin", "employe", "responsable_admission", "agent_admin", "commercial", "responsable_commercial", "agent_telephonique"] },
  // Rappels téléphoniques et leur suivi (2026-11-24).
  { to: "/admin/rappels", label: "Rappels", icon: PhoneCall, roles: ["admin", "employe", "responsable_admission", "agent_admin", "commercial", "responsable_commercial", "agent_telephonique"] },
  { to: "/admin/leads", label: "Leads", icon: UsersThree, roles: ["admin", "employe", "responsable_admission", "agent_admin", "commercial", "responsable_commercial", "agent_telephonique"] },
  { to: "/admin/documents-library", label: "Bibliothèque PDF", icon: FilePdf, roles: ["admin", "responsable_admission", "agent_admin"] },
  { to: "/admin/doc-templates", label: "Modèles PDF", icon: FileText, roles: ["admin"] },
  { to: "/admin/company-documents", label: "Documents entreprise", icon: Archive, roles: ["admin", "responsable_admission", "agent_admin"] },
  { to: "/admin/messagerie", label: "Messagerie", icon: EnvelopeSimple, roles: ["admin", "employe", "responsable_admission", "agent_admin", "commercial", "responsable_commercial"] },
  { to: "/admin/kami-street", label: "KAMI STREET", icon: ShoppingCart, roles: ["admin", "employe", "commercial", "responsable_commercial"] },
  { to: "/admin/orders", label: "Commandes", icon: Storefront, roles: ["admin", "employe", "commercial", "responsable_commercial"] },
  { to: "/admin/ai", label: "Assistant IA", icon: Robot, roles: ["admin", "employe", "animateur", "responsable_admission", "agent_admin", "commercial", "responsable_commercial"] },
  { to: "/admin/blog", label: "Blog", icon: Article, roles: ["admin", "employe", "responsable_admission", "agent_admin", "commercial", "responsable_commercial"] },
  { to: "/admin/employees", label: "Employés", icon: Users, roles: ["admin", "responsable_commercial"] },
  { to: "/admin/activite", label: "Activité", icon: TrendUp, roles: ["admin"] },
  { to: "/admin/settings", label: "Paramètres", icon: Gear, roles: ["admin"] },
  { to: "/admin/marketing", label: "Marketing", icon: ChartBar, roles: ["admin", "employe", "responsable_admission", "agent_admin", "commercial", "responsable_commercial", "agent_telephonique"] },
  { to: "/admin/elearning", label: "E-learning", icon: GraduationCap, color: "text-blue-600 hover:bg-blue-50", roles: ["admin", "employe", "responsable_admission", "agent_admin"] },
  { to: "/admin/aide", label: "Centre d'aide", icon: Question, roles: ["admin", "employe", "animateur", "responsable_admission", "agent_admin", "commercial", "responsable_commercial"] },
];

const NOTIFICATION_ROLES = ["admin", "employe", "responsable_admission", "agent_admin", "commercial", "responsable_commercial", "agent_telephonique"];

const ROLE_LABELS = {
  admin: "Administrateur",
  employe: "Employé",
  animateur: "Animateur",
  responsable_admission: "Resp. admission",
  agent_admin: "Agent administratif",
  commercial: "Commercial",
  responsable_commercial: "Responsable commercial",
  agent_telephonique: "Agent téléphonique",
  etudiant: "Étudiant",
};

export default function Layout({ children }) {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [open, setOpen] = useState(false);
  // Réduction de la sidebar (desktop uniquement) — persistée pour que le
  // choix survive au rechargement/à la navigation entre pages.
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem("sidebar_collapsed") === "1");
  useEffect(() => {
    localStorage.setItem("sidebar_collapsed", collapsed ? "1" : "0");
  }, [collapsed]);

  // Temps de travail réel (page Activité) : TOUTE interaction avec la
  // plateforme (clic, frappe, scroll, mouvement de souris, molette, tap
  // tactile) signale au backend qu'on est actif, throttlé à un appel toutes
  // les 20s max — pas à chaque appel API comme avant, ce qui comptait aussi
  // le simple polling en arrière-plan (cloche de notifications...) comme du
  // temps de présence même onglet laissé ouvert sans personne devant l'écran.
  // Le backend (services/activity.py::ping_interaction) met le décompte en
  // pause après 5 min sans qu'aucun de ces pings n'arrive.
  const lastInteractionPingRef = useRef(0);
  useEffect(() => {
    const INTERACTION_PING_THROTTLE_MS = 20_000;
    const onInteraction = () => {
      const now = Date.now();
      if (now - lastInteractionPingRef.current < INTERACTION_PING_THROTTLE_MS) return;
      lastInteractionPingRef.current = now;
      api.post("/me/activity-ping").catch(() => {});
    };
    const events = ["click", "keydown", "scroll", "mousemove", "wheel", "touchstart", "pointerdown"];
    events.forEach((ev) => window.addEventListener(ev, onInteraction, { passive: true }));
    onInteraction();
    return () => events.forEach((ev) => window.removeEventListener(ev, onInteraction));
  }, []);

  // allowed_pages non vide = restriction supplémentaire posée par un admin
  // depuis la page Employés (voir PUT /employees/{uid}/pages) — en plus du
  // rôle, pas à sa place ; vide (cas par défaut) = comportement historique,
  // uniquement le rôle compte.
  const restricted = Array.isArray(user?.allowed_pages) && user.allowed_pages.length > 0;
  const nav = navAll.filter((n) => n.roles.includes(user?.role) && (!restricted || user.allowed_pages.includes(n.to)));

  const handleLogout = async () => {
    await logout();
    navigate("/login");
  };

  return (
    <div className="min-h-screen flex bg-[#f8f9fa]" data-testid="admin-layout">
      <aside
        className={`fixed inset-y-0 left-0 z-40 bg-white border-r border-gray-200 transform transition-all duration-200 ${
          open ? "translate-x-0" : "-translate-x-full"
        } md:translate-x-0 overflow-y-auto overflow-x-hidden ${collapsed ? "w-20" : "w-72"}`}
        data-testid="sidebar"
      >
        <div className={`h-16 flex items-center ${collapsed ? "justify-center px-2" : "justify-between px-6"} border-b border-gray-200 sticky top-0 bg-white z-10`}>
          <Link to="/admin" className="flex items-center gap-2 min-w-0" data-testid="sidebar-logo">
            <img src="/logo-tdl.png" alt="TDL Formation" className="w-9 h-9 rounded object-contain bg-black shrink-0" />
            {!collapsed && <span className="font-display font-bold text-lg tracking-tight truncate">TDL Formation</span>}
          </Link>
          <button onClick={() => setOpen(false)} className="md:hidden p-2" aria-label="Fermer menu" data-testid="sidebar-close">
            <X size={20} />
          </button>
        </div>

        <nav className="px-3 py-4 space-y-1">
          {nav.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              onClick={() => setOpen(false)}
              title={collapsed ? item.label : undefined}
              className={({ isActive }) =>
                `flex items-center gap-3 px-3 py-2.5 rounded-md text-sm font-medium transition-colors ${collapsed ? "justify-center" : ""} ${
                  isActive ? "bg-[#0a0a0a] text-white hover:bg-[#1a1a1a]" : item.color || "text-gray-700 hover:bg-gray-100"
                }`
              }
              data-testid={`nav-${item.label.toLowerCase().replace(/\s+/g, "-")}`}
            >
              <item.icon size={18} weight={location.pathname === item.to ? "fill" : "regular"} />
              {!collapsed && <span>{item.label}</span>}
            </NavLink>
          ))}
        </nav>

        <div className="border-t border-gray-200 p-4 mt-4">
          <div className={`flex items-center gap-3 mb-3 ${collapsed ? "justify-center" : ""}`}>
            <div className="w-9 h-9 rounded-full bg-[#d4af37] flex items-center justify-center font-semibold text-sm text-black shrink-0" title={collapsed ? user?.name : undefined}>
              {user?.name?.[0] || "U"}
            </div>
            {!collapsed && (
              <div className="flex-1 min-w-0">
                <p className="text-sm font-semibold truncate" data-testid="sidebar-user-name">{user?.name}</p>
                <p className="text-xs text-gray-500 truncate">{ROLE_LABELS[user?.role] || user?.role}</p>
              </div>
            )}
          </div>
          <Link
            to="/change-password"
            className={`w-full flex items-center ${collapsed ? "justify-center" : "justify-center gap-2"} px-3 py-2 rounded-md text-sm font-medium border border-gray-300 hover:bg-gray-100 text-gray-700 transition-colors mb-2`}
            data-testid="change-password-link"
            title={collapsed ? "Mon compte : email, mot de passe" : undefined}
          >
            <Key size={16} /> {!collapsed && "Mon compte (email, mot de passe)"}
          </Link>
          <button
            onClick={handleLogout}
            className={`w-full flex items-center ${collapsed ? "justify-center" : "justify-center gap-2"} px-3 py-2 rounded-md text-sm font-medium border border-gray-300 hover:bg-gray-100 text-gray-700 transition-colors`}
            data-testid="logout-button"
            title={collapsed ? "Déconnexion" : undefined}
          >
            <SignOut size={16} /> {!collapsed && "Déconnexion"}
          </button>
        </div>
      </aside>

      {/* Bascule plier/déplier — bouton flottant fixé au milieu de la hauteur
          d'écran, à cheval sur le bord de la sidebar : reste visible sur
          n'importe quelle page et à n'importe quelle position de défilement,
          contrairement à un bouton logé en haut de la sidebar qu'il fallait
          remonter pour voir. Desktop uniquement (mobile = menu en overlay). */}
      <button
        onClick={() => setCollapsed((c) => !c)}
        className={`hidden md:flex items-center justify-center fixed top-1/2 z-50 h-9 w-9 rounded-full bg-white border border-gray-300 shadow-md text-gray-500 hover:text-gray-900 hover:border-gray-400 hover:shadow-lg transition-all duration-200 ${collapsed ? "left-20" : "left-72"}`}
        style={{ transform: "translate(-50%, -50%)" }}
        aria-label={collapsed ? "Déplier le menu" : "Replier le menu"}
        title={collapsed ? "Déplier le menu" : "Replier le menu"}
        data-testid="sidebar-collapse-toggle"
      >
        {collapsed ? <CaretRight size={16} weight="bold" /> : <CaretLeft size={16} weight="bold" />}
      </button>

      {open && (
        <div onClick={() => setOpen(false)} className="fixed inset-0 bg-black/40 z-30 md:hidden" />
      )}

      <div className={`flex-1 flex flex-col min-w-0 transition-all duration-200 ${collapsed ? "md:ml-20" : "md:ml-72"}`}>
        <header className="h-16 bg-white border-b border-gray-200 flex items-center px-4 md:px-8 sticky top-0 z-20">
          <button onClick={() => setOpen(true)} className="md:hidden p-2 mr-2" aria-label="Ouvrir menu" data-testid="sidebar-open">
            <List size={22} />
          </button>
          <div className="flex-1 min-w-0">
            {/* Sur téléphone, le bandeau passait sur 2 lignes : version courte. */}
            <p className="overline truncate hidden sm:block">TDL Formation · Plateforme interne</p>
            <p className="overline truncate sm:hidden">TDL Formation</p>
          </div>
          {NOTIFICATION_ROLES.includes(user?.role) && <NotificationBell />}
          <Link to="/" className="text-sm text-gray-600 hover:text-[#d4af37] hidden md:inline ml-4" data-testid="header-public-link">
            Site public →
          </Link>
        </header>
        <main className="flex-1 p-4 md:p-8" data-testid="main-content">
          {children}
        </main>
      </div>
    </div>
  );
}