import { useEffect, useMemo, useState } from "react";
import { useLocation } from "react-router-dom";
import { api } from "@/lib/api";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { CAS_STAGE_OPTIONS } from "@/constants/casStage";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import {
  Kanban, FolderOpen, ArrowSquareOut, FileArrowUp, CheckCircle, XCircle, PaperPlaneTilt, Warning, Trash, MagnifyingGlass,
  Calendar, EnvelopeSimple, ClipboardText, PenNib, Books, Smiley, Clock, Funnel, Eye, X as XIcon, DownloadSimple,
} from "@phosphor-icons/react";
import { toast } from "sonner";
import DossierAttestations from "@/components/DossierAttestations";

const NIVEAU_LABEL = { bases_fragiles: "Bases fragiles", intermediaire: "Intermédiaire", satisfaisant: "Satisfaisant" };

// Doit rester synchronisé avec DOC_TYPE_LABELS côté backend
// (routers/documents.py) — sert à afficher un nom de pièce clair ("Pièce
// d'identité") au lieu du nom de fichier brut (souvent une photo de
// téléphone illisible type IMG_20240512.jpg) dans la liste des documents
// d'un dossier.
const DOC_TYPE_LABELS = {
  identite: "Pièce d'identité", photo: "Photo d'identité", permis: "Permis de conduire",
  justificatif_domicile: "Justificatif de domicile", casier_judiciaire: "Casier judiciaire (B3)",
  cv: "CV", diplome: "Diplôme", rib: "RIB", autre: "Autre document",
};

// Champs d'identité du profil apprenant (voir GET /dossiers/{id}/full,
// backend/services/identity_extraction.py) — remplis par OCR au dépôt d'une
// pièce (permis, CNI, justificatif de domicile) ou par une saisie humaine.
const IDENTITY_FIELD_LABELS = {
  nom: "Nom", prenom: "Prénom", date_naissance: "Date de naissance", lieu_naissance: "Lieu de naissance",
  numero_permis: "N° de permis", date_delivrance_permis: "Délivré le", prefecture_delivrance: "Préfecture",
  adresse: "Adresse", ville: "Ville", code_postal: "Code postal",
};

const COLUMNS = [
  { key: "nouveau", label: "Nouveau", color: "#868e96" },
  { key: "en_verification", label: "En vérification", color: "#F5A623" },
  { key: "complet", label: "Complet", color: "#0052CC" },
  { key: "soumis_ants", label: "Soumis ANTS", color: "#0a0a0a" },
  { key: "termine", label: "Terminé", color: "#0B7238" },
  { key: "rejete", label: "Rejeté", color: "#D0021B" },
];

const PAGE_SIZE = 5;

