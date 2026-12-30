import { useEffect, useMemo, useState } from "react";
import { useParams, useNavigate, useLocation } from "react-router-dom";
import { api } from "@/lib/api";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { CaretLeft, Clock, ListChecks, PhoneCall, FolderOpen, CaretDown, CaretRight, ArrowSquareOut, NotePencil, UserPlus, FilePdf } from "@phosphor-icons/react";
import { formatDateLongFR, formatDateFR, formatDateTimeFR, jourParis, heureParis } from "@/lib/dateFormat";
import SessionInscrit from "@/components/SessionInscrit";
import { CACES_ACTION_LABELS, CACES_ACTIONS } from "@/lib/cacesJournal";
import { toast } from "sonner";

// Même vocabulaire que Activity.jsx — gardé synchronisé manuellement (petit
// fichier, pas encore partagé en composant commun).
const ROLE_LABELS = {
  admin: "Administrateur", employe: "Employé", animateur: "Animateur",
  responsable_admission: "Responsable admission", agent_admin: "Agent administratif",
  commercial: "Commercial", responsable_commercial: "Responsable commercial",
};

const ACTION_META = {
  lead_contacte: { label: "Lead contacté", icon: PhoneCall, color: "#0052CC" },
  appel: { label: "Appel", icon: PhoneCall, color: "#0052CC" },
  dossier_traite: { label: "Dossier traité", icon: FolderOpen, color: "#0B7238" },
  rappel_traite: { label: "Rappel traité", icon: ListChecks, color: "#d4af37" },
  lead_qualifie: { label: "Qualification", icon: ListChecks, color: "#6b21a8" },
  rdv_appel_cree: { label: "Rendez-vous créé", icon: Clock, color: "#c2410c" },
  appel_attribue: { label: "Appel attribué", icon: PhoneCall, color: "#0e7490" },
  inscription_creee: { label: "Inscription créée", icon: UserPlus, color: "#0B7238" },
  lead_note: { label: "Note ajoutée", icon: NotePencil, color: "#6b7280" },
  lead_note_modifiee: { label: "Note modifiée", icon: NotePencil, color: "#6b7280" },
  inscription_note: { label: "Note sur une inscription", icon: NotePencil, color: "#6b7280" },
  inscription_note_modifiee: { label: "Note d'inscription modifiée", icon: NotePencil, color: "#6b7280" },
  rdv_note: { label: "Note de rendez-vous", icon: NotePencil, color: "#6b7280" },
  rappel_tentative: { label: "Rappel — résultat", icon: PhoneCall, color: "#d4af37" },
  rappel_planifie: { label: "Rappel planifié", icon: Clock, color: "#d4af37" },
  rappel_pris_en_charge: { label: "Rappel pris en charge", icon: ListChecks, color: "#d4af37" },
  lead_cree: { label: "Prospect créé", icon: UserPlus, color: "#0052CC" },
  lead_assigne: { label: "Prospect attribué", icon: UserPlus, color: "#0e7490" },
  lead_pipeline_status: { label: "Statut du prospect", icon: ListChecks, color: "#6b21a8" },
  inscription_caces_categories: { label: "Catégories CACES", icon: ListChecks, color: "#0B7238" },
  inscription_cas_stage: { label: "Cas du stage (points)", icon: ListChecks, color: "#0B7238" },
  inscription_ajout_session_passee: { label: "Inscrit oublié ajouté (session passée)", icon: ListChecks, color: "#0B7238" },
  caces_carte_envoyee: { label: "Carte CACES envoyée", icon: ListChecks, color: "#0B7238" },
  paiement_lien_envoye: { label: "Lien de paiement envoyé", icon: Clock, color: "#0B7238" },
  // Actions CACES (2026-12-22, routers/caces_exam.py:journal_caces).
  caces_questionnaires_generes: { label: "CACES — questionnaires théoriques générés", icon: FilePdf, color: "#c2410c" },
  caces_grille_mois: { label: "CACES — grille du mois", icon: ListChecks, color: "#c2410c" },
  caces_copie_corrigee: { label: "CACES — copie théorique corrigée", icon: ListChecks, color: "#c2410c" },
  caces_copie_signee: { label: "CACES — copie théorique signée par le candidat", icon: ListChecks, color: "#c2410c" },
  caces_pratique_notee: { label: "CACES — épreuve pratique notée", icon: ListChecks, color: "#c2410c" },
  emargement_reouverture_demandee: { label: "Réouverture d'émargement demandée", icon: ListChecks, color: "#b45309" },
  emargement_reouverture_accordee: { label: "Émargement rouvert", icon: ListChecks, color: "#0B7238" },
  emargement_reouverture_refusee: { label: "Réouverture d'émargement refusée", icon: ListChecks, color: "#b91c1c" },
  caces_theorie_en_ligne_ouverte: { label: "CACES — théorie en ligne ouverte", icon: ListChecks, color: "#1d4ed8" },
  caces_theorie_en_ligne_fermee: { label: "CACES — théorie en ligne fermée", icon: ListChecks, color: "#6b7280" },
  caces_theorie_en_ligne_soumise: { label: "CACES — théorie passée en ligne", icon: ListChecks, color: "#0B7238" },
  caces_theorie_en_ligne_rattrapage: { label: "CACES — rattrapage d'une copie en ligne", icon: ListChecks, color: "#c2410c" },
  caces_theorie_copie_supprimee: { label: "CACES — copie théorique supprimée", icon: ListChecks, color: "#b91c1c" },
  caces_adequation: { label: "CACES — examen d'adéquation", icon: ListChecks, color: "#c2410c" },
  caces_declaration: { label: "CACES — résultats déclarés", icon: ListChecks, color: "#c2410c" },
  caces_carte_infos: { label: "CACES — infos de la carte", icon: NotePencil, color: "#c2410c" },
  caces_photo_carte: { label: "CACES — photo de la carte", icon: NotePencil, color: "#c2410c" },
  caces_carte_generee: { label: "CACES — carte générée", icon: FilePdf, color: "#0B7238" },
  caces_cartes_fenetre: { label: "CACES — génération des cartes", icon: Clock, color: "#c2410c" },
  caces_document_telecharge: { label: "CACES — document téléchargé", icon: FilePdf, color: "#6b7280" },
  caces_date_examen: { label: "CACES — jour d'examen modifié", icon: Clock, color: "#c2410c" },
  caces_examen_debloque: { label: "CACES — examen débloqué", icon: Clock, color: "#c2410c" },
  caces_examen_rebloque: { label: "CACES — déblocage annulé", icon: Clock, color: "#c2410c" },
  inscription_identite_corrigee: { label: "Nom / prénom corrigé", icon: NotePencil, color: "#6b7280" },
  admin_caces_donne: { label: "Rôle Admin CACES donné", icon: UserPlus, color: "#6b21a8" },
  admin_caces_retire: { label: "Rôle Admin CACES retiré", icon: UserPlus, color: "#6b21a8" },
};

