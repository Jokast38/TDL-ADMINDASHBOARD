import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { api } from "@/lib/api";
import { useAuth } from "@/contexts/AuthContext";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { CheckCircle, UserMinus, XCircle, Phone, MapPin, NotePencil, Plus, ArrowsClockwise, DownloadSimple } from "@phosphor-icons/react";
import { telechargerCsv } from "@/lib/exportCsv";
import BookAppointmentDialog from "@/components/BookAppointmentDialog";
import SessionInscrit from "@/components/SessionInscrit";
import { formatDateFR, formatDateTimeFR } from "@/lib/dateFormat";
import { toast } from "sonner";
import NotesLiees from "@/components/NotesLiees";

// Onglet « Rendez-vous » du CRM (cahier des charges du 2026-11-10) : mes RDV
// du jour et vue d'équipe, statut de chaque RDV et saisie du résultat par la
// personne assignée. Backend : routers/call_center.py (/call-center/rendez-vous),
// règles : core/rdv_suivi.py. Les RDV se prennent depuis l'onglet Leads
// (bouton « Prendre un rendez-vous ») ou ici, « Nouveau rendez-vous », y
// compris pour une personne pas encore dans le CRM (2026-11-24). Onglets par
// catégorie de formation et colonne « Formation » (formation qui intéresse).

const STATUT_STYLE = {
  planifie: "bg-blue-100 text-blue-700",
  retour_a_renseigner: "bg-amber-100 text-amber-800",
  effectue: "bg-green-100 text-green-700",
  absent: "bg-red-100 text-red-700",
  annule: "bg-gray-100 text-gray-500",
  traite: "bg-gray-100 text-gray-600",
  fait: "bg-green-100 text-green-700",
};
const MANAGERS = ["admin", "responsable_admission", "responsable_commercial"];
// Qualification du prospect (2026-11-12) : mêmes libellés et couleurs que
// la colonne Qualification de Leads.jsx, même source côté serveur — qualifier
// ici met à jour le prospect dans Leads et Marketing.
const QUALIF_COLOR = {
  a_contacter: "bg-gray-100 text-gray-600",
  non_qualifie: "bg-gray-200 text-gray-500",
  en_cours_inscription: "bg-teal-100 text-teal-800",
  rdv_pris: "bg-indigo-100 text-indigo-700",
  pas_de_reponse: "bg-amber-100 text-amber-700",
  a_relancer: "bg-blue-100 text-blue-700",
  a_relancer_1_an: "bg-purple-100 text-purple-700",
  plus_interesse: "bg-red-100 text-red-700",
  inscrit: "bg-green-600 text-white",
  paye: "bg-emerald-700 text-white",
};
const today = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" });

// Statut affiché (2026-12-09) : « Retour à renseigner » restait affiché après
// une replanification quand le NOUVEAU créneau était passé, et l'équipe pensait
// que la replanification n'avait pas été prise en compte. On dit maintenant
// sur quel créneau porte le statut ; un RDV replanifié à venir s'affiche
// « Replanifié » (et non « Planifié »), avec l'historique des déplacements.
function statutAffiche(a, statuts) {
  const n = a.nb_replanifications || 0;
  if (a.statut_suivi === "planifie" && n > 0) {
    return { label: n > 1 ? `Replanifié (${n} fois)` : "Replanifié", style: "bg-indigo-100 text-indigo-700",
             aide: `Nouveau créneau : ${formatDateFR(a.date_paris)} à ${a.heure_paris}` };
  }
  if (a.statut_suivi === "retour_a_renseigner") {
    return { label: "Résultat à saisir", style: "bg-amber-100 text-amber-800",
             aide: `${n > 0 ? "Le nouveau RDV" : "Le RDV"} du ${formatDateFR(a.date_paris)} à ${a.heure_paris} est passé : Effectué, Lead absent ou Replanifier ?` };
  }
  return { label: statuts?.[a.statut_suivi] || a.statut_suivi, style: STATUT_STYLE[a.statut_suivi] || "bg-gray-100", aide: null };
}

