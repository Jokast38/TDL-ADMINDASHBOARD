import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Calendar, MapPin, Lock, LockOpen, ArrowLeft, Archive, CaretDown, CaretRight } from "@phosphor-icons/react";
import { formatDateFR } from "@/lib/dateFormat";
import { toast } from "sonner";
import { PERIODE_LABELS } from "@/components/stages/EmargementPanel";
import { DemandeReouvertureButton, peutDemanderReouverture } from "@/components/stages/ReouvertureEmargement";

// Liste des sessions de l'espace formateur (demande du 2026-12-14) :
// « Aujourd'hui » en premier, puis « À venir » par date, et les sessions
// passées ou annulées rangées dans « Archives », repliées par défaut.

const parisToday = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" });

export function sessionPhase(s, today = parisToday()) {
  if (s.statut === "annule") return "annulee";
  if ((s.date_debut || "").slice(0, 10) > today) return "a_venir";
  if ((s.date_fin || s.date_debut || "").slice(0, 10) < today) return "terminee";
  return "en_cours";
}

function SessionCard({ s, onOpen, archive = false }) {
  const acces = s.acces_formateur || {};
  const ouvert = !!acces.ouvert;
  const caces = s.category === "CACES";
  // CACES : la fiche s'ouvre toujours (lecture des épreuves et des documents).
  const cliquable = caces || archive || ouvert;
  return (
    <Card
      className={`p-5 border rounded-md shadow-none transition-all ${ouvert
        ? "border-[#0B7238] hover:-translate-y-1 hover:shadow-lg cursor-pointer"
        : cliquable ? "border-gray-200 hover:border-gray-400 cursor-pointer" : "border-gray-200 bg-gray-50 opacity-70 cursor-not-allowed"}`}
      onClick={() => onOpen(s)}
      aria-disabled={!cliquable}
      data-testid={`stage-${s.id}`}
    >
      <div className="flex items-start justify-between mb-2 gap-2">
        <div className="flex flex-wrap gap-1">
          {caces && <Badge className="bg-amber-100 text-amber-800 hover:bg-amber-100">CACES</Badge>}
          {s.statut === "annule" && <Badge className="bg-red-100 text-red-700 hover:bg-red-100">Annulée</Badge>}
        </div>
        <p className="text-xs text-gray-500">{s.nb_inscrits || 0}/{s.capacite_max}</p>
      </div>
      <h3 className="font-display font-bold leading-tight">{s.formation_titre}</h3>
      <div className="flex items-center gap-1 text-xs text-gray-500 mt-3">
        <Calendar size={12} /> {formatDateFR(s.date_debut)} → {formatDateFR(s.date_fin)}
      </div>
      <div className="flex items-center gap-1 text-xs text-gray-500 mt-1">
        <MapPin size={12} /> {s.lieu_ville}
      </div>
      {!archive && (
        <p className={`flex items-center gap-1 text-xs font-medium mt-3 ${ouvert ? "text-[#0B7238]" : "text-gray-500"}`} data-testid={`stage-acces-${s.id}`}>
          {ouvert ? <LockOpen size={12} weight="bold" /> : <Lock size={12} weight="bold" />}
          {ouvert ? "Ouverte" : "Fermée"}{acces.message ? ` — ${acces.message}` : ""}
        </p>
      )}
      {archive && ouvert && (
        <p className="flex items-center gap-1 text-xs font-medium mt-3 text-[#0B7238]"><LockOpen size={12} weight="bold" /> {acces.message}</p>
      )}
      {peutDemanderReouverture(s) && <div className="mt-3"><DemandeReouvertureButton stage={s} className="w-full whitespace-normal h-auto py-1.5" /></div>}
    </Card>
  );
}

function Section({ titre, sessions, onOpen, vide }) {
  return (
    <section className="space-y-3">
      <h2 className="font-display text-lg font-bold">{titre} <span className="text-gray-400 font-normal">({sessions.length})</span></h2>
      {sessions.length ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {sessions.map((s) => <SessionCard key={s.id} s={s} onOpen={onOpen} />)}
        </div>
      ) : <p className="text-sm text-gray-500">{vide}</p>}
    </section>
  );
}