// Actions CACES sans entrée ci-dessus (journal anti-fraude, 2026-12-23).
for (const [k, label] of Object.entries(CACES_ACTION_LABELS)) {
  if (!ACTION_META[k]) ACTION_META[k] = { label: `CACES — ${label.charAt(0).toLowerCase()}${label.slice(1)}`, icon: ListChecks, color: "#0B7238" };
}

// Filtres du journal (2026-11-26) : « Notes » pour relire ce que la personne a écrit.
const FILTRES = [
  ["", "Toutes les actions"],
  ["lead_note,lead_note_modifiee,inscription_note,inscription_note_modifiee,rdv_note,rappel_tentative", "Notes"],
  ["inscription_creee,paiement_lien_envoye,dossier_traite,inscription_caces_categories,inscription_cas_stage,inscription_ajout_session_passee,caces_carte_envoyee", "Inscriptions & paiements"],
  ["lead_contacte,lead_qualifie,lead_cree,lead_assigne,lead_pipeline_status,appel,appel_attribue", "Prospects & appels"],
  ["rappel_traite,rappel_tentative,rappel_planifie,rappel_pris_en_charge,rdv_appel_cree,rdv_note", "Rappels & RDV"],
  [CACES_ACTIONS.join(","), "CACES"],
];

function actionMeta(action) {
  return ACTION_META[action] || { label: action, icon: ListChecks, color: "#6b7280" };
}

