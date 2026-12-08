import { useEffect } from "react";
import { api } from "@/lib/api";
import { Input } from "@/components/ui/input";
import { formuleChoisie } from "@/components/FormulePicker";

// Paiement à la création d'une inscription depuis le dashboard (2026-12-08) :
// encaisser tout de suite (Stripe sur place), envoyer un lien de paiement au
// prix proposé par email et/ou SMS, ou ne rien faire pour l'instant.

export const PAIEMENT_INITIAL = { mode: "lien", price: "", priceTouched: false, email: true, sms: true };

export const prixPropose = (formation, formule) =>
  formuleChoisie(formation, formule)?.prix ?? formation?.price ?? "";

// Vérifications avant de créer l'inscription : renvoie un message d'erreur ou null.
export const erreurPaiement = (value, phone) => {
  if (value.mode !== "lien") return null;
  if (!value.email && !value.sms) return "Choisissez l'envoi par email, par SMS ou les deux";
  if (!(Number(value.price) > 0)) return "Le prix proposé doit être supérieur à 0";
  if (value.sms && !String(phone || "").trim()) return "Un téléphone est requis pour envoyer le lien par SMS";
  return null;
};

// Envoie le lien après la création ; renvoie le texte du message de confirmation.
export const envoyerLienPaiement = async (inscriptionId, value) => {
  const { data } = await api.post(`/payments/${inscriptionId}/envoyer-lien`, {
    price: Number(value.price), email: value.email, sms: value.sms,
  });
  const ok = (s) => s && !String(s).startsWith("fail") && !String(s).startsWith("error");
  const canaux = [];
  if (value.email) canaux.push(ok(data.email_status) ? "email" : "email (échec)");
  if (value.sms) canaux.push(ok(data.sms_status) ? "SMS" : "SMS (échec)");
  return `Lien de paiement de ${Number(value.price).toLocaleString("fr-FR")} € envoyé par ${canaux.join(" et ")}`;
};

export default function PaiementInscriptionChoix({ formation, formule, phone, value, onChange, allowNow = true, testId = "paiement-choix" }) {
  // Le prix suit la formation / formule choisie tant qu'il n'a pas été modifié à la main.
  const auto = prixPropose(formation, formule);
  const cpf = !!formation?.cpf_eligible;
  const modes = [
    ...(allowNow ? [{ id: "maintenant", label: "Payer maintenant sur cet ordinateur (carte)" }] : []),
    { id: "lien", label: "Envoyer un lien de paiement" },
    { id: "aucun", label: "Pas de paiement pour l'instant" },
  ];
  const mode = modes.some((m) => m.id === value.mode) ? value.mode : "lien";

  useEffect(() => {
    const next = { ...value };
    if (!value.priceTouched && String(value.price) !== String(auto)) next.price = String(auto);
    if (mode !== value.mode) next.mode = mode;
    if (next.price !== value.price || next.mode !== value.mode) onChange(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [auto, value.priceTouched, mode, value.mode]);

  return (
    <div className="border border-gray-200 rounded-md p-3 space-y-2 bg-gray-50/50" data-testid={testId}>
      <p className="text-xs font-medium text-gray-500">Paiement</p>
      <div className="flex flex-wrap gap-1">
        {modes.map((m) => (
          <button key={m.id} type="button" onClick={() => onChange({ ...value, mode: m.id })}
            className={`px-2.5 py-1.5 text-xs rounded-md border ${mode === m.id ? "bg-[#0a0a0a] text-white border-[#0a0a0a]" : "bg-white text-gray-600 border-gray-200"}`}
            data-testid={`${testId}-${m.id}`}>{m.label}</button>
        ))}
      </div>
      {mode === "lien" && (
        <div className="space-y-2">
          <div className="flex items-center gap-2">
            <label className="text-sm font-medium shrink-0">Prix proposé (€)</label>
            <Input type="number" step="0.01" min="0" className="w-32 bg-white" value={value.price}
              onChange={(e) => onChange({ ...value, price: e.target.value, priceTouched: true })} data-testid={`${testId}-prix`} />
            {value.priceTouched && String(value.price) !== String(auto) && auto !== "" && (
              <button type="button" className="text-xs text-gray-500 underline"
                onClick={() => onChange({ ...value, price: String(auto), priceTouched: false })}>
                Prix catalogue ({Number(auto).toLocaleString("fr-FR")} €)
              </button>
            )}
          </div>
          <div className="flex items-center gap-4 text-sm">
            <label className="flex items-center gap-1.5">
              <input type="checkbox" checked={value.email} onChange={(e) => onChange({ ...value, email: e.target.checked })} data-testid={`${testId}-email`} />
              Par email
            </label>
            <label className={`flex items-center gap-1.5 ${phone ? "" : "text-gray-400"}`}>
              <input type="checkbox" checked={value.sms} onChange={(e) => onChange({ ...value, sms: e.target.checked })} data-testid={`${testId}-sms`} />
              Par SMS{phone ? "" : " (téléphone requis)"}
            </label>
          </div>
          <p className="text-xs text-gray-400">Le lien ne s'expire pas : il ouvre une page de paiement Stripe sécurisée. Le paiement s'affiche automatiquement sur l'inscription.</p>
        </div>
      )}
      {mode === "maintenant" && (
        <p className="text-xs text-gray-400">La page de paiement Stripe s'ouvre sur cet ordinateur : la personne y saisit elle-même sa carte, puis vous revenez ici avec le reçu à télécharger.</p>
      )}
      {cpf && mode !== "aucun" && <p className="text-xs text-gray-400">Formation éligible CPF : ce paiement sera un paiement personnel (hors CPF).</p>}
    </div>
  );
}
