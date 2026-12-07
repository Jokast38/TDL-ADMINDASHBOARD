// Compte rendu d'une session (2026-12-07) : KPI + liste détaillée des
// inscrits avec filtres, export CSV et impression. Règle de comptage
// (backend services/session_bilan.py) : seul un inscrit « Payé » ou « CPF
// validé » prend une place ; pour VTC / Taxi, il est « prêt » si sa CMA est
// aussi à OUI. Les autres restent visibles, « en attente ».
import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "@/lib/api";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { DownloadSimple, Printer, MagnifyingGlass, Warning } from "@phosphor-icons/react";
import { paymentLabel, paymentBadgeClass } from "@/lib/paymentStatus";
import { telechargerCsv } from "@/lib/exportCsv";

export const CMA_LABEL = {
  ok: "CMA OK", non: "Pas de CMA", a_payer: "CMA à payer", verification: "CMA en vérif.",
  refusee: "CMA refusée", a_completer: "CMA à compléter", a_renseigner: "CMA à renseigner", autre: "CMA : autre",
};
const CMA_CLASS = {
  ok: "bg-green-50 text-green-700 border-green-200",
  non: "bg-red-50 text-red-700 border-red-200",
  refusee: "bg-red-50 text-red-700 border-red-200",
  a_payer: "bg-amber-50 text-amber-700 border-amber-200",
  verification: "bg-amber-50 text-amber-700 border-amber-200",
  a_completer: "bg-amber-50 text-amber-700 border-amber-200",
};
export function CmaBadge({ etat, valeur, numero }) {
  if (!etat) return <span className="text-gray-300 text-xs">—</span>;
  return (
    <Badge variant="outline" className={`text-[10px] whitespace-nowrap ${CMA_CLASS[etat] || "bg-gray-50 text-gray-500 border-gray-200"}`}
      title={[valeur && `Saisi : ${valeur}`, numero && `N° dossier CMA : ${numero}`].filter(Boolean).join(" · ") || "Compte CMA"}>
      {CMA_LABEL[etat] || etat}
    </Badge>
  );
}

const DOSSIER_LABEL = {
  nouveau: "Nouveau", en_verification: "En vérification", complet: "Complet",
  soumis_ants: "Soumis ANTS", termine: "Terminé", rejete: "Rejeté",
};

const euros = (n) => `${Math.round(n || 0).toLocaleString("fr-FR")} €`;
const dateFr = (iso) => (iso ? new Date(iso).toLocaleDateString("fr-FR") : "");

export function Kpi({ label, value, sub, tone = "default", active, onClick }) {
  const tones = {
    default: "border-gray-200", green: "border-green-300 bg-green-50/50", amber: "border-amber-300 bg-amber-50/50",
    red: "border-red-300 bg-red-50/50", blue: "border-blue-300 bg-blue-50/40",
  };
  const Tag = onClick ? "button" : "div";
  return (
    <Tag onClick={onClick} className={`text-left border rounded-md px-3 py-2.5 ${tones[tone]} ${active ? "ring-2 ring-[#0a0a0a]" : ""} ${onClick ? "hover:brightness-95" : ""}`}>
      <p className="text-[11px] uppercase tracking-wide text-gray-500">{label}</p>
      <p className="text-2xl font-bold leading-tight">{value}</p>
      {sub && <p className="text-[11px] text-gray-500">{sub}</p>}
    </Tag>
  );
}

const FILTRES = [
  ["tous", "Tous"],
  ["regles", "Réglés (place prise)"],
  ["attente", "En attente de paiement"],
  ["cma", "CMA à régulariser"],
  ["prets", "Prêts (réglé + CMA OK)"],
];

function filtrer(i, f) {
  if (f === "regles") return i.place_prise;
  if (f === "attente") return !i.place_prise;
  if (f === "cma") return i.besoin_cma && i.cma_etat !== "ok";
  if (f === "prets") return i.pret;
  return true;
}

