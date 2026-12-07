// Vue « Bilan » de la page Sessions (2026-12-07) : combien d'inscrits sur une
// période, par session et par formation, avec la règle de l'équipe — seuls
// les « Payé » / « CPF validé » prennent une place, les autres sont « en
// attente » ; pour VTC / Taxi on suit la CMA. Export CSV et impression pour
// les comptes rendus.
import { useEffect, useMemo, useState } from "react";
import { api } from "@/lib/api";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { DownloadSimple, Printer, Warning } from "@phosphor-icons/react";
import { telechargerCsv } from "@/lib/exportCsv";
import { Kpi } from "./SessionBilan";

const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const finDeMois = (a, m) => new Date(a, m + 1, 0);

function periode(cle) {
  const t = new Date();
  const a = t.getFullYear();
  const m = t.getMonth();
  switch (cle) {
    case "semaine": {
      const lundi = new Date(t); lundi.setDate(t.getDate() - ((t.getDay() + 6) % 7));
      const dimanche = new Date(lundi); dimanche.setDate(lundi.getDate() + 6);
      return [iso(lundi), iso(dimanche)];
    }
    case "semaine_prochaine": {
      const lundi = new Date(t); lundi.setDate(t.getDate() - ((t.getDay() + 6) % 7) + 7);
      const dimanche = new Date(lundi); dimanche.setDate(lundi.getDate() + 6);
      return [iso(lundi), iso(dimanche)];
    }
    case "mois_prochain": return [iso(new Date(a, m + 1, 1)), iso(finDeMois(a, m + 1))];
    case "mois_dernier": return [iso(new Date(a, m - 1, 1)), iso(finDeMois(a, m - 1))];
    case "trois_mois": return [iso(t), iso(finDeMois(a, m + 2))];
    case "annee": return [`${a}-01-01`, `${a}-12-31`];
    default: return [iso(new Date(a, m, 1)), iso(finDeMois(a, m))];
  }
}

const PERIODES = [
  ["semaine", "Cette semaine"], ["semaine_prochaine", "Semaine prochaine"], ["mois", "Ce mois"],
  ["mois_prochain", "Mois prochain"], ["trois_mois", "3 prochains mois"], ["mois_dernier", "Mois dernier"],
  ["annee", "Cette année"], ["perso", "Dates au choix"],
];

const euros = (n) => `${Math.round(n || 0).toLocaleString("fr-FR")} €`;
const jour = (d) => (d ? d.split("-").reverse().join("/") : "");

