import { useEffect, useRef, useState } from "react";
import { api } from "@/lib/api";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { UploadSimple, DownloadSimple, PencilSimple, Plus, Trash, Archive, FilePdf } from "@phosphor-icons/react";
import { formatDateFR } from "@/lib/dateFormat";
import { toast } from "sonner";
import { DocumentsList, downloadPdf } from "@/components/caces/CacesExamPanel";
import CacesIllustration from "@/components/caces/CacesIllustration";

// Page CACES, côté équipe (demande du 2026-11-10) — backend routers/caces_exam.py :
// - « Questions théoriques » : les 5 grilles officielles vrai/faux (R.489
//   V1 - 12/2024, chargées en un clic le 2026-11-19), ou saisies / importées ;
// - « Sessions » : jour de l'examen théorique (déverrouille les
//   questionnaires du testeur ce jour-là) et archives de chaque session.

const errorDetail = (e, fallback) => e.response?.data?.detail || fallback;

export function QuestionBankTab() {
  const [data, setData] = useState(null);
  const [editing, setEditing] = useState(null);
  const [importing, setImporting] = useState(false);
  const [loadingOfficial, setLoadingOfficial] = useState(false);
  const fileRef = useRef(null);

  const loadOfficial = async () => {
    if (!window.confirm("Remplacer les 5 grilles par les grilles officielles CACES® R.489 (V1 - 12/2024) : énoncés, réponses et illustrations ? Les questions saisies jusqu'ici seront remplacées.")) return;
    setLoadingOfficial(true);
    try {
      const { data: res } = await api.post("/caces/theorie/grilles/officielles");
      setData(res);
      toast.success("Grilles officielles R.489 chargées : 5 grilles de 100 questions");
    } catch (err) {
      toast.error(errorDetail(err, "Chargement impossible"));
    } finally {
      setLoadingOfficial(false);
    }
  };

  const load = () => api.get("/caces/theorie/grilles").then((r) => setData(r.data)).catch(() => toast.error("Grilles non chargées"));
  useEffect(() => { load(); }, []);

  const onImport = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setImporting(true);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const { data: res } = await api.post("/caces/theorie/import", fd, { headers: { "Content-Type": "multipart/form-data" } });
      toast.success("Import réussi : " + Object.entries(res.grilles).map(([g, n]) => `grille ${g} (${n} questions)`).join(", "));
      load();
    } catch (err) {
      toast.error(errorDetail(err, "Import impossible"), { duration: 12000 });
    } finally {
      setImporting(false);
    }
  };

  if (!data) return <p className="text-sm text-gray-400">Chargement…</p>;
  const hasQuestions = data.grilles.some((g) => g.nb_questions > 0);
  return (
    <div className="space-y-4">
      <Card className="p-4 border border-gray-200 shadow-none text-sm text-gray-600 space-y-2">
        <p>
          5 grilles officielles de questions vrai/faux (recommandation R.489, V1 - 12/2024 : 100 questions par grille — 15 en
          connaissances générales, 25 en technologie, 10 en abaque, 50 en exploitation). Le jour de l'examen, le testeur
          imprime une copie par candidat sur la grille du mois, imprimée à l'identique de la grille officielle (logo TDL,
          nom du candidat, colonnes VRAI / FAUX à cocher). La grille du mois est choisie par le premier testeur qui crée
          un examen dans le mois ; elle sert ensuite à toutes les sessions et à tous les testeurs du mois. L'équipe peut
          la changer depuis l'onglet Théorie d'une session.
        </p>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" onClick={loadOfficial} disabled={loadingOfficial} className="bg-[#0052CC] hover:bg-[#0041a3] text-white" data-testid="caces-grilles-officielles">
            <Archive size={14} className="mr-1" /> {loadingOfficial ? "Chargement…" : "Charger les grilles officielles R.489"}
          </Button>
          <Button size="sm" variant="outline" onClick={() => fileRef.current?.click()} disabled={importing}>
            <UploadSimple size={14} className="mr-1" /> {importing ? "Import…" : "Importer un fichier (Excel / CSV)"}
          </Button>
          <Button size="sm" variant="outline" onClick={() => downloadPdf("/caces/theorie/modele.xlsx", "modele_questions_caces_r489.xlsx")}>
            <DownloadSimple size={14} className="mr-1" /> Modèle de fichier
          </Button>
          <Button size="sm" variant="outline" disabled={!hasQuestions} onClick={async () => {
            await downloadPdf("/caces/theorie/grilles/toutes/questionnaire.pdf", "grilles_caces_r489.pdf");
            await downloadPdf("/caces/theorie/grilles/toutes/questionnaire.pdf?feuille=true", "feuilles_reponses_caces_r489.pdf");
          }} data-testid="caces-grilles-pdf">
            <FilePdf size={14} className="mr-1" /> Les 5 grilles à imprimer
          </Button>
          <Button size="sm" variant="outline" disabled={!hasQuestions} onClick={() => downloadPdf("/caces/theorie/grilles/toutes/questionnaire.pdf?corrige=true", "corriges_caces_r489.pdf")}>
            <FilePdf size={14} className="mr-1" /> Corrigés des 5 grilles
          </Button>
          <input ref={fileRef} type="file" accept=".xlsx,.csv" className="hidden" onChange={onImport} />
        </div>
        <p className="text-xs text-gray-400">Chaque grille présente dans le fichier remplace la grille existante. Rien n'est enregistré si une ligne est invalide.</p>
      </Card>
      <div className="grid sm:grid-cols-2 gap-3">
        {data.grilles.map((g) => {
          const complete = data.themes.every((t) => g.par_theme[t.key] === t.bareme);
          return (
            <Card key={g.numero} className="p-4 border border-gray-200 shadow-none" data-testid={`caces-grille-${g.numero}`}>
              <div className="flex items-center justify-between">
                <p className="font-display font-bold">Grille {g.numero}</p>
                <Badge className={g.nb_questions === 0 ? "bg-gray-100 text-gray-600 hover:bg-gray-100" : complete ? "bg-green-100 text-green-700 hover:bg-green-100" : "bg-amber-100 text-amber-700 hover:bg-amber-100"}>
                  {g.nb_questions} question(s)
                </Badge>
              </div>
              <div className="mt-2 space-y-0.5">
                {data.themes.map((t) => (
                  <p key={t.key} className={`text-xs ${g.par_theme[t.key] === t.bareme ? "text-gray-600" : "text-amber-700"}`}>
                    {t.label} : {g.par_theme[t.key]} / {t.bareme}
                  </p>
                ))}
              </div>
              {g.revue && g.nb_questions > 0 && (
                <p className="text-xs mt-2" data-testid={`caces-grille-revue-${g.numero}`}>
                  Revue du formateur : <span className="text-green-700 font-medium">{g.revue.valide} validée(s)</span>
                  {" · "}<span className={g.revue.a_corriger ? "text-red-700 font-medium" : "text-gray-500"}>{g.revue.a_corriger} à corriger</span>
                  {" · "}<span className="text-gray-500">{g.revue.a_revoir} à revoir</span>
                </p>
              )}
              {g.updated_at && <p className="text-xs text-gray-400 mt-2">Modifiée le {formatDateFR(g.updated_at)}{g.updated_by ? ` par ${g.updated_by}` : ""}</p>}
              <div className="flex flex-wrap gap-2 mt-3">
                <Button size="sm" variant="outline" onClick={() => setEditing(g.numero)}>
                  <PencilSimple size={14} className="mr-1" /> Voir / modifier
                </Button>
                <Button size="sm" variant="outline" disabled={!g.nb_questions} onClick={async () => {
                  await downloadPdf(`/caces/theorie/grilles/${g.numero}/questionnaire.pdf`, `questionnaire_caces_grille_${g.numero}.pdf`);
                  await downloadPdf(`/caces/theorie/grilles/${g.numero}/questionnaire.pdf?feuille=true`, `feuille_reponses_caces_grille_${g.numero}.pdf`);
                }} data-testid={`caces-grille-pdf-${g.numero}`}>
                  <FilePdf size={14} className="mr-1" /> Questionnaire + feuille de réponses
                </Button>
                <Button size="sm" variant="outline" disabled={!g.nb_questions} onClick={() => downloadPdf(`/caces/theorie/grilles/${g.numero}/questionnaire.pdf?corrige=true`, `corrige_caces_grille_${g.numero}.pdf`)}>
                  <FilePdf size={14} className="mr-1" /> Corrigé
                </Button>
              </div>
            </Card>
          );
        })}
      </div>
      {editing && <GridEditor numero={editing} themes={data.themes} onClose={() => setEditing(null)} onSaved={load} />}
    </div>
  );
}