export default function RendezVous() {
  const { user } = useAuth();
  const [params] = useSearchParams();
  const highlight = params.get("rdv");
  const [vue, setVue] = useState(params.get("vue") === "equipe" ? "equipe" : "moi");
  const [dateFrom, setDateFrom] = useState(today());
  const [dateTo, setDateTo] = useState(today());
  const [assignee, setAssignee] = useState("all");
  const [assignees, setAssignees] = useState([]);
  const [data, setData] = useState({ items: [], statuts: {} });
  const [busy, setBusy] = useState(null);
  const [notesFor, setNotesFor] = useState(null); // RDV dont on ouvre les notes
  const [qualifOptions, setQualifOptions] = useState({});
  const [qualifFilter, setQualifFilter] = useState("all");
  const [categorie, setCategorie] = useState("all");
  const [newOpen, setNewOpen] = useState(false);
  const [replanFor, setReplanFor] = useState(null); // RDV à replanifier
  // Type de rendez-vous (2026-12-08) : physique (présentiel) ou téléphonique.
  const [typeFilter, setTypeFilter] = useState("all");
  // « Placé par » (2026-12-17) : la personne qui a placé le RDV (ou l'agent
  // qui s'est attribué le créneau Cosmosia), cumulable avec les autres filtres.
  const [placeParFilter, setPlaceParFilter] = useState("all");
  const requestSeq = useRef(0);

  // Lien « Renseigner le rendez-vous » de la notification : on ouvre la
  // bonne journée et la bonne vue pour que la ligne soit visible.
  useEffect(() => {
    if (!highlight) return;
    api.get("/call-center/appointments").then((r) => {
      const a = (r.data.items || []).find((x) => x.id === highlight);
      if (!a) return;
      const d = new Date(a.scheduled_at).toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" });
      setDateFrom(d); setDateTo(d);
      if (a.commercial_id !== user?.id) setVue("equipe");
    }).catch(() => {});
  }, [highlight, user?.id]);

  useEffect(() => {
    api.get("/call-center/assignees").then((r) => setAssignees(r.data || [])).catch(() => {});
    api.get("/meta-lead-import/qualification-options").then((r) => setQualifOptions(r.data || {})).catch(() => {});
  }, []);

  const setQualification = async (a, qualification) => {
    setBusy(a.id);
    try {
      const { data: updated } = await api.put(`/call-center/appointments/${a.id}/qualification`, { qualification });
      setData((d) => ({ ...d, items: d.items.map((x) => (x.id === a.id ? { ...x, ...updated } : x)) }));
      toast.success(`${a.lead_name || "Prospect"} : ${qualifOptions[qualification] || qualification}`);
    } catch (e) {
      toast.error(e.response?.data?.detail || "Qualification non enregistrée");
    } finally {
      setBusy(null);
    }
  };

  // Une réponse arrivée après une requête plus récente (filtre ou date
  // changé entre-temps) est ignorée : sinon le tableau pouvait afficher les
  // RDV de l'ancien filtre (2026-12-17).
  const load = () => {
    const myId = ++requestSeq.current;
    const p = vue === "moi" ? { vue, date_from: dateFrom, date_to: dateFrom } : { vue, date_from: dateFrom, date_to: dateTo };
    if (vue === "equipe" && assignee !== "all") p.commercial_id = assignee;
    if (categorie !== "all") p.categorie = categorie;
    api.get("/call-center/rendez-vous", { params: p })
      .then((r) => { if (myId === requestSeq.current) setData(r.data); })
      .catch(() => { if (myId === requestSeq.current) toast.error("Rendez-vous non chargés"); });
  };
  useEffect(load, [vue, dateFrom, dateTo, assignee, categorie]); // eslint-disable-line react-hooks/exhaustive-deps

  const setResult = async (a, resultat) => {
    setBusy(a.id);
    try {
      await api.post(`/call-center/appointments/${a.id}/resultat`, { resultat });
      toast.success(resultat === "effectue" ? "Rendez-vous effectué" : "Lead absent enregistré");
      load();
    } catch (e) {
      toast.error(e.response?.data?.detail || "Erreur");
    } finally {
      setBusy(null);
    }
  };

  const cancel = async (a) => {
    if (!window.confirm(`Annuler le rendez-vous avec ${a.lead_name} ? Le prospect sera prévenu.`)) return;
    setBusy(a.id);
    try {
      await api.patch(`/call-center/appointments/${a.id}`, { status: "annule" });
      toast.success("Rendez-vous annulé");
      load();
    } catch (e) {
      toast.error(e.response?.data?.detail || "Erreur");
    } finally {
      setBusy(null);
    }
  };

  const allItems = useMemo(() => data.items || [], [data.items]);
  const estPhysique = (a) => a.kind === "physique";
  const nbType = { all: allItems.length, physique: allItems.filter(estPhysique).length, telephonique: allItems.filter((a) => !estPhysique(a)).length };
  const placeParDe = (a) => a.place_par_id || (a.place_par_name ? `nom:${a.place_par_name}` : "inconnu");
  const placeParOptions = useMemo(() => {
    const m = new Map();
    for (const a of allItems) {
      const k = placeParDe(a);
      const cur = m.get(k) || { key: k, name: a.place_par_name || "Non renseigné", n: 0 };
      cur.n += 1;
      m.set(k, cur);
    }
    return [...m.values()].sort((x, y) => x.name.localeCompare(y.name, "fr"));
  }, [allItems]); // eslint-disable-line react-hooks/exhaustive-deps
  const items = allItems
    .filter((a) => typeFilter === "all" || (typeFilter === "physique") === estPhysique(a))
    .filter((a) => qualifFilter === "all" || (a.lead_qualification || "a_contacter") === qualifFilter)
    .filter((a) => placeParFilter === "all" || placeParDe(a) === placeParFilter);
  const filtresActifs = typeFilter !== "all" || qualifFilter !== "all" || placeParFilter !== "all" || categorie !== "all" || assignee !== "all";
  const effacerFiltres = () => { setTypeFilter("all"); setQualifFilter("all"); setPlaceParFilter("all"); setCategorie("all"); setAssignee("all"); };
  const aRenseigner = items.filter((a) => a.statut_suivi === "retour_a_renseigner").length;

  // Export CSV (2026-12-29) : les rendez-vous affichés, avec la période, la
  // personne et tous les filtres en cours (vue Équipe ou Mes rendez-vous).
  const exporterCsv = () => {
    const lignes = items.map((a) => {
      const notes = a.notes_history || [];
      return {
        "Lead": a.lead_name || "",
        "Téléphone": a.lead_phone || "",
        "Email": a.lead_email || "",
        "Type": a.kind === "physique" ? "Physique" : "Téléphonique",
        "Lieu": a.kind === "physique" ? a.location || "" : "",
        "Formation": a.formation_interessee || "",
        "Catégorie": data.categorie_labels?.[a.categorie] || a.categorie || "",
        "Date": a.date_paris || "",
        "Heure": a.heure_paris || "",
        "Assigné à": a.commercial_name || "",
        "Placé par": a.place_par_name || "",
        "Placé le": a.place_le || "",
        "Statut": statutAffiche(a, data.statuts).label || "",
        "Résultat saisi par": a.resultat_by_name || "",
        "Replanifications": a.nb_replanifications || 0,
        "Qualification": qualifOptions[a.lead_qualification || "a_contacter"] || a.lead_qualification || "",
        "Qualifié par": a.qualification_rdv?.by_name || "",
        "Commentaire du RDV": a.notes || "",
        "Dernière note": notes.length ? `${notes[notes.length - 1].by_name || ""} : ${notes[notes.length - 1].text || ""}` : "",
        "Nb notes": notes.length,
      };
    });
    const qui = vue === "moi" ? "mes-rendez-vous" : assignee === "all" ? "rendez-vous-equipe"
      : `rendez-vous-${(assignees.find((u) => u.id === assignee)?.name || "personne").toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;
    telechargerCsv(`${qui}_${dateFrom}${vue === "equipe" && dateTo !== dateFrom ? `_au_${dateTo}` : ""}`, lignes);
    toast.success(`${lignes.length} rendez-vous exporté${lignes.length > 1 ? "s" : ""}`);
  };

  return (
    <div className="space-y-6" data-testid="rendez-vous-page">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="overline">CRM</p>
          <h1 className="font-display text-3xl sm:text-5xl font-bold tracking-tight mt-1">Rendez-vous</h1>
          <p className="text-gray-500 mt-2">Depuis l'onglet Leads (« Prendre un rendez-vous ») ou ici, même pour une personne pas encore dans le CRM.</p>
        </div>
        <Button onClick={() => setNewOpen(true)} className="bg-[#0a0a0a] hover:bg-[#1a1a1a] text-white" data-testid="rdv-nouveau">
          <Plus size={16} className="mr-1" /> Nouveau rendez-vous
        </Button>
      </div>

      {/* Onglets par catégorie de formation (2026-11-24) : nombre de RDV de la période. */}
      <div className="flex flex-wrap gap-1.5" data-testid="rdv-categories">
        {[["all", "Toutes les formations", Object.values(data.categories || {}).reduce((s, n) => s + n, 0)],
          ...Object.entries(data.categories || {}).sort((a, b) => b[1] - a[1]).map(([k, n]) => [k, data.categorie_labels?.[k] || k, n]),
          ...(categorie !== "all" && !(data.categories || {})[categorie] ? [[categorie, data.categorie_labels?.[categorie] || categorie, 0]] : []),
        ].map(([k, label, n]) => (
          <button key={k} type="button" onClick={() => setCategorie(k)} data-testid={`rdv-cat-${k}`}
            className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap ${categorie === k ? "bg-[#0a0a0a] text-white" : "bg-gray-100 text-gray-600 hover:bg-gray-200"}`}>
            {label} <span className="opacity-60">({n})</span>
          </button>
        ))}
      </div>

      <div className="flex flex-wrap items-end gap-3">
        <Tabs value={vue} onValueChange={(v) => { setVue(v); if (v === "moi") { setDateFrom(today()); setDateTo(today()); } }}>
          <TabsList>
            <TabsTrigger value="moi" data-testid="rdv-vue-moi">Mes rendez-vous</TabsTrigger>
            <TabsTrigger value="equipe" data-testid="rdv-vue-equipe">Équipe</TabsTrigger>
          </TabsList>
        </Tabs>
        <label className="text-xs text-gray-600">
          {vue === "moi" ? "Jour" : "Du"}
          <Input type="date" className="w-40 h-9" value={dateFrom} onChange={(e) => { setDateFrom(e.target.value); if (e.target.value > dateTo) setDateTo(e.target.value); }} />
        </label>
        {vue === "equipe" && (
          <>
            <label className="text-xs text-gray-600">
              Au
              <Input type="date" className="w-40 h-9" value={dateTo} min={dateFrom} onChange={(e) => setDateTo(e.target.value)} />
            </label>
            <Select value={assignee} onValueChange={setAssignee}>
              <SelectTrigger className="w-56 h-9"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Toute l'équipe</SelectItem>
                {assignees.map((u) => <SelectItem key={u.id} value={u.id}>{u.name}</SelectItem>)}
              </SelectContent>
            </Select>
          </>
        )}
        <Select value={typeFilter} onValueChange={setTypeFilter}>
          <SelectTrigger className="w-56 h-9" data-testid="rdv-filtre-type"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Tous les types ({nbType.all})</SelectItem>
            <SelectItem value="physique">Rendez-vous physiques ({nbType.physique})</SelectItem>
            <SelectItem value="telephonique">Rendez-vous téléphoniques ({nbType.telephonique})</SelectItem>
          </SelectContent>
        </Select>
        <Select value={qualifFilter} onValueChange={setQualifFilter}>
          <SelectTrigger className="w-52 h-9" data-testid="rdv-filtre-qualification"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Toutes les qualifications</SelectItem>
            {Object.entries(qualifOptions).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={placeParFilter} onValueChange={setPlaceParFilter}>
          <SelectTrigger className="w-52 h-9" data-testid="rdv-filtre-place-par"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Placé par : tout le monde</SelectItem>
            {placeParOptions.map((o) => <SelectItem key={o.key} value={o.key}>{o.name} ({o.n})</SelectItem>)}
            {placeParFilter !== "all" && !placeParOptions.some((o) => o.key === placeParFilter) && (
              <SelectItem value={placeParFilter}>Personne choisie (0)</SelectItem>
            )}
          </SelectContent>
        </Select>
        {filtresActifs && <Button variant="ghost" size="sm" onClick={effacerFiltres} data-testid="rdv-effacer-filtres">Effacer les filtres</Button>}
        {dateFrom !== today() && <Button variant="ghost" size="sm" onClick={() => { setDateFrom(today()); setDateTo(today()); }}>Aujourd'hui</Button>}
        <Button variant="outline" size="sm" className="h-9 ml-auto" onClick={exporterCsv} disabled={!items.length} data-testid="rdv-export-csv">
          <DownloadSimple size={15} className="mr-1" /> Exporter en CSV ({items.length})
        </Button>
      </div>

      {aRenseigner > 0 && (
        <p className="text-sm text-amber-800 bg-amber-50 border border-amber-200 rounded-md p-3">
          {aRenseigner} rendez-vous passé{aRenseigner > 1 ? "s" : ""} sans résultat (y compris après une replanification) : cliquez « Effectué » ou « Lead absent », ou « Replanifier » s'il doit avoir lieu plus tard.
        </p>
      )}

      <Card className="overflow-hidden border border-gray-200 rounded-md shadow-none">
        <div className="overflow-x-auto">
          <table className="w-full text-sm" data-testid="rdv-table">
            <thead className="bg-gray-50 text-left border-b border-gray-200">
              <tr>
                <th className="py-2.5 px-4 overline">Lead</th>
                <th className="py-2.5 px-4 overline">Type</th>
                <th className="py-2.5 px-4 overline">Formation</th>
                <th className="py-2.5 px-4 overline">Date</th>
                <th className="py-2.5 px-4 overline">Heure</th>
                <th className="py-2.5 px-4 overline">Assigné à</th>
                <th className="py-2.5 px-4 overline">Placé par</th>
                <th className="py-2.5 px-4 overline">Statut</th>
                <th className="py-2.5 px-4 overline">Qualification</th>
                <th className="py-2.5 px-4 overline">Notes</th>
                <th className="py-2.5 px-4 overline text-right">Résultat</th>
              </tr>
            </thead>
            <tbody>
              {!items.length && (
                <tr><td colSpan="11" className="py-10 text-center text-gray-400">
                  {(qualifFilter !== "all" || typeFilter !== "all" || placeParFilter !== "all") && allItems.length ? "Aucun rendez-vous avec ces filtres."
                    : vue === "moi" ? "Aucun rendez-vous ce jour-là." : "Aucun rendez-vous sur cette période."}
                </td></tr>
              )}
              {items.map((a) => {
                const ouvert = ["planifie", "retour_a_renseigner"].includes(a.statut_suivi);
                const peutSaisir = ouvert && (a.commercial_id === user?.id || MANAGERS.includes(user?.role));
                // Replanifier (2026-12-07) : la personne rappelle en avance ou
                // après une absence — ouvert à toute l'équipe qui prend l'appel.
                const replanifiable = ["planifie", "retour_a_renseigner", "absent", "annule"].includes(a.statut_suivi);
                return (
                  <tr key={a.id} className={`border-b border-gray-100 align-top ${a.id === highlight ? "bg-[#fff8dc]" : ""}`} data-testid={`rdv-row-${a.id}`}>
                    <td className="py-2.5 px-4">
                      <p className="font-medium">{a.lead_name || "—"}</p>
                      {a.lead_phone && <p className="text-xs text-gray-500 flex items-center gap-1"><Phone size={11} /> {a.lead_phone}</p>}
                      {a.notes && <p className="text-xs text-gray-500 mt-1 italic">« {a.notes} »</p>}
                    </td>
                    <td className="py-2.5 px-4 text-xs" data-testid={`rdv-type-${a.id}`}>
                      {a.kind === "physique" ? (
                        <>
                          <Badge className="bg-purple-100 text-purple-700 hover:bg-purple-100 font-medium gap-1"><MapPin size={11} /> Physique</Badge>
                          {a.location && <p className="text-gray-500 mt-1 max-w-[160px]">{a.location}</p>}
                        </>
                      ) : (
                        <Badge className="bg-sky-100 text-sky-700 hover:bg-sky-100 font-medium gap-1"><Phone size={11} /> Téléphonique</Badge>
                      )}
                    </td>
                    <td className="py-2.5 px-4 text-xs max-w-[180px]" data-testid={`rdv-formation-${a.id}`}>
                      {a.formation_interessee ? (
                        <>
                          <p className="text-gray-800">{a.formation_interessee}</p>
                          <p className="text-[11px] text-gray-400">{data.categorie_labels?.[a.categorie] || ""}</p>
                        </>
                      ) : <span className="text-gray-300">Non précisée</span>}
                    </td>
                    <td className="py-2.5 px-4 whitespace-nowrap">{formatDateFR(a.date_paris)}</td>
                    <td className="py-2.5 px-4 font-mono">{a.heure_paris}</td>
                    <td className="py-2.5 px-4 text-gray-700">{a.commercial_name || "—"}</td>
                    <td className="py-2.5 px-4 whitespace-nowrap" data-testid={`rdv-place-par-${a.id}`}>
                      <p className="text-gray-700">{a.place_par_name || "—"}</p>
                      {a.place_le && <p className="text-xs text-gray-400">le {formatDateTimeFR(a.place_le)}</p>}
                    </td>
                    <td className="py-2.5 px-4">
                      {(() => {
                        const s = statutAffiche(a, data.statuts);
                        const histo = a.replanifications || [];
                        return (
                          <div className="max-w-[210px]" data-testid={`rdv-statut-${a.id}`}>
                            <Badge className={`${s.style} hover:${s.style} whitespace-nowrap`}>{s.label}</Badge>
                            {s.aide && <p className="text-[11px] text-gray-500 mt-1 leading-snug">{s.aide}</p>}
                            {a.resultat_by_name && <p className="text-[11px] text-gray-400 mt-1">par {a.resultat_by_name}</p>}
                            {histo.length > 0 && (
                              <ol className="mt-1.5 space-y-0.5 border-l-2 border-indigo-200 pl-2" data-testid={`rdv-replanifie-${a.id}`}>
                                {histo.slice(-3).map((r, k) => (
                                  <li key={k} className="text-[11px] text-indigo-700 leading-snug"
                                    title={`Replanifié le ${formatDateTimeFR(r.at)} par ${r.by_name}${r.motif ? ` — ${r.motif}` : ""}`}>
                                    <span className="line-through text-gray-400">{formatDateTimeFR(r.de)}</span> → {formatDateTimeFR(r.vers)}
                                    <span className="text-gray-400"> · {r.by_name}</span>
                                  </li>
                                ))}
                                {histo.length > 3 && <li className="text-[11px] text-gray-400">+ {histo.length - 3} replanification(s) plus ancienne(s)</li>}
                              </ol>
                            )}
                          </div>
                        );
                      })()}
                    </td>
                    <td className="py-2.5 px-4">
                      {/* Toujours la liste déroulante, comme dans Leads / Meta / Cosmosia :
                          sans qualification connue, « À contacter » par défaut. */}
                      <Select value={a.lead_qualification || "a_contacter"} onValueChange={(v) => setQualification(a, v)} disabled={busy === a.id}>
                        <SelectTrigger className={`h-7 text-xs w-40 border-0 ${QUALIF_COLOR[a.lead_qualification || "a_contacter"] || "bg-gray-100"}`} data-testid={`rdv-qualif-${a.id}`}>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {Object.entries(qualifOptions).map(([k, v]) => <SelectItem key={k} value={k} disabled={k === "inscrit"}>{k === "inscrit" ? `${v} (automatique)` : v}</SelectItem>)}
                        </SelectContent>
                      </Select>
                      <SessionInscrit qualification={a.lead_qualification} session={a.session_inscription} testid={`rdv-session-${a.id}`} />
                      {a.qualification_rdv?.by_name && (
                        <p className="text-[11px] text-gray-400 mt-1" title={formatDateTimeFR(a.qualification_rdv.at)}>par {a.qualification_rdv.by_name}</p>
                      )}
                    </td>
                    <td className="py-2.5 px-4 max-w-[220px]">
                      {(() => {
                        const last = (a.notes_history || []).slice(-1)[0];
                        return (
                          <button type="button" onClick={() => setNotesFor(a)} className="text-left w-full group" data-testid={`rdv-notes-${a.id}`}>
                            {last ? (
                              <>
                                <p className="text-xs text-gray-700 line-clamp-2 group-hover:underline">{last.text}</p>
                                <p className="text-[11px] text-gray-400">{last.by_name} · {(a.notes_history || []).length} note(s)</p>
                              </>
                            ) : (
                              <span className="text-xs text-[#0052CC] flex items-center gap-1 group-hover:underline"><NotePencil size={13} /> Ajouter une note</span>
                            )}
                          </button>
                        );
                      })()}
                    </td>
                    <td className="py-2.5 px-4 text-right">
                      {peutSaisir || replanifiable ? (
                        <div className="flex justify-end flex-wrap gap-1">
                          {replanifiable && (
                            <Button size="sm" variant="outline" disabled={busy === a.id} onClick={() => setReplanFor(a)} className="text-indigo-700" data-testid={`rdv-replanifier-${a.id}`}>
                              <ArrowsClockwise size={14} className="mr-1" /> Replanifier
                            </Button>
                          )}
                          {peutSaisir && (<>
                          <Button size="sm" variant="outline" disabled={busy === a.id} onClick={() => setResult(a, "effectue")} className="text-green-700" data-testid={`rdv-effectue-${a.id}`}>
                            <CheckCircle size={14} className="mr-1" /> Effectué
                          </Button>
                          <Button size="sm" variant="outline" disabled={busy === a.id} onClick={() => setResult(a, "absent")} className="text-red-700" data-testid={`rdv-absent-${a.id}`}>
                            <UserMinus size={14} className="mr-1" /> Lead absent
                          </Button>
                          {a.statut_suivi === "planifie" && (
                            <Button size="sm" variant="ghost" disabled={busy === a.id} onClick={() => cancel(a)} title="Annuler le rendez-vous">
                              <XCircle size={14} />
                            </Button>
                          )}
                          </>)}
                        </div>
                      ) : <span className="text-xs text-gray-300">—</span>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>
      <BookAppointmentDialog open={newOpen} onOpenChange={setNewOpen} onCreated={load} defaultMode="nouveau" />
      <RdvReplanifierDialog appt={replanFor} assignees={assignees} onClose={() => setReplanFor(null)}
        onDone={(updated) => {
          setReplanFor(null);
          toast.success(`Rendez-vous de ${updated.lead_name || "la personne"} déplacé au ${formatDateFR(updated.date_paris)} à ${updated.heure_paris}`);
          load();
        }} />
      <RdvNotesDialog appt={notesFor} onClose={() => setNotesFor(null)} onSaved={(updated) => { setNotesFor((cur) => ({ ...cur, ...updated })); load(); }} />
    </div>
  );
}

// Replanifier un rendez-vous (2026-12-07) : nouveau créneau libre de la
// personne assignée (ou d'une autre), motif, et prospect prévenu de la
// nouvelle date (email + SMS) — coché par défaut.
function RdvReplanifierDialog({ appt, assignees, onClose, onDone }) {
  const [commercialId, setCommercialId] = useState("");
  const [date, setDate] = useState(today());
  const [time, setTime] = useState("");
  const [slots, setSlots] = useState([]);
  const [loadingSlots, setLoadingSlots] = useState(false);
  const [motif, setMotif] = useState("");
  const [prevenir, setPrevenir] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!appt) return;
    setCommercialId(appt.commercial_id || ""); setDate(today()); setTime("");
    setMotif(appt.statut_suivi === "absent" ? "Absent au rendez-vous, a rappelé" : "A rappelé en avance");
    setPrevenir(true);
  }, [appt?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const loadSlots = () => {
    if (!appt || !commercialId || !date) { setSlots([]); return; }
    setLoadingSlots(true);
    api.get("/call-center/availability", { params: { commercial_id: commercialId, date } })
      .then((r) => {
        // Le créneau actuel du RDV est libéré par la replanification.
        const cs = (r.data.creneaux || []).map((c) => (commercialId === appt.commercial_id && appt.date_paris === date && c.heure === appt.heure_paris && !c.passe
          ? { ...c, disponible: true, pris: false, actuel: true } : c));
        setSlots(cs);
        setTime((t) => (cs.some((c) => c.heure === t && c.disponible) ? t : ""));
      })
      .catch(() => setSlots([]))
      .finally(() => setLoadingSlots(false));
  };
  useEffect(loadSlots, [appt?.id, commercialId, date]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!appt) return null;
  const autres = assignees.some((u) => u.id === appt.commercial_id) ? assignees
    : [{ id: appt.commercial_id, name: appt.commercial_name || "Personne actuelle" }, ...assignees];

  const save = async () => {
    if (!date || !time) return toast.error("Choisissez un créneau libre");
    setSaving(true);
    try {
      const { data } = await api.post(`/call-center/appointments/${appt.id}/replanifier`, {
        scheduled_at: new Date(`${date}T${time}:00`).toISOString(),
        commercial_id: commercialId || undefined,
        motif: motif.trim() || undefined,
        prevenir,
      });
      onDone(data);
    } catch (e) {
      toast.error(e.response?.data?.detail || "Replanification impossible");
      if (e.response?.status === 409) { setTime(""); loadSlots(); }
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-lg max-h-[92vh] overflow-y-auto" data-testid="rdv-replanifier-dialog">
        <DialogHeader>
          <DialogTitle className="font-display">Replanifier — {appt.lead_name}</DialogTitle>
        </DialogHeader>
        <p className="text-xs text-gray-500">
          Rendez-vous actuel : {formatDateFR(appt.date_paris)} à {appt.heure_paris} · {appt.commercial_name || "non attribué"}
          {appt.kind === "physique" ? ` · ${appt.location || "physique"}` : " · appel"}
        </p>
        <div className="space-y-3">
          <div>
            <label className="text-sm font-medium">Personne qui assurera le rendez-vous</label>
            <Select value={commercialId} onValueChange={setCommercialId}>
              <SelectTrigger data-testid="rdv-replanifier-assignee"><SelectValue placeholder="Choisir" /></SelectTrigger>
              <SelectContent>
                {autres.map((u) => <SelectItem key={u.id} value={u.id}>{u.name}{u.id === appt.commercial_id ? " (actuelle)" : ""}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div>
            <label className="text-sm font-medium">Nouvelle date</label>
            <Input type="date" value={date} min={today()} onChange={(e) => setDate(e.target.value)} data-testid="rdv-replanifier-date" />
          </div>
          <div>
            <label className="text-sm font-medium">Créneau libre</label>
            {loadingSlots ? (
              <p className="text-xs text-gray-400 mt-1">Chargement de l'agenda...</p>
            ) : !slots.length ? (
              <p className="text-xs text-gray-500 mt-1">Pas de créneau ce jour-là (rendez-vous du lundi au samedi, 9h-18h).</p>
            ) : (
              <div className="grid grid-cols-6 gap-1 mt-1" data-testid="rdv-replanifier-slots">
                {slots.map((c) => (
                  <button key={c.heure} type="button" disabled={!c.disponible} onClick={() => setTime(c.heure)}
                    title={c.actuel ? "Créneau actuel" : c.pris ? "Déjà pris" : c.passe ? "Passé" : "Libre"}
                    className={`text-xs py-1.5 rounded border ${time === c.heure ? "bg-[#0a0a0a] text-white border-[#0a0a0a]"
                      : c.actuel ? "border-indigo-300 text-indigo-700"
                      : c.disponible ? "border-gray-200 hover:bg-gray-50" : "border-gray-100 text-gray-300 line-through cursor-not-allowed"}`}>
                    {c.heure}
                  </button>
                ))}
              </div>
            )}
          </div>
          <div>
            <label className="text-sm font-medium">Motif</label>
            <Input value={motif} onChange={(e) => setMotif(e.target.value)} placeholder="A rappelé en avance, empêchement..." data-testid="rdv-replanifier-motif" />
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={prevenir} onChange={(e) => setPrevenir(e.target.checked)} data-testid="rdv-replanifier-prevenir" />
            Envoyer la nouvelle date au prospect (email + SMS)
          </label>
        </div>
        <div className="flex justify-end gap-2 mt-2">
          <Button variant="outline" onClick={onClose} disabled={saving}>Fermer</Button>
          <Button onClick={save} disabled={saving || !time} className="bg-[#0a0a0a] hover:bg-[#1a1a1a] text-white" data-testid="rdv-replanifier-save">
            {saving ? "..." : "Replanifier"}
          </Button>
        </div>
        <p className="text-[11px] text-gray-400">Le changement est noté sur le rendez-vous et dans l'historique du prospect.</p>
      </DialogContent>
    </Dialog>
  );
}

// Notes d'un rendez-vous : note de prise de RDV, puis historique daté (qui,
// quand). Chaque note est aussi ajoutée à l'historique du prospect.
function RdvNotesDialog({ appt, onClose, onSaved }) {
  const [text, setText] = useState("");
  const [saving, setSaving] = useState(false);
  useEffect(() => { setText(""); }, [appt?.id]);
  if (!appt) return null;

  const save = async () => {
    if (!text.trim()) return;
    setSaving(true);
    try {
      const { data } = await api.post(`/call-center/appointments/${appt.id}/notes`, { text: text.trim() });
      toast.success("Note ajoutée");
      setText("");
      onSaved(data);
    } catch (e) {
      toast.error(e.response?.data?.detail || "Note non enregistrée");
    } finally {
      setSaving(false);
    }
  };

  const history = appt.notes_history || [];
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto" data-testid="rdv-notes-dialog">
        <DialogHeader>
          <DialogTitle className="font-display">Notes — {appt.lead_name}</DialogTitle>
        </DialogHeader>
        <p className="text-xs text-gray-500">
          RDV du {formatDateFR(appt.date_paris)} à {appt.heure_paris} · {appt.commercial_name || "non attribué"}
        </p>
        {appt.notes && (
          <div className="bg-gray-50 border border-gray-200 rounded-md p-3 text-sm">
            <p className="text-[11px] text-gray-400 mb-1">Note à la prise du rendez-vous</p>
            {appt.notes}
          </div>
        )}
        <div className="space-y-2">
          {history.length === 0 && <p className="text-sm text-gray-400">Aucune note pour l'instant.</p>}
          {[...history].reverse().map((n, i) => (
            <div key={`${n.at}-${i}`} className="border-l-2 border-[#d4af37] pl-3">
              <p className="text-sm whitespace-pre-wrap">{n.text}</p>
              <p className="text-[11px] text-gray-400">{n.by_name} · {formatDateTimeFR(n.at)}</p>
            </div>
          ))}
        </div>
        <Textarea rows={3} value={text} onChange={(e) => setText(e.target.value)} placeholder="Compte rendu, besoins du lead, suite à donner..." data-testid="rdv-note-input" />
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onClose}>Fermer</Button>
          <Button onClick={save} disabled={saving || !text.trim()} className="bg-[#0a0a0a] hover:bg-[#1a1a1a] text-white" data-testid="rdv-note-save">
            Ajouter la note
          </Button>
        </div>
        <p className="text-[11px] text-gray-400">La note est aussi ajoutée à l'historique du prospect (pages Leads et Marketing).</p>
        {appt.lead_id && (
          <NotesLiees url={`/leads/${appt.lead_id}/notes-liees`} refreshKey={history.length} emptyText=""
            exclude={(n) => n.source === "rdv" && n.ref === appt.id}
            title="Autres notes de cette personne (prospect, autres RDV, inscriptions)" className="pt-2 border-t border-gray-100" />
        )}
      </DialogContent>
    </Dialog>
  );
}
