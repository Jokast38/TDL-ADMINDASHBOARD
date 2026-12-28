// Réponses aux questions du formulaire Meta (publicité à formulaire), gardées
// à part des notes des commerciaux (demande du 2026-11-24) : une note écrite
// par un commercial ne les fait plus disparaître de l'écran. Source :
// meta_details.answers sur la fiche prospect, `answers` sur un import CSV.
// Dans les tableaux (compact), une icône ouvre les réponses dans une fenêtre.
import { useState } from "react";
import { ListChecks } from "@phosphor-icons/react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { HoverCard, HoverCardContent, HoverCardTrigger } from "@/components/ui/hover-card";
import { cacesLeadScore } from "@/lib/cacesLeadScore";
import { useAuth } from "@/contexts/AuthContext";

// Score masqué pour certains comptes (28/12/2026) : Oualid n'appelait plus que les
// prospects à 100 % et laissait les autres. Il ne voit que les réponses au formulaire,
// sans le score ni la couleur. Compte « TDL FORMATION Oualid » (commercial).
const SANS_SCORE_CACES = new Set(["387057cf-cdc7-4a27-af5a-640b7ac91706"]);

const clean = (s) => String(s ?? "")
  .replace(/_/g, " ")
  .replace(/\s*-\s*$/, "")
  .replace(/^\d+\.\s*/, "")
  .replace(/\s+/g, " ")
  .trim();

const capitalize = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

export function metaFormAnswers(lead) {
  const raw = (lead?.meta_details && lead.meta_details.answers) || lead?.answers || {};
  return Object.entries(raw)
    .filter(([, v]) => v !== null && v !== undefined && String(v).trim() !== "")
    .map(([q, a]) => ({ question: capitalize(clean(q)).replace(/\s*\?$/, " ?"), reponse: capitalize(clean(a)) }));
}

function AnswersList({ answers }) {
  return (
    <div className="border border-indigo-100 bg-indigo-50/40 rounded-md p-2 space-y-1.5" data-testid="meta-form-answers">
      {answers.map((a) => (
        <div key={a.question} className="text-sm">
          <p className="text-xs text-gray-500">{a.question}</p>
          <p className="font-medium">{a.reponse}</p>
        </div>
      ))}
    </div>
  );
}

// Score CACES (15/12/2026, voir lib/cacesLeadScore.js) : seul le score coloré est
// affiché, les réponses et le détail des points apparaissent au survol.
function ScoreDetail({ score, answers }) {
  const ligne = (titre, part) => (
    <div className="flex justify-between gap-3 text-xs">
      <span className="text-gray-500">{titre}</span>
      <span className="font-medium text-right">{part ? `${part.label} · ${part.points} pts` : "non renseigné · 0 pt"}</span>
    </div>
  );
  return (
    <div className="space-y-2">
      <div className="text-sm font-semibold">{score.level.emoji} Score {score.pct} %</div>
      <p className="text-xs text-gray-600">{score.level.label}</p>
      <div className="space-y-1 border-t pt-2">
        {ligne("Financement", score.financement)}
        {ligne("Démarrage", score.delai)}
      </div>
      <AnswersList answers={answers} />
    </div>
  );
}

function CacesScoreBadge({ score, answers, onClick }) {
  return (
    <HoverCard openDelay={150} closeDelay={100}>
      <HoverCardTrigger asChild>
        <button
          type="button" onClick={onClick}
          className={`inline-flex items-center gap-1 text-xs font-semibold border rounded px-2 py-1 ${score.level.cls}`}
          data-testid="caces-lead-score"
        >
          {score.level.emoji} {score.pct} %
        </button>
      </HoverCardTrigger>
      <HoverCardContent className="w-80" align="start">
        <ScoreDetail score={score} answers={answers} />
      </HoverCardContent>
    </HoverCard>
  );
}

export default function MetaFormAnswers({ lead, compact = false }) {
  const [open, setOpen] = useState(false);
  const { user } = useAuth() || {};
  const answers = metaFormAnswers(lead);
  if (!answers.length) return compact ? <span className="text-gray-300 text-xs">—</span> : null;
  const score = SANS_SCORE_CACES.has(user?.id) ? null : cacesLeadScore(lead);
  if (!compact) {
    return (
      <div className="space-y-2">
        {score && <CacesScoreBadge score={score} answers={answers} />}
        <AnswersList answers={answers} />
      </div>
    );
  }
  return (
    <>
      {score ? (
        <CacesScoreBadge score={score} answers={answers} onClick={() => setOpen(true)} />
      ) : (
      <button
        type="button" onClick={() => setOpen(true)}
        className="inline-flex items-center gap-1 text-xs text-indigo-700 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 rounded px-2 py-1"
        title="Voir les réponses au formulaire" data-testid="meta-form-answers-btn"
      >
        <ListChecks size={14} /> {answers.length}
      </button>
      )}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-md max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="font-display">Réponses au formulaire — {lead?.name || lead?.email || "prospect"}</DialogTitle>
          </DialogHeader>
          {score ? <ScoreDetail score={score} answers={answers} /> : <AnswersList answers={answers} />}
        </DialogContent>
      </Dialog>
    </>
  );
}
