import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";

// Paramètres → Email : couper un par un les emails automatiques envoyés à
// l'équipe (demande du 2026-11-30, ex. la partie « dossiers » pas encore
// utilisée). Couper un email ne coupe pas la notification dans le dashboard.
// Liste fournie par le backend (core/emails_equipe.py) ; réglage enregistré
// avec le bouton « Enregistrer » de la page (settings.emails_equipe_off).
export default function EmailsEquipeCard({ settings, update }) {
  const [groupes, setGroupes] = useState([]);
  useEffect(() => { api.get("/settings/emails-equipe").then((r) => setGroupes(r.data || [])).catch(() => {}); }, []);

  const coupes = new Set(settings.emails_equipe_off || []);
  const basculer = (cle, actif) => {
    const n = new Set(coupes);
    if (actif) n.delete(cle); else n.add(cle);
    update("emails_equipe_off", [...n]);
  };
  const toutGroupe = (types, actif) => {
    const n = new Set(coupes);
    types.forEach((t) => (actif ? n.delete(t.cle) : n.add(t.cle)));
    update("emails_equipe_off", [...n]);
  };

  return (
    <Card className="p-6 border border-gray-200 rounded-md shadow-none mt-4" data-testid="emails-equipe-card">
      <h3 className="font-display text-xl font-bold mb-1">Emails automatiques de l'équipe et des formateurs</h3>
      <p className="text-sm text-gray-500 mb-4">
        Désactivez les emails automatiques dont vous n'avez pas besoin pour le moment. Sauf mention contraire, la
        notification dans le dashboard (cloche, notification sur le téléphone) reste active.
        {coupes.size > 0 && <span className="text-amber-700"> {coupes.size} type(s) d'email désactivé(s).</span>}
      </p>
      <div className="space-y-5">
        {groupes.map((g) => {
          const actifs = g.types.filter((t) => !coupes.has(t.cle)).length;
          return (
            <div key={g.groupe}>
              <div className="flex items-center justify-between gap-2 mb-2">
                <p className="text-sm font-semibold">{g.groupe} <span className="font-normal text-gray-400">({actifs}/{g.types.length} actifs)</span></p>
                <div className="flex gap-1">
                  <Button type="button" size="sm" variant="ghost" className="h-7 text-xs" onClick={() => toutGroupe(g.types, true)}>Tout activer</Button>
                  <Button type="button" size="sm" variant="ghost" className="h-7 text-xs" onClick={() => toutGroupe(g.types, false)}>Tout désactiver</Button>
                </div>
              </div>
              <div className="divide-y divide-gray-100 border border-gray-100 rounded-md">
                {g.types.map((t) => {
                  const actif = !coupes.has(t.cle);
                  return (
                    <label key={t.cle} className="flex items-start gap-3 px-3 py-2 cursor-pointer">
                      <Switch checked={actif} onCheckedChange={(v) => basculer(t.cle, v)} className="mt-0.5" data-testid={`email-equipe-${t.cle}`} />
                      <span className="text-sm">
                        <span className={actif ? "font-medium" : "font-medium text-gray-400 line-through"}>{t.libelle}</span>
                        {t.precision && <span className="block text-xs text-gray-500">{t.precision}</span>}
                      </span>
                    </label>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
      <p className="text-xs text-gray-400 mt-4">Pensez à cliquer sur « Enregistrer » en bas de page.</p>
    </Card>
  );
}
