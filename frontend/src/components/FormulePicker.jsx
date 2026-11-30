// Choix de la formule d'une formation à plusieurs prix (2026-11-30 : VTC en
// ligne Standard 889 € / Premium tutoré 1 590 €). Les formules viennent de
// la fiche formation (formation.formules) ; le prix de l'inscription suit.

export const formulesDe = (formation) => formation?.formules || [];

export const formuleChoisie = (formation, cle) => {
  const fs = formulesDe(formation);
  return fs.find((f) => f.cle === cle) || fs[0] || null;
};

// Prix affiché sur une carte formation : « 889 € » ou « 889 € à 1 590 € ».
export const prixFormation = (formation) => {
  const fs = formulesDe(formation);
  const eur = (n) => `${Number(n).toLocaleString("fr-FR")} €`;
  if (!fs.length) return eur(formation?.price || 0);
  const prix = fs.map((f) => f.prix);
  const min = Math.min(...prix), max = Math.max(...prix);
  return min === max ? eur(min) : `${eur(min)} à ${eur(max)}`;
};

export default function FormulePicker({ formation, value, onChange, testId = "formule-picker" }) {
  const fs = formulesDe(formation);
  if (!fs.length) return null;
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3" data-testid={testId}>
      {fs.map((f) => {
        const actif = (value || fs[0].cle) === f.cle;
        return (
          <button key={f.cle} type="button" onClick={() => onChange(f.cle)} data-testid={`${testId}-${f.cle}`}
            className={`text-left rounded-md border p-3 transition-colors ${actif ? "border-[#0a0a0a] bg-[#0a0a0a]/5 ring-1 ring-[#0a0a0a]" : "border-gray-200 hover:border-gray-400"}`}>
            <span className="flex items-center justify-between gap-2">
              <span className="font-semibold text-sm">{f.libelle}</span>
              <span className="font-display font-bold">{Number(f.prix).toLocaleString("fr-FR")} €</span>
            </span>
            {f.description && <span className="block text-xs text-gray-500 mt-1">{f.description}</span>}
          </button>
        );
      })}
    </div>
  );
}
