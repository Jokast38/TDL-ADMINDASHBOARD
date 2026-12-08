import { CalendarCheck } from "@phosphor-icons/react";
import { formatDateFR } from "@/lib/dateFormat";

// Session de l'inscription sous la qualification « Inscrit » / « Payé »
// (demande du 2026-12-08), sur Prospects, Cosmosia, Meta et Rendez-vous —
// même contenu que la colonne Session de la page Inscriptions. Données :
// backend services/session_inscrit.py (champ `session_inscription`).
export default function SessionInscrit({ qualification, session, testid }) {
  if (!["inscrit", "paye"].includes(qualification)) return null;
  if (!session) {
    return <p className="text-[10px] text-gray-400 mt-1" data-testid={testid}>Inscription non retrouvée</p>;
  }
  const titre = [session.formation_title, session.lieu].filter(Boolean).join(" · ");
  return (
    <div className="mt-1 max-w-[190px]" data-testid={testid} title={titre || undefined}>
      <span className={`inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded border whitespace-nowrap ${session.date_debut
        ? "border-[#0B7238] text-[#0B7238] bg-[#0B7238]/5" : "border-gray-200 text-gray-500"}`}>
        <CalendarCheck size={11} />
        {session.date_debut
          ? `${formatDateFR(session.date_debut)}${session.date_fin && session.date_fin !== session.date_debut ? ` → ${formatDateFR(session.date_fin)}` : ""}`
          : "Non affecté"}
      </span>
      {session.reservation_non_payee && (
        <p className="text-[10px] text-amber-700 mt-0.5">
          Session choisie{session.session_choisie_debut ? ` : ${formatDateFR(session.session_choisie_debut)}` : ""} — en attente de paiement
        </p>
      )}
      {session.en_attente_placement && (
        <p className="text-[10px] text-red-700 mt-0.5">
          En attente de placement{session.session_retiree_debut ? ` — session du ${formatDateFR(session.session_retiree_debut)} retirée` : ""}
        </p>
      )}
    </div>
  );
}