function GridEditor({ numero, themes, onClose, onSaved }) {
  const [questions, setQuestions] = useState(null);
  const [saving, setSaving] = useState(false);
  const [onlyToFix, setOnlyToFix] = useState(false);
  const nbToFix = (questions || []).filter((q) => q.revue?.statut === "a_corriger").length;

  useEffect(() => {
    api.get(`/caces/theorie/grilles/${numero}`).then((r) => setQuestions(r.data.questions)).catch(() => toast.error("Grille non chargée"));
  }, [numero]);

  const update = (i, patch) => setQuestions((qs) => qs.map((q, j) => (j === i ? { ...q, ...patch } : q)));
  const add = () => setQuestions((qs) => [...qs, { theme: "generales", enonce: "", reponse: true }]);
  const remove = (i) => setQuestions((qs) => qs.filter((_, j) => j !== i));

  const save = async () => {
    setSaving(true);
    try {
      await api.put(`/caces/theorie/grilles/${numero}`, { questions });
      toast.success(`Grille ${numero} enregistrée`);
      onSaved();
      onClose();
    } catch (e) {
      toast.error(errorDetail(e, "Grille non enregistrée"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-4xl max-h-[92vh] overflow-y-auto">
        <DialogHeader><DialogTitle className="font-display">Grille {numero} — {questions?.length ?? 0} question(s)</DialogTitle></DialogHeader>
        {questions === null ? <p className="text-sm text-gray-400">Chargement…</p> : (
          <div className="space-y-2">
            {nbToFix > 0 && (
              <label className="flex items-center gap-2 text-sm text-red-700">
                <input type="checkbox" checked={onlyToFix} onChange={(e) => setOnlyToFix(e.target.checked)} />
                Afficher seulement les {nbToFix} question(s) signalée(s) « à corriger » par le formateur
              </label>
            )}
            {questions.map((q, i) => (onlyToFix && q.revue?.statut !== "a_corriger") ? null : (
              <div key={i} className="flex gap-2 items-start border-b border-gray-100 pb-2">
                <span className="text-xs font-semibold w-12 pt-2" title={q.numero ? `Thème ${q.theme_num}, question ${q.numero}` : undefined}>
                  {q.numero ? `T${q.theme_num}·${q.numero}` : `${i + 1}.`}
                </span>
                <div className="flex-1 space-y-1">
                  {(q.rubrique || q.sous_rubrique) && (
                    <p className="text-[11px] text-gray-500">{[q.rubrique, q.sous_rubrique].filter(Boolean).join(" — ")}{q.points ? ` (${q.points} pts)` : ""}</p>
                  )}
                  {q.illustration && <CacesIllustration name={q.illustration} className="max-w-md" />}
                  <Textarea rows={2} value={q.enonce} onChange={(e) => update(i, { enonce: e.target.value })} placeholder="Affirmation" />
                  <div className="flex flex-wrap gap-2">
                    <Select value={q.theme} onValueChange={(v) => update(i, { theme: v })}>
                      <SelectTrigger className="w-72 h-8"><SelectValue /></SelectTrigger>
                      <SelectContent>{themes.map((t) => <SelectItem key={t.key} value={t.key}>{t.label}</SelectItem>)}</SelectContent>
                    </Select>
                    <Select value={q.reponse ? "V" : "F"} onValueChange={(v) => update(i, { reponse: v === "V" })}>
                      <SelectTrigger className="w-28 h-8"><SelectValue /></SelectTrigger>
                      <SelectContent><SelectItem value="V">Vrai</SelectItem><SelectItem value="F">Faux</SelectItem></SelectContent>
                    </Select>
                    {q.revue?.statut === "valide" && <Badge className="bg-green-100 text-green-700 hover:bg-green-100 self-center">Validée par {q.revue.by_name}</Badge>}
                    {q.revue?.statut === "a_corriger" && <Badge className="bg-red-100 text-red-700 hover:bg-red-100 self-center">À corriger</Badge>}
                  </div>
                  {q.revue?.statut === "a_corriger" && (
                    <p className="text-xs text-red-700 bg-red-50 rounded px-2 py-1">
                      {q.revue.by_name} : {q.revue.commentaire} <span className="text-red-400">— une fois modifiée, la question repasse « à revoir » pour le formateur.</span>
                    </p>
                  )}
                </div>
                <Button size="sm" variant="ghost" onClick={() => remove(i)} aria-label="Supprimer"><Trash size={14} /></Button>
              </div>
            ))}
            <Button size="sm" variant="outline" onClick={add}><Plus size={14} className="mr-1" /> Ajouter une question</Button>
          </div>
        )}
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onClose}>Annuler</Button>
          <Button onClick={save} disabled={saving || !questions} className="bg-[#0a0a0a] hover:bg-[#1a1a1a] text-white">Enregistrer la grille</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

const parisToday = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" });

/** Sessions CACES (2026-12-14) : `vue="actives"` = en cours puis à venir
 * (réglages du jour d'examen et des cartes), `vue="archives"` = sessions
 * passées avec le dossier complet ou ce qui manque. `onOpen(id)` ouvre la
 * fiche de session (components/caces/CacesSessionFiche.jsx). */
export function CacesSessionsTab({ vue = "actives", onOpen }) {
  const [all, setAll] = useState(null);
  const [archivesFor, setArchivesFor] = useState(null);
  const [docs, setDocs] = useState([]);

  const load = () => api.get("/caces/sessions").then((r) => setAll(r.data)).catch(() => toast.error("Sessions non chargées"));
  useEffect(() => { load(); }, []);
  if (vue === "archives") return <CacesArchives sessions={all} onOpen={onOpen} />;
  const today = parisToday();
  const sessions = all && [...all]
    .filter((s) => (s.date_fin || s.date_debut || "").slice(0, 10) >= today)
    .sort((a, b) => (a.date_debut || "").localeCompare(b.date_debut || ""));

  const setDate = async (s, date) => {
    try {
      await api.put(`/caces/sessions/${s.id}/date-examen`, { date });
      toast.success("Jour de l'examen enregistré");
      load();
    } catch (e) {
      toast.error(errorDetail(e, "Date non enregistrée"));
    }
  };

  // Génération des cartes par le testeur (routers/caces_cartes.py) : auto =
  // jour de l'examen + lendemain ; l'équipe peut autoriser ou bloquer.
  const setModeCartes = async (s, mode) => {
    try {
      await api.put(`/caces/sessions/${s.id}/cartes-testeur`, { mode });
      toast.success(mode === "autorise" ? "Le testeur peut générer les cartes" : mode === "bloque" ? "Génération des cartes bloquée pour le testeur" : "Génération automatique (24 h après l'examen)");
      load();
    } catch (e) {
      toast.error(errorDetail(e, "Réglage non enregistré"));
    }
  };

  const openArchives = async (s) => {
    setArchivesFor(s);
    setDocs([]);
    try {
      const { data } = await api.get("/caces/documents", { params: { stage_id: s.id } });
      setDocs(data);
    } catch {
      toast.error("Archives non chargées");
    }
  };

  if (!sessions) return <p className="text-sm text-gray-400">Chargement…</p>;
  return (
    <div className="space-y-2">
      <p className="text-sm text-gray-500">
        Sessions en cours puis à venir. Les sessions terminées sont dans l'onglet Archives.
        Les questionnaires ne s'ouvrent pour le testeur que le jour de l'examen.
      </p>
      {!sessions.length && <p className="text-sm text-gray-500">Aucune session CACES en cours ou à venir.</p>}
      {sessions.map((s) => {
        const enCours = (s.date_debut || "").slice(0, 10) <= today;
        return (
        <Card key={s.id} className={`p-4 border shadow-none ${enCours ? "border-[#0B7238]" : "border-gray-200"}`} data-testid={`caces-session-${s.id}`}>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1">
              <p className="font-medium flex items-center gap-2">
                {s.formation_titre}
                <Badge className={enCours ? "bg-green-100 text-green-800 hover:bg-green-100" : "bg-blue-100 text-blue-800 hover:bg-blue-100"}>
                  {enCours ? "En cours" : "À venir"}
                </Badge>
              </p>
              <p className="text-xs text-gray-500">
                {formatDateFR(s.date_debut)} → {formatDateFR(s.date_fin)} · {s.lieu_ville} ·{" "}
                <span className={s.nb_candidats > s.max_candidats ? "text-red-600 font-semibold" : ""}>{s.nb_candidats}/{s.max_candidats} candidats</span>
              </p>
              <p className={`text-xs ${s.testeurs.length ? "text-gray-600" : "text-red-600"}`}>
                Testeur : {s.testeurs.length ? s.testeurs.join(", ") : "aucun formateur « Testeur CACES » affecté"}
                {s.formateurs.length ? ` · Formateur(s) : ${s.formateurs.join(", ")}` : ""}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <label className="text-xs text-gray-600 flex items-center gap-1">
                Examen théorique le
                <Input type="date" className="w-40 h-8" value={s.date_examen || ""} min={s.date_debut} max={s.date_fin}
                  onChange={(e) => e.target.value && setDate(s, e.target.value)} />
              </label>
              {onOpen ? (
                <Button size="sm" onClick={() => onOpen(s.id)} className="bg-[#0a0a0a] hover:bg-[#1a1a1a] text-white" data-testid={`caces-session-open-${s.id}`}>
                  Ouvrir la fiche
                </Button>
              ) : (
                <Button size="sm" variant="outline" onClick={() => openArchives(s)}><Archive size={14} className="mr-1" /> Archives</Button>
              )}
            </div>
          </div>
          {s.cartes_testeur && (
            <div className="mt-3 pt-3 border-t border-gray-100 flex flex-wrap items-center justify-between gap-2" data-testid={`caces-cartes-mode-${s.id}`}>
              <p className={`text-xs ${s.cartes_testeur.ouvert ? "text-green-700" : "text-gray-500"}`}>
                <b>Cartes CACES par le testeur :</b> {s.cartes_testeur.message}
                {s.cartes_generees > 0 ? ` · ${s.cartes_generees} carte(s) générée(s)` : ""}
              </p>
              <div className="flex gap-1">
                {[["auto", "Auto (24 h)"], ["autorise", "Autoriser"], ["bloque", "Bloquer"]].map(([m, label]) => (
                  <Button key={m} size="sm" variant={(s.cartes_testeur.mode || "auto") === m ? "default" : "outline"}
                    className={`h-7 text-xs ${(s.cartes_testeur.mode || "auto") === m ? "bg-[#0a0a0a] text-white" : ""}`}
                    onClick={() => setModeCartes(s, m)} data-testid={`caces-cartes-${m}-${s.id}`}>
                    {label}
                  </Button>
                ))}
              </div>
            </div>
          )}
          <EmargementDownload session={s} />
        </Card>
        );
      })}
      <Dialog open={!!archivesFor} onOpenChange={(o) => { if (!o) setArchivesFor(null); }}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader><DialogTitle className="font-display">Archives — {archivesFor?.formation_titre} ({formatDateFR(archivesFor?.date_debut)})</DialogTitle></DialogHeader>
          <DocumentsList documents={docs} />
        </DialogContent>
      </Dialog>
    </div>
  );
}

/** Archives : une ligne par session commencée, dossier complet ou non,
 * réussites, zip du dossier — GET /caces/sessions/bilans. */
function CacesArchives({ sessions, onOpen }) {
  const [bilans, setBilans] = useState(null);
  const [q, setQ] = useState("");
  const [zipping, setZipping] = useState(null);
  useEffect(() => {
    api.get("/caces/sessions/bilans").then((r) => setBilans(Object.fromEntries(r.data.map((b) => [b.id, b]))))
      .catch(() => toast.error("Archives non chargées"));
  }, []);
  if (!sessions || !bilans) return <p className="text-sm text-gray-400">Chargement…</p>;
  const today = parisToday();
  const needle = q.trim().toLowerCase();
  const rows = sessions
    .filter((s) => (s.date_fin || s.date_debut || "").slice(0, 10) < today)
    .filter((s) => !needle || [formatDateFR(s.date_debut), s.date_debut, s.lieu_ville, s.formation_titre, ...(s.testeurs || [])]
      .join(" ").toLowerCase().includes(needle));
  const zip = async (s) => {
    setZipping(s.id);
    await downloadPdf(`/caces/sessions/${s.id}/dossier.zip`, `dossier_caces_${(s.date_debut || "").slice(0, 10)}.zip`);
    setZipping(null);
  };
  return (
    <div className="space-y-3" data-testid="caces-archives">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-gray-500">Sessions terminées : dossier complet ou ce qui manque, et tous les documents réunis.</p>
        <Input className="w-64" placeholder="Rechercher (date, ville, testeur…)" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      {!rows.length && <p className="text-sm text-gray-500">Aucune session archivée.</p>}
      {rows.length > 0 && (
        <Card className="border border-gray-200 rounded-md shadow-none overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 text-xs text-gray-500 text-left">
              <tr><th className="p-3">Session</th><th className="p-3">Candidats</th><th className="p-3">Dossier</th><th className="p-3 text-right">Actions</th></tr>
            </thead>
            <tbody>
              {rows.map((s) => {
                const b = bilans[s.id] || { manques: [], nb_reussis: 0, nb_candidats: s.nb_candidats };
                return (
                  <tr key={s.id} className="border-t border-gray-100 align-top" data-testid={`caces-archive-${s.id}`}>
                    <td className="p-3">
                      <p className="font-medium">{formatDateFR(s.date_debut)} → {formatDateFR(s.date_fin)}</p>
                      <p className="text-xs text-gray-500">{s.lieu_ville} · Testeur : {(s.testeurs || []).join(", ") || "—"}</p>
                    </td>
                    <td className="p-3 text-xs">{b.nb_candidats} candidat(s) · <span className="text-green-700">{b.nb_reussis} réussite(s)</span></td>
                    <td className="p-3 text-xs">
                      {b.complet ? <span className="text-green-700 font-medium">✓ Complet</span> : (
                        <details>
                          <summary className="cursor-pointer text-amber-700 font-medium">⚠ {b.manques.length} manque(s)</summary>
                          <ul className="mt-1 list-disc pl-4 text-gray-600">{b.manques.map((m) => <li key={m}>{m}</li>)}</ul>
                        </details>
                      )}
                    </td>
                    <td className="p-3">
                      <div className="flex flex-wrap justify-end gap-2">
                        <Button size="sm" variant="outline" disabled={zipping === s.id} onClick={() => zip(s)}>
                          <DownloadSimple size={14} className="mr-1" /> {zipping === s.id ? "…" : "Zip"}
                        </Button>
                        {onOpen && <Button size="sm" onClick={() => onOpen(s.id)} className="bg-[#0a0a0a] hover:bg-[#1a1a1a] text-white">Ouvrir</Button>}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </Card>
      )}
    </div>
  );
}

// Feuille d'émargement papier d'un jour de la session, matin / après-midi
// (demande du 2026-11-16) — GET /caces/sessions/{sid}/emargement.pdf.
function EmargementDownload({ session }) {
  const today = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" });
  const debut = (session.date_debut || "").slice(0, 10);
  const fin = (session.date_fin || session.date_debut || "").slice(0, 10);
  const [jour, setJour] = useState(today >= debut && today <= fin ? today : debut);
  return (
    <div className="flex flex-wrap items-center gap-2 mt-3 pt-3 border-t border-gray-100">
      <label className="text-xs text-gray-600 flex items-center gap-1">
        Émargement du
        <Input type="date" className="w-40 h-8" value={jour} min={debut} max={fin} onChange={(e) => e.target.value && setJour(e.target.value)} />
      </label>
      <Button size="sm" variant="outline" onClick={() => downloadPdf(`/caces/sessions/${session.id}/emargement.pdf?date=${jour}`, `emargement_caces_${jour}.pdf`)}
        data-testid={`caces-emargement-${session.id}`}>
        <FilePdf size={14} className="mr-1" /> Feuille d'émargement (matin / après-midi)
      </Button>
    </div>
  );
}