export default function SessionBilan({ stage, refreshKey }) {
  const navigate = useNavigate();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [filtre, setFiltre] = useState("tous");
  const [q, setQ] = useState("");

  useEffect(() => {
    if (!stage?.id) return;
    setLoading(true);
    api.get(`/stages/${stage.id}/bilan`)
      .then((r) => setData(r.data))
      .catch(() => { toast.error("Erreur de chargement du compte rendu"); setData(null); })
      .finally(() => setLoading(false));
  }, [stage?.id, refreshKey]);

  const lignes = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return (data?.inscrits || []).filter((i) => filtrer(i, filtre)
      && (!needle || [i.student_name, i.student_email, i.student_phone].some((v) => (v || "").toLowerCase().includes(needle))));
  }, [data, filtre, q]);

  if (loading && !data) return <p className="text-sm text-gray-400 py-8 text-center">Chargement du compte rendu…</p>;
  if (!data) return null;
  const k = data.kpi;
  const avecCma = k.besoin_cma > 0;

  const exporter = () => {
    telechargerCsv(`session-${stage.formation_titre || ""}-${stage.date_debut}`.replace(/\s+/g, "-"), lignes.map((i) => ({
      Nom: i.student_name, Email: i.student_email, Téléphone: i.student_phone,
      "Place prise": i.place_prise, Paiement: i.reservation_non_payee ? "Réservation non payée" : paymentLabel(i.payment_status),
      ...(avecCma ? { CMA: CMA_LABEL[i.cma_etat] || "", "CMA (saisi)": i.cma || "", "N° dossier CMA": i.cma_dossier_number || "", Prêt: i.pret } : {}),
      Dossier: DOSSIER_LABEL[i.dossier_status] || i.dossier_status || "", "Traité par": i.processed_by_name || "",
      Prix: i.price, "Montant payé": i.amount_paid, "Inscrit le": i.created_at, Source: i.source,
    })));
  };

  return (
    <div className="space-y-4 session-bilan" data-testid="session-bilan">
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-2">
        <Kpi label="Réglés" value={`${k.confirmes} / ${k.capacite}`} sub={`${k.remplissage}% rempli`} tone="green"
          active={filtre === "regles"} onClick={() => setFiltre(filtre === "regles" ? "tous" : "regles")} />
        <Kpi label="En attente" value={k.en_attente + (k.reservations_non_payees || 0)}
          sub={[k.cpf_attente ? `${k.cpf_attente} CPF en attente` : null, k.reservations_non_payees ? `${k.reservations_non_payees} résa site` : null].filter(Boolean).join(" · ") || "paiement non reçu"}
          tone="amber" active={filtre === "attente"} onClick={() => setFiltre(filtre === "attente" ? "tous" : "attente")} />
        {avecCma && (
          <Kpi label="CMA OK" value={`${k.cma_ok} / ${k.besoin_cma}`} sub={`${k.cma_a_regulariser} à régulariser`}
            tone={k.cma_a_regulariser ? "red" : "green"} active={filtre === "cma"} onClick={() => setFiltre(filtre === "cma" ? "tous" : "cma")} />
        )}
        {avecCma && (
          <Kpi label="Prêts" value={k.prets} sub="réglé + CMA OK" tone="blue"
            active={filtre === "prets"} onClick={() => setFiltre(filtre === "prets" ? "tous" : "prets")} />
        )}
        <Kpi label="Places restantes" value={k.places_restantes}
          sub={k.reserve_ailleurs ? `${k.reserve_ailleurs} réservée(s) ailleurs` : "sur les réglés"} tone={k.surreservation ? "red" : "default"} />
        <Kpi label="Encaissé" value={euros(k.encaisse)} sub={`${euros(k.a_encaisser)} en attente`} />
      </div>

      {k.surreservation > 0 && (
        <p className="flex items-center gap-1.5 text-xs text-red-700 bg-red-50 border border-red-200 rounded-md px-3 py-2">
          <Warning size={14} /> {k.surreservation} inscrit(s) réglé(s) de plus que la capacité : augmentez la capacité ou déplacez quelqu'un.
        </p>
      )}

      <div className="flex flex-wrap items-center gap-2 print:hidden">
        <div className="flex flex-wrap border border-gray-200 rounded-md overflow-hidden">
          {FILTRES.filter(([f]) => avecCma || !["cma", "prets"].includes(f)).map(([f, label]) => (
            <button key={f} onClick={() => setFiltre(f)}
              className={`px-2.5 py-1.5 text-xs font-medium ${filtre === f ? "bg-[#0a0a0a] text-white" : "bg-white text-gray-600 hover:bg-gray-50"}`}>
              {label} ({(data.inscrits || []).filter((i) => filtrer(i, f)).length})
            </button>
          ))}
        </div>
        <div className="relative">
          <MagnifyingGlass size={13} className="absolute left-2.5 top-2.5 text-gray-400" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Nom, email, téléphone…" className="pl-8 h-8 text-xs w-full sm:w-56" />
        </div>
        <div className="flex gap-2 ml-auto">
          <Button size="sm" variant="outline" onClick={exporter} disabled={!lignes.length} data-testid="session-bilan-export">
            <DownloadSimple size={13} className="mr-1" /> CSV
          </Button>
          <Button size="sm" variant="outline" onClick={() => window.print()}>
            <Printer size={13} className="mr-1" /> Imprimer
          </Button>
        </div>
      </div>

      <div className="border border-gray-200 rounded-md overflow-x-auto">
        <table className="w-full text-xs">
          <thead className="bg-gray-50 text-gray-500">
            <tr>
              <th className="text-left font-medium px-3 py-2">Inscrit</th>
              <th className="text-left font-medium px-3 py-2">Téléphone</th>
              <th className="text-left font-medium px-3 py-2">Paiement</th>
              {avecCma && <th className="text-left font-medium px-3 py-2">CMA</th>}
              <th className="text-left font-medium px-3 py-2">Dossier</th>
              <th className="text-left font-medium px-3 py-2">Traité par</th>
              <th className="text-right font-medium px-3 py-2">Montant</th>
              <th className="text-left font-medium px-3 py-2">Inscrit le</th>
            </tr>
          </thead>
          <tbody>
            {lignes.map((i) => (
              <tr key={i.id}
                className={`border-t border-gray-100 ${i.place_prise ? "" : "bg-amber-50/40"} ${i.dossier_id ? "cursor-pointer hover:bg-gray-50" : ""}`}
                onClick={() => i.dossier_id && navigate("/admin/dossiers", { state: { openDossierId: i.dossier_id } })}
                title={i.dossier_id ? "Ouvrir son dossier" : undefined}>
                <td className="px-3 py-2">
                  <p className="font-medium">{i.student_name}</p>
                  <p className="text-gray-400">{i.student_email}</p>
                </td>
                <td className="px-3 py-2 whitespace-nowrap">{i.student_phone || "—"}</td>
                <td className="px-3 py-2">
                  <Badge variant="outline" className={`text-[10px] whitespace-nowrap ${paymentBadgeClass(i.payment_status)}`}>
                    {i.reservation_non_payee ? "Réservation non payée" : paymentLabel(i.payment_status)}
                  </Badge>
                </td>
                {avecCma && <td className="px-3 py-2"><CmaBadge etat={i.cma_etat} valeur={i.cma} numero={i.cma_dossier_number} /></td>}
                <td className="px-3 py-2 whitespace-nowrap">{DOSSIER_LABEL[i.dossier_status] || i.dossier_status || "—"}</td>
                <td className="px-3 py-2 whitespace-nowrap">{i.processed_by_name || "—"}</td>
                <td className="px-3 py-2 text-right whitespace-nowrap">
                  {i.place_prise ? euros(i.amount_paid || i.price) : <span className="text-gray-400">{euros(i.price)}</span>}
                </td>
                <td className="px-3 py-2 whitespace-nowrap">{dateFr(i.created_at)}</td>
              </tr>
            ))}
            {!lignes.length && (
              <tr><td colSpan={8} className="text-center text-gray-400 py-6">Aucun inscrit pour ce filtre.</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
