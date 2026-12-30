import { useEffect, useState, useCallback, useRef } from "react";
import { api } from "@/lib/api";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { formatDateTimeFR } from "@/lib/dateFormat";
import PhotoCapture from "@/components/PhotoCapture";
import { GraduationCap, MagnifyingGlass, CheckCircle, Lock, LockOpen, Phone, EnvelopeSimple, ClockCounterClockwise, Files, ArrowClockwise } from "@phosphor-icons/react";
import { toast } from "sonner";

// Page E-learning (26/11/2026) : gère les comptes e-learning VTC via l'API publique TDL
// Brain (proxy backend /elearning/apprenants, voir routers/elearning.py et
// services/tdl_brain.py). Trois niveaux : premium (suivi humain + cours proposés),
// standard (autonome, Brain limité et sans proposition de tuteur), uber (accès complet,
// partenaire Uber - jamais à créer/modifier manuellement ici).

const TIER_LABEL = { premium: "Premium", standard: "Standard", uber: "Uber (partenaire)" };
const TIER_BADGE = {
  premium: "bg-amber-100 text-amber-700 hover:bg-amber-100",
  standard: "bg-blue-100 text-blue-700 hover:bg-blue-100",
  uber: "bg-zinc-200 text-zinc-700 hover:bg-zinc-200",
};

const emptyForm = { email: "", first_name: "", last_name: "", elearning_tier: "standard" };

// Alerte inactivité Uber (01/12/2026) : seuil déjà appliqué côté API TDL Brain
// (app/api/v1/apprenants/route.ts, champ uberInactive), ré-affiché ici tel quel.
const UBER_INACTIVITY_DAYS = 14;

function formatTimeSpent(seconds) {
  if (!seconds) return "—";
  const h = Math.floor(seconds / 3600);
  const m = Math.round((seconds % 3600) / 60);
  if (h === 0) return `${m} min`;
  return `${h} h ${m.toString().padStart(2, "0")}`;
}

const SORT_ACCESSORS = {
  createdAt: (a) => new Date(a.createdAt || 0).getTime(),
  lastSeenAt: (a) => new Date(a.suivi?.lastSeenAt || 0).getTime(),
  timeSpentS: (a) => a.suivi?.timeSpentS || 0,
  elearningTier: (a) => a.elearningTier || "",
};

// Filtre par activité (14/12/2026) - filtré côté TDL Brain (paramètre activity), voir
// app/api/v1/apprenants/route.ts. Le même test est rejoué ici sur la page reçue, pour
// rester juste même si TDL Brain n'est pas encore déployé avec ce filtre.
const ACTIVITY_FILTERS = [
  { value: "all", label: "Toutes les activités" },
  { value: "never", label: "Jamais connectés" },
  { value: "connected", label: "Déjà connectés" },
  { value: "inactive", label: `Inactifs depuis ${UBER_INACTIVITY_DAYS} jours ou plus` },
];
function matchesActivity(a, filter) {
  const seen = a.suivi?.lastSeenAt;
  if (filter === "never") return !seen;
  if (filter === "connected") return !!seen;
  if (filter === "inactive") {
    const ref = new Date(seen || a.createdAt || 0).getTime();
    return Date.now() - ref > UBER_INACTIVITY_DAYS * 24 * 3600 * 1000;
  }
  return true;
}

// Recherche (28/12/2026) : même test que TDL Brain (chaque mot dans l'email, le prénom,
// le nom ou le téléphone), rejoué sur la page reçue, sans tenir compte des accents ni
// des espaces du téléphone - utile tant que TDL Brain n'est pas déployé avec q.
const sansAccents = (v) => String(v || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
function matchesSearch(a, query) {
  const words = sansAccents(query).split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const phone = String(a.phone || "").replace(/[\s.-]/g, "");
  const champs = [a.email, a.firstName, a.lastName].map(sansAccents);
  return words.every((w) => champs.some((c) => c.includes(w)) || phone.includes(w)
    || (/^0\d{3,}$/.test(w) && phone.includes(w.slice(1))));
}

// Filtres par colonne (30/12/2026, onglet Comptes Uber - appels) : une ligne de filtres
// sous l'en-tête du tableau. Ces onglets chargent tous les comptes d'un coup, le filtre
// se fait donc ici sur la liste reçue, sans requête de plus.
const COL_FILTERS_EMPTY = {
  apprenant: "", origine: "all", inscritDu: "", inscritAu: "", activite: "all", temps: "all", niveau: "all",
  dossierCma: "all", inscriptionCma: "all", qualification: "all", departement: "", examen: "all", notes: "all", acces: "all",
};
const JOUR_MS = 24 * 3600 * 1000;
const COL_ACTIVITE = [
  { value: "all", label: "Toutes" }, { value: "never", label: "Jamais connecté" },
  { value: "7", label: "Moins de 7 j" }, { value: "7_14", label: "7 à 14 j" }, { value: "14", label: `${UBER_INACTIVITY_DAYS} j et plus` },
];
const COL_TEMPS = [
  { value: "all", label: "Tous" }, { value: "0", label: "Aucun" }, { value: "1", label: "Moins de 1 h" },
  { value: "1_5", label: "1 à 5 h" }, { value: "5", label: "5 h et plus" },
];
const COL_EXAMEN = [
  { value: "all", label: "Toutes" }, { value: "avec", label: "Avec date" }, { value: "sans", label: "Sans date" },
  { value: "a_venir", label: "À venir" }, { value: "passee", label: "Passée" },
];
const COL_ACCES = [
  { value: "all", label: "Tous" }, { value: "ouvert", label: "Ouvert" }, { value: "ferme", label: "Fermé" },
  { value: "non_eligible", label: "Non éligible Uber" }, { value: "paiement", label: "Paiement abandonné" },
];
function accesDe(a) {
  if (a.uberIneligible?.awaitingCall) return "non_eligible";
  if (a.paymentAbandoned?.flagged) return "paiement";
  return a.suivi?.accessClosedAt ? "ferme" : "ouvert";
}
function matchesColumns(a, f) {
  if (f.apprenant && !matchesSearch(a, f.apprenant)) return false;
  if (f.origine !== "all" && (a.partnerCode || a.entrySource || "") !== f.origine) return false;
  const inscrit = (a.createdAt || "").slice(0, 10);
  if (f.inscritDu && (!inscrit || inscrit < f.inscritDu)) return false;
  if (f.inscritAu && (!inscrit || inscrit > f.inscritAu)) return false;
  if (f.activite !== "all") {
    const seen = a.suivi?.lastSeenAt;
    if (f.activite === "never") { if (seen) return false; } else {
      if (!seen) return false;
      const jours = (Date.now() - new Date(seen).getTime()) / JOUR_MS;
      if (f.activite === "7" && jours >= 7) return false;
      if (f.activite === "7_14" && (jours < 7 || jours >= UBER_INACTIVITY_DAYS)) return false;
      if (f.activite === "14" && jours < UBER_INACTIVITY_DAYS) return false;
    }
  }
  if (f.temps !== "all") {
    const h = (a.suivi?.timeSpentS || 0) / 3600;
    if (f.temps === "0" && h > 0) return false;
    if (f.temps === "1" && !(h > 0 && h < 1)) return false;
    if (f.temps === "1_5" && !(h >= 1 && h < 5)) return false;
    if (f.temps === "5" && h < 5) return false;
  }
  if (f.niveau !== "all" && (a.elearningTier || "attente") !== f.niveau) return false;
  if (f.dossierCma !== "all" && (a.suivi?.cmaDossierStatus || "aucun") !== f.dossierCma) return false;
  if (f.inscriptionCma !== "all" && (a.cmaRegistrationStatus || "aucun") !== f.inscriptionCma) return false;
  if (f.qualification !== "all" && (a.callQualification || "aucune") !== f.qualification) return false;
  if (f.departement && !String(a.cmaDepartment || "").toLowerCase().includes(f.departement.trim().toLowerCase())) return false;
  if (f.examen !== "all") {
    const d = a.theoryExamDate || "";
    const today = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" });
    if (f.examen === "avec" && !d) return false;
    if (f.examen === "sans" && d) return false;
    if (f.examen === "a_venir" && !(d && d >= today)) return false;
    if (f.examen === "passee" && !(d && d < today)) return false;
  }
  if (f.notes === "avec" && !a.callNotesHistory?.length) return false;
  if (f.notes === "sans" && a.callNotesHistory?.length) return false;
  if (f.acces !== "all" && accesDe(a) !== f.acces) return false;
  return true;
}

function ColSelect({ value, onChange, options, testid }) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger className={`h-7 text-xs font-normal normal-case min-w-[110px] ${value !== "all" ? "border-amber-400 bg-amber-50" : ""}`} data-testid={testid}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {options.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}
      </SelectContent>
    </Select>
  );
}

// Examen blanc (14/12/2026) : état d'accès + notes, renvoyés par l'activité TDL Brain.
const EXAM_BLANC_ETAT = {
  debloque_staff: { label: "Débloqué manuellement - en attente de son passage", cls: "bg-amber-50 text-amber-800 border-amber-200" },
  ouvert_ready: { label: "Ouvert (Ready Examen atteint)", cls: "bg-green-50 text-green-700 border-green-200" },
  verrouille: { label: "Verrouillé", cls: "bg-zinc-50 text-zinc-600 border-zinc-200" },
};