export function SessionsSections({ stages, onOpen }) {
  const [archivesOpen, setArchivesOpen] = useState(false);
  const [q, setQ] = useState("");
  const today = parisToday();
  const byPhase = (p) => stages.filter((s) => sessionPhase(s, today) === p);
  const aujourdhui = byPhase("en_cours");
  const aVenir = byPhase("a_venir").sort((a, b) => (a.date_debut || "").localeCompare(b.date_debut || ""));
  const needle = q.trim().toLowerCase();
  const archives = stages
    .filter((s) => ["terminee", "annulee"].includes(sessionPhase(s, today)))
    .filter((s) => !needle || [s.formation_titre, s.lieu_ville, s.date_debut, formatDateFR(s.date_debut)].join(" ").toLowerCase().includes(needle))
    .sort((a, b) => (b.date_debut || "").localeCompare(a.date_debut || ""));

  if (!stages.length) {
    return (
      <Card className="p-12 text-center border-dashed">
        <p className="text-gray-500">Aucune session attribuée pour l'instant.</p>
      </Card>
    );
  }
  return (
    <div className="space-y-8" data-testid="animateur-sessions">
      <Section titre="Aujourd'hui" sessions={aujourdhui} onOpen={onOpen} vide="Aucune session aujourd'hui." />
      <Section titre="À venir" sessions={aVenir} onOpen={onOpen} vide="Aucune session à venir." />
      <section className="space-y-3">
        <button type="button" onClick={() => setArchivesOpen((o) => !o)} className="flex items-center gap-2 font-display text-lg font-bold" data-testid="sessions-archives-toggle">
          {archivesOpen ? <CaretDown size={16} /> : <CaretRight size={16} />}
          <Archive size={18} /> Archives <span className="text-gray-400 font-normal">({stages.filter((s) => ["terminee", "annulee"].includes(sessionPhase(s, today))).length})</span>
        </button>
        {archivesOpen && (
          <>
            <Input className="w-full sm:w-72" placeholder="Rechercher (formation, ville, date…)" value={q} onChange={(e) => setQ(e.target.value)} />
            {archives.length ? (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {archives.map((s) => <SessionCard key={s.id} s={s} onOpen={onOpen} archive />)}
              </div>
            ) : <p className="text-sm text-gray-500">Aucune session archivée.</p>}
          </>
        )}
      </section>
    </div>
  );
}

/** Session passée d'une autre formation : inscrits et émargements, en
 * lecture seule (GET /stages/{sid}/recap). */
export function SessionRecap({ sessionId, onBack }) {
  const [data, setData] = useState(null);
  useEffect(() => {
    api.get(`/stages/${sessionId}/recap`).then((r) => setData(r.data)).catch((e) => {
      toast.error(e.response?.data?.detail || "Session non chargée");
      onBack();
    });
  }, [sessionId]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!data) return <p className="text-sm text-gray-400">Chargement…</p>;
  const { stage, jours, inscrits } = data;
  return (
    <div className="space-y-4">
      <Button variant="outline" size="sm" onClick={onBack}><ArrowLeft size={14} className="mr-1" /> Retour aux sessions</Button>
      <Card className="p-6 border border-gray-200 rounded-md shadow-none space-y-4">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="font-display text-2xl font-bold">{stage.formation_titre}</h2>
            <Badge variant="outline"><Lock size={12} className="mr-1" /> Archivée — lecture seule</Badge>
          </div>
          <p className="text-sm text-gray-500 mt-1">{formatDateFR(stage.date_debut)} → {formatDateFR(stage.date_fin)} · {[stage.lieu_adresse, stage.lieu_ville].filter(Boolean).join(", ")}</p>
        </div>
        {!inscrits.length ? <p className="text-sm text-gray-500">Aucun inscrit.</p> : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-gray-50 text-xs text-gray-500 text-left">
                <tr><th className="p-2">Apprenant</th>{jours.map((j) => <th key={j} className="p-2">{formatDateFR(j)}</th>)}</tr>
              </thead>
              <tbody>
                {inscrits.map((i) => (
                  <tr key={i.id} className="border-t border-gray-100 align-top">
                    <td className="p-2 font-medium">{i.student_name}</td>
                    {jours.map((j) => {
                      const ems = i.emargements.filter((e) => e.jour === j);
                      return (
                        <td key={j} className="p-2 text-xs">
                          {ems.length ? ems.map((e) => (
                            <p key={e.periode} className={e.present ? "text-green-700" : "text-red-600"}>
                              {PERIODE_LABELS[e.periode] || "Journée"} : {e.present ? "signé" : "absent"}
                            </p>
                          )) : <span className="text-gray-400">—</span>}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