const AVATAR_COLORS = ["#0052CC", "#d4af37", "#0B7238", "#6b21a8", "#c2410c", "#be123c", "#0e7490"];
function avatarColorFor(id) {
  let hash = 0;
  for (let i = 0; i < (id || "").length; i++) hash = id.charCodeAt(i) + ((hash << 5) - hash);
  return AVATAR_COLORS[Math.abs(hash) % AVATAR_COLORS.length];
}
function initials(name) {
  if (!name) return "?";
  const parts = name.trim().split(/\s+/);
  return ((parts[0]?.[0] || "") + (parts[1]?.[0] || "")).toUpperCase();
}

function formatMinutes(min) {
  if (!min) return "0 min";
  const h = Math.floor(min / 60), m = min % 60;
  return h > 0 ? `${h}h${String(m).padStart(2, "0")}` : `${m} min`;
}

// Jour de Paris (2026-12-09), pas celui réglé sur l'ordinateur.
function toISO(d) {
  return jourParis(d);
}

// Construit la ligne de détail "notes au moment de l'action" à partir du
// contenu libre de `meta` — chaque type d'action a ses propres champs (voir
// services/activity.py::log_action, appelé depuis plusieurs routers avec des
// meta différents), donc pas de clé unique à afficher.
function describeEntry(e) {
  const m = e.meta || {};
  const who = m.lead_name || m.student_name || m.name || null;
  const parts = [];
  if (m.formation_title) parts.push(`Formation : ${m.formation_title}`);
  if (m.mode === "sur_place") parts.push("Sur place (agent)");
  if (m.title) parts.push(m.stage_id || m.admin_caces !== undefined ? m.title : `Intitulé : ${m.title}`);
  if (m.admin_caces) parts.push("en tant qu'Admin CACES");
  if (m.price != null) parts.push(`Montant : ${m.price} €`);
  if (m.outcome) parts.push(`Résultat : ${m.outcome}`);
  if (m.qualification) parts.push(`Qualification : ${m.qualification}`);
  if (m.contact_status) parts.push(`Tag : ${m.contact_status}`);
  if (m.status) parts.push(`Statut : ${m.status}`);
  if (m.objection_reason) parts.push(`Objection : ${m.objection_reason}`);
  if (m.note) parts.push(`Note : « ${m.note} »`);
  return { who, detail: parts.join(" · ") };
}

const DOSSIER_STATUS_LABEL = {
  nouveau: "À traiter", en_verification: "En cours", complet: "Complet",
  soumis_ants: "Soumis ANTS", termine: "Terminé", rejete: "À corriger",
};

const RANGE_OPTIONS = [
  { days: 1, label: "Aujourd'hui" },
  { days: 7, label: "7 jours" },
  { days: 31, label: "31 jours" },
  { days: 90, label: "90 jours" },
];

