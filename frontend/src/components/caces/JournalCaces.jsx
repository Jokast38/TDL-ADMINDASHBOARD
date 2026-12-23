import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ShieldCheck, Archive, MagnifyingGlass } from "@phosphor-icons/react";
import { formatDateTimeFR } from "@/lib/dateFormat";
import { CACES_ACTION_LABELS, CACES_ACTIONS_SENSIBLES } from "@/lib/cacesJournal";
import { toast } from "sonner";

// Journal CACES de la page Activité (anti-fraude, demande du 2026-12-23) :
// TOUTES les manipulations CACES de toute l'équipe (formateurs, testeurs,
// Admin CACES, administration) — corrections, rattrapages, suppressions,
// saisies à la main, cartes. Une suppression ou un remplacement garde l'état
// d'avant : bouton « Archive » (GET /caces/suppressions/{id}).

const PERIODES = [
  { jours: 7, label: "7 jours" },
  { jours: 31, label: "31 jours" },
  { jours: 90, label: "90 jours" },
  { jours: 0, label: "Tout" },
];

const isoJour = (d) => d.toISOString().slice(0, 10);

function ArchiveDialog({ archiveId, onClose }) {
  const [doc, setDoc] = useState(null);
  useEffect(() => {
    if (!archiveId) return;
    setDoc(null);
    api.get(`/caces/suppressions/${archiveId}`)
      .then((r) => setDoc(r.data))
      .catch((e) => { toast.error(e.response?.data?.detail || "Archive illisible"); onClose(); });
  }, [archiveId]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <Dialog open={!!archiveId} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-3xl">
        <DialogHeader><DialogTitle>État avant la modification</DialogTitle></DialogHeader>
        {!doc ? <p className="text-sm text-gray-400">Chargement…</p> : (
          <div className="space-y-2">
            <p className="text-sm text-gray-600">
              {doc.type} · par <b>{doc.par_name || "—"}</b> le {formatDateTimeFR(doc.le)}
              {doc.student_name ? <> · candidat <b>{doc.student_name}</b></> : null}
            </p>
            <pre className="text-xs bg-gray-50 border border-gray-200 rounded p-3 max-h-[60vh] overflow-auto whitespace-pre-wrap" data-testid="journal-caces-archive">
              {JSON.stringify(doc.objet, null, 2)}
            </pre>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

export default function JournalCaces() {
  const [items, setItems] = useState([]);
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(1);
  const [total, setTotal] = useState(0);
  const [jours, setJours] = useState(31);
  const [q, setQ] = useState("");
  const [recherche, setRecherche] = useState("");
  const [archive, setArchive] = useState(null);

  useEffect(() => {
    const params = { famille: "caces", page, page_size: 25 };
    if (recherche) params.q = recherche;
    if (jours) {
      const d = new Date();
      d.setDate(d.getDate() - (jours - 1));
      params.date_from = isoJour(d);
    }
    api.get("/employees/activity-log", { params })
      .then((r) => { setItems(r.data.items || []); setPages(r.data.pages || 1); setTotal(r.data.total || 0); })
      .catch(() => setItems([]));
  }, [page, jours, recherche]);

  return (
    <Card className="p-0 border border-gray-200 rounded-md shadow-none overflow-hidden" data-testid="journal-caces">
      <div className="px-5 pt-5 pb-3 flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="font-display text-lg font-bold flex items-center gap-2"><ShieldCheck size={16} className="text-[#0B7238]" /> Journal CACES</p>
          <p className="text-xs text-gray-500">Toutes les manipulations CACES de l'équipe ({total}). Suppressions et modifications : l'état d'avant est conservé.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <form className="flex items-center gap-1" onSubmit={(e) => { e.preventDefault(); setPage(1); setRecherche(q.trim()); }}>
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Candidat…" className="h-8 w-40 text-sm" data-testid="journal-caces-recherche" />
            <Button type="submit" size="sm" variant="outline" className="h-8"><MagnifyingGlass size={14} /></Button>
          </form>
          {PERIODES.map((p) => (
            <Button key={p.jours} size="sm" variant={jours === p.jours ? "default" : "outline"} className="h-8"
              onClick={() => { setPage(1); setJours(p.jours); }}>{p.label}</Button>
          ))}
        </div>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-left border-y border-gray-100 text-gray-400">
            <tr>
              <th className="py-2 px-5 overline font-normal">Date</th>
              <th className="py-2 px-4 overline font-normal">Fait par</th>
              <th className="py-2 px-4 overline font-normal">Action</th>
              <th className="py-2 px-4 overline font-normal">Candidat</th>
              <th className="py-2 px-4 overline font-normal">Détail</th>
              <th className="py-2 px-4 pr-5" />
            </tr>
          </thead>
          <tbody>
            {items.map((e) => {
              const m = e.meta || {};
              const sensible = CACES_ACTIONS_SENSIBLES.has(e.action);
              return (
                <tr key={e.id} className={`border-b border-gray-50 align-top ${sensible ? "bg-red-50/40" : ""}`}>
                  <td className="py-2.5 px-5 text-xs text-gray-500 font-mono whitespace-nowrap">{formatDateTimeFR(e.at)}</td>
                  <td className="py-2.5 px-4 whitespace-nowrap">
                    {e.user_name || "—"}
                    {m.admin_caces && <span className="block text-[10px] text-gray-400">Admin CACES</span>}
                  </td>
                  <td className="py-2.5 px-4">
                    <Badge variant="outline" className={`text-[10px] ${sensible ? "border-red-300 text-red-700" : ""}`}>
                      {CACES_ACTION_LABELS[e.action] || e.action}
                    </Badge>
                  </td>
                  <td className="py-2.5 px-4">{m.name || m.student_name || "—"}</td>
                  <td className="py-2.5 px-4 text-xs text-gray-600 max-w-md">
                    {m.title && <span className="block text-gray-400">{m.title}</span>}
                    {m.status && <span className="block font-medium">{m.status}</span>}
                    {m.note && <span className="block">{m.note}</span>}
                  </td>
                  <td className="py-2.5 px-4 pr-5 text-right">
                    {m.archive_id && (
                      <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => setArchive(m.archive_id)} data-testid={`journal-caces-archive-${e.id}`}>
                        <Archive size={14} className="mr-1" /> Archive
                      </Button>
                    )}
                  </td>
                </tr>
              );
            })}
            {!items.length && <tr><td colSpan="6" className="py-10 text-center text-gray-400">Aucune action CACES sur la période.</td></tr>}
          </tbody>
        </table>
      </div>
      {pages > 1 && (
        <div className="flex items-center justify-end gap-2 px-5 py-3">
          <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>Précédent</Button>
          <span className="text-xs">Page {page} / {pages}</span>
          <Button variant="outline" size="sm" disabled={page >= pages} onClick={() => setPage((p) => p + 1)}>Suivant</Button>
        </div>
      )}
      <ArchiveDialog archiveId={archive} onClose={() => setArchive(null)} />
    </Card>
  );
}
