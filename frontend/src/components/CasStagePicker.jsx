import { CAS_STAGE_OPTIONS } from "@/constants/casStage";

// Choix du cas du stage de récupération de points (Cas n°1 à n°4), imprimé
// sur l'attestation. Liste déroulante + explication du cas choisi.
export default function CasStagePicker({ value, onChange, id = "cas-stage", testId = "cas-stage", className = "", label = "Votre situation" }) {
  const choisi = CAS_STAGE_OPTIONS.find((o) => o.value === value);
  return (
    <div className={className} data-testid={`${testId}-section`}>
      <label htmlFor={id} className="text-sm font-medium block mb-2">{label} <span className="text-red-500">*</span></label>
      <select
        id={id}
        value={value || ""}
        onChange={(e) => onChange(e.target.value)}
        className="w-full border border-gray-300 rounded-md px-3 py-2.5 text-sm bg-white"
        data-testid={testId}
      >
        <option value="" disabled>Choisissez votre cas (n°1 à n°4)</option>
        {CAS_STAGE_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.shortName}</option>)}
      </select>
      {choisi && <p className="text-xs text-gray-500 mt-1">{choisi.description}</p>}
    </div>
  );
}
