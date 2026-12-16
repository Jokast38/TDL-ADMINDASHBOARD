import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

// Filtre « Traité par » (demande du 2026-12-16) : dernière personne qui a
// traité le prospect (même règle que la colonne), ou « Jamais traité ».
// Options : GET /leads/traitants. Valeur "all" = pas de filtre.
export default function TraiteParSelect({ value, onChange, className = "h-8 w-auto text-xs", testId = "traite-par-filter" }) {
  const [traitants, setTraitants] = useState([]);
  useEffect(() => { api.get("/leads/traitants").then(({ data }) => setTraitants(data || [])).catch(() => {}); }, []);
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger className={className} data-testid={testId}><SelectValue /></SelectTrigger>
      <SelectContent>
        <SelectItem value="all">Traité par : tout le monde</SelectItem>
        <SelectItem value="aucun">Jamais traité</SelectItem>
        {traitants.map((t) => (
          <SelectItem key={t.user_id} value={t.user_id}>{t.user_name || "Sans nom"} ({t.count})</SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
