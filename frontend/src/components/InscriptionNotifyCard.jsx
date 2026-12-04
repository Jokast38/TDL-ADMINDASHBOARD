import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";

// Paramètres → Email : choisir qui reçoit un email + une notification push
// à CHAQUE nouvelle inscription (y compris celles saisies par l'équipe),
// en plus du routage habituel par catégorie/centre — demande du 2026-12-04
// (voir backend/services/staff_notify.py::notify_custom_inscription_recipients).
export default function InscriptionNotifyCard({ settings, update }) {
  const [staff, setStaff] = useState([]);
  useEffect(() => { api.get("/employees").then((r) => setStaff(r.data || [])).catch(() => {}); }, []);

  const selected = new Set(settings.inscription_notify_user_ids || []);
  const toggle = (id, checked) => {
    const n = new Set(selected);
    if (checked) n.add(id); else n.delete(id);
    update("inscription_notify_user_ids", [...n]);
  };

  return (
    <Card className="p-6 border border-gray-200 rounded-md shadow-none mt-4" data-testid="inscription-notify-card">
      <h3 className="font-display text-xl font-bold mb-1">Notifications — nouvelle inscription</h3>
      <p className="text-sm text-gray-500 mb-4">
        Les personnes cochées reçoivent un email et une notification push (si activée sur leur compte) à
        chaque nouvelle inscription, quel que soit sa catégorie ou qui l'a saisie.
        {selected.size > 0 && <span className="text-gray-700"> {selected.size} destinataire(s) sélectionné(s).</span>}
      </p>
      <div className="divide-y divide-gray-100 border border-gray-100 rounded-md max-h-80 overflow-y-auto">
        {staff.map((m) => (
          <label key={m.id} className="flex items-center gap-3 px-3 py-2 cursor-pointer">
            <Checkbox checked={selected.has(m.id)} onCheckedChange={(v) => toggle(m.id, !!v)} data-testid={`inscription-notify-${m.id}`} />
            <span className="text-sm">
              <span className="font-medium">{m.name}</span>
              <span className="text-gray-400"> — {m.titre || m.role} · {m.email}</span>
            </span>
          </label>
        ))}
        {staff.length === 0 && <p className="text-sm text-gray-400 px-3 py-2">Aucun membre de l'équipe trouvé.</p>}
      </div>
      <p className="text-xs text-gray-400 mt-4">Pensez à cliquer sur « Enregistrer » en bas de page.</p>
    </Card>
  );
}