function ExamBlancSection({ examBlanc, busy, onUnlock, onCancel }) {
  const [openId, setOpenId] = useState(null);
  if (!examBlanc) {
    // TDL Brain pas encore à jour : ancien comportement (bouton seul).
    return (
      <Button size="sm" variant="outline" disabled={busy} onClick={onUnlock}>
        Débloquer l'examen blanc
      </Button>
    );
  }
  const etat = EXAM_BLANC_ETAT[examBlanc.etat] || EXAM_BLANC_ETAT.verrouille;
  const results = examBlanc.results || [];
  return (
    <div className="space-y-2">
      <div className={`rounded-md border px-2 py-1.5 text-xs font-medium ${etat.cls}`}>
        {etat.label}
        {examBlanc.etat === "debloque_staff" && examBlanc.unlockedByStaffAt && (
          <span className="font-normal"> (depuis le {formatDateTimeFR(examBlanc.unlockedByStaffAt)})</span>
        )}
      </div>
      <p className="text-xs text-zinc-500">
        Ready Examen : <b>{examBlanc.readyExamScore ?? 0} %</b> (accès normal à partir de {examBlanc.readyThreshold} %)
        {examBlanc.finalValidatedAt && <> · <span className="text-green-700">validé le {formatDateTimeFR(examBlanc.finalValidatedAt)}</span></>}
      </p>
      {examBlanc.etat === "debloque_staff" ? (
        <Button size="sm" variant="outline" disabled={busy} onClick={onCancel}>
          <Lock size={14} className="mr-1" /> Annuler le déblocage
        </Button>
      ) : examBlanc.etat === "verrouille" ? (
        <>
          <p className="text-xs text-zinc-400">
            Débloque un passage pour l'évaluer sans attendre les {examBlanc.readyThreshold} %. Usage unique,
            consommé à sa prochaine soumission.
          </p>
          <Button size="sm" variant="outline" disabled={busy} onClick={onUnlock}>
            <LockOpen size={14} className="mr-1" /> Débloquer l'examen blanc
          </Button>
        </>
      ) : null}
      <div className="pt-1">
        <div className="text-xs font-medium text-zinc-600 mb-1">Passages ({results.length})</div>
        {results.length === 0 ? (
          <p className="text-xs text-zinc-400 italic">Aucun examen blanc passé pour l'instant.</p>
        ) : (
          <ul className="space-y-1">
            {results.map((r) => (
              <li key={r.id} className="rounded border border-zinc-100 text-xs">
                <button
                  type="button"
                  className="w-full flex items-center justify-between gap-2 px-2 py-1.5 hover:bg-zinc-50 text-left"
                  onClick={() => setOpenId(openId === r.id ? null : r.id)}
                >
                  <span className="text-zinc-500">{formatDateTimeFR(r.takenAt)}</span>
                  <span className="flex items-center gap-2">
                    <b>{r.resultPct ?? "—"} %</b>
                    {r.noteSur20 !== null && r.noteSur20 !== undefined && <span className="text-zinc-500">{r.noteSur20}/20</span>}
                    {r.total > 0 && <span className="text-zinc-400">{r.correct}/{r.total} bonnes</span>}
                    <Badge className={r.pendingReview ? "bg-zinc-100 text-zinc-600 hover:bg-zinc-100" : r.passed ? "bg-green-100 text-green-700 hover:bg-green-100" : "bg-red-100 text-red-700 hover:bg-red-100"}>
                      {r.pendingReview ? "Provisoire" : r.passed ? "Réussi" : "Non réussi"}
                    </Badge>
                  </span>
                </button>
                {openId === r.id && r.epreuves?.length > 0 && (
                  <table className="w-full border-t border-zinc-100">
                    <tbody>
                      {r.epreuves.map((e) => (
                        <tr key={e.label} className={e.eliminatoire ? "text-red-700" : ""}>
                          <td className="px-2 py-0.5">{e.label} <span className="text-zinc-400">(coef. {e.coefficient})</span></td>
                          <td className="px-2 py-0.5 text-right whitespace-nowrap">{e.correct}/{e.total} · {e.pct} %{e.eliminatoire ? " · éliminatoire" : ""}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

const CMA_STATUS_LABEL = { a_completer: "À compléter", complet: "Complet" };
const CMA_STATUS_BADGE = {
  a_completer: "bg-orange-100 text-orange-700 hover:bg-orange-100",
  complet: "bg-green-100 text-green-700 hover:bg-green-100",
};

// Page d'appel des comptes Uber (17/12/2026) : mêmes intentions que la qualification des
// leads (voir Leads.jsx), adaptée à un candidat déjà inscrit (l'appel sert à faire le
// point sur sa progression/son dossier CMA, pas à le convertir en client).
const CALL_QUALIFICATION_LABEL = {
  a_contacter: "À contacter",
  interesse: "Intéressé / avance bien",
  pas_de_reponse: "Pas de réponse",
  injoignable: "Injoignable",
  a_relancer: "À relancer",
  plus_interesse: "Plus intéressé",
  inscrit: "Inscrit CMA",
};
const CALL_QUALIFICATION_BADGE = {
  a_contacter: "bg-zinc-100 text-zinc-600 hover:bg-zinc-100",
  interesse: "bg-green-100 text-green-700 hover:bg-green-100",
  pas_de_reponse: "bg-amber-100 text-amber-700 hover:bg-amber-100",
  injoignable: "bg-red-100 text-red-700 hover:bg-red-100",
  a_relancer: "bg-blue-100 text-blue-700 hover:bg-blue-100",
  plus_interesse: "bg-zinc-200 text-zinc-700 hover:bg-zinc-200",
  inscrit: "bg-emerald-100 text-emerald-700 hover:bg-emerald-100",
};

// Statut d'inscription CMA (distinct du statut du dossier administratif ci-dessus) :
// "en_cours" = examen blanc final validé, pas encore inscrit à une session réelle ;
// "valide" = déjà inscrit à sa date d'examen théorique (voir TDL Brain
// lib/examEnrollment.ts). null = aucun des deux.
const CMA_REGISTRATION_LABEL = { en_cours: "En cours", valide: "Validé" };
// Filtres inscription CMA / dossier CMA (29/12/2026) - filtrés côté TDL Brain (paramètres
// cma et dossier), et rejoués ici sur la page reçue.
const CMA_FILTERS = [
  { value: "all", label: "Inscription CMA : toutes" },
  { value: "valide", label: "CMA validée" },
  { value: "en_cours", label: "CMA en cours" },
  { value: "aucun", label: "CMA ni en cours ni validée" },
];
const DOSSIER_FILTERS = [
  { value: "all", label: "Dossier CMA : tous" },
  { value: "complet", label: "Dossier complet" },
  { value: "a_completer", label: "Dossier à compléter" },
  { value: "aucun", label: "Aucun dossier" },
];
function matchesCma(a, filter) {
  if (filter === "all") return true;
  const st = a.cmaRegistrationStatus || null;
  return filter === "aucun" ? st === null : st === filter;
}
function matchesDossier(a, filter) {
  if (filter === "all") return true;
  const st = a.suivi?.cmaDossierStatus || null;
  return filter === "aucun" ? st === null : st === filter;
}
const CMA_REGISTRATION_BADGE = {
  en_cours: "bg-blue-100 text-blue-700 hover:bg-blue-100",
  valide: "bg-green-100 text-green-700 hover:bg-green-100",
};

// Candidats en difficulté : placer directement un candidat sur un créneau de visio depuis
// le CRM (demandé le 03/12/2026), sans attendre qu'il réserve lui-même depuis son espace -
// voir backend/routers/elearning.py (/followups, /live-sessions, /followups/{id}/book) et
// app/api/v1/followups côté TDL Brain.
function FollowupsPanel() {
  const [followups, setFollowups] = useState([]);
  const [loading, setLoading] = useState(false);
  const [bookingFor, setBookingFor] = useState(null); // followup en cours de planification
  const [sessions, setSessions] = useState([]);
  const [selectedSessionId, setSelectedSessionId] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const { data } = await api.get("/elearning/followups", { params: { status: "a_planifier" } });
      setFollowups(data.followups || []);
    } catch (e) {
      toast.error(e.response?.data?.detail || "Erreur lors du chargement");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const openBooking = async (followup) => {
    setBookingFor(followup);
    setSelectedSessionId("");
    setSessions([]);
    try {
      const { data } = await api.get("/elearning/live-sessions", { params: { module_id: followup.moduleId } });
      setSessions(data.liveSessions || []);
    } catch (e) {
      toast.error(e.response?.data?.detail || "Erreur lors du chargement des créneaux");
    }
  };

  const confirmBooking = async () => {
    if (!bookingFor || !selectedSessionId) return;
    setSubmitting(true);
    try {
      await api.post(`/elearning/followups/${bookingFor.id}/book`, { live_session_id: selectedSessionId });
      toast.success(`${bookingFor.candidateName || bookingFor.candidateEmail} placé(e) sur le créneau`);
      setBookingFor(null);
      load();
    } catch (e) {
      toast.error(e.response?.data?.detail || "Erreur lors de la réservation");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <>
      <Card className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-zinc-50 text-zinc-500 text-xs uppercase">
            <tr>
              <th className="text-left p-3">Candidat</th>
              <th className="text-left p-3">Module</th>
              <th className="text-left p-3">Motif</th>
              <th className="text-left p-3">Demande du</th>
              <th className="text-left p-3">Actions</th>
            </tr>
          </thead>
          <tbody>
            {loading && <tr><td colSpan={5} className="p-6 text-center text-zinc-400">Chargement...</td></tr>}
            {!loading && followups.length === 0 && (
              <tr><td colSpan={5} className="p-6 text-center text-zinc-400">Aucune demande de suivi à planifier</td></tr>
            )}
            {followups.map((f) => (
              <tr key={f.id} className="border-t">
                <td className="p-3">
                  <div className="font-medium">{f.candidateName || "—"}</div>
                  <div className="text-xs text-zinc-400">{f.candidateEmail}</div>
                </td>
                <td className="p-3">{f.moduleTitle || "—"}</td>
                <td className="p-3 text-zinc-500">{f.reason}</td>
                <td className="p-3 text-zinc-500">{formatDateTimeFR(f.createdAt)}</td>
                <td className="p-3">
                  <Button size="sm" onClick={() => openBooking(f)}>Planifier une visio</Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>

      <Dialog open={!!bookingFor} onOpenChange={(v) => !v && setBookingFor(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              Planifier {bookingFor?.candidateName || bookingFor?.candidateEmail} — {bookingFor?.moduleTitle}
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            {sessions.length === 0 ? (
              <p className="text-sm text-zinc-400">Aucun créneau à venir pour ce module - créez-en un depuis le Brain.</p>
            ) : (
              <Select value={selectedSessionId} onValueChange={setSelectedSessionId}>
                <SelectTrigger><SelectValue placeholder="Choisir un créneau" /></SelectTrigger>
                <SelectContent>
                  {sessions.map((s) => (
                    <SelectItem key={s.id} value={s.id}>
                      {formatDateTimeFR(s.scheduledAt)} — {s.formateurName}
                      {s.capacity ? ` (${s.bookedCount}/${s.capacity})` : ""}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
            <Button className="w-full" disabled={submitting || !selectedSessionId} onClick={confirmBooking}>
              {submitting ? "Confirmation..." : "Confirmer"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}

// Notes d'appel horodatées (17/12/2026, page d'appel des comptes Uber) - même principe
// visuel que l'historique de notes des leads (Leads.jsx), dans un dialog dédié.
function CallNotesDialog({ apprenant, open, onOpenChange, onAddNote }) {
  const [text, setText] = useState("");
  const [saving, setSaving] = useState(false);
  const history = apprenant?.callNotesHistory || [];

  const submit = async () => {
    if (!text.trim()) return;
    setSaving(true);
    try {
      await onAddNote(text.trim());
      setText("");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Notes d'appel — {apprenant ? ([apprenant.firstName, apprenant.lastName].filter(Boolean).join(" ") || apprenant.email) : ""}</DialogTitle>
        </DialogHeader>
        <div className="space-y-3">
          {history.length === 0 ? (
            <p className="text-sm text-zinc-400 italic">Aucune note pour l'instant.</p>
          ) : (
            <ul className="space-y-2 max-h-64 overflow-y-auto">
              {[...history].reverse().map((n, i) => (
                <li key={i} className="rounded-md border border-zinc-100 p-2 text-sm">
                  <p className="whitespace-pre-wrap">{n.text}</p>
                  <p className="text-xs text-zinc-400 mt-1">
                    {formatDateTimeFR(n.at)}{n.by ? ` — ${n.by}` : ""}
                  </p>
                </li>
              ))}
            </ul>
          )}
          <Textarea
            rows={3}
            placeholder="Ajouter une note (ex : contacté le, point sur son dossier CMA...)"
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          <Button className="w-full" disabled={saving || !text.trim()} onClick={submit}>
            {saving ? "Enregistrement..." : "Ajouter la note"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

// Bandeau de chiffres (29/12/2026, « voir le nombre d'inscrits et des statistiques en
// haut ») - voir app/api/v1/apprenants/stats côté TDL Brain. Un clic sur une case
// applique le filtre correspondant au tableau.
function StatCard({ label, value, hint, tone = "zinc", active, onClick }) {
  const tones = {
    zinc: "text-zinc-900", amber: "text-amber-600", green: "text-green-700",
    blue: "text-blue-700", red: "text-red-600", orange: "text-orange-600",
  };
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={!onClick}
      className={`text-left rounded-lg border bg-white px-3 py-2 transition-colors ${
        onClick ? "hover:border-amber-400 hover:bg-amber-50/40 cursor-pointer" : "cursor-default"
      } ${active ? "border-amber-500 ring-1 ring-amber-300" : "border-zinc-200"}`}
    >
      <div className="text-[11px] uppercase tracking-wide text-zinc-500">{label}</div>
      <div className={`text-2xl font-semibold leading-tight ${tones[tone]}`}>{value ?? "—"}</div>
      {hint && <div className="text-[11px] text-zinc-400">{hint}</div>}
    </button>
  );
}

const pct = (n, total) => (total ? `${Math.round((n / total) * 100)} %` : "");

function StatsBar({ stats, loading, tab, activityFilter, cmaFilter, dossierFilter, onFilter }) {
  if (!stats) {
    return (
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2">
        {Array.from({ length: 8 }).map((_, i) => (
          <div key={i} className="h-[74px] rounded-lg border border-zinc-200 bg-zinc-50 animate-pulse" />
        ))}
      </div>
    );
  }
  const t = stats.total;
  return (
    <div className={`grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2 transition-opacity ${loading ? "opacity-70" : ""}`}>
      <StatCard
        label={tab === "uber" ? "Comptes Uber" : "Inscrits"}
        value={t}
        hint={`+${stats.nouveaux7j} en 7 j · +${stats.nouveaux30j} en 30 j`}
        onClick={() => onFilter({ activity: "all", cma: "all", dossier: "all" })}
      />
      <StatCard
        label="Par niveau"
        value={tab === "uber" ? stats.niveaux.uber : stats.niveaux.premium + stats.niveaux.standard + stats.niveaux.uber}
        hint={tab === "uber" ? "accès complet" : `Premium ${stats.niveaux.premium} · Standard ${stats.niveaux.standard} · Uber ${stats.niveaux.uber}`}
      />
      <StatCard
        label="Actifs 7 jours"
        value={stats.connexion.actifs7j}
        hint={pct(stats.connexion.actifs7j, t)}
        tone="green"
        active={activityFilter === "connected"}
        onClick={() => onFilter({ activity: activityFilter === "connected" ? "all" : "connected" })}
      />
      <StatCard
        label="Jamais connectés"
        value={stats.connexion.jamais}
        hint={pct(stats.connexion.jamais, t)}
        tone="red"
        active={activityFilter === "never"}
        onClick={() => onFilter({ activity: activityFilter === "never" ? "all" : "never" })}
      />
      <StatCard
        label={`Inactifs ${UBER_INACTIVITY_DAYS} j+`}
        value={stats.connexion.inactifs14j}
        hint={pct(stats.connexion.inactifs14j, t)}
        tone="orange"
        active={activityFilter === "inactive"}
        onClick={() => onFilter({ activity: activityFilter === "inactive" ? "all" : "inactive" })}
      />
      <StatCard
        label="Dossier complet"
        value={stats.dossier.complet}
        hint={`${stats.dossier.a_completer} à compléter · ${stats.dossier.aucun} sans dossier`}
        tone="green"
        active={dossierFilter === "complet"}
        onClick={() => onFilter({ dossier: dossierFilter === "complet" ? "all" : "complet" })}
      />
      <StatCard
        label="CMA validée"
        value={stats.cma.valide}
        hint={`${stats.examensAVenir} examen(s) à venir`}
        tone="green"
        active={cmaFilter === "valide"}
        onClick={() => onFilter({ cma: cmaFilter === "valide" ? "all" : "valide" })}
      />
      <StatCard
        label="CMA en cours"
        value={stats.cma.en_cours}
        hint={`examen blanc validé : ${stats.examenBlancValide}`}
        tone="blue"
        active={cmaFilter === "en_cours"}
        onClick={() => onFilter({ cma: cmaFilter === "en_cours" ? "all" : "en_cours" })}
      />
    </div>
  );
}

// « Afficher plus » seulement quand la liste est paginée (les onglets Uber et les vues
// filtrées chargent déjà jusqu'à 1000 comptes d'un coup).
function isPaginatedView(tab, activityFilter, cmaFilter, dossierFilter) {
  return tab !== "uber" && tab !== "payment_abandoned" && activityFilter === "all" && cmaFilter === "all" && dossierFilter === "all";
}

// Rafraîchissement automatique discret du tableau et des chiffres (29/12/2026).
const AUTO_REFRESH_MS = 90 * 1000;
const PAGE_SIZE = 100;

export default function Elearning() {
  const [tab, setTab] = useState("pending"); // pending | uber | all
  const [items, setItems] = useState([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState("");
  // Recherche (28/12/2026) : une requête par lettre tapée, et une réponse lente pouvait
  // écraser la bonne. On attend 350 ms après la dernière frappe et on ignore les
  // réponses d'une recherche dépassée.
  const [searchQuery, setSearchQuery] = useState("");
  const requestSeq = useRef(0);
  useEffect(() => {
    const t = setTimeout(() => setSearchQuery(search.trim()), 350);
    return () => clearTimeout(t);
  }, [search]);
  const [activityFilter, setActivityFilter] = useState("all");
  const [cmaFilter, setCmaFilter] = useState("all");
  const [dossierFilter, setDossierFilter] = useState("all");
  const [colFilters, setColFilters] = useState(COL_FILTERS_EMPTY);
  const setCol = (key, value) => setColFilters((f) => ({ ...f, [key]: value }));
  useEffect(() => { setColFilters(COL_FILTERS_EMPTY); }, [tab]);
  // Documents déposés par le candidat dans son espace e-learning (29/12/2026).
  const [docsFor, setDocsFor] = useState(null);
  const [docsDossier, setDocsDossier] = useState(null);
  const [docsLoading, setDocsLoading] = useState(false);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState(emptyForm);
  const [saving, setSaving] = useState(false);
  const [configError, setConfigError] = useState(null);
  const [sort, setSort] = useState({ key: "createdAt", dir: "desc" });
  const [activityFor, setActivityFor] = useState(null); // apprenant dont le détail d'activité est ouvert
  const [activityData, setActivityData] = useState(null);
  const [activityLoading, setActivityLoading] = useState(false);
  // Numéro de permis affiché/corrigible dans le dialog d'activité (03/12/2026, suite au
  // signalement Uber de 3 candidats avec leur NEPH à la place du numéro définitif).
  const [dossier, setDossier] = useState(null);
  const [permisInput, setPermisInput] = useState("");
  const [savingPermis, setSavingPermis] = useState(false);
  const [unlockingExamBlanc, setUnlockingExamBlanc] = useState(false);
  // Page d'appel des comptes Uber (17/12/2026) : notes horodatées.
  const [notesFor, setNotesFor] = useState(null);
  // Fluidité (29/12/2026) : le tableau reste affiché pendant une actualisation, chaque
  // vue déjà ouverte est servie tout de suite depuis le cache puis remise à jour en
  // arrière-plan, et une modification met la ligne à jour sans tout recharger.
  const [stats, setStats] = useState(null);
  const [statsLoading, setStatsLoading] = useState(false);
  const [lastUpdated, setLastUpdated] = useState(null);
  const [pageSize, setPageSize] = useState(PAGE_SIZE);
  const cacheRef = useRef(new Map());
  const viewKeyRef = useRef("");
  const statsSeq = useRef(0);
  useEffect(() => { setPageSize(PAGE_SIZE); }, [tab, searchQuery, activityFilter, cmaFilter, dossierFilter]);

  // Chiffres de tous les comptes, ou des seuls comptes Uber dans l'onglet Uber.
  const statsTier = tab === "uber" ? "uber" : "";
  const loadStats = useCallback(async () => {
    const seq = ++statsSeq.current;
    setStatsLoading(true);
    try {
      const { data } = await api.get("/elearning/apprenants-stats", { params: statsTier ? { tier: statsTier } : {} });
      if (seq === statsSeq.current) setStats(data?.stats || null);
    } catch {
      // bandeau facultatif : TDL Brain pas encore déployé ou indisponible
    } finally {
      if (seq === statsSeq.current) setStatsLoading(false);
    }
  }, [statsTier]);

  useEffect(() => { loadStats(); }, [loadStats]);

  const load = useCallback(async ({ silent = false } = {}) => {
    const seq = ++requestSeq.current;
    setConfigError(null);
    try {
      // Onglet Uber (01/12/2026, demandé pour le suivi des agents d'appel) : limite
      // relevée côté API (jusqu'à 1000) pour voir tous les comptes Uber d'un coup -
      // lecture seule, aucune écriture sur ces comptes ni sur le Google Sheet Uber.
      const filtered = activityFilter !== "all" || cmaFilter !== "all" || dossierFilter !== "all";
      const params = { limit: tab === "uber" || tab === "payment_abandoned" || filtered ? 1000 : pageSize };
      if (activityFilter !== "all") params.activity = activityFilter;
      if (cmaFilter !== "all") params.cma = cmaFilter;
      if (dossierFilter !== "all") params.dossier = dossierFilter;
      if (tab === "pending") params.pending = true;
      if (tab === "uber_ineligible") params.uber_ineligible = true;
      if (tab === "payment_abandoned") params.payment_abandoned = true;
      if (tab === "uber") params.tier = "uber";
      // Nom, prénom, morceau d'email ou téléphone (TDL Brain : paramètre q). Avant,
      // seul l'email exact et complet trouvait l'apprenant.
      if (searchQuery) params.q = searchQuery;
      const key = JSON.stringify(params);
      // Même vue sans la limite : « Afficher plus » garde les lignes déjà affichées.
      const viewKey = JSON.stringify({ ...params, limit: undefined });
      const cached = cacheRef.current.get(key);
      const otherView = viewKeyRef.current !== viewKey;
      viewKeyRef.current = viewKey;
      if (!silent && cached) {
        setItems(cached.items);
        setTotal(cached.total);
      } else if (!silent && otherView) {
        // Vue jamais chargée : pas de lignes d'un autre onglet pendant l'attente.
        setItems([]);
      }
      setLoading(true);
      const { data } = await api.get("/elearning/apprenants", { params });
      if (seq !== requestSeq.current) return;
      const next = { items: data.apprenants || [], total: data.total || 0 };
      cacheRef.current.set(key, next);
      setItems(next.items);
      setTotal(next.total);
      setLastUpdated(new Date());
    } catch (e) {
      if (seq !== requestSeq.current) return;
      const detail = e.response?.data?.detail;
      if (e.response?.status === 400) setConfigError(detail || "Intégration TDL Brain non configurée");
      else if (!silent) toast.error(detail || "Erreur lors du chargement");
    } finally {
      if (seq === requestSeq.current) setLoading(false);
    }
  }, [tab, searchQuery, activityFilter, cmaFilter, dossierFilter, pageSize]);

  useEffect(() => { load(); }, [load]);

  // Après une modification : la ligne est mise à jour tout de suite avec la réponse,
  // puis tableau et chiffres sont relus discrètement (regroupé si plusieurs clics).
  const mergeItem = useCallback((id, patch) => {
    if (!patch) return;
    setItems((prev) => prev.map((a) => (a.id === id
      ? { ...a, ...patch, suivi: { ...(a.suivi || {}), ...(patch.suivi || {}) } }
      : a)));
  }, []);
  const refreshTimer = useRef(null);
  const refreshSoon = useCallback(() => {
    cacheRef.current.clear();
    clearTimeout(refreshTimer.current);
    refreshTimer.current = setTimeout(() => { load({ silent: true }); loadStats(); }, 400);
  }, [load, loadStats]);
  useEffect(() => () => clearTimeout(refreshTimer.current), []);

  const refreshNow = () => {
    cacheRef.current.clear();
    load({ silent: true });
    loadStats();
  };

  // Actualisation automatique toutes les 90 s quand l'onglet du navigateur est visible et
  // qu'aucune fenêtre n'est ouverte, et au retour sur l'onglet.
  const dialogOpen = !!(activityFor || docsFor || notesFor || open);
  useEffect(() => {
    const tick = () => {
      if (document.visibilityState !== "visible" || dialogOpen) return;
      load({ silent: true });
      loadStats();
    };
    const id = setInterval(tick, AUTO_REFRESH_MS);
    const onVisible = () => { if (document.visibilityState === "visible") tick(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => { clearInterval(id); document.removeEventListener("visibilitychange", onVisible); };
  }, [load, loadStats, dialogOpen]);

  const applyFilters = ({ activity, cma, dossier }) => {
    // Les chiffres portent sur tous les comptes : depuis « En attente » ou « Non
    // éligibles », un clic ouvre la liste complète filtrée.
    if (tab === "pending" || tab === "uber_ineligible" || tab === "payment_abandoned") setTab("all");
    if (activity !== undefined) setActivityFilter(activity);
    if (cma !== undefined) setCmaFilter(cma);
    if (dossier !== undefined) setDossierFilter(dossier);
  };

  const toggleSort = (key) => {
    setSort((s) => (s.key === key ? { key, dir: s.dir === "asc" ? "desc" : "asc" } : { key, dir: "asc" }));
  };

  // Colonnes d'appel (qualification, département CMA, date d'examen, notes) : utiles
  // aussi pour la file "Paiement abandonné" (30/12/2026) - même besoin de suivi d'appel
  // que l'onglet Uber, sur des champs déjà génériques côté TDL Brain (pas propres à Uber).
  const showCallColumns = tab === "uber" || tab === "payment_abandoned";
  // Filtres par colonne : onglets chargés en entier (Comptes Uber, Paiement abandonné).
  const showColumnFilters = showCallColumns;
  const colFiltersActive = Object.keys(COL_FILTERS_EMPTY).some((k) => colFilters[k] !== COL_FILTERS_EMPTY[k]);
  const origines = [...new Set(items.map((a) => a.partnerCode || a.entrySource || "").filter(Boolean))].sort();

  const sortedItems = items.filter((a) => matchesActivity(a, activityFilter) && matchesCma(a, cmaFilter) && matchesDossier(a, dossierFilter) && matchesSearch(a, searchQuery)
    && (!showColumnFilters || matchesColumns(a, colFilters))).sort((a, b) => {
    const accessor = SORT_ACCESSORS[sort.key];
    if (!accessor) return 0;
    const av = accessor(a);
    const bv = accessor(b);
    const cmp = av > bv ? 1 : av < bv ? -1 : 0;
    return sort.dir === "asc" ? cmp : -cmp;
  });


  const register = async () => {
    if (!form.email.trim()) return toast.error("Email requis");
    setSaving(true);
    try {
      const { data } = await api.post("/elearning/apprenants", form);
      toast.success(data.matched ? "Apprenant déjà existant - fiche retrouvée" : "Apprenant inscrit");
      setOpen(false);
      setForm(emptyForm);
      refreshSoon();
    } catch (e) {
      toast.error(e.response?.data?.detail || "Erreur lors de l'inscription");
    } finally {
      setSaving(false);
    }
  };

  const activate = async (apprenant, tier) => {
    try {
      const { data } = await api.patch(`/elearning/apprenants/${apprenant.id}`, { elearning_tier: tier, active: true });
      toast.success(`${apprenant.email} activé (${TIER_LABEL[tier]})`);
      if (tab === "pending") setItems((prev) => prev.filter((a) => a.id !== apprenant.id));
      else mergeItem(apprenant.id, data);
      refreshSoon();
    } catch (e) {
      toast.error(e.response?.data?.detail || "Erreur");
    }
  };

  const changeTier = async (apprenant, tier) => {
    try {
      const { data } = await api.patch(`/elearning/apprenants/${apprenant.id}`, { elearning_tier: tier });
      toast.success(`Niveau changé en ${TIER_LABEL[tier]}`);
      mergeItem(apprenant.id, data);
      refreshSoon();
    } catch (e) {
      toast.error(e.response?.data?.detail || "Erreur");
    }
  };

  const resolveUberIneligible = async (apprenant, resolution) => {
    const labels = { tarif_non_partenaire: "tarif non-partenaire proposé", offre_presentiel: "offre en présentiel proposée", perdu: "candidat perdu", autre: "autre" };
    try {
      const { data } = await api.patch(`/elearning/apprenants/${apprenant.id}`, { uber_ineligible_resolution: resolution });
      toast.success(`${apprenant.email} : ${labels[resolution]}`);
      if (tab === "uber_ineligible") setItems((prev) => prev.filter((a) => a.id !== apprenant.id));
      else mergeItem(apprenant.id, data);
      refreshSoon();
    } catch (e) {
      toast.error(e.response?.data?.detail || "Erreur");
    }
  };

  const toggleAccess = async (apprenant) => {
    const closing = !apprenant.suivi?.accessClosedAt;
    if (closing && !window.confirm(`Fermer l'accès e-learning de ${apprenant.email} ?`)) return;
    try {
      const { data } = await api.patch(`/elearning/apprenants/${apprenant.id}`, { active: !closing });
      toast.success(closing ? "Accès fermé" : "Accès réouvert");
      mergeItem(apprenant.id, data);
      refreshSoon();
    } catch (e) {
      toast.error(e.response?.data?.detail || "Erreur");
    }
  };

  const changeCmaStatus = async (apprenant, status) => {
    try {
      await api.patch(`/elearning/apprenants/${apprenant.id}/cma-dossier`, { status });
      toast.success(`Dossier CMA de ${apprenant.email} : ${CMA_STATUS_LABEL[status]}`);
      mergeItem(apprenant.id, { suivi: { cmaDossierStatus: status } });
      refreshSoon();
    } catch (e) {
      toast.error(e.response?.data?.detail || "Erreur (aucun dossier CMA pour cet apprenant ?)");
    }
  };

  // Inscription CMA modifiable à la main (29/12/2026) : "auto" = revenir au calcul
  // automatique (examen blanc final validé / inscrit par le cycle mensuel).
  const changeCmaRegistration = async (apprenant, value) => {
    try {
      const { data } = await api.patch(`/elearning/apprenants/${apprenant.id}`, { cma_registration_status: value });
      setItems((prev) => prev.map((a) => (a.id === apprenant.id
        ? { ...a, cmaRegistrationStatus: data?.cmaRegistrationStatus ?? null, cmaRegistrationManual: !!data?.cmaRegistrationManual }
        : a)));
      refreshSoon();
      toast.success(value === "auto" ? "Inscription CMA : calcul automatique" : `Inscription CMA : ${CMA_REGISTRATION_LABEL[value]}`);
    } catch (e) {
      toast.error(e.response?.data?.detail || "Erreur");
    }
  };

  const openDocuments = async (apprenant) => {
    setDocsFor(apprenant);
    setDocsDossier(null);
    setDocsLoading(true);
    try {
      // Liens signés valables 5 min côté TDL Brain : rechargés à chaque ouverture.
      const { data } = await api.get(`/elearning/apprenants/${apprenant.id}/cma-dossier`);
      setDocsDossier(data?.dossier || null);
    } catch (e) {
      toast.error(e.response?.data?.detail || "Erreur lors du chargement des documents");
    } finally {
      setDocsLoading(false);
    }
  };

  const openActivity = async (apprenant) => {
    setActivityFor(apprenant);
    setActivityData(null);
    setDossier(null);
    setPermisInput("");
    setActivityLoading(true);
    try {
      const [activityRes, dossierRes] = await Promise.all([
        api.get(`/elearning/apprenants/${apprenant.id}/activity`),
        api.get(`/elearning/apprenants/${apprenant.id}/cma-dossier`).catch(() => null),
      ]);
      setActivityData(activityRes.data);
      if (dossierRes?.data?.dossier) {
        setDossier(dossierRes.data.dossier);
        setPermisInput(dossierRes.data.dossier.drivingLicenseNumber || "");
      }
    } catch (e) {
      toast.error(e.response?.data?.detail || "Erreur lors du chargement de l'activité");
    } finally {
      setActivityLoading(false);
    }
  };

  const saveDrivingLicense = async () => {
    if (!activityFor) return;
    setSavingPermis(true);
    try {
      const { data } = await api.patch(`/elearning/apprenants/${activityFor.id}/cma-dossier`, {
        driving_license_number: permisInput.trim(),
      });
      setDossier(data.dossier);
      toast.success("Numéro de permis mis à jour");
    } catch (e) {
      toast.error(e.response?.data?.detail || "Numéro invalide (8 à 15 caractères attendus)");
    } finally {
      setSavingPermis(false);
    }
  };

  // Déblocage manuel examen blanc (03/12/2026) : évaluer un candidat en difficulté à tout
  // moment, sans attendre qu'il atteigne le seuil Ready Examen (80%) - usage unique, voir
  // backend/routers/elearning.py.
  const refreshActivity = async (id) => {
    try {
      const { data } = await api.get(`/elearning/apprenants/${id}/activity`);
      setActivityData(data);
    } catch {
      // l'action a réussi, seul le rafraîchissement a échoué
    }
  };

  const unlockExamBlanc = async () => {
    if (!activityFor) return;
    setUnlockingExamBlanc(true);
    try {
      await api.post(`/elearning/apprenants/${activityFor.id}/exam-blanc-unlock`);
      toast.success("Examen blanc débloqué pour ce candidat (usage unique)");
      await refreshActivity(activityFor.id);
    } catch (e) {
      toast.error(e.response?.data?.detail || "Erreur lors du déblocage");
    } finally {
      setUnlockingExamBlanc(false);
    }
  };

  // Page d'appel des comptes Uber (17/12/2026) : date d'examen, département CMA,
  // qualification d'appel et notes horodatées - voir backend/routers/elearning.py.
  const changeExamDate = async (apprenant, value) => {
    try {
      const { data } = await api.patch(`/elearning/apprenants/${apprenant.id}`, { theory_exam_date: value || "" });
      toast.success(value ? `Date d'examen mise à jour (${value})` : "Date d'examen retirée");
      mergeItem(apprenant.id, data);
      refreshSoon();
    } catch (e) {
      toast.error(e.response?.data?.detail || "Erreur");
    }
  };

  const changeCmaDepartment = async (apprenant, value) => {
    try {
      const { data } = await api.patch(`/elearning/apprenants/${apprenant.id}`, { cma_department: value });
      mergeItem(apprenant.id, data);
      refreshSoon();
    } catch (e) {
      toast.error(e.response?.data?.detail || "Erreur");
    }
  };

  const changeCallQualification = async (apprenant, value) => {
    try {
      const { data } = await api.patch(`/elearning/apprenants/${apprenant.id}`, { call_qualification: value });
      toast.success(`Qualification : ${CALL_QUALIFICATION_LABEL[value]}`);
      mergeItem(apprenant.id, data);
      refreshSoon();
    } catch (e) {
      toast.error(e.response?.data?.detail || "Erreur");
    }
  };

  const addCallNote = async (text) => {
    if (!notesFor) return;
    try {
      const { data } = await api.post(`/elearning/apprenants/${notesFor.id}/notes`, { text });
      setNotesFor((prev) => (prev ? { ...prev, callNotesHistory: data.callNotesHistory } : prev));
      setItems((prev) => prev.map((a) => (a.id === notesFor.id ? { ...a, callNotesHistory: data.callNotesHistory } : a)));
      toast.success("Note ajoutée");
    } catch (e) {
      toast.error(e.response?.data?.detail || "Erreur lors de l'ajout de la note");
    }
  };

  const cancelExamBlancUnlock = async () => {
    if (!activityFor) return;
    setUnlockingExamBlanc(true);
    try {
      await api.delete(`/elearning/apprenants/${activityFor.id}/exam-blanc-unlock`);
      toast.success("Déblocage de l'examen blanc annulé");
      await refreshActivity(activityFor.id);
    } catch (e) {
      toast.error(e.response?.data?.detail || "Erreur lors de l'annulation");
    } finally {
      setUnlockingExamBlanc(false);
    }
  };

  return (
    <div className="p-6 space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div className="flex items-center gap-2">
          <GraduationCap size={28} className="text-amber-600" />
          <h1 className="text-xl font-semibold">E-learning VTC/Taxi</h1>
          <Badge variant="outline">{total} compte(s)</Badge>
          <Button size="sm" variant="ghost" onClick={refreshNow} disabled={loading} title="Actualiser le tableau et les chiffres">
            <ArrowClockwise size={15} className={loading || statsLoading ? "animate-spin" : ""} />
          </Button>
          {lastUpdated && (
            <span className="text-xs text-zinc-400">
              à jour à {lastUpdated.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })}
            </span>
          )}
        </div>
        <Dialog open={open} onOpenChange={setOpen}>
          <DialogTrigger asChild>
            <Button>Inscrire manuellement</Button>
          </DialogTrigger>
          <DialogContent>
            <DialogHeader><DialogTitle>Inscrire un apprenant e-learning</DialogTitle></DialogHeader>
            <div className="space-y-3">
              <Input placeholder="Email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
              <div className="flex gap-2">
                <Input placeholder="Prénom" value={form.first_name} onChange={(e) => setForm({ ...form, first_name: e.target.value })} />
                <Input placeholder="Nom" value={form.last_name} onChange={(e) => setForm({ ...form, last_name: e.target.value })} />
              </div>
              <Select value={form.elearning_tier} onValueChange={(v) => setForm({ ...form, elearning_tier: v })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="standard">Standard (autonome, Brain limité)</SelectItem>
                  <SelectItem value="premium">Premium (suivi humain)</SelectItem>
                </SelectContent>
              </Select>
              <Button className="w-full" disabled={saving} onClick={register}>
                {saving ? "Inscription..." : "Inscrire et activer"}
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      </div>

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList>
          <TabsTrigger value="pending">En attente d'activation</TabsTrigger>
          <TabsTrigger value="uber_ineligible">Non éligibles Uber - à appeler</TabsTrigger>
          <TabsTrigger value="payment_abandoned">Paiement abandonné - à relancer</TabsTrigger>
          <TabsTrigger value="uber">Comptes Uber - appels</TabsTrigger>
          <TabsTrigger value="all">Tous les comptes</TabsTrigger>
          <TabsTrigger value="difficulte">Candidats en difficulté</TabsTrigger>
        </TabsList>
      </Tabs>

      {tab !== "difficulte" && (
        <StatsBar
          stats={stats}
          loading={statsLoading}
          tab={tab}
          activityFilter={activityFilter}
          cmaFilter={cmaFilter}
          dossierFilter={dossierFilter}
          onFilter={applyFilters}
        />
      )}

      {tab === "difficulte" && <FollowupsPanel />}

      {tab !== "difficulte" && (
      <>
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-full max-w-sm">
          <MagnifyingGlass className="absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400" size={16} />
          <Input className="pl-9" placeholder="Rechercher par nom, prénom, email ou téléphone..." value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <Select value={activityFilter} onValueChange={setActivityFilter}>
          <SelectTrigger className="w-[260px]" data-testid="elearning-activity-filter"><SelectValue /></SelectTrigger>
          <SelectContent>
            {ACTIVITY_FILTERS.map((f) => <SelectItem key={f.value} value={f.value}>{f.label}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={cmaFilter} onValueChange={setCmaFilter}>
          <SelectTrigger className="w-[220px]" data-testid="elearning-cma-filter"><SelectValue /></SelectTrigger>
          <SelectContent>
            {CMA_FILTERS.map((f) => <SelectItem key={f.value} value={f.value}>{f.label}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={dossierFilter} onValueChange={setDossierFilter}>
          <SelectTrigger className="w-[200px]" data-testid="elearning-dossier-filter"><SelectValue /></SelectTrigger>
          <SelectContent>
            {DOSSIER_FILTERS.map((f) => <SelectItem key={f.value} value={f.value}>{f.label}</SelectItem>)}
          </SelectContent>
        </Select>
        {(activityFilter !== "all" || cmaFilter !== "all" || dossierFilter !== "all") && !loading && (
          <span className="text-xs text-zinc-500">{sortedItems.length} compte(s) dans ce filtre</span>
        )}
      </div>

      {configError && (
        <Card className="p-4 bg-red-50 text-red-700 text-sm">
          {configError} — vérifiez TDL_BRAIN_API_URL / TDL_BRAIN_API_KEY dans le backend.
        </Card>
      )}

      <Card className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-zinc-50 text-zinc-500 text-xs uppercase">
            <tr>
              <th className="text-left p-3">Apprenant</th>
              <th className="text-left p-3">Origine</th>
              <th className="text-left p-3 cursor-pointer select-none" onClick={() => toggleSort("createdAt")}>
                Inscrit le {sort.key === "createdAt" && (sort.dir === "asc" ? "↑" : "↓")}
              </th>
              <th className="text-left p-3 cursor-pointer select-none" onClick={() => toggleSort("lastSeenAt")}>
                Dernière activité {sort.key === "lastSeenAt" && (sort.dir === "asc" ? "↑" : "↓")}
              </th>
              <th className="text-left p-3 cursor-pointer select-none" onClick={() => toggleSort("timeSpentS")}>
                Temps passé {sort.key === "timeSpentS" && (sort.dir === "asc" ? "↑" : "↓")}
              </th>
              <th className="text-left p-3 cursor-pointer select-none" onClick={() => toggleSort("elearningTier")}>
                Niveau {sort.key === "elearningTier" && (sort.dir === "asc" ? "↑" : "↓")}
              </th>
              <th className="text-left p-3">Dossier CMA</th>
              <th className="text-left p-3">Inscription CMA</th>
              {showCallColumns && (
                <>
                  <th className="text-left p-3">Qualification</th>
                  <th className="text-left p-3">Département CMA</th>
                  <th className="text-left p-3">Date d'examen</th>
                  <th className="text-left p-3">Notes</th>
                </>
              )}
              <th className="text-left p-3">Accès</th>
              <th className="text-left p-3">Actions</th>
            </tr>
            {showColumnFilters && (
              <tr className="bg-white border-t align-top" data-testid="elearning-col-filters">
                <th className="p-2">
                  <Input className="h-7 text-xs font-normal normal-case min-w-[150px]" placeholder="Nom, email, tél."
                    value={colFilters.apprenant} onChange={(e) => setCol("apprenant", e.target.value)} />
                </th>
                <th className="p-2">
                  <ColSelect value={colFilters.origine} onChange={(v) => setCol("origine", v)}
                    options={[{ value: "all", label: "Toutes" }, ...origines.map((o) => ({ value: o, label: o }))]} />
                </th>
                <th className="p-2 space-y-1">
                  <Input type="date" title="Inscrit à partir du" className="h-7 text-xs font-normal w-[130px]"
                    value={colFilters.inscritDu} onChange={(e) => setCol("inscritDu", e.target.value)} />
                  <Input type="date" title="Inscrit jusqu'au" className="h-7 text-xs font-normal w-[130px]"
                    value={colFilters.inscritAu} onChange={(e) => setCol("inscritAu", e.target.value)} />
                </th>
                <th className="p-2"><ColSelect value={colFilters.activite} onChange={(v) => setCol("activite", v)} options={COL_ACTIVITE} /></th>
                <th className="p-2"><ColSelect value={colFilters.temps} onChange={(v) => setCol("temps", v)} options={COL_TEMPS} /></th>
                <th className="p-2">
                  <ColSelect value={colFilters.niveau} onChange={(v) => setCol("niveau", v)}
                    options={[{ value: "all", label: "Tous" }, ...Object.entries(TIER_LABEL).map(([v, l]) => ({ value: v, label: l })), { value: "attente", label: "En attente" }]} />
                </th>
                <th className="p-2">
                  <ColSelect value={colFilters.dossierCma} onChange={(v) => setCol("dossierCma", v)}
                    options={[{ value: "all", label: "Tous" }, ...Object.entries(CMA_STATUS_LABEL).map(([v, l]) => ({ value: v, label: l })), { value: "aucun", label: "Aucun dossier" }]} />
                </th>
                <th className="p-2">
                  <ColSelect value={colFilters.inscriptionCma} onChange={(v) => setCol("inscriptionCma", v)}
                    options={[{ value: "all", label: "Toutes" }, ...Object.entries(CMA_REGISTRATION_LABEL).map(([v, l]) => ({ value: v, label: l })), { value: "aucun", label: "Non renseignée" }]} />
                </th>
                <th className="p-2">
                  <ColSelect value={colFilters.qualification} onChange={(v) => setCol("qualification", v)}
                    options={[{ value: "all", label: "Toutes" }, ...Object.entries(CALL_QUALIFICATION_LABEL).map(([v, l]) => ({ value: v, label: l })), { value: "aucune", label: "Non qualifié" }]} />
                </th>
                <th className="p-2">
                  <Input className="h-7 text-xs font-normal w-[90px]" placeholder="ex : 75"
                    value={colFilters.departement} onChange={(e) => setCol("departement", e.target.value)} />
                </th>
                <th className="p-2"><ColSelect value={colFilters.examen} onChange={(v) => setCol("examen", v)} options={COL_EXAMEN} /></th>
                <th className="p-2">
                  <ColSelect value={colFilters.notes} onChange={(v) => setCol("notes", v)}
                    options={[{ value: "all", label: "Toutes" }, { value: "avec", label: "Avec notes" }, { value: "sans", label: "Sans note" }]} />
                </th>
                <th className="p-2"><ColSelect value={colFilters.acces} onChange={(v) => setCol("acces", v)} options={COL_ACCES} /></th>
                <th className="p-2 text-left font-normal normal-case">
                  {colFiltersActive && (
                    <div className="space-y-1">
                      <div className="text-xs text-zinc-600">{sortedItems.length} / {items.length}</div>
                      <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => setColFilters(COL_FILTERS_EMPTY)}>
                        Effacer les filtres
                      </Button>
                    </div>
                  )}
                </th>
              </tr>
            )}
          </thead>
          <tbody className={`transition-opacity ${loading && items.length > 0 ? "opacity-60" : ""}`}>
            {loading && items.length === 0 && (
              <tr><td colSpan={showCallColumns ? 14 : 10} className="p-6 text-center text-zinc-400">Chargement...</td></tr>
            )}
            {!loading && sortedItems.length === 0 && (
              <tr><td colSpan={showCallColumns ? 14 : 10} className="p-6 text-center text-zinc-400">Aucun compte à afficher</td></tr>
            )}
            {sortedItems.map((a) => (
              <tr
                key={a.id}
                className={`border-t ${
                  a.uberIneligible?.awaitingCall ? "bg-orange-50" : a.paymentAbandoned?.flagged ? "bg-amber-50" : a.uberInactive ? "bg-amber-50/60" : ""
                }`}
              >
                <td className="p-3">
                  <button
                    className="font-medium hover:text-amber-600 hover:underline text-left"
                    onClick={() => openActivity(a)}
                    title="Voir le détail d'activité"
                  >
                    {[a.firstName, a.lastName].filter(Boolean).join(" ") || "—"}
                  </button>
                  <div className="flex items-center gap-3 mt-1">
                    <a href={`mailto:${a.email}`} className="flex items-center gap-1 text-zinc-500 text-xs hover:text-amber-600" title="Envoyer un email">
                      <EnvelopeSimple size={13} /> {a.email}
                    </a>
                  </div>
                  {a.phone && (
                    <a href={`tel:${a.phone}`} className="flex items-center gap-1 text-zinc-500 text-xs hover:text-amber-600 mt-0.5" title="Appeler">
                      <Phone size={13} /> {a.phone}
                    </a>
                  )}
                </td>
                <td className="p-3 text-zinc-500">{a.partnerCode || a.entrySource}</td>
                <td className="p-3 text-zinc-500">{a.createdAt ? formatDateTimeFR(a.createdAt) : "—"}</td>
                <td className="p-3 text-zinc-500">
                  {a.suivi?.lastSeenAt ? formatDateTimeFR(a.suivi.lastSeenAt) : "Jamais connecté"}
                  {a.uberInactive && (
                    <div className="text-orange-600 text-xs font-medium mt-0.5">
                      Inactif ≥ {UBER_INACTIVITY_DAYS} j
                    </div>
                  )}
                </td>
                <td className="p-3 text-zinc-500">{formatTimeSpent(a.suivi?.timeSpentS)}</td>
                <td className="p-3">
                  {a.elearningTier ? (
                    <Badge className={TIER_BADGE[a.elearningTier]}>{TIER_LABEL[a.elearningTier]}</Badge>
                  ) : (
                    <Badge variant="outline">En attente</Badge>
                  )}
                </td>
                <td className="p-3">
                  {a.suivi?.cmaDossierStatus ? (
                    <Select value={a.suivi.cmaDossierStatus} onValueChange={(v) => changeCmaStatus(a, v)}>
                      <SelectTrigger className="h-8 w-[130px] inline-flex">
                        <SelectValue>
                          <Badge className={CMA_STATUS_BADGE[a.suivi.cmaDossierStatus]}>
                            {CMA_STATUS_LABEL[a.suivi.cmaDossierStatus]}
                          </Badge>
                        </SelectValue>
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="a_completer">À compléter</SelectItem>
                        <SelectItem value="complet">Complet</SelectItem>
                      </SelectContent>
                    </Select>
                  ) : (
                    <span className="text-xs text-zinc-400">Aucun dossier</span>
                  )}
                </td>
                <td className="p-3">
                  <Select value={a.cmaRegistrationStatus || undefined} onValueChange={(v) => changeCmaRegistration(a, v)}>
                    <SelectTrigger className="h-8 w-[130px] inline-flex" title={a.cmaRegistrationManual ? "Statut choisi à la main" : "Statut calculé automatiquement"}>
                      <SelectValue placeholder="—">
                        {a.cmaRegistrationStatus && (
                          <Badge className={CMA_REGISTRATION_BADGE[a.cmaRegistrationStatus]}>
                            {CMA_REGISTRATION_LABEL[a.cmaRegistrationStatus]}
                          </Badge>
                        )}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="en_cours">En cours</SelectItem>
                      <SelectItem value="valide">Validé</SelectItem>
                      <SelectItem value="auto">Calcul automatique</SelectItem>
                    </SelectContent>
                  </Select>
                  {!a.cmaRegistrationManual && a.cmaRegistrationStatus && (
                    <div className="text-[10px] text-zinc-400 mt-0.5">auto</div>
                  )}
                </td>
                {showCallColumns && (
                  <>
                    <td className="p-3">
                      <Select value={a.callQualification || undefined} onValueChange={(v) => changeCallQualification(a, v)}>
                        <SelectTrigger className="h-8 w-[150px] inline-flex">
                          <SelectValue placeholder="—">
                            {a.callQualification && (
                              <Badge className={CALL_QUALIFICATION_BADGE[a.callQualification]}>
                                {CALL_QUALIFICATION_LABEL[a.callQualification]}
                              </Badge>
                            )}
                          </SelectValue>
                        </SelectTrigger>
                        <SelectContent>
                          {Object.entries(CALL_QUALIFICATION_LABEL).map(([v, label]) => (
                            <SelectItem key={v} value={v}>{label}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </td>
                    <td className="p-3">
                      <Input
                        defaultValue={a.cmaDepartment || ""}
                        placeholder="ex : 75"
                        className="h-8 w-[90px] text-sm"
                        onBlur={(e) => {
                          if (e.target.value !== (a.cmaDepartment || "")) changeCmaDepartment(a, e.target.value.trim());
                        }}
                      />
                    </td>
                    <td className="p-3">
                      <Input
                        type="date"
                        defaultValue={a.theoryExamDate || ""}
                        className="h-8 w-[150px] text-sm"
                        onBlur={(e) => {
                          if (e.target.value !== (a.theoryExamDate || "")) changeExamDate(a, e.target.value);
                        }}
                      />
                    </td>
                    <td className="p-3">
                      <Button size="sm" variant="outline" onClick={() => setNotesFor(a)}>
                        Notes {a.callNotesHistory?.length ? `(${a.callNotesHistory.length})` : ""}
                      </Button>
                    </td>
                  </>
                )}
                <td className="p-3">
                  {a.uberIneligible?.awaitingCall ? (
                    <span className="flex items-center gap-1 text-orange-600 text-xs font-medium"><Lock size={14} /> Non éligible Uber</span>
                  ) : a.paymentAbandoned?.flagged ? (
                    <span className="flex items-center gap-1 text-amber-600 text-xs font-medium"><Lock size={14} /> Paiement abandonné</span>
                  ) : a.suivi?.accessClosedAt ? (
                    <span className="flex items-center gap-1 text-red-600 text-xs"><Lock size={14} /> Fermé</span>
                  ) : (
                    <span className="flex items-center gap-1 text-green-600 text-xs"><LockOpen size={14} /> Ouvert</span>
                  )}
                </td>
                <td className="p-3 space-x-2 whitespace-nowrap">
                  {a.uberIneligible?.awaitingCall ? (
                    <>
                      <Button size="sm" onClick={() => resolveUberIneligible(a, "tarif_non_partenaire")}>Tarif non-partenaire</Button>
                      <Button size="sm" variant="outline" onClick={() => resolveUberIneligible(a, "offre_presentiel")}>Offre présentiel</Button>
                      <Button size="sm" variant="outline" onClick={() => resolveUberIneligible(a, "perdu")}>Candidat perdu</Button>
                    </>
                  ) : a.pendingActivation ? (
                    <>
                      <Button size="sm" onClick={() => activate(a, "standard")}>
                        <CheckCircle size={14} className="mr-1" /> Activer Standard
                      </Button>
                      <Button size="sm" variant="outline" onClick={() => activate(a, "premium")}>
                        Activer Premium
                      </Button>
                    </>
                  ) : (
                    <>
                      {a.elearningTier !== "uber" && (
                        <Select value={a.elearningTier || undefined} onValueChange={(v) => changeTier(a, v)}>
                          <SelectTrigger className="h-8 w-[130px] inline-flex"><SelectValue placeholder="Niveau" /></SelectTrigger>
                          <SelectContent>
                            <SelectItem value="standard">Standard</SelectItem>
                            <SelectItem value="premium">Premium</SelectItem>
                          </SelectContent>
                        </Select>
                      )}
                      {/* Désactiver/Réactiver reste possible pour un compte Uber (demandé le
                          01/12/2026) - seul le niveau (toujours "uber") n'est pas modifiable ici. */}
                      <Button size="sm" variant="outline" onClick={() => toggleAccess(a)}>
                        {a.suivi?.accessClosedAt ? "Réactiver" : "Désactiver"}
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => openActivity(a)} title="Voir l'activité">
                        <ClockCounterClockwise size={14} />
                      </Button>
                    </>
                  )}
                  <Button size="sm" variant="ghost" onClick={() => openDocuments(a)} title="Documents envoyés par le candidat">
                    <Files size={14} />
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {/* « Tous les comptes » : 100 lignes d'abord, le reste à la demande (le tri des
            colonnes ne porte que sur les lignes chargées). */}
        {items.length < total && isPaginatedView(tab, activityFilter, cmaFilter, dossierFilter) && (
          <div className="flex items-center justify-between gap-2 border-t p-3 text-xs text-zinc-500">
            <span>{items.length} affichés sur {total}</span>
            <Button size="sm" variant="outline" disabled={loading || pageSize >= 1000} onClick={() => setPageSize((n) => Math.min(1000, n + 200))}>
              {loading ? "Chargement..." : "Afficher plus"}
            </Button>
          </div>
        )}
      </Card>
      </>
      )}

      <Dialog open={!!docsFor} onOpenChange={(v) => !v && setDocsFor(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Documents de {docsFor ? ([docsFor.firstName, docsFor.lastName].filter(Boolean).join(" ") || docsFor.email) : ""}</DialogTitle>
          </DialogHeader>
          {docsLoading && <p className="text-sm text-zinc-400">Chargement...</p>}
          {!docsLoading && !docsDossier && (
            <p className="text-sm text-zinc-500">Aucun dossier CMA : le candidat n'a encore rien déposé depuis son espace e-learning.</p>
          )}
          {!docsLoading && docsDossier && (
            <div className="space-y-3 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <Badge className={CMA_STATUS_BADGE[docsDossier.status] || ""}>{CMA_STATUS_LABEL[docsDossier.status] || docsDossier.status}</Badge>
                {docsDossier.updatedAt && <span className="text-xs text-zinc-400">Mis à jour le {formatDateTimeFR(docsDossier.updatedAt)}</span>}
              </div>
              <ul className="space-y-1.5">
                {[
                  { label: "Permis de conduire", url: docsDossier.drivingLicenseUrl },
                  { label: "Pièce d'identité", url: docsDossier.identityDocumentUrl },
                  { label: "Justificatif de domicile (- 3 mois)", url: docsDossier.addressProofUrl },
                  { label: "Signature manuscrite", url: docsDossier.signatureUrl },
                  { label: "Photo d'identité", url: docsDossier.photoUrl },
                ].map((doc) => (
                  <li key={doc.label} className="flex items-center justify-between gap-2 border-b border-zinc-100 pb-1 last:border-0">
                    <span className={doc.url ? "text-zinc-700" : "text-zinc-400"}>{doc.label}</span>
                    {doc.url ? (
                      <a href={doc.url} target="_blank" rel="noreferrer" className="text-amber-600 hover:underline">Ouvrir</a>
                    ) : (
                      <span className="text-xs text-zinc-400">non déposé</span>
                    )}
                  </li>
                ))}
              </ul>
              <div className="text-xs text-zinc-500 space-y-0.5">
                <div>N° de permis : {docsDossier.drivingLicenseNumber || "—"}</div>
                <div>Compte CPF : {docsDossier.hasCpfAccount == null ? "—" : docsDossier.hasCpfAccount ? "oui" : "non"}</div>
                <div>Identité numérique : {docsDossier.hasIdentiteNumerique == null ? "—" : docsDossier.hasIdentiteNumerique ? "oui" : "non"}</div>
              </div>
              <p className="text-[11px] text-zinc-400">Les liens expirent au bout de 5 minutes : rouvrez cette fenêtre si un lien ne marche plus.</p>
            </div>
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={!!activityFor} onOpenChange={(v) => !v && setActivityFor(null)}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Activité de {activityFor ? ([activityFor.firstName, activityFor.lastName].filter(Boolean).join(" ") || activityFor.email) : ""}</DialogTitle>
          </DialogHeader>
          {activityLoading && <p className="text-sm text-zinc-400">Chargement...</p>}
          {!activityLoading && activityData && (
            <div className="space-y-3 text-sm">
              <div className="flex flex-wrap gap-4 text-zinc-500">
                <span>Dernière connexion : {activityData.lastSeen ? formatDateTimeFR(activityData.lastSeen) : "jamais"}</span>
                {activityData.currentModuleTitle && (
                  <span>Module en cours : {activityData.currentModuleTitle}</span>
                )}
              </div>
              {activityData.weakestModule && (
                <div className="rounded-md bg-red-50 p-2 text-xs font-medium text-red-700">
                  Module le plus problématique : {activityData.weakestModule.title} (
                  {activityData.weakestModule.scorePct}%)
                </div>
              )}
              <div
                className={`rounded-md p-2 text-xs font-medium ${
                  activityData.positioningCompletedAt ? "bg-green-50 text-green-700" : "bg-zinc-50 text-zinc-500"
                }`}
              >
                {activityData.positioningCompletedAt
                  ? `Test de positionnement terminé le ${formatDateTimeFR(activityData.positioningCompletedAt)} — niveau : ${activityData.positioningLevel || "—"}`
                  : "Test de positionnement pas encore terminé"}
              </div>
              {dossier && (
                <div className="space-y-1 rounded-md border border-zinc-200 p-2">
                  <label className="block text-xs font-medium text-zinc-600">
                    Numéro de permis de conduire
                  </label>
                  <p className="text-xs text-zinc-400">
                    Rubrique 5 « Numéro du titre » au recto de la carte — pas le numéro NEPH (provisoire).
                  </p>
                  <div className="flex gap-2">
                    <Input
                      value={permisInput}
                      onChange={(e) => setPermisInput(e.target.value)}
                      placeholder="ex : 22AB2222"
                      className="h-8 text-sm"
                    />
                    <Button size="sm" disabled={savingPermis} onClick={saveDrivingLicense}>
                      Enregistrer
                    </Button>
                  </div>
                </div>
              )}
              {activityFor && (
                <div className="rounded-md border border-zinc-200 p-2">
                  <PhotoCapture
                    uploadUrl={`/elearning/apprenants/${activityFor.id}/photo`}
                    fetchUrl={`/elearning/apprenants/${activityFor.id}/photo`}
                    label="Photo d'identité"
                  />
                </div>
              )}
              {dossier && (
                <div className="space-y-1 rounded-md border border-zinc-200 p-2">
                  <label className="block text-xs font-medium text-zinc-600">Documents du dossier CMA</label>
                  <ul className="space-y-1 text-xs">
                    {[
                      { label: "Permis de conduire", url: dossier.drivingLicenseUrl },
                      { label: "Pièce d'identité", url: dossier.identityDocumentUrl },
                      { label: "Justificatif de domicile (- 3 mois)", url: dossier.addressProofUrl },
                      { label: "Signature manuscrite", url: dossier.signatureUrl },
                    ].map((doc) => (
                      <li key={doc.label} className="flex items-center justify-between gap-2">
                        <span className={doc.url ? "text-zinc-700" : "text-zinc-400"}>{doc.label}</span>
                        {doc.url ? (
                          <a href={doc.url} target="_blank" rel="noreferrer" className="text-amber-600 hover:underline">
                            Voir
                          </a>
                        ) : (
                          <span className="text-zinc-400">manquant</span>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              <div className="space-y-1 rounded-md border border-zinc-200 p-2">
                <label className="block text-xs font-medium text-zinc-600">Examen blanc</label>
                <ExamBlancSection
                  examBlanc={activityData.examBlanc}
                  busy={unlockingExamBlanc}
                  onUnlock={unlockExamBlanc}
                  onCancel={cancelExamBlancUnlock}
                />
              </div>
              {activityData.feed.length === 0 ? (
                <p className="text-zinc-400 italic">
                  Connecté mais aucune interaction enregistrée (ni module commencé, ni réponse à une question) -
                  pas un trou de suivi, l'apprenant n'a encore rien ouvert dans le parcours.
                </p>
              ) : (
                <ul className="space-y-1.5 max-h-80 overflow-y-auto">
                  {activityData.feed.map((item, i) => (
                    <li key={i} className="flex justify-between gap-3 border-b border-zinc-100 pb-1 last:border-0">
                      <span>{item.label}</span>
                      <span className="text-zinc-400 whitespace-nowrap">{formatDateTimeFR(item.at)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>

      <CallNotesDialog
        apprenant={notesFor}
        open={!!notesFor}
        onOpenChange={(v) => !v && setNotesFor(null)}
        onAddNote={addCallNote}
      />
    </div>
  );
}
