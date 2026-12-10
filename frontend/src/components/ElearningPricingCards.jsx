import { Link } from "react-router-dom";
import { CheckCircle, ArrowRight, ArrowSquareOut } from "@phosphor-icons/react";
import { ELEARNING_TIERS, eur } from "@/constants/elearningVtc";

const GOLD = "#d4af37";

// Cartes tarifaires Silver / Gold / Platinum de la formation VTC en ligne
// (10/12/2026). Silver renvoie vers formationvtc.fr ; Gold et Platinum vers
// l'inscription avec la formule présélectionnée.
export default function ElearningPricingCards({ formationId, testId = "elearning-pricing" }) {
  const lienInscription = (tier) =>
    formationId ? `/inscription?formation=${formationId}&formule=${tier.id}` : "/inscription";

  return (
    <div className="grid md:grid-cols-3 gap-5 items-stretch" data-testid={testId}>
      {ELEARNING_TIERS.map((tier) => {
        const miseEnAvant = tier.id === "gold";
        const bouton = (
          <span
            className={`flex items-center justify-center gap-2 w-full rounded-md py-3 text-sm font-bold transition-colors ${
              miseEnAvant ? "bg-[#0a0a0a] text-white hover:bg-[#1a1a1a]" : "border border-[#0a0a0a] text-[#0a0a0a] hover:bg-gray-50"
            }`}
          >
            {tier.cta}
            {tier.externalUrl ? <ArrowSquareOut size={15} weight="bold" /> : <ArrowRight size={15} weight="bold" />}
          </span>
        );
        return (
          <div
            key={tier.id}
            data-testid={`${testId}-${tier.id}`}
            className={`relative flex flex-col bg-white rounded-xl p-6 ${
              miseEnAvant ? "border-2 border-[#0a0a0a] shadow-lg" : "border border-gray-200 shadow-sm"
            }`}
          >
            {tier.badge && (
              <span
                className="absolute -top-3 left-6 rounded-full px-3 py-1 text-[11px] font-bold uppercase tracking-wide text-black"
                style={{ backgroundColor: GOLD }}
              >
                {tier.badge}
              </span>
            )}
            <p className="text-xs font-bold uppercase tracking-widest" style={{ color: "#8A6400" }}>{tier.label}</p>
            <p className="mt-3 flex items-baseline gap-1">
              <span className="font-display text-4xl font-extrabold tracking-tight">{eur(tier.price)}</span>
              <span className="text-sm text-gray-500">TTC</span>
            </p>
            <p className="text-sm text-gray-500 mt-1 mb-5">{tier.tagline}</p>
            <ul className="space-y-2.5 mb-6 flex-1">
              {tier.features.map((feat) => (
                <li key={feat} className="text-sm text-gray-700 flex items-start gap-2">
                  <CheckCircle size={16} weight="fill" className="mt-0.5 shrink-0" style={{ color: GOLD }} />
                  {feat}
                </li>
              ))}
            </ul>
            {tier.externalUrl ? (
              <a href={tier.externalUrl} data-testid={`${testId}-${tier.id}-cta`}>{bouton}</a>
            ) : (
              <Link to={lienInscription(tier)} data-testid={`${testId}-${tier.id}-cta`}>{bouton}</Link>
            )}
          </div>
        );
      })}
    </div>
  );
}
