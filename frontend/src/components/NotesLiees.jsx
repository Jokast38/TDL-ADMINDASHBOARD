import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { formatDateTimeFR } from "@/lib/dateFormat";

// Toutes les notes d'une personne, où qu'elles aient été écrites : prospect
// (anciennes notes comprises), rendez-vous (note de création comprise),
// inscriptions, rappels — demande du 2026-12-16 (backend :
// services/notes_liees.py, GET /leads/{id}/notes-liees et
// GET /inscriptions/{id}/notes-liees). Rien n'est recopié : les deux côtés
// lisent les mêmes notes.

const SOURCE_STYLE = {
  prospect: "bg-gray-100 text-gray-700",
  rdv: "bg-blue-50 text-blue-700",
  inscription: "bg-emerald-50 text-emerald-700",
  rappel: "bg-amber-50 text-amber-700",
};

export default function NotesLiees({ url, refreshKey, title, emptyText = "Aucune note pour l'instant.", className = "", exclude }) {
  const [notes, setNotes] = useState(null);

  useEffect(() => {
    if (!url) return;
    let alive = true;
    setNotes(null);
    api.get(url).then((r) => alive && setNotes(r.data || [])).catch(() => alive && setNotes([]));
    return () => { alive = false; };
  }, [url, refreshKey]);

  const shown = exclude ? (notes || []).filter((n) => !exclude(n)) : notes;
  if (notes === null) return <p className="text-xs text-gray-400 mt-2">Chargement des notes…</p>;
  if (!shown.length) return emptyText ? <p className="text-xs text-gray-400 mt-2">{emptyText}</p> : null;

  return (
    <div className={className} data-testid="notes-liees">
      {title && <p className="text-xs font-medium text-gray-500 mb-1">{title}</p>}
      <div className="max-h-56 overflow-y-auto space-y-1.5 border border-gray-100 rounded-md p-2 bg-gray-50">
        {shown.map((n, i) => (
          <div key={`${n.source}-${n.ref}-${n.at}-${i}`} className="text-xs text-gray-600 border-l-2 border-gray-300 pl-2">
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className={`px-1.5 py-0.5 rounded text-[10px] font-medium ${SOURCE_STYLE[n.source] || SOURCE_STYLE.prospect}`}>{n.source_label}</span>
              <span className="text-gray-400">{n.at ? formatDateTimeFR(n.at) : ""}</span>
              {n.by_name && <span className="font-medium">— {n.by_name}</span>}
            </div>
            <p className="whitespace-pre-line mt-0.5">{n.text}</p>
          </div>
        ))}
      </div>
    </div>
  );
}