export default function EmployeeAudit() {
  const { employeeId } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const presetName = location.state?.name;
  const presetRole = location.state?.role;

  const [rangeDays, setRangeDays] = useState(location.state?.dateFrom ? 0 : 7);
  const [filtre, setFiltre] = useState("");
  // Période reçue du Suivi de l'équipe (page Prospects).
  const periodeSuivi = location.state?.dateFrom ? { from: location.state.dateFrom, to: location.state.dateTo || location.state.dateFrom } : null;
  const [employee, setEmployee] = useState(presetName ? { name: presetName, role: presetRole } : null);
  const [dailyMinutes, setDailyMinutes] = useState([]);
  const [logItems, setLogItems] = useState([]);
  const [logTotal, setLogTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [collapsedDays, setCollapsedDays] = useState(() => new Set());
  const [processedInscriptions, setProcessedInscriptions] = useState([]);
  // Inscriptions de la période choisie (2026-12-08) ou tout l'historique.
  const [inscriptionsPeriode, setInscriptionsPeriode] = useState([]);
  const [toutHistorique, setToutHistorique] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);
  const PAGE_SIZE = 100;
  // Période libre (2026-12-09) : rangeDays = -1, dates choisies dans Du / Au.
  const [perso, setPerso] = useState({ from: toISO(new Date()), to: toISO(new Date()) });

  const dateFrom = useMemo(() => {
    if (rangeDays === -1) return perso.from;
    if (!rangeDays && periodeSuivi) return periodeSuivi.from;
    const d = new Date();
    d.setDate(d.getDate() - (rangeDays - 1));
    return toISO(d);
  }, [rangeDays, perso.from]); // eslint-disable-line react-hooks/exhaustive-deps
  const dateTo = rangeDays === -1 ? perso.to : !rangeDays && periodeSuivi ? periodeSuivi.to : toISO(new Date());
  const choisirPeriode = (from, to) => {
    if (!from) return;
    const fin = to && to >= from ? to : from;
    setPerso({ from, to: fin });
    setRangeDays(-1);
  };
  // Temps actif : depuis le début de la période choisie jusqu'à aujourd'hui.
  const joursActivite = Math.max(1, Math.round((new Date() - new Date(`${dateFrom}T00:00:00`)) / 86400000) + 1);

  useEffect(() => {
    if (!employee) {
      api.get("/employees/activity").then((r) => {
        const found = r.data.find((e) => e.id === employeeId);
        if (found) setEmployee({ name: found.name, role: found.role });
      }).catch(() => {});
    }
  }, [employeeId, employee]);

  // Tout ce qui est rattaché à cet employé via le tag "traité par"
  // (processed_by, posé dès qu'il change le tag commercial d'une inscription
  // — voir PUT /inscriptions/{iid}) — indépendant de la période choisie plus
  // haut, car ce lien reste vrai quelle que soit la date consultée.
  useEffect(() => {
    if (!toutHistorique) return;
    api.get("/inscriptions").then((r) => {
      setProcessedInscriptions(r.data.filter((i) => i.processed_by === employeeId));
    }).catch(() => {});
  }, [employeeId, toutHistorique]);

  // Inscriptions créées ou traitées par la personne SUR LA PÉRIODE choisie
  // (« Aujourd'hui » = celles du jour), d'après le journal d'activité.
  useEffect(() => {
    api.get(`/employees/${employeeId}/inscriptions-periode`, { params: { date_from: dateFrom, date_to: dateTo } })
      .then((r) => setInscriptionsPeriode(r.data.items || []))
      .catch(() => setInscriptionsPeriode([]));
  }, [employeeId, dateFrom, dateTo]);

  // Compte rendu PDF de la période (et du filtre) affichés — à faire suivre.
  const exporterPdf = async () => {
    setExportingPdf(true);
    try {
      const r = await api.get(`/employees/${employeeId}/compte-rendu.pdf`, {
        params: { date_from: dateFrom, date_to: dateTo, action: filtre || undefined }, responseType: "blob",
      });
      const url = URL.createObjectURL(new Blob([r.data], { type: "application/pdf" }));
      const a = document.createElement("a");
      a.href = url;
      a.download = `compte-rendu-${(employee?.name || "employe").replace(/\s+/g, "-").toLowerCase()}-${dateFrom}${dateTo !== dateFrom ? `_${dateTo}` : ""}.pdf`;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      toast.error("Export PDF impossible, réessayez");
    } finally {
      setExportingPdf(false);
    }
  };

  useEffect(() => {
    setLoading(true);
    setPage(1);
    Promise.all([
      api.get("/employees/activity-by-day", { params: { days: joursActivite } }),
      api.get("/employees/activity-log", { params: { user_id: employeeId, date_from: dateFrom, date_to: dateTo, page: 1, page_size: PAGE_SIZE, action: filtre || undefined } }),
    ]).then(([daily, log]) => {
      const emp = daily.data.employees.find((e) => e.id === employeeId);
      setDailyMinutes((emp ? emp.days : []).filter((d) => d.date >= dateFrom && d.date <= dateTo));
      setLogItems(log.data.items);
      setLogTotal(log.data.total);
    }).catch(() => {}).finally(() => setLoading(false));
  }, [employeeId, rangeDays, dateFrom, dateTo, filtre]); // eslint-disable-line react-hooks/exhaustive-deps

  const loadMore = () => {
    const nextPage = page + 1;
    api.get("/employees/activity-log", { params: { user_id: employeeId, date_from: dateFrom, date_to: dateTo, page: nextPage, page_size: PAGE_SIZE, action: filtre || undefined } })
      .then((r) => { setLogItems((prev) => [...prev, ...r.data.items]); setPage(nextPage); })
      .catch(() => {});
  };

  // Regroupement par jour ("bilan de fin de journée") — le plus récent en
  // premier, avec le temps actif de la journée (depuis activity-by-day) en
  // en-tête de chaque groupe.
  const groupedByDay = useMemo(() => {
    const map = new Map();
    for (const e of logItems) {
      const day = jourParis(e.at) || (e.at || "").slice(0, 10);
      if (!map.has(day)) map.set(day, []);
      map.get(day).push(e);
    }
    const minutesByDay = new Map(dailyMinutes.map((d) => [d.date, d.minutes]));
    return Array.from(map.entries())
      .sort((a, b) => b[0].localeCompare(a[0]))
      .map(([day, entries]) => ({ day, entries, minutes: minutesByDay.get(day) || 0 }));
  }, [logItems, dailyMinutes]);

  const toggleDay = (day) => {
    setCollapsedDays((prev) => {
      const next = new Set(prev);
      if (next.has(day)) next.delete(day); else next.add(day);
      return next;
    });
  };

  const totalMinutesInRange = dailyMinutes.reduce((sum, d) => sum + d.minutes, 0);
  const actionCounts = useMemo(() => {
    const counts = new Map();
    for (const e of logItems) counts.set(e.action, (counts.get(e.action) || 0) + 1);
    return Array.from(counts.entries()).sort((a, b) => b[1] - a[1]);
  }, [logItems]);

  return (
    <div className="space-y-6" data-testid="employee-audit-page">
      <div>
        <button
          onClick={() => (location.state?.retour === "suivi" ? navigate("/admin/leads", { state: { onglet: "suivi" } }) : navigate("/admin/activite"))}
          className="text-sm text-gray-500 hover:text-gray-900 flex items-center gap-1 mb-3"
        >
          <CaretLeft size={14} /> {location.state?.retour === "suivi" ? "Retour au suivi de l'équipe" : "Retour à Activité"}
        </button>
        <div className="flex items-center gap-3">
          <Avatar className="h-12 w-12">
            <AvatarFallback style={{ backgroundColor: avatarColorFor(employeeId), color: "#fff" }} className="font-semibold">
              {initials(employee?.name)}
            </AvatarFallback>
          </Avatar>
          <div>
            <h1 className="font-display text-3xl font-bold tracking-tight">{employee?.name || "Employé"}</h1>
            <p className="text-gray-500 text-sm">{ROLE_LABELS[employee?.role] || employee?.role} — Bilan d'activité détaillé</p>
          </div>
          <Button variant="outline" className="ml-auto" onClick={exporterPdf} disabled={exportingPdf} data-testid="employee-audit-pdf"
            title="Compte rendu de la période et du filtre affichés, à faire suivre">
            <FilePdf size={16} className="mr-1" /> {exportingPdf ? "Export…" : "Exporter en PDF"}
          </Button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3">
      <div className="flex border border-gray-200 rounded-md overflow-hidden w-fit">
        {periodeSuivi && (
          <button
            className={`px-3 py-1.5 text-xs font-medium ${!rangeDays ? "bg-[#0a0a0a] text-white" : "bg-white text-gray-600 hover:bg-gray-50"}`}
            onClick={() => setRangeDays(0)}
            data-testid="employee-audit-range-suivi"
          >{periodeSuivi.from === periodeSuivi.to ? formatDateFR(periodeSuivi.from) : `${formatDateFR(periodeSuivi.from)} → ${formatDateFR(periodeSuivi.to)}`}</button>
        )}
        {RANGE_OPTIONS.map((o) => (
          <button
            key={o.days}
            className={`px-3 py-1.5 text-xs font-medium ${rangeDays === o.days ? "bg-[#0a0a0a] text-white" : "bg-white text-gray-600 hover:bg-gray-50"}`}
            onClick={() => setRangeDays(o.days)}
            data-testid={`employee-audit-range-${o.days}`}
          >{o.label}</button>
        ))}
      </div>
      <div className={`flex items-center gap-1.5 text-xs ${rangeDays === -1 ? "text-[#0a0a0a] font-medium" : "text-gray-500"}`} data-testid="employee-audit-periode-libre">
        <span>Du</span>
        <Input type="date" className={`h-8 w-36 text-xs ${rangeDays === -1 ? "border-[#0a0a0a]" : ""}`} value={dateFrom} max={toISO(new Date())}
          onChange={(e) => choisirPeriode(e.target.value, dateTo)} data-testid="employee-audit-du" />
        <span>au</span>
        <Input type="date" className={`h-8 w-36 text-xs ${rangeDays === -1 ? "border-[#0a0a0a]" : ""}`} value={dateTo} min={dateFrom} max={toISO(new Date())}
          onChange={(e) => choisirPeriode(dateFrom, e.target.value)} data-testid="employee-audit-au" />
      </div>
      <div className="flex flex-wrap gap-1.5" data-testid="employee-audit-filtres">
        {FILTRES.map(([v, label]) => (
          <button key={label} type="button" onClick={() => setFiltre(v)}
            className={`px-3 py-1.5 text-xs font-medium rounded-md ${filtre === v ? "bg-[#0a0a0a] text-white" : "bg-gray-100 text-gray-600 hover:bg-gray-200"}`}>
            {label === "Notes" && <NotePencil size={12} className="inline mr-1" />}{label}
          </button>
        ))}
      </div>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
        <Card className="p-4 border border-gray-200 rounded-md shadow-none flex items-center gap-3">
          <div className="h-9 w-9 rounded-full bg-[#0B7238]/10 flex items-center justify-center shrink-0">
            <Clock size={18} className="text-[#0B7238]" />
          </div>
          <div>
            <p className="text-xl font-bold leading-tight">{formatMinutes(totalMinutesInRange)}</p>
            <p className="text-xs text-gray-400">Temps actif sur la période</p>
          </div>
        </Card>
        <Card className="p-4 border border-gray-200 rounded-md shadow-none flex items-center gap-3">
          <div className="h-9 w-9 rounded-full bg-[#0052CC]/10 flex items-center justify-center shrink-0">
            <ListChecks size={18} className="text-[#0052CC]" />
          </div>
          <div>
            <p className="text-xl font-bold leading-tight">{logTotal}</p>
            <p className="text-xs text-gray-400">Action(s) enregistrée(s)</p>
          </div>
        </Card>
        <Card className="p-4 border border-gray-200 rounded-md shadow-none col-span-2 md:col-span-1">
          <p className="text-xs text-gray-400 mb-1.5">Répartition par type</p>
          <div className="flex flex-wrap gap-1.5">
            {actionCounts.length ? actionCounts.map(([action, count]) => (
              <Badge key={action} variant="outline" className="text-[10px]">
                {actionMeta(action).label} · {count}
              </Badge>
            )) : <span className="text-xs text-gray-300">—</span>}
          </div>
        </Card>
      </div>

      <Card className="border border-gray-200 rounded-md shadow-none overflow-hidden" data-testid="processed-inscriptions-section">
        <div className="px-5 pt-4 pb-3 flex flex-wrap items-center justify-between gap-2">
          <p className="font-display text-lg font-bold flex items-center gap-2">
            <FolderOpen size={16} className="text-[#d4af37]" /> Inscriptions &amp; dossiers traités
            <span className="text-sm font-normal text-gray-500">
              {toutHistorique ? "(tout historique)" : dateFrom === dateTo ? `le ${formatDateFR(dateFrom)}` : `du ${formatDateFR(dateFrom)} au ${formatDateFR(dateTo)}`}
            </span>
          </p>
          <div className="flex items-center gap-3">
            <span className="text-xs text-gray-400">{toutHistorique ? processedInscriptions.length : inscriptionsPeriode.length} inscription(s)</span>
            <div className="flex border border-gray-200 rounded-md overflow-hidden">
              <button type="button" onClick={() => setToutHistorique(false)} data-testid="insc-periode"
                className={`px-2.5 py-1 text-xs ${!toutHistorique ? "bg-[#0a0a0a] text-white" : "bg-white text-gray-600 hover:bg-gray-50"}`}>Période</button>
              <button type="button" onClick={() => setToutHistorique(true)} data-testid="insc-historique"
                className={`px-2.5 py-1 text-xs ${toutHistorique ? "bg-[#0a0a0a] text-white" : "bg-white text-gray-600 hover:bg-gray-50"}`}>Tout l'historique</button>
            </div>
          </div>
        </div>
        {!toutHistorique ? (
          inscriptionsPeriode.length === 0 ? (
            <p className="px-5 pb-4 text-sm text-gray-400">Aucune inscription créée ou traitée par cette personne sur la période.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm" data-testid="insc-periode-table">
                <thead className="text-left border-y border-gray-100 text-gray-400">
                  <tr>
                    <th className="py-2 px-5 overline font-normal">Apprenant</th>
                    <th className="py-2 px-4 overline font-normal">Formation</th>
                    <th className="py-2 px-4 overline font-normal">Session</th>
                    <th className="py-2 px-4 overline font-normal">Paiement</th>
                    <th className="py-2 px-4 overline font-normal">Tag / dossier</th>
                    <th className="py-2 px-4 overline font-normal pr-5">Ce que la personne a fait</th>
                  </tr>
                </thead>
                <tbody>
                  {inscriptionsPeriode.map((i) => (
                    <tr key={i.id} className="border-b border-gray-50 hover:bg-gray-50 cursor-pointer align-top"
                      onClick={() => navigate("/admin/inscriptions", { state: { prefillSearch: i.student_email } })}>
                      <td className="py-2.5 px-5">
                        <p className="font-medium">{i.student_name}</p>
                        <p className="text-xs text-gray-400">{i.student_phone || i.student_email}</p>
                      </td>
                      <td className="py-2.5 px-4 text-xs text-gray-600">{i.formation_title}</td>
                      <td className="py-2.5 px-4"><SessionInscrit qualification="inscrit" session={i.session} /></td>
                      <td className="py-2.5 px-4">
                        <Badge variant="outline" className={`text-[10px] ${["paid", "cpf_valide"].includes(i.payment_status) ? "border-[#0B7238] text-[#0B7238]" : ""}`}>
                          {i.payment_label || "—"}
                        </Badge>
                      </td>
                      <td className="py-2.5 px-4 text-xs text-gray-600">
                        <p>{i.tag_label || "—"}</p>
                        {i.dossier_label && <p className="text-gray-400">{i.dossier_label}</p>}
                      </td>
                      <td className="py-2.5 px-4 pr-5 text-xs">
                        {(i.actions || []).slice(0, 4).map((a, k) => (
                          <p key={k}><span className="font-mono text-gray-400">{formatDateTimeFR(a.at)}</span> {a.label}</p>
                        ))}
                        {(i.actions || []).length > 4 && <p className="text-gray-400">+ {i.actions.length - 4} autre(s)</p>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        ) : processedInscriptions.length === 0 ? (
          <p className="px-5 pb-4 text-sm text-gray-400">Aucune inscription avec le tag "traité par" cet employé.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left border-y border-gray-100 text-gray-400">
                <tr>
                  <th className="py-2 px-5 overline font-normal">Apprenant</th>
                  <th className="py-2 px-4 overline font-normal">Formation</th>
                  <th className="py-2 px-4 overline font-normal">Tag</th>
                  <th className="py-2 px-4 overline font-normal">Dossier</th>
                  <th className="py-2 px-4 overline font-normal text-right pr-5">Mis à jour</th>
                </tr>
              </thead>
              <tbody>
                {processedInscriptions.map((i) => (
                  <tr
                    key={i.id}
                    className="border-b border-gray-50 hover:bg-gray-50 cursor-pointer"
                    onClick={() => navigate("/admin/inscriptions", { state: { prefillSearch: i.student_email } })}
                  >
                    <td className="py-2.5 px-5">
                      <p className="font-medium">{i.student_name}</p>
                      <p className="text-xs text-gray-400">{i.student_email}</p>
                    </td>
                    <td className="py-2.5 px-4 text-xs text-gray-600">{i.formation_title}</td>
                    <td className="py-2.5 px-4">
                      <Badge variant="outline" className="text-[10px]">{i.contact_status || "—"}</Badge>
                    </td>
                    <td className="py-2.5 px-4">
                      {i.dossier_status ? (
                        <Badge variant="outline" className="text-[10px]">{DOSSIER_STATUS_LABEL[i.dossier_status] || i.dossier_status}</Badge>
                      ) : <span className="text-xs text-gray-300">—</span>}
                    </td>
                    <td className="py-2.5 px-4 text-right pr-5 text-xs text-gray-400 font-mono whitespace-nowrap">
                      {i.updated_at ? formatDateFR(i.updated_at) : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {loading ? (
        <Card className="p-12 text-center border-dashed"><p className="text-gray-500">Chargement...</p></Card>
      ) : groupedByDay.length === 0 ? (
        <Card className="p-12 text-center border-dashed"><p className="text-gray-500">Aucune action enregistrée sur cette période.</p></Card>
      ) : (
        <div className="space-y-3">
          {groupedByDay.map(({ day, entries, minutes }) => {
            const collapsed = collapsedDays.has(day);
            return (
              <Card key={day} className="border border-gray-200 rounded-md shadow-none overflow-hidden" data-testid={`audit-day-${day}`}>
                <button
                  onClick={() => toggleDay(day)}
                  className="w-full flex items-center justify-between px-5 py-3 bg-gray-50 hover:bg-gray-100 transition-colors"
                >
                  <span className="font-display font-bold flex items-center gap-2">
                    {collapsed ? <CaretRight size={14} /> : <CaretDown size={14} />}
                    <span className="capitalize">{formatDateLongFR(day)}</span>
                  </span>
                  <span className="text-xs text-gray-500 flex items-center gap-3">
                    <span>{entries.length} action(s)</span>
                    <span className="flex items-center gap-1"><Clock size={12} /> {formatMinutes(minutes)}</span>
                  </span>
                </button>
                {!collapsed && (
                  <div className="divide-y divide-gray-50">
                    {entries.map((e) => {
                      const { icon: Icon, color, label } = actionMeta(e.action);
                      const { who, detail } = describeEntry(e);
                      const time = heureParis(e.at);
                      return (
                        <div key={e.id} className="flex items-start gap-3 px-5 py-2.5 text-sm">
                          <span className="font-mono text-xs text-gray-400 w-12 shrink-0 pt-0.5">{time}</span>
                          <div className="h-6 w-6 rounded-full flex items-center justify-center shrink-0" style={{ backgroundColor: `${color}1A` }}>
                            <Icon size={13} style={{ color }} />
                          </div>
                          <div className="min-w-0 flex-1">
                            <p className="font-medium flex items-center gap-1.5">
                              {label}{who ? <span className="font-normal text-gray-500"> — {who}</span> : null}
                              {e.target_link?.path && (
                                <button
                                  onClick={() => navigate(e.target_link.path, { state: { prefillSearch: e.target_link.query } })}
                                  className="text-gray-300 hover:text-[#0a0a0a]"
                                  title="Voir la fiche concernée"
                                >
                                  <ArrowSquareOut size={13} />
                                </button>
                              )}
                            </p>
                            {detail && <p className="text-xs text-gray-400 mt-0.5">{detail}</p>}
                            {e.target_notes && (
                              <p className="text-xs text-gray-500 mt-1 flex items-start gap-1 bg-gray-50 rounded px-2 py-1">
                                <NotePencil size={12} className="mt-0.5 shrink-0 text-gray-400" />
                                <span className="italic">{e.target_notes}</span>
                              </p>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </Card>
            );
          })}
          {logItems.length < logTotal && (
            <div className="flex justify-center">
              <Button variant="outline" size="sm" onClick={loadMore} data-testid="audit-load-more">
                Charger plus ({logItems.length} / {logTotal})
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