export default function SessionsBilan({ formations, onOpen, initialFormation }) {
  const [cle, setCle] = useState("mois");
  const [dates, setDates] = useState(periode("mois"));
  const [formation, setFormation] = useState(initialFormation && initialFormation !== "all" ? initialFormation : "all");
  const [ville, setVille] = useState("all");
  const [creneau, setCreneau] = useState("all");
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => { if (cle !== "perso") setDates(periode(cle)); }, [cle]);

  useEffect(() => {
    const params = { date_from: dates[0] || undefined, date_to: dates[1] || undefined };
    if (formation !== "all") params.formation_id = formation;
    if (ville !== "all") params.ville = ville;
    if (creneau !== "all") params.creneau = creneau;
    setLoading(true);
    api.get("/stages/bilan", { params })
      .then((r) => setData(r.data))
      .catch(() => toast.error("Erreur de chargement du bilan"))
      .finally(() => setLoading(false));
  }, [dates, formation, ville, creneau]);

  // Regroupement par formation : la ligne de synthèse des comptes rendus.
  const parFormation = useMemo(() => {
    const g = {};
    (data?.sessions || []).forEach((s) => {
      const k = s.formation_titre || "—";
      g[k] = g[k] || { formation: k, sessions: 0, confirmes: 0, en_attente: 0, besoin_cma: 0, cma_ok: 0, prets: 0, capacite: 0, places_restantes: 0, encaisse: 0 };
      ["confirmes", "en_attente", "besoin_cma", "cma_ok", "prets", "capacite", "places_restantes", "encaisse"].forEach((c) => { g[k][c] += s[c] || 0; });
      g[k].sessions += 1;
    });
    return Object.values(g).sort((a, b) => b.confirmes - a.confirmes);
  }, [data]);

  const t = data?.totaux;
  const avecCma = (t?.besoin_cma || 0) > 0;

  const exporter = () => {
    telechargerCsv(`bilan-sessions-${dates[0]}-${dates[1]}`, (data?.sessions || []).map((s) => ({
      Formation: s.formation_titre, Début: s.date_debut, Fin: s.date_fin, Lieu: s.lieu_ville, Créneau: s.creneau,
      Capacité: s.capacite, "Réglés (place prise)": s.confirmes, "En attente": s.en_attente, "dont CPF en attente": s.cpf_attente,
      "Réservées ailleurs": s.reserve_ailleurs, "Places restantes": s.places_restantes, "Remplissage %": s.remplissage,
      "Besoin CMA": s.besoin_cma, "CMA OK": s.cma_ok, "CMA à régulariser": s.cma_a_regulariser, "Prêts (réglé + CMA OK)": s.prets,
      Encaissé: Math.round(s.encaisse), "À encaisser": Math.round(s.a_encaisser), Statut: s.statut,
    })));
  };

  return (
    <div className="space-y-4" data-testid="sessions-bilan">
      <div className="flex flex-wrap items-center gap-2 print:hidden">
        <Select value={cle} onValueChange={setCle}>
          <SelectTrigger className="h-8 text-xs w-44"><SelectValue /></SelectTrigger>
          <SelectContent>{PERIODES.map(([k, l]) => <SelectItem key={k} value={k}>{l}</SelectItem>)}</SelectContent>
        </Select>
        <Input type="date" value={dates[0]} onChange={(e) => { setCle("perso"); setDates([e.target.value, dates[1]]); }} className="h-8 text-xs w-36" />
        <span className="text-xs text-gray-400">→</span>
        <Input type="date" value={dates[1]} onChange={(e) => { setCle("perso"); setDates([dates[0], e.target.value]); }} className="h-8 text-xs w-36" />
        <Select value={formation} onValueChange={setFormation}>
          <SelectTrigger className="h-8 text-xs w-56"><SelectValue placeholder="Formation" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Toutes les formations</SelectItem>
            {formations.map((f) => <SelectItem key={f.id} value={f.id}>{f.title}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={ville} onValueChange={setVille}>
          <SelectTrigger className="h-8 text-xs w-36"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Tous les lieux</SelectItem>
            <SelectItem value="Epinay">Épinay-sur-Seine</SelectItem>
            <SelectItem value="Creil">Creil</SelectItem>
          </SelectContent>
        </Select>
        <Select value={creneau} onValueChange={setCreneau}>
          <SelectTrigger className="h-8 text-xs w-32"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Jour & soir</SelectItem>
            <SelectItem value="JOUR">Jour</SelectItem>
            <SelectItem value="SOIR">Soir</SelectItem>
          </SelectContent>
        </Select>
        <div className="flex gap-2 ml-auto">
          <Button size="sm" variant="outline" onClick={exporter} disabled={!data?.sessions?.length}><DownloadSimple size={13} className="mr-1" /> CSV</Button>
          <Button size="sm" variant="outline" onClick={() => window.print()}><Printer size={13} className="mr-1" /> Imprimer</Button>
        </div>
      </div>

      <p className="text-xs text-gray-500">
        Sessions du {jour(dates[0])} au {jour(dates[1])}. Une place n'est prise que par un inscrit « Payé » ou « CPF validé » ;
        les autres sont comptés « en attente ».{avecCma ? " « Prêts » = réglé, et CMA à OUI pour VTC / Taxi." : ""}
      </p>

      {loading && !data && <p className="text-sm text-gray-400 py-8 text-center">Chargement…</p>}

      {t && (
        <div className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-8 gap-2">
          <Kpi label="Sessions" value={t.sessions} />
          <Kpi label="Réglés" value={t.confirmes} sub={`${t.remplissage}% des places`} tone="green" />
          <Kpi label="En attente" value={t.en_attente} sub={t.cpf_attente ? `${t.cpf_attente} CPF en attente` : "paiement non reçu"} tone="amber" />
          {avecCma && <Kpi label="CMA OK" value={`${t.cma_ok} / ${t.besoin_cma}`} sub={`${t.cma_a_regulariser} à régulariser`} tone={t.cma_a_regulariser ? "red" : "green"} />}
          {avecCma && <Kpi label="Prêts" value={t.prets} sub="réglé (+ CMA OK si VTC/Taxi)" tone="blue" />}
          <Kpi label="Places restantes" value={t.places_restantes} sub={`sur ${t.capacite}`} tone={t.surreservation ? "red" : "default"} />
          <Kpi label="Encaissé" value={euros(t.encaisse)} />
          <Kpi label="À encaisser" value={euros(t.a_encaisser)} sub="inscrits en attente" />
        </div>
      )}

      {parFormation.length > 1 && (
        <div className="border border-gray-200 rounded-md overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-gray-50 text-gray-500">
              <tr>
                <th className="text-left font-medium px-3 py-2">Par formation</th>
                <th className="text-right font-medium px-3 py-2">Sessions</th>
                <th className="text-right font-medium px-3 py-2">Réglés</th>
                <th className="text-right font-medium px-3 py-2">En attente</th>
                {avecCma && <th className="text-right font-medium px-3 py-2">CMA OK</th>}
                {avecCma && <th className="text-right font-medium px-3 py-2">Prêts</th>}
                <th className="text-right font-medium px-3 py-2">Places restantes</th>
                <th className="text-right font-medium px-3 py-2">Encaissé</th>
              </tr>
            </thead>
            <tbody>
              {parFormation.map((f) => (
                <tr key={f.formation} className="border-t border-gray-100">
                  <td className="px-3 py-2 font-medium">{f.formation}</td>
                  <td className="px-3 py-2 text-right">{f.sessions}</td>
                  <td className="px-3 py-2 text-right font-semibold text-green-700">{f.confirmes} / {f.capacite}</td>
                  <td className="px-3 py-2 text-right text-amber-700">{f.en_attente}</td>
                  {avecCma && <td className="px-3 py-2 text-right">{f.besoin_cma ? `${f.cma_ok} / ${f.besoin_cma}` : "—"}</td>}
                  {avecCma && <td className="px-3 py-2 text-right">{f.besoin_cma ? f.prets : "—"}</td>}
                  <td className="px-3 py-2 text-right">{f.places_restantes}</td>
                  <td className="px-3 py-2 text-right">{euros(f.encaisse)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {data && (
        <div className="border border-gray-200 rounded-md overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-gray-50 text-gray-500">
              <tr>
                <th className="text-left font-medium px-3 py-2">Session</th>
                <th className="text-left font-medium px-3 py-2">Lieu</th>
                <th className="text-right font-medium px-3 py-2">Réglés</th>
                <th className="text-right font-medium px-3 py-2">En attente</th>
                {avecCma && <th className="text-right font-medium px-3 py-2">CMA OK</th>}
                {avecCma && <th className="text-right font-medium px-3 py-2">Prêts</th>}
                <th className="text-right font-medium px-3 py-2">Restantes</th>
                <th className="text-right font-medium px-3 py-2">Encaissé</th>
              </tr>
            </thead>
            <tbody>
              {data.sessions.map((s) => (
                <tr key={s.id} className="border-t border-gray-100 cursor-pointer hover:bg-gray-50" onClick={() => onOpen(s.id)} title="Ouvrir la session">
                  <td className="px-3 py-2">
                    <p className="font-medium">{s.formation_titre}</p>
                    <p className="text-gray-400 whitespace-nowrap">{jour(s.date_debut)} → {jour(s.date_fin)} · {s.creneau === "SOIR" ? "Soir" : "Jour"}</p>
                  </td>
                  <td className="px-3 py-2 whitespace-nowrap">{s.lieu_ville}</td>
                  <td className="px-3 py-2 text-right whitespace-nowrap">
                    <span className="font-semibold text-green-700">{s.confirmes}</span> / {s.capacite}
                    {s.surreservation > 0 && <span title="Plus de réglés que de places"><Warning size={12} className="inline ml-1 text-red-600" /></span>}
                  </td>
                  <td className="px-3 py-2 text-right text-amber-700">{s.en_attente || ""}</td>
                  {avecCma && <td className="px-3 py-2 text-right">{s.besoin_cma ? `${s.cma_ok} / ${s.besoin_cma}` : "—"}</td>}
                  {avecCma && <td className="px-3 py-2 text-right">{s.besoin_cma ? s.prets : "—"}</td>}
                  <td className="px-3 py-2 text-right">{s.places_restantes}</td>
                  <td className="px-3 py-2 text-right whitespace-nowrap">{euros(s.encaisse)}</td>
                </tr>
              ))}
              {!data.sessions.length && (
                <tr><td colSpan={8} className="text-center text-gray-400 py-6">Aucune session sur cette période.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