export default function Dossiers() {
  const [items, setItems] = useState([]);
  const [selected, setSelected] = useState(null);
  const [docs, setDocs] = useState([]);
  const [preview, setPreview] = useState(null); // { url, contentType, label }
  const [previewLoading, setPreviewLoading] = useState(false);
  const [full, setFull] = useState(null);
  const [notes, setNotes] = useState("");
  const [dragging, setDragging] = useState(null);
  const [q, setQ] = useState("");
  const [filterFormation, setFilterFormation] = useState("all");
  const [filterCategory, setFilterCategory] = useState("all");
  const [visibleCounts, setVisibleCounts] = useState({});

  const location = useLocation();

  const load = () => api.get("/dossiers").then((r) => setItems(r.data));
  useEffect(() => { load(); }, []);

  // Arrivée depuis le panneau d'une session (SessionDrawer.jsx, clic sur un
  // inscrit) — ouvre directement son dossier au lieu de laisser chercher à
  // la main dans la liste (demande du 2026-10-23).
  useEffect(() => {
    const dossierId = location.state?.openDossierId;
    if (dossierId) openDossier({ id: dossierId });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.state]);

  const formationOptions = useMemo(
    () => Array.from(new Set(items.map((d) => d.formation_title).filter(Boolean))).sort(),
    [items]
  );
  const categoryOptions = useMemo(
    () => Array.from(new Set(items.map((d) => d.category).filter(Boolean))).sort(),
    [items]
  );

  const filteredItems = useMemo(() => {
    const query = q.trim().toLowerCase();
    return items.filter((d) =>
      (!query || (d.student_name || "").toLowerCase().includes(query)) &&
      (filterFormation === "all" || d.formation_title === filterFormation) &&
      (filterCategory === "all" || d.category === filterCategory)
    );
  }, [items, q, filterFormation, filterCategory]);

  const showMore = (colKey) => {
    setVisibleCounts((prev) => ({ ...prev, [colKey]: (prev[colKey] || PAGE_SIZE) + PAGE_SIZE }));
  };

  const openDossier = async (d) => {
    const fresh = await api.get(`/dossiers/${d.id}`);
    setSelected(fresh.data);
    setNotes(fresh.data.notes || "");
    const r = await api.get(`/dossiers/${d.id}/documents`);
    setDocs(r.data);
    setFull(null);
    api.get(`/dossiers/${d.id}/full`).then((res) => setFull(res.data)).catch(() => setFull(null));
  };

  const moveTo = async (id, status) => {
    try {
      await api.put(`/dossiers/${id}`, { status });
      toast.success(
        status === "complet" || status === "termine" || status === "soumis_ants" || status === "rejete"
          ? "Statut mis à jour — email envoyé à l'étudiant"
          : "Statut mis à jour (synchronisé Trello)"
      );
      load();
    } catch (e) {
      toast.error(e.response?.data?.detail || "Erreur");
    }
  };

  const submitDossier = async (d) => {
    await moveTo(d.id, "soumis_ants");
    if (selected?.id === d.id) setSelected({ ...selected, status: "soumis_ants" });
  };

  const saveNotes = async () => {
    await api.put(`/dossiers/${selected.id}`, { notes });
    toast.success("Notes enregistrées");
    load();
  };

  const upload = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const fd = new FormData();
    fd.append("file", file);
    fd.append("doc_type", "identite");
    try {
      await api.post(`/dossiers/${selected.id}/documents`, fd, {
        headers: { "Content-Type": "multipart/form-data" }
      });
      toast.success("Document téléversé");
      const r = await api.get(`/dossiers/${selected.id}/documents`);
      setDocs(r.data);
    } catch (e) {
      toast.error(e.response?.data?.detail || "Erreur upload");
    }
  };

  const deleteDossier = async (id) => {
    try {
      await api.delete(`/dossiers/${id}`);
      toast.success("Dossier supprimé");
      if (selected?.id === id) setSelected(null);
      load();
    } catch (e) {
      toast.error(e.response?.data?.detail || "Erreur");
    }
  };

  const verifyDoc = async (docId, status) => {
    await api.put(`/documents/${docId}/verify`, null, { params: { status } });
    toast.success("Document " + (status === "approved" ? "approuvé" : "rejeté"));
    const r = await api.get(`/dossiers/${selected.id}/documents`);
    setDocs(r.data);
  };

  // Aperçu en petite pop-up (au lieu d'un nouvel onglet) — récupère le
  // document authentifié en blob et l'affiche directement dans un Dialog,
  // fermable par la croix standard ou un clic en dehors.
  const openPreview = async (d) => {
    setPreviewLoading(true);
    setPreview({ url: null, contentType: d.content_type, label: DOC_TYPE_LABELS[d.doc_type] || d.doc_type, docId: d.id });
    try {
      const res = await api.get(`/documents/${d.id}/download`, { responseType: "blob" });
      const url = URL.createObjectURL(res.data);
      setPreview({ url, contentType: res.data.type || d.content_type, label: DOC_TYPE_LABELS[d.doc_type] || d.doc_type, docId: d.id });
    } catch (e) {
      toast.error("Impossible de charger le document");
      setPreview(null);
    } finally {
      setPreviewLoading(false);
    }
  };

  const closePreview = () => {
    if (preview?.url) URL.revokeObjectURL(preview.url);
    setPreview(null);
  };

  return (
    <div className="space-y-6" data-testid="dossiers-page">
      <div>
        <p className="overline flex items-center gap-2"><Kanban size={12} /> Synchronisé avec Trello</p>
        <h1 className="font-display text-3xl sm:text-5xl font-bold tracking-tight mt-1">Dossiers — Kanban</h1>
        <p className="text-gray-500 mt-2">Glissez-déposez pour faire avancer chaque dossier dans le pipeline ANTS. Les changements de statut notifient l'étudiant par email.</p>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-full max-w-md sm:w-72">
          <MagnifyingGlass size={16} className="absolute left-3 top-3 text-gray-400" />
          <Input
            placeholder="Rechercher un apprenant..."
            value={q}
            onChange={(e) => setQ(e.target.value)}
            className="pl-9"
            data-testid="dossiers-search"
          />
        </div>
        <span className="text-xs text-gray-400 flex items-center gap-1"><Funnel size={13} /> Filtrer :</span>
        <Select value={filterFormation} onValueChange={setFilterFormation}>
          <SelectTrigger className="w-full sm:w-56 h-9 text-xs" data-testid="dossiers-filter-formation"><SelectValue placeholder="Formation" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Toutes les formations</SelectItem>
            {formationOptions.map((f) => <SelectItem key={f} value={f}>{f}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={filterCategory} onValueChange={setFilterCategory}>
          <SelectTrigger className="w-full sm:w-44 h-9 text-xs" data-testid="dossiers-filter-category"><SelectValue placeholder="Catégorie" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Toutes les catégories</SelectItem>
            {categoryOptions.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}
          </SelectContent>
        </Select>
        {(filterFormation !== "all" || filterCategory !== "all" || q) && (
          <button
            className="text-xs text-gray-400 hover:text-red-600 underline"
            onClick={() => { setFilterFormation("all"); setFilterCategory("all"); setQ(""); }}
            data-testid="dossiers-filter-reset"
          >Réinitialiser</button>
        )}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-4" data-testid="kanban-board">
        {COLUMNS.map((col) => {
          const colAllItems = filteredItems.filter((d) => d.status === col.key);
          const visible = visibleCounts[col.key] || PAGE_SIZE;
          const colItems = colAllItems.slice(0, visible);
          return (
            <div
              key={col.key}
              onDragOver={(e) => e.preventDefault()}
              onDrop={() => { if (dragging) { moveTo(dragging, col.key); setDragging(null); } }}
              className="bg-gray-50 p-4 rounded-lg flex flex-col gap-3 min-h-[200px]"
              data-testid={`kanban-col-${col.key}`}
            >
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <span className="w-2 h-2 rounded-full" style={{ background: col.color }} />
                  <h3 className="font-semibold text-sm">{col.label}</h3>
                </div>
                <Badge variant="outline" className="font-mono text-xs">{colAllItems.length}</Badge>
              </div>
              <div className="flex flex-col gap-3">
                {colItems.map((d) => (
                  <div
                    key={d.id}
                    draggable
                    onDragStart={() => setDragging(d.id)}
                    onClick={() => openDossier(d)}
                    className="kanban-card relative group bg-white p-4 rounded-md border border-gray-200 shadow-sm hover:border-[#0a0a0a]"
                    data-testid={`dossier-card-${d.id}`}
                  >
                    <AlertDialog>
                      <AlertDialogTrigger asChild>
                        <button
                          onClick={(e) => e.stopPropagation()}
                          className="absolute top-2 right-2 p-1 text-gray-300 hover:text-red-600 hover:bg-red-50 rounded opacity-0 group-hover:opacity-100 transition-opacity"
                          title="Supprimer le dossier"
                          data-testid={`delete-dossier-${d.id}`}
                        >
                          <Trash size={13} />
                        </button>
                      </AlertDialogTrigger>
                      <AlertDialogContent onClick={(e) => e.stopPropagation()}>
                        <AlertDialogHeader>
                          <AlertDialogTitle>Supprimer définitivement ce dossier ?</AlertDialogTitle>
                          <AlertDialogDescription>
                            <span className="font-semibold">{d.student_name}</span> — {d.formation_title}. Les documents liés et la carte Trello ne
                            seront pas automatiquement supprimés. Cette action est irréversible.
                          </AlertDialogDescription>
                        </AlertDialogHeader>
                        <AlertDialogFooter>
                          <AlertDialogCancel>Annuler</AlertDialogCancel>
                          <AlertDialogAction onClick={() => deleteDossier(d.id)} className="bg-red-600 hover:bg-red-700 text-white">
                            Supprimer définitivement
                          </AlertDialogAction>
                        </AlertDialogFooter>
                      </AlertDialogContent>
                    </AlertDialog>
                    <div className="flex items-center gap-1.5 mb-1">
                      <p className="text-xs text-gray-500">{d.category}</p>
                      {d.cas_stage && (
                        <Badge variant="outline" className="text-[9px] px-1.5 py-0 leading-tight" title={CAS_STAGE_OPTIONS.find((o) => o.value === d.cas_stage)?.shortName}>
                          Cas {CAS_STAGE_OPTIONS.findIndex((o) => o.value === d.cas_stage) + 1}
                        </Badge>
                      )}
                    </div>
                    <p className="font-semibold text-sm leading-tight pr-4">{d.student_name}</p>
                    <p className="text-xs text-gray-600 mt-1 truncate">{d.formation_title}</p>
                    {d.stage ? (
                      <p className="text-[11px] text-[#0a0a0a] mt-1.5 flex items-center gap-1 font-medium">
                        <Calendar size={11} /> {d.stage.date_debut} → {d.stage.date_fin}{d.stage.lieu_ville ? ` · ${d.stage.lieu_ville}` : ""}
                      </p>
                    ) : (
                      <p className="text-[11px] text-gray-400 mt-1.5 flex items-center gap-1">
                        <Calendar size={11} /> Aucune session affectée
                      </p>
                    )}
                    {d.nb_documents_manquants > 0 && (
                      <p className="text-[10px] text-amber-700 mt-2 flex items-center gap-1">
                        <Warning size={10} weight="fill" /> {d.nb_documents_manquants} doc(s) manquant(s)
                      </p>
                    )}
                    {col.key === "complet" && (
                      <button
                        onClick={(e) => { e.stopPropagation(); submitDossier(d); }}
                        className="mt-2 text-xs inline-flex items-center gap-1 text-[#0a0a0a] hover:underline"
                        data-testid={`submit-${d.id}`}
                      >
                        <PaperPlaneTilt size={11} /> Soumettre
                      </button>
                    )}
                    {d.trello_card_url && (
                      <a
                        href={d.trello_card_url}
                        target="_blank"
                        rel="noreferrer"
                        onClick={(e) => e.stopPropagation()}
                        className="text-xs text-[#0a0a0a] hover:underline mt-2 inline-flex items-center gap-1"
                      >
                        Trello <ArrowSquareOut size={10} />
                      </a>
                    )}
                  </div>
                ))}
              </div>
              {colAllItems.length > visible && (
                <button
                  onClick={() => showMore(col.key)}
                  className="text-xs text-center text-gray-500 hover:text-[#d4af37] py-1"
                  data-testid={`show-more-${col.key}`}
                >
                  Afficher plus ({colAllItems.length - visible})
                </button>
              )}
            </div>
          );
        })}
      </div>

      <Dialog open={!!selected} onOpenChange={(v) => !v && setSelected(null)}>
        <DialogContent className="max-w-3xl max-h-[85vh] overflow-y-auto" data-testid="dossier-dialog">
          {selected && (
            <>
              <DialogHeader>
                <div className="flex items-center justify-between gap-3 pr-6">
                  <DialogTitle className="font-display">
                    Dossier — {selected.student_name}
                  </DialogTitle>
                  <AlertDialog>
                    <AlertDialogTrigger asChild>
                      <button className="p-1.5 text-red-600 hover:bg-red-50 rounded shrink-0" title="Supprimer le dossier" data-testid="dossier-delete-btn">
                        <Trash size={16} />
                      </button>
                    </AlertDialogTrigger>
                    <AlertDialogContent>
                      <AlertDialogHeader>
                        <AlertDialogTitle>Supprimer définitivement ce dossier ?</AlertDialogTitle>
                        <AlertDialogDescription>
                          <span className="font-semibold">{selected.student_name}</span> — {selected.formation_title}. Les documents liés et la
                          carte Trello ne seront pas automatiquement supprimés. Cette action est irréversible.
                        </AlertDialogDescription>
                      </AlertDialogHeader>
                      <AlertDialogFooter>
                        <AlertDialogCancel>Annuler</AlertDialogCancel>
                        <AlertDialogAction onClick={() => deleteDossier(selected.id)} className="bg-red-600 hover:bg-red-700 text-white">
                          Supprimer définitivement
                        </AlertDialogAction>
                      </AlertDialogFooter>
                    </AlertDialogContent>
                  </AlertDialog>
                </div>
              </DialogHeader>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6 mt-2">
                <div>
                  <p className="overline mb-1">Formation</p>
                  <p className="font-semibold">{selected.formation_title}</p>
                  <Badge variant="outline" className="mt-1">{selected.category}</Badge>
                </div>
                <div>
                  <p className="overline mb-1">Statut</p>
                  <div className="flex items-center gap-2">
                    <select
                      value={selected.status}
                      onChange={(e) => { moveTo(selected.id, e.target.value); setSelected({ ...selected, status: e.target.value }); }}
                      className="border border-gray-300 rounded-md px-3 py-2 text-sm w-full"
                      data-testid="dossier-status-select"
                    >
                      {COLUMNS.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
                    </select>
                    {selected.status === "complet" && (
                      <Button size="sm" onClick={() => submitDossier(selected)} className="bg-[#0a0a0a] text-white whitespace-nowrap" data-testid="dossier-submit-btn">
                        <PaperPlaneTilt size={14} className="mr-1" /> Soumettre
                      </Button>
                    )}
                  </div>
                </div>
                <div>
                  <p className="overline mb-1">Contact</p>
                  <p className="text-sm">{selected.student_email}</p>
                </div>
                {selected.trello_card_url && (
                  <div>
                    <p className="overline mb-1">Trello</p>
                    <a href={selected.trello_card_url} target="_blank" rel="noreferrer"
                      className="text-sm text-[#0a0a0a] hover:underline inline-flex items-center gap-1">
                      Ouvrir la carte <ArrowSquareOut size={12} />
                    </a>
                  </div>
                )}
              </div>

              {(selected.documents_manquants || []).length > 0 && (
                <div className="mt-4 flex items-start gap-2 bg-amber-50 border border-amber-200 rounded-md p-3 text-sm text-amber-800">
                  <Warning size={16} weight="fill" className="mt-0.5 flex-shrink-0" />
                  <div>
                    <p className="font-medium">{selected.documents_manquants.length} document(s) manquant(s)</p>
                    <p className="text-xs mt-1">{selected.documents_manquants.join(", ")}</p>
                  </div>
                </div>
              )}

              <div className="mt-6">
                <p className="overline mb-1">Notes internes</p>
                <Textarea rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} data-testid="dossier-notes" />
                <Button size="sm" onClick={saveNotes} className="mt-2 bg-[#0a0a0a] hover:bg-[#1a1a1a] text-white" data-testid="save-notes-btn">
                  Enregistrer
                </Button>
              </div>

              {full?.identity && Object.keys(full.identity).length > 0 && (
                <div className="mt-6">
                  <p className="overline mb-2">Informations détectées</p>
                  <div className="bg-gray-50 border border-gray-200 rounded-md p-3 grid grid-cols-2 gap-x-4 gap-y-1.5 text-sm">
                    {Object.entries(IDENTITY_FIELD_LABELS)
                      .filter(([key]) => full.identity[key])
                      .map(([key, label]) => (
                        <div key={key}>
                          <span className="text-gray-500">{label}</span>
                          <p className="font-medium">{full.identity[key]}</p>
                        </div>
                      ))}
                  </div>
                  <p className="text-xs text-gray-400 mt-1.5">
                    Extraites automatiquement des pièces déposées (permis, CNI, justificatif) — à vérifier avant usage officiel.
                  </p>
                </div>
              )}

              <div className="mt-6">
                <div className="flex items-center justify-between mb-3">
                  <p className="overline">Documents</p>
                  <label className="text-sm cursor-pointer inline-flex items-center gap-1 px-3 py-1.5 border border-gray-300 rounded-md hover:bg-gray-50">
                    <FileArrowUp size={14} /> Téléverser
                    <input type="file" className="hidden" onChange={upload} data-testid="upload-doc-input" />
                  </label>
                </div>
                <div className="space-y-2">
                  {docs.map((d) => (
                    <div key={d.id} className="flex items-center justify-between border border-gray-200 rounded-md p-3" data-testid={`doc-${d.id}`}>
                      <div className="flex items-center gap-3 min-w-0">
                        <FolderOpen size={18} className="text-gray-500 flex-shrink-0" />
                        <div className="min-w-0">
                          <p className="text-sm font-medium truncate flex items-center gap-1.5">
                            {DOC_TYPE_LABELS[d.doc_type] || d.doc_type}
                            {d.legibility_warning && (
                              <Warning
                                size={14}
                                weight="fill"
                                className="text-amber-500 flex-shrink-0"
                                title="Analyse automatique : cette pièce semble difficile à lire (flou, mal cadrée...) — à vérifier avant validation."
                              />
                            )}
                          </p>
                          <p className="text-xs text-gray-500 truncate">{d.original_filename} · {(d.size / 1024).toFixed(0)} KB</p>
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <Badge variant="outline" className={
                          d.verification_status === "approved" ? "border-green-500 text-green-600" :
                          d.verification_status === "rejected" ? "border-red-500 text-red-600" : ""
                        }>{d.verification_status}</Badge>
                        <button
                          onClick={() => openPreview(d)}
                          className="p-1.5 text-gray-500 hover:bg-gray-100 rounded"
                          title="Consulter le document"
                          data-testid={`view-doc-${d.id}`}
                        >
                          <Eye size={16} />
                        </button>
                        <button onClick={() => verifyDoc(d.id, "approved")} className="p-1.5 text-green-600 hover:bg-green-50 rounded" title="Approuver">
                          <CheckCircle size={16} weight="fill" />
                        </button>
                        <button onClick={() => verifyDoc(d.id, "rejected")} className="p-1.5 text-red-600 hover:bg-red-50 rounded" title="Rejeter">
                          <XCircle size={16} weight="fill" />
                        </button>
                      </div>
                    </div>
                  ))}
                  {!docs.length && <p className="text-sm text-gray-400 text-center py-4">Aucun document.</p>}
                </div>
              </div>

              <div className="mt-6 border-t border-gray-200 pt-4">
                <p className="overline mb-3">Vue 360 — parcours du candidat</p>
                {!full ? (
                  <p className="text-sm text-gray-400">Chargement...</p>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="border border-gray-200 rounded-md p-3">
                      <p className="text-xs font-semibold text-gray-500 flex items-center gap-1.5 mb-1"><Calendar size={13} /> Session</p>
                      {full.stage ? (
                        <p className="text-sm">{full.stage.date_debut} → {full.stage.date_fin} · {full.stage.lieu_ville}</p>
                      ) : <p className="text-sm text-gray-400">Aucune session affectée</p>}
                    </div>

                    <div className="border border-gray-200 rounded-md p-3">
                      <p className="text-xs font-semibold text-gray-500 flex items-center gap-1.5 mb-1"><EnvelopeSimple size={13} /> Convocation & attestation</p>
                      <p className="text-sm">
                        Convocation : {full.inscription?.convocation_sent_at ? <span className="text-[#0B7238]">envoyée</span> : <span className="text-gray-400">non envoyée</span>}
                      </p>
                      <p className="text-sm">
                        Attestation : {full.inscription?.attestation_auto_sent_at ? <span className="text-[#0B7238]">envoyée</span> : <span className="text-gray-400">non envoyée</span>}
                      </p>
                    </div>

                    <DossierAttestations dossierId={selected.id} />

                    <div className="border border-gray-200 rounded-md p-3">
                      <p className="text-xs font-semibold text-gray-500 flex items-center gap-1.5 mb-1"><ClipboardText size={13} /> Test de positionnement</p>
                      {full.positioning_tests?.length ? full.positioning_tests.map((t) => (
                        <p key={t.id} className="text-sm">
                          {t.status === "submitted" ? <span className="text-[#0B7238]">Complété</span> : <span className="text-gray-400">En attente</span>}
                          {t.category ? ` · ${t.category}` : ""}
                        </p>
                      )) : <p className="text-sm text-gray-400">Aucun test créé</p>}
                    </div>

                    <div className="border border-gray-200 rounded-md p-3">
                      <p className="text-xs font-semibold text-gray-500 flex items-center gap-1.5 mb-1"><Books size={13} /> Test de français</p>
                      {full.french_tests?.length ? full.french_tests.map((t) => (
                        <p key={t.id} className="text-sm">
                          {t.status === "submitted" ? <span className="text-[#0B7238]">Complété</span> : <span className="text-gray-400">En attente</span>}
                          {t.category ? ` · ${t.category}` : ""}
                          {t.niveau ? ` · Niveau : ${NIVEAU_LABEL[t.niveau] || t.niveau}` : ""}
                        </p>
                      )) : <p className="text-sm text-gray-400">Aucun test créé</p>}
                    </div>

                    <div className="border border-gray-200 rounded-md p-3">
                      <p className="text-xs font-semibold text-gray-500 flex items-center gap-1.5 mb-1"><PenNib size={13} /> Émargements</p>
                      {full.emargements?.length ? (
                        <p className="text-sm">{full.emargements.filter((e) => e.present).length}/{full.emargements.length} journée(s)/créneau(x) signé(s) présent</p>
                      ) : <p className="text-sm text-gray-400">Aucun émargement</p>}
                    </div>

                    <div className="border border-gray-200 rounded-md p-3">
                      <p className="text-xs font-semibold text-gray-500 flex items-center gap-1.5 mb-1"><Smiley size={13} /> Satisfaction</p>
                      <p className="text-sm">
                        À chaud : {full.satisfaction?.some((s) => s.type === "chaud") ? <span className="text-[#0B7238]">répondu</span> : (full.inscription?.chaud_sent_at ? "envoyé, en attente" : <span className="text-gray-400">non envoyé</span>)}
                      </p>
                      <p className="text-sm">
                        À froid : {full.satisfaction?.some((s) => s.type === "froid") ? <span className="text-[#0B7238]">répondu</span> : (full.inscription?.froid_sent_at ? "envoyé, en attente" : <span className="text-gray-400">non envoyé</span>)}
                      </p>
                    </div>

                    <div className="border border-gray-200 rounded-md p-3 sm:col-span-2">
                      <p className="text-xs font-semibold text-gray-500 flex items-center gap-1.5 mb-1"><Clock size={13} /> Historique des emails ({full.emails?.length || 0})</p>
                      <div className="max-h-32 overflow-y-auto space-y-1">
                        {(full.emails || []).slice(0, 10).map((e, i) => (
                          <p key={i} className="text-xs text-gray-500 truncate">
                            {e.created_at?.slice(0, 10)} — {e.subject} <span className={e.status === "sent" || e.status === "mocked" ? "text-[#0B7238]" : "text-red-500"}>({e.status})</span>
                          </p>
                        ))}
                        {!full.emails?.length && <p className="text-xs text-gray-400">Aucun email envoyé.</p>}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={!!preview} onOpenChange={(v) => !v && closePreview()}>
        <DialogContent className="max-w-2xl max-h-[85vh] flex flex-col" data-testid="document-preview-dialog">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 pr-6">
              <Eye size={16} /> {preview?.label || "Document"}
            </DialogTitle>
          </DialogHeader>
          <div className="flex-1 min-h-0 overflow-auto flex items-center justify-center bg-gray-50 rounded-md border border-gray-200">
            {previewLoading || !preview?.url ? (
              <p className="text-sm text-gray-400 py-16">Chargement du document...</p>
            ) : (preview.contentType || "").startsWith("image/") ? (
              <img src={preview.url} alt={preview.label} className="max-w-full max-h-[65vh] object-contain" />
            ) : (preview.contentType || "").includes("pdf") ? (
              <iframe src={preview.url} title={preview.label} className="w-full h-[65vh] rounded-md" />
            ) : (
              <div className="text-center py-16 px-6">
                <p className="text-sm text-gray-500 mb-3">Aperçu non disponible pour ce type de fichier.</p>
                <a href={preview.url} download className="inline-flex items-center gap-1.5 text-sm text-[#0a0a0a] hover:underline">
                  <DownloadSimple size={14} /> Télécharger le fichier
                </a>
              </div>
            )}
          </div>
          <div className="flex justify-end gap-2 pt-1">
            {preview?.url && (
              <a href={preview.url} download className="inline-flex items-center gap-1.5 text-sm px-3 py-1.5 border border-gray-300 rounded-md hover:bg-gray-50">
                <DownloadSimple size={14} /> Télécharger
              </a>
            )}
            <Button variant="outline" size="sm" onClick={closePreview} data-testid="close-document-preview">
              <XIcon size={14} className="mr-1" /> Fermer
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}