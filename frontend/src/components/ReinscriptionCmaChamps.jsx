// Réinscription à l'examen CMA après échec (2026-12-23) : le candidat VTC ou
// Taxi repasse l'épreuve ratée et ne paie que les frais de réinscription,
// dont le montant est saisi à chaque fois. Voir backend/services/reinscription_cma.py.
import { Input } from "@/components/ui/input";

export const REINSC_VIDE = { reinscription_examen: "", reinscription_epreuve: "", reinscription_montant: "" };

export const estReinscriptionCma = (formation) => !!formation?.reinscription_cma;

export const erreurReinscription = (form) => {
  if (!form.reinscription_examen) return "Indiquez l'examen repassé (VTC ou Taxi)";
  if (!form.reinscription_epreuve) return "Indiquez l'épreuve repassée (théorique ou pratique)";
  if (!(Number(form.reinscription_montant) > 0)) return "Indiquez le montant des frais de réinscription";
  return null;
};

export const champsReinscription = (form) => ({
  reinscription_examen: form.reinscription_examen,
  reinscription_epreuve: form.reinscription_epreuve,
  price: Number(form.reinscription_montant),
});

// Formation telle que vue par le choix de paiement : le prix proposé suit le montant saisi.
export const formationAvecMontant = (formation, form) =>
  estReinscriptionCma(formation) ? { ...formation, price: form.reinscription_montant || "" } : formation;

const EXAMENS = [["VTC", "VTC"], ["TAXI", "Taxi"]];
const EPREUVES = [["theorique", "Théorique"], ["pratique", "Pratique"]];

function Choix({ options, value, onChange, testId }) {
  return (
    <div className="flex gap-2 mt-1">
      {options.map(([v, label]) => (
        <button key={v} type="button" onClick={() => onChange(v)} data-testid={`${testId}-${v}`}
          className={`px-3 py-1.5 rounded-md border text-sm ${value === v ? "bg-[#0a0a0a] text-white border-[#0a0a0a]" : "bg-white border-gray-300 hover:border-gray-500"}`}>
          {label}
        </button>
      ))}
    </div>
  );
}

export default function ReinscriptionCmaChamps({ form, onChange, testId = "reinsc" }) {
  const set = (k, v) => onChange({ ...form, [k]: v });
  return (
    <div className="border border-orange-200 rounded-md p-3 space-y-3 bg-orange-50/40" data-testid={testId}>
      <p className="text-xs text-gray-600">
        Candidat qui a échoué à l'examen et revient le repasser : il ne refait pas la formation et ne paie que les frais de réinscription.
      </p>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className="text-sm font-medium">Examen <span className="text-red-500">*</span></label>
          <Choix options={EXAMENS} value={form.reinscription_examen} onChange={(v) => set("reinscription_examen", v)} testId={`${testId}-examen`} />
        </div>
        <div>
          <label className="text-sm font-medium">Épreuve repassée <span className="text-red-500">*</span></label>
          <Choix options={EPREUVES} value={form.reinscription_epreuve} onChange={(v) => set("reinscription_epreuve", v)} testId={`${testId}-epreuve`} />
        </div>
      </div>
      <div>
        <label className="text-sm font-medium">Frais de réinscription (€) <span className="text-red-500">*</span></label>
        <Input type="number" min="0" step="0.01" className="w-36 mt-1 bg-white" value={form.reinscription_montant}
          onChange={(e) => set("reinscription_montant", e.target.value)} data-testid={`${testId}-montant`} />
      </div>
    </div>
  );
}
