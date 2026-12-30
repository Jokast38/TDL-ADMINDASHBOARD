import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "@/lib/api";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { FilePdf, Lock, LockOpen, CheckCircle, XCircle, ClipboardText, SteeringWheel, Archive, Users, Trash } from "@phosphor-icons/react";
import CorrigerIdentite from "@/components/caces/CorrigerIdentite";
import SignatureCandidat from "@/components/caces/SignatureCandidat";
import TheorieEnLigneCard, { EnLigneSuivi } from "@/components/caces/TheorieEnLigne";
import { formatDateFR } from "@/lib/dateFormat";
import { toast } from "sonner";

// Épreuves CACES® R.489 dans l'espace du testeur (demande du 2026-11-10) —
// backend : routers/caces_exam.py, barèmes : core/caces_grilles.py.
// - Théorie : questionnaires papier sur la grille du mois (2026-12-21 : plus
//   de tirage au sort ; le premier testeur du mois la choisit, elle sert à
//   toutes les sessions et à tous les formateurs du mois), générés et
//   téléchargeables le jour de l'examen uniquement, puis correction en
//   cochant les numéros faux de chaque copie.
// - Pratique : grille de l'annexe A3/2 de la catégorie, notée critère par critère.
// - Examen d'adéquation du chariot, chaque jour de test.
// Tous les documents produits sont archivés au nom du testeur.

const errorDetail = async (e, fallback) => {
  const data = e.response?.data;
  if (data instanceof Blob) {
    try { return JSON.parse(await data.text()).detail || fallback; } catch { return fallback; }
  }
  return data?.detail || fallback;
};

export async function downloadPdf(url, filename) {
  try {
    const res = await api.get(url, { responseType: "blob" });
    const href = URL.createObjectURL(res.data);
    const a = document.createElement("a");
    a.href = href;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(href);
  } catch (e) {
    toast.error(await errorDetail(e, "Téléchargement impossible"));
  }
}

const DOC_LABELS = {
  questionnaires: "Questionnaires", corriges: "Corrigés", feuilles_reponses: "Feuilles de réponses", resultat_theorie: "Résultat théorie",
  grille_pratique: "Grille pratique", adequation: "Examen d'adéquation", copie_theorie: "Copie corrigée",
  carte_caces: "Carte CACES", emargement_signe: "Émargement signé (déposé)", autre: "Document déposé",
};

export default function CacesExamPanel({ stage }) {
  const [state, setState] = useState(null);
  const [busy, setBusy] = useState(false);
  const [correcting, setCorrecting] = useState(null);
  const [practicalFor, setPracticalFor] = useState(null);
  const [theorieManuelle, setTheorieManuelle] = useState(null);
  const [grilleChoisie, setGrilleChoisie] = useState("");

  const load = () => api.get(`/caces/sessions/${stage.id}/examen`).then((r) => setState(r.data)).catch(() => setState({ is_caces: false }));
  useEffect(() => { load(); }, [stage.id]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!state?.is_caces) return null;
  const { candidats = [], jour_examen: jourExamen, is_testeur: isTesteur } = state;
  const nbCopies = candidats.filter((c) => c.copie).length;

  const grilleMois = state.grille_mois;
  const libelleMois = state.mois_examen_label || state.mois_examen;

  const generate = async (regenerer = false) => {
    if (!grilleMois && !grilleChoisie) {
      toast.error(`Choisissez d'abord la grille de ${libelleMois}`);
      return;
    }
    if (!grilleMois && !window.confirm(
      `Valider la grille ${grilleChoisie} pour ${libelleMois} ? Elle servira à toutes les sessions CACES du mois, pour tous les testeurs.`)) return;
    setBusy(true);
    try {
      const { data } = await api.post(`/caces/sessions/${stage.id}/theorie/generer`, {
        regenerer, grille: grilleMois ? undefined : grilleChoisie,
      });
      setState(data);
      toast.success("Questionnaires générés — téléchargez-les pour les imprimer");
    } catch (e) {
      toast.error(await errorDetail(e, "Génération impossible"));
    } finally {
      setBusy(false);
    }
  };

  // Équipe / Admin CACES : fixer ou changer la grille du mois.
  const changerGrilleMois = async (numero) => {
    if (!window.confirm(`Mettre la grille ${numero} pour ${libelleMois} ? Les copies déjà générées gardent leur grille.`)) return;
    setBusy(true);
    try {
      await api.put(`/caces/theorie/grille-du-mois/${state.mois_examen}`, { numero });
      toast.success(`Grille ${numero} retenue pour ${libelleMois}`);
      load();
    } catch (e) {
      toast.error(await errorDetail(e, "Changement impossible"));
    } finally {
      setBusy(false);
    }
  };

  // Supprimer entièrement le passage d'un candidat (demande d'Anas du 2026-12-23) :
  // réponses, note, temps et PDF archivés ; la copie redevient vierge.
  const supprimerCopie = async (c) => {
    if (!window.confirm(`Supprimer entièrement la copie de ${c.student_name} ? Ses réponses, sa note, son temps et les PDF archivés de cette copie seront effacés. Il pourra repasser l'épreuve (en ligne ou sur papier).`)) return;
    setBusy(true);
    try {
      await api.delete(`/caces/sessions/${stage.id}/theorie/copies/${c.copie.id}/passage`);
      toast.success("Copie supprimée");
      load();
    } catch (e) {
      toast.error(await errorDetail(e, "Suppression impossible"));
    } finally {
      setBusy(false);
    }
  };

  // Admin CACES / équipe : ouvrir les épreuves avant la fin de la formation (2026-12-14).
  const debloquer = async (debloque) => {
    if (debloque && !window.confirm("Débloquer l'examen dès aujourd'hui ? Les questionnaires, corrigés et la correction deviennent accessibles au testeur jusqu'au jour de l'examen prévu.")) return;
    setBusy(true);
    try {
      await api.put(`/caces/sessions/${stage.id}/deblocage-examen`, { debloque });
      toast.success(debloque ? "Examen débloqué" : "Déblocage annulé");
      load();
    } catch (e) {
      toast.error(await errorDetail(e, "Action impossible"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mt-8 pt-6 border-t border-gray-200 space-y-4" data-testid="caces-exam-panel">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <p className="overline">CACES® R.489</p>
          <h3 className="font-display text-xl font-bold">Épreuves de la session</h3>
          <p className="text-xs text-gray-500 mt-1">
            Examen théorique le {formatDateFR(state.date_examen)} · {candidats.length}/{state.max_candidats} candidat(s)
          </p>
        </div>
        {!isTesteur && (
          <Badge variant="outline" className="text-amber-700 border-amber-300">
            Saisie réservée au testeur CACES de la session
          </Badge>
        )}
      </div>
      {candidats.length > state.max_candidats && (
        <p className="text-xs text-red-600">Attention : plus de {state.max_candidats} candidats sont inscrits sur cette session.</p>
      )}

      <Tabs defaultValue="candidats">
        <TabsList className="flex-wrap h-auto">
          <TabsTrigger value="candidats" data-testid="caces-tab-candidats"><Users size={14} className="mr-1" /> Candidats ({candidats.length})</TabsTrigger>
          <TabsTrigger value="theorie"><ClipboardText size={14} className="mr-1" /> Théorie</TabsTrigger>
          <TabsTrigger value="pratique"><SteeringWheel size={14} className="mr-1" /> Pratique</TabsTrigger>
          <TabsTrigger value="adequation"><CheckCircle size={14} className="mr-1" /> Examen d'adéquation</TabsTrigger>
          <TabsTrigger value="documents"><Archive size={14} className="mr-1" /> Documents ({state.documents.length})</TabsTrigger>
        </TabsList>

        {/* Candidats de la session (2026-12-09) : le formateur ou le testeur
            corrige nom / prénom comme sur la pièce d'identité. */}
        <TabsContent value="candidats" className="space-y-2">
          <p className="text-xs text-gray-500">
            Vérifiez les noms avec les pièces d'identité. Un candidat présent mais absent de cette liste n'est pas rattaché à la session : prévenez l'équipe TDL.
          </p>
          {candidats.map((c) => (
            <Card key={c.inscription_id} className="p-3 border border-gray-200 shadow-none flex flex-wrap items-center justify-between gap-2" data-testid={`caces-candidat-${c.inscription_id}`}>
              <div className="min-w-0">
                <p className="font-medium text-sm">{c.student_name}</p>
                {c.student_email && <p className="text-xs text-gray-400">{c.student_email}</p>}
              </div>
              <CorrigerIdentite stageId={stage.id} candidat={c} onSaved={load} testId={`caces-identite-${c.inscription_id}`} />
            </Card>
          ))}
          {!candidats.length && <p className="text-sm text-gray-500">Aucun candidat rattaché à cette session.</p>}
        </TabsContent>

        <TabsContent value="theorie" className="space-y-3">
          {/* Grille du mois : une seule grille pour toutes les sessions du mois (2026-12-21). */}
          <Card className="p-3 border border-gray-200 shadow-none flex flex-wrap items-center justify-between gap-2 text-sm" data-testid="caces-grille-mois">
            <div>
              <p className="font-medium">
                Grille de {libelleMois} : {grilleMois ? `grille ${grilleMois.numero}` : "pas encore choisie"}
              </p>
              <p className="text-xs text-gray-500">
                {grilleMois
                  ? `Choisie${grilleMois.choisie_par ? ` par ${grilleMois.choisie_par}` : ""}${grilleMois.choisie_le ? ` le ${formatDateFR(grilleMois.choisie_le.slice(0, 10))}` : ""}. La même pour toutes les sessions CACES du mois et tous les testeurs.`
                  : "Le premier testeur qui crée un examen ce mois-ci la choisit ; elle servira ensuite à toutes les sessions du mois."}
              </p>
            </div>
            {state.peut_changer_grille_mois && state.grilles_pretes.length > 0 && (
              <Select value="" onValueChange={changerGrilleMois} disabled={busy}>
                <SelectTrigger className="w-48" data-testid="caces-grille-mois-changer">
                  <SelectValue placeholder={grilleMois ? "Changer la grille" : "Fixer la grille"} />
                </SelectTrigger>
                <SelectContent>
                  {state.grilles_pretes.filter((n) => n !== grilleMois?.numero).map((n) => (
                    <SelectItem key={n} value={n}>Grille {n}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </Card>
          {state.examen_libre_admin && (
            <Card className="p-3 border border-blue-200 bg-blue-50 shadow-none text-sm text-blue-800" data-testid="caces-examen-libre-admin">
              Admin CACES : vous choisissez le jour de l'épreuve théorique. Questionnaires, corrigés et correction sont ouverts
              aujourd'hui (jour prévu : {formatDateFR(state.date_examen)}). Chaque action est enregistrée dans votre activité.
            </Card>
          )}
          {state.examen_debloque_le && jourExamen && (
            <Card className="p-3 border border-amber-200 bg-amber-50 shadow-none flex flex-wrap items-center justify-between gap-2 text-sm text-amber-800" data-testid="caces-examen-debloque">
              <span>Examen débloqué le {formatDateFR(state.examen_debloque_le)}{state.examen_debloque_par ? ` par ${state.examen_debloque_par}` : ""}, avant le jour prévu ({formatDateFR(state.date_examen)}).</span>
              {state.peut_debloquer && (
                <Button size="sm" variant="ghost" disabled={busy} onClick={() => debloquer(false)}>Annuler le déblocage</Button>
              )}
            </Card>
          )}
          {!jourExamen ? (
            <Card className="p-4 border border-gray-200 bg-gray-50 shadow-none flex flex-wrap items-center justify-between gap-2 text-sm text-gray-600">
              <span className="flex items-center gap-2"><Lock size={16} /> Questionnaires disponibles uniquement le jour de l'examen ({formatDateFR(state.date_examen)}).</span>
              {state.peut_debloquer && (
                <Button size="sm" variant="outline" disabled={busy} onClick={() => debloquer(true)} data-testid="caces-debloquer-examen">
                  <LockOpen size={14} className="mr-1" /> Débloquer l'examen maintenant
                </Button>
              )}
            </Card>
          ) : !state.grilles_pretes.length ? (
            <p className="text-sm text-amber-700">Aucune grille de questions n'est encore saisie : l'équipe doit les ajouter sur la page CACES.</p>
          ) : isTesteur && (
            <div className="flex flex-wrap gap-2">
              {!grilleMois && (
                <Select value={grilleChoisie} onValueChange={setGrilleChoisie}>
                  <SelectTrigger className="w-64" data-testid="caces-grille-choix">
                    <SelectValue placeholder={`Choisir la grille de ${libelleMois}`} />
                  </SelectTrigger>
                  <SelectContent>
                    {state.grilles_pretes.map((n) => <SelectItem key={n} value={n}>Grille {n}</SelectItem>)}
                  </SelectContent>
                </Select>
              )}
              <Button onClick={() => generate(false)} disabled={busy || (!grilleMois && !grilleChoisie)} className="bg-[#0a0a0a] hover:bg-[#1a1a1a] text-white" data-testid="caces-generate">
                <ClipboardText size={14} className="mr-1" /> {nbCopies ? "Générer les copies manquantes" : "Générer les questionnaires"}
              </Button>
              {nbCopies > 0 && (
                <>
                  <Button variant="outline" onClick={async () => {
                    // Questionnaires + feuilles de réponses (cases VRAI / FAUX vides) en un clic.
                    await downloadPdf(`/caces/sessions/${stage.id}/theorie/questionnaires.pdf`, "questionnaires_caces.pdf");
                    await downloadPdf(`/caces/sessions/${stage.id}/theorie/feuilles-reponses.pdf`, "feuilles_reponses_caces.pdf");
                  }} data-testid="caces-questionnaires-pdf">
                    <FilePdf size={14} className="mr-1" /> Questionnaires + feuilles de réponses
                  </Button>
                  <Button variant="outline" onClick={() => downloadPdf(`/caces/sessions/${stage.id}/theorie/corriges.pdf`, "corriges_caces.pdf")}>
                    <FilePdf size={14} className="mr-1" /> Corrigés (testeur)
                  </Button>
                  <Button variant="ghost" size="sm" disabled={busy} onClick={() => {
                    if (window.confirm("Refaire les copies non corrigées sur la grille du mois ? Les copies déjà imprimées ne seront plus valables.")) generate(true);
                  }}>
                    Refaire les copies non corrigées
                  </Button>
                </>
              )}
            </div>
          )}
          {jourExamen && state.grilles_pretes.length > 0 && (
            <TheorieEnLigneCard stage={stage} state={state} isTesteur={isTesteur} onChange={load} />
          )}
          <div className="space-y-2">
            {candidats.map((c) => {
              const r = c.copie?.resultat;
              return (
                <Card key={c.inscription_id} className="p-3 border border-gray-200 shadow-none flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="font-medium text-sm">{c.student_name}</p>
                    <p className="text-xs text-gray-500">
                      {c.copie ? `Copie n°${c.copie.numero_copie} · grille ${c.copie.grille}` : "Pas encore de copie"}
                      {r?.rattrapages?.length ? ` · rattrapage : ${r.rattrapages.length} question(s)` : ""}
                    </p>
                    <EnLigneSuivi stage={stage} candidat={c} isTesteur={isTesteur} onChange={load} />
                  </div>
                  <div className="flex items-center gap-2">
                    {r && (
                      <Badge className={r.passed ? "bg-green-100 text-green-700 hover:bg-green-100" : "bg-red-100 text-red-700 hover:bg-red-100"}>
                        {r.passed ? "Réussie" : "Échouée"} — {r.bonnes}/{r.total} ({r.pct} %)
                      </Badge>
                    )}
                    {!r && c.theorie_hors_copie && (
                      <Badge className={c.theorie_hors_copie.passed ? "bg-green-100 text-green-700 hover:bg-green-100" : "bg-red-100 text-red-700 hover:bg-red-100"}
                        title={`${SOURCE_THEORIE[c.theorie_hors_copie.source] || "Saisie hors copie"}${c.theorie_hors_copie.testeur_name ? ` par ${c.theorie_hors_copie.testeur_name}` : ""}${c.theorie_hors_copie.motif ? ` — ${c.theorie_hors_copie.motif}` : ""}`}
                        data-testid={`caces-theorie-hors-copie-${c.inscription_id}`}>
                        Théorie {c.theorie_hors_copie.passed ? "réussie" : "échouée"}{c.theorie_hors_copie.pct != null ? ` (${c.theorie_hors_copie.pct} %)` : ""}
                        {c.theorie_hors_copie.date ? ` le ${formatDateFR(c.theorie_hors_copie.date)}` : ""} · hors copie
                      </Badge>
                    )}
                    {isTesteur && !r && (
                      <Button size="sm" variant="ghost" onClick={() => setTheorieManuelle(c)} data-testid={`caces-theorie-manuelle-${c.inscription_id}`}>
                        {c.theorie_hors_copie ? "Modifier la théorie" : "Théorie passée sur papier"}
                      </Button>
                    )}
                    {c.copie?.copie_pdf && (
                      <Button size="sm" variant="ghost" onClick={() => downloadPdf(`/caces/sessions/${stage.id}/theorie/copies/${c.copie.id}/copie.pdf`, `copie_corrigee_${c.copie.numero_copie}.pdf`)}>
                        <FilePdf size={14} className="mr-1" /> Copie corrigée
                      </Button>
                    )}
                    {isTesteur && c.copie && (
                      <Button size="sm" variant="outline" onClick={() => setCorrecting(c)} data-testid={`caces-correct-${c.inscription_id}`}>
                        {r ? (r.source === "en_ligne" ? "Rattrapage / correction" : "Modifier la correction") : "Corriger la copie"}
                      </Button>
                    )}
                    {isTesteur && (r || c.copie?.en_ligne?.debut_le) && (
                      <Button size="sm" variant="ghost" disabled={busy} className="text-red-600 hover:text-red-700 hover:bg-red-50"
                        onClick={() => supprimerCopie(c)} data-testid={`caces-supprimer-copie-${c.inscription_id}`}>
                        <Trash size={14} className="mr-1" /> Supprimer la copie
                      </Button>
                    )}
                  </div>
                </Card>
              );
            })}
            {!candidats.length && <p className="text-sm text-gray-500">Aucun candidat inscrit.</p>}
          </div>
        </TabsContent>

        <TabsContent value="pratique" className="space-y-2">
          {candidats.map((c) => (
            <Card key={c.inscription_id} className="p-3 border border-gray-200 shadow-none">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-medium text-sm">{c.student_name}</p>
                {isTesteur && (
                  <Button size="sm" variant="outline" onClick={() => setPracticalFor(c)} data-testid={`caces-practical-${c.inscription_id}`}>
                    <SteeringWheel size={14} className="mr-1" /> Noter une épreuve pratique
                  </Button>
                )}
              </div>
              <div className="flex flex-wrap gap-1 mt-2">
                {c.pratiques.map((p) => (
                  <Badge key={p.id} className={p.passed ? "bg-green-100 text-green-700 hover:bg-green-100" : "bg-red-100 text-red-700 hover:bg-red-100"}>
                    Cat. {p.category} : {p.passed ? "réussie" : "échouée"} ({p.total}/100) — {formatDateFR(p.date)}
                  </Badge>
                ))}
                {!c.pratiques.length && <span className="text-xs text-gray-400">Aucune épreuve pratique notée</span>}
              </div>
            </Card>
          ))}
        </TabsContent>

        <TabsContent value="adequation">
          <AdequationForm stage={stage} state={state} isTesteur={isTesteur} onSaved={load} />
        </TabsContent>

        <TabsContent value="documents">
          <DocumentsList documents={state.documents} />
        </TabsContent>
      </Tabs>

      <CorrectionDialog stage={stage} candidat={correcting} onClose={() => setCorrecting(null)} onSaved={load} />
      <TheorieManuelleDialog stage={stage} candidat={theorieManuelle} onClose={() => setTheorieManuelle(null)} onSaved={load} />
      <PracticalDialog stage={stage} candidat={practicalFor} categories={state.categories} onClose={() => setPracticalFor(null)} onSaved={load} />
    </div>
  );
}

export function DocumentsList({ documents }) {
  if (!documents?.length) return <p className="text-sm text-gray-500">Aucun document archivé.</p>;
  return (
    <div className="space-y-1">
      {documents.map((d) => (
        <div key={d.id} className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-100 py-2">
          <div className="min-w-0">
            <p className="text-sm truncate">{d.titre}</p>
            <p className="text-xs text-gray-500">
              {DOC_LABELS[d.type] || d.type} · {formatDateFR(d.date)} · {d.testeur_name}
              {d.formation_titre ? ` · ${d.formation_titre}` : ""}
            </p>
          </div>
          <Button size="sm" variant="ghost" onClick={() => downloadPdf(`/caces/documents/${d.id}/download`, `${d.date}_${d.type}.${d.extension || "pdf"}`)}>
            <FilePdf size={14} className="mr-1" /> {(d.extension || "pdf").toUpperCase()}
          </Button>
        </div>
      ))}
    </div>
  );
}

const SOURCE_THEORIE = {
  declaration_testeur: "Déclarée par le testeur", saisie: "Saisie manuelle", saisie_testeur: "Saisie par le testeur",
  copie: "Copie corrigée", en_ligne: "Passée en ligne",
};

// Théorie passée sur papier avant la mise en place des copies (demande d'Anas
// du 2026-12-23, cas de M. Traoré) : le testeur saisit ou corrige le résultat
// sans copie. Motif obligatoire ; l'ancienne valeur est archivée (journal CACES).
function TheorieManuelleDialog({ stage, candidat, onClose, onSaved }) {
  const t = candidat?.theorie_hors_copie;
  const [passed, setPassed] = useState("oui");
  const [date, setDate] = useState("");
  const [pct, setPct] = useState("");
  const [motif, setMotif] = useState("");
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (!candidat) return;
    setPassed(t && !t.passed ? "non" : "oui");
    setDate(t?.date || new Date().toISOString().slice(0, 10));
    setPct(t?.pct != null ? String(t.pct) : "");
    setMotif("");
  }, [candidat]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!candidat) return null;
  const save = async () => {
    setSaving(true);
    try {
      await api.put(`/caces/sessions/${stage.id}/theorie/candidats/${candidat.inscription_id}/resultat`, {
        passed: passed === "oui", date, pct: pct === "" ? null : Number(pct), motif,
      });
      toast.success("Théorie enregistrée");
      onSaved();
      onClose();
    } catch (e) {
      toast.error(await errorDetail(e, "Enregistrement impossible"));
    } finally {
      setSaving(false);
    }
  };
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle>Théorie de {candidat.student_name}</DialogTitle></DialogHeader>
        <div className="space-y-3 text-sm">
          <p className="text-xs text-gray-500">
            Pour une théorie passée sur papier sans la copie de cette session. Si le candidat a sa copie, utilisez plutôt « Corriger la copie ».
            {t ? ` Actuellement : ${t.passed ? "réussie" : "échouée"}${t.date ? ` le ${formatDateFR(t.date)}` : ""} (${SOURCE_THEORIE[t.source] || "hors copie"}${t.testeur_name ? `, ${t.testeur_name}` : ""}).` : ""}
          </p>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="text-xs font-medium">Résultat</label>
              <Select value={passed} onValueChange={setPassed}>
                <SelectTrigger data-testid="caces-theorie-manuelle-resultat"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="oui">Réussie</SelectItem>
                  <SelectItem value="non">Échouée</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div>
              <label className="text-xs font-medium">Date de l'épreuve</label>
              <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
            </div>
          </div>
          <div>
            <label className="text-xs font-medium">Note en % (facultatif)</label>
            <Input type="number" min={0} max={100} value={pct} onChange={(e) => setPct(e.target.value)} placeholder="ex. 85" />
          </div>
          <div>
            <label className="text-xs font-medium">Motif (obligatoire)</label>
            <Textarea value={motif} onChange={(e) => setMotif(e.target.value)} rows={2}
              placeholder="ex. Théorie passée sur papier le 22/12, avant la mise en place des copies" data-testid="caces-theorie-manuelle-motif" />
          </div>
          <p className="text-xs text-gray-400">Enregistré dans votre activité ; l'ancienne valeur est archivée.</p>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={onClose}>Annuler</Button>
            <Button onClick={save} disabled={saving || !date || motif.trim().length < 3} className="bg-[#0a0a0a] hover:bg-[#1a1a1a] text-white" data-testid="caces-theorie-manuelle-save">
              Enregistrer
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function CorrectionDialog(props) {
  if (!props.candidat) return null;
  return props.candidat.copie?.officielle ? <TrueFalseCorrection {...props} /> : <ErrorsCorrection {...props} />;
}

// Copie d'une grille officielle R.489 (2026-11-19) : le testeur recopie les
// cases cochées par le candidat, VRAI ou FAUX, question par question, dans
// l'ordre de la grille papier ; les erreurs et la note sont calculées, et la
// copie corrigée est regénérée en PDF (croix du candidat, erreurs entourées).
function TrueFalseCorrection({ stage, candidat, onClose, onSaved }) {
  const copie = candidat.copie;
  const [grille, setGrille] = useState(null);
  const [answers, setAnswers] = useState({});
  const [result, setResult] = useState(copie?.resultat || null);
  // Rattrapage (2026-12-14) : questions manquées que le testeur accorde (numéros de la copie).
  const [accordees, setAccordees] = useState(new Set(copie?.resultat?.rattrapages || []));
  const [saving, setSaving] = useState(false);
  // Signature du candidat (2026-12-29) : sur l'appareil du testeur, à la fin de l'épreuve.
  const sigRef = useRef(null);
  const [signature, setSignature] = useState(null);
  const [resigner, setResigner] = useState(false);

  useEffect(() => {
    api.get(`/caces/sessions/${stage.id}/theorie/copies/${copie.id}/grille`)
      .then((r) => { setGrille(r.data); setAnswers(r.data.reponses || {}); setSignature(r.data.signature_candidat || null); })
      .catch((e) => toast.error(e.response?.data?.detail || "Copie non chargée"));
  }, [stage.id, copie.id]);

  const total = (grille?.themes || []).reduce((n, t) => n + t.questions.length, 0);
  const filled = Object.values(answers).filter((v) => v === true || v === false).length;
  const set = (key, value) => setAnswers((a) => ({ ...a, [key]: a[key] === value ? null : value }));
  const libelles = Object.fromEntries((grille?.themes || []).flatMap((t) => t.questions.map((q) => [q.key, `Thème ${t.num} · Q${q.numero}`])));
  const manquees = Object.entries(result?.cles_erreurs || {}).map(([n, key]) => ({ n: Number(n), label: libelles[key] || `Question ${n}` }));
  const accorder = (n) => setAccordees((s) => { const x = new Set(s); x.has(n) ? x.delete(n) : x.add(n); return x; });

  // Enregistrée avant la correction : la copie corrigée archivée porte la signature.
  const enregistrerSignature = async () => {
    const dataUrl = sigRef.current?.dataUrl();
    if (!dataUrl) return false;
    await api.put(`/caces/sessions/${stage.id}/theorie/copies/${copie.id}/signature`, { signature_data_url: dataUrl });
    setSignature(dataUrl);
    setResigner(false);
    return true;
  };

  const signerSeulement = async () => {
    setSaving(true);
    try {
      if (await enregistrerSignature()) toast.success("Signature du candidat enregistrée sur la copie");
      else toast.error("Faites signer le candidat dans le cadre");
      onSaved();
    } catch (e) {
      toast.error(await errorDetail(e, "Signature non enregistrée"));
    } finally {
      setSaving(false);
    }
  };

  const save = async () => {
    if (filled < total && !window.confirm(`${total - filled} question(s) sans réponse : elles compteront comme fausses. Enregistrer quand même ?`)) return;
    if (!signature && !sigRef.current?.dataUrl()
      && !window.confirm("Le candidat n'a pas signé sa copie. Enregistrer la correction sans sa signature ?")) return;
    setSaving(true);
    try {
      await enregistrerSignature();
      const { data } = await api.post(`/caces/sessions/${stage.id}/theorie/copies/${copie.id}/correction`, { reponses: answers, rattrapages: [...accordees] });
      setResult(data);
      setAccordees(new Set(data.rattrapages || []));
      toast.success(data.passed ? "Théorie réussie — copie corrigée enregistrée" : "Théorie échouée — copie corrigée enregistrée");
      onSaved();
    } catch (e) {
      toast.error(await errorDetail(e, "Correction non enregistrée"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-3xl max-h-[92vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="font-display">
            Correction — {candidat.student_name} (copie n°{copie.numero_copie}, grille {copie.grille})
          </DialogTitle>
        </DialogHeader>
        <p className="text-sm text-gray-600">
          Recopiez les cases cochées par le candidat sur sa grille papier : <b>VRAI</b> ou <b>FAUX</b> pour chaque question.
          {" "}{filled}/{total} réponse(s) saisie(s). Une question laissée vide compte comme fausse.
        </p>
        {!grille ? <p className="text-sm text-gray-400">Chargement…</p> : (
          <div className="space-y-4" data-testid="caces-correction-vf">
            {grille.themes.map((t) => (
              <div key={t.num}>
                <p className="text-xs font-semibold bg-[#17375e] text-white px-2 py-1 rounded-t">THÈME {t.num} : {t.label.toUpperCase()}</p>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-4 border border-t-0 border-gray-200 rounded-b p-2">
                  {t.questions.map((q) => (
                    <div key={q.key} className="flex items-center justify-between gap-2 py-0.5 border-b border-dashed border-gray-100">
                      <span className="text-sm font-medium w-8 text-right">{q.numero}</span>
                      <div className="flex gap-1">
                        {[[true, "VRAI"], [false, "FAUX"]].map(([v, label]) => (
                          <button key={label} type="button" onClick={() => set(q.key, v)} data-testid={`caces-vf-${q.key}-${label}`}
                            className={`text-[11px] font-semibold w-12 h-7 rounded border ${answers[q.key] === v
                              ? "bg-[#0052CC] text-white border-[#0052CC]" : "bg-white text-gray-500 border-gray-200 hover:bg-gray-50"}`}>
                            {label}
                          </button>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
        {result && (
          <Card className={`p-3 shadow-none border ${result.passed ? "border-green-300 bg-green-50" : "border-red-300 bg-red-50"}`}>
            <p className="font-medium text-sm">{result.passed ? "Favorable" : "Défavorable"} — {result.bonnes}/{result.total}</p>
            {Object.values(result.par_theme || {}).map((t) => (
              <p key={t.label} className="text-xs">{t.label} : {t.bonnes}/{t.total}{t.pct !== null && t.pct < 50 ? " — sous la moyenne" : ""}</p>
            ))}
            {manquees.length > 0 && (
              <div className="mt-2" data-testid="caces-rattrapage">
                <p className="text-xs text-gray-700">
                  <b>Rattrapage</b> — touchez une question manquée de peu pour l'accorder, puis « Enregistrer la correction ».
                </p>
                <div className="flex flex-wrap gap-1 mt-1">
                  {manquees.map(({ n, label }) => (
                    <button key={n} type="button" onClick={() => accorder(n)} data-testid={`caces-rattraper-${n}`}
                      className={`text-[11px] px-2 h-7 rounded border ${accordees.has(n) ? "bg-amber-500 text-white border-amber-500" : "bg-white text-red-700 border-red-300 hover:bg-red-50"}`}>
                      {label}{accordees.has(n) ? " — accordée" : ""}
                    </button>
                  ))}
                </div>
              </div>
            )}
            <Button size="sm" variant="outline" className="mt-2"
              onClick={() => downloadPdf(`/caces/sessions/${stage.id}/theorie/copies/${copie.id}/copie.pdf`, `copie_corrigee_${copie.numero_copie}.pdf`)}>
              <FilePdf size={14} className="mr-1" /> Copie corrigée (PDF)
            </Button>
          </Card>
        )}
        {grille && (
          <Card className="p-3 shadow-none border border-gray-200" data-testid="caces-signature-candidat">
            {signature && !resigner ? (
              <div className="flex items-end justify-between gap-3">
                <div>
                  <p className="text-sm font-medium">Signature du candidat</p>
                  <img src={signature} alt="Signature du candidat" className="h-20 mt-1 border border-gray-100 rounded bg-white" />
                </div>
                <Button size="sm" variant="ghost" onClick={() => setResigner(true)}>Refaire la signature</Button>
              </div>
            ) : (
              <>
                <SignatureCandidat ref={sigRef} label="Signature du candidat — à faire signer à la fin de l'épreuve" />
                <p className="text-xs text-gray-500">Elle est reportée dans la case « Signature du candidat » de la copie corrigée.</p>
                {result && (
                  <Button size="sm" variant="outline" className="mt-2" disabled={saving} onClick={signerSeulement} data-testid="caces-signature-save">
                    Enregistrer la signature
                  </Button>
                )}
              </>
            )}
          </Card>
        )}
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onClose}>Fermer</Button>
          <Button onClick={save} disabled={saving || !grille} className="bg-[#0a0a0a] hover:bg-[#1a1a1a] text-white" data-testid="caces-correction-save">
            Enregistrer la correction
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function ErrorsCorrection({ stage, candidat, onClose, onSaved }) {
  const copie = candidat?.copie;
  const [wrong, setWrong] = useState(new Set());
  // Rattrapage (2026-12-14) : erreurs que le testeur accorde (comptées justes).
  const [accordees, setAccordees] = useState(new Set());
  const [result, setResult] = useState(null);
  const [saving, setSaving] = useState(false);
  const total = copie?.nb_questions || 0;

  useEffect(() => {
    const ratt = copie?.resultat?.rattrapages || [];
    setWrong(new Set([...(copie?.resultat?.erreurs || []), ...ratt]));
    setAccordees(new Set(ratt));
    setResult(copie?.resultat || null);
  }, [copie]);

  if (!candidat) return null;
  // Un toucher : erreur ; deuxième toucher : accordée (rattrapage) ; troisième : juste.
  const toggle = (n) => {
    if (!wrong.has(n)) {
      setWrong((s) => new Set(s).add(n));
    } else if (!accordees.has(n)) {
      setAccordees((s) => new Set(s).add(n));
    } else {
      setWrong((s) => { const x = new Set(s); x.delete(n); return x; });
      setAccordees((s) => { const x = new Set(s); x.delete(n); return x; });
    }
  };
  const nbErreurs = wrong.size - accordees.size;

  const save = async () => {
    setSaving(true);
    try {
      const { data } = await api.post(`/caces/sessions/${stage.id}/theorie/copies/${copie.id}/correction`, { erreurs: [...wrong], rattrapages: [...accordees] });
      setResult(data);
      toast.success(data.passed ? "Théorie réussie — résultat enregistré" : "Théorie échouée — résultat enregistré");
      onSaved();
    } catch (e) {
      toast.error(await errorDetail(e, "Correction non enregistrée"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="font-display">Correction — {candidat.student_name} (copie n°{copie.numero_copie})</DialogTitle>
        </DialogHeader>
        <p className="text-sm text-gray-600">
          Avec le corrigé de cette copie, touchez les numéros des réponses <b>fausses ou absentes</b>. Touchez une deuxième fois pour
          <b> accorder</b> une réponse manquée de peu (rattrapage, en orange), une troisième fois pour annuler.
          {" "}{nbErreurs} erreur(s){accordees.size ? `, ${accordees.size} accordée(s)` : ""} — {total - nbErreurs}/{total} bonnes réponses.
        </p>
        <div className="grid grid-cols-10 gap-1">
          {Array.from({ length: total }, (_, i) => i + 1).map((n) => (
            <button
              key={n} type="button" onClick={() => toggle(n)}
              className={`h-9 rounded text-sm font-medium border ${accordees.has(n) ? "bg-amber-500 text-white border-amber-500"
                : wrong.has(n) ? "bg-red-600 text-white border-red-600" : "bg-white border-gray-200 hover:bg-gray-50"}`}
            >
              {n}
            </button>
          ))}
        </div>
        {result && (
          <Card className={`p-3 shadow-none border ${result.passed ? "border-green-300 bg-green-50" : "border-red-300 bg-red-50"}`}>
            <p className="font-medium text-sm">{result.passed ? "Réussite" : "Échec"} — {result.pct} % ({result.bonnes}/{result.total})</p>
            {Object.values(result.par_theme || {}).map((t) => (
              <p key={t.label} className="text-xs">{t.label} : {t.bonnes}/{t.total}{t.pct !== null && t.pct < 50 ? " — sous la moyenne" : ""}</p>
            ))}
          </Card>
        )}
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onClose}>Fermer</Button>
          <Button onClick={save} disabled={saving} className="bg-[#0a0a0a] hover:bg-[#1a1a1a] text-white">Enregistrer la correction</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

// Durée saisie par le testeur (« 4 min », « 4 », « 4:30 », « 1h05 », « 90 s ») → minutes.
export function minutesDe(texte) {
  const s = String(texte || "").trim().toLowerCase().replace(",", ".");
  if (!s) return null;
  let m = s.match(/^(\d+)\s*h\s*(\d+)?/);
  if (m) return Number(m[1]) * 60 + Number(m[2] || 0);
  m = s.match(/^(\d+):(\d{1,2})$/);
  if (m) return Number(m[1]) + Number(m[2]) / 60;
  m = s.match(/^(\d+(?:\.\d+)?)\s*(s|sec|secondes?)$/);
  if (m) return Number(m[1]) / 60;
  m = s.match(/^(\d+(?:\.\d+)?)\s*(min|mn|m|minutes?)?$/);
  return m ? Number(m[1]) : null;
}

// Heure de fin proposée = début + T1 + T2 + T3 (2026-12-14), arrondie à la minute supérieure.
export function heureFinProposee(debut, temps) {
  const mins = temps.map(minutesDe).filter((v) => v !== null);
  if (!/^\d{1,2}:\d{2}$/.test(debut || "") || !mins.length) return null;
  const [h, mn] = debut.split(":").map(Number);
  const fin = (h * 60 + mn + Math.ceil(mins.reduce((a, b) => a + b, 0))) % (24 * 60);
  return `${String(Math.floor(fin / 60)).padStart(2, "0")}:${String(fin % 60).padStart(2, "0")}`;
}

function PracticalDialog({ stage, candidat, categories, onClose, onSaved }) {
  const [category, setCategory] = useState("");
  const [grille, setGrille] = useState(null);
  const [notes, setNotes] = useState({});
  const [chariot, setChariot] = useState("");
  const [observations, setObservations] = useState("");
  // Fiche officielle TDL : horaires et temps des 3 séquences (prise de poste, conduite + manœuvres, fin de poste).
  const [horaires, setHoraires] = useState({ heure_debut: "", heure_fin: "", T1: "", T2: "", T3: "" });
  // Tant que le testeur ne tape pas lui-même l'heure de fin, elle suit début + T1 + T2 + T3.
  const [finAuto, setFinAuto] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setCategory(""); setGrille(null); setNotes({}); setChariot(""); setObservations("");
    setHoraires({ heure_debut: "", heure_fin: "", T1: "", T2: "", T3: "" });
    setFinAuto(true);
  }, [candidat]);
  const majHoraires = (patch) => setHoraires((h) => {
    const next = { ...h, ...patch };
    const prop = finAuto ? heureFinProposee(next.heure_debut, [next.T1, next.T2, next.T3]) : null;
    return prop ? { ...next, heure_fin: prop } : next;
  });
  useEffect(() => {
    if (!category) return;
    api.get(`/caces/grilles-pratiques/${category}`).then((r) => { setGrille(r.data); setNotes({}); }).catch(() => toast.error("Grille non chargée"));
  }, [category]);

  // Calcul en direct, mêmes règles que le serveur (core/caces_grilles.py:score_pratique).
  // Temps maximum dépassé sur T1, T2 ou T3 : échec, même à 70 points ou plus (2026-12-22).
  const tempsDepasses = useMemo(() => {
    const ref = grille?.temps_reference;
    if (!ref) return [];
    return ["T1", "T2", "T3"].filter((k) => {
      const m = minutesDe(horaires[k]);
      return ref[k] && m !== null && m > ref[k].max;
    });
  }, [grille, horaires]);
  const live = useMemo(() => {
    if (!grille) return null;
    return grille.volets.map((v, vi) => {
      let total = 0;
      const zeros = [];
      const themes = v.themes.map((t) => {
        let note = 0;
        t.points.forEach((p) => {
          const ps = p.criteres.reduce((s, c) => s + (Number(notes[`${vi}:${c.id}`]) || 0), 0);
          if (ps <= 0) zeros.push(p.n);
          note += ps;
        });
        total += note;
        return { titre: t.titre, note, max: t.max, ok: note >= t.max / 2 };
      });
      return { total, themes, zeros, passed: total >= 70 && themes.every((t) => t.ok) && !zeros.length && !tempsDepasses.length };
    });
  }, [grille, notes, tempsDepasses]);

  if (!candidat) return null;
  // Points entiers uniquement, pas de demi-point (Admin CACES, 2026-12-22).
  const setNote = (key, max, value) => {
    const v = value === "" ? "" : Math.max(0, Math.min(max, Math.round(Number(value) || 0)));
    setNotes((n) => ({ ...n, [key]: v }));
  };
  // Temps de référence de la fiche officielle (1B, 3, 5) : réf. et maximum (130 %).
  const tempsRef = grille?.temps_reference || null;
  const depasse = (k) => tempsDepasses.includes(k);
  const fmtMin = (v) => `${String(v).replace(".", ",")} min`;
  const fillMax = () => {
    const all = {};
    grille.volets.forEach((v, vi) => v.themes.forEach((t) => t.points.forEach((p) => p.criteres.forEach((c) => { all[`${vi}:${c.id}`] = c.max; }))));
    setNotes(all);
  };

  const save = async () => {
    setSaving(true);
    try {
      const clean = Object.fromEntries(Object.entries(notes).map(([k, v]) => [k, Number(v) || 0]));
      const { data } = await api.post(`/caces/sessions/${stage.id}/pratique`, {
        inscription_id: candidat.inscription_id, category, notes: clean, chariot: chariot || null, observations: observations || null,
        heure_debut: horaires.heure_debut || null, heure_fin: horaires.heure_fin || null,
        temps: { T1: horaires.T1, T2: horaires.T2, T3: horaires.T3 },
      });
      toast.success(data.passed ? `Pratique cat. ${category} réussie (${data.total}/100)`
        : `Pratique cat. ${category} échouée (${data.total}/100${data.temps_depasses?.length ? `, temps max dépassé : ${data.temps_depasses.join(", ")}` : ""})`);
      onSaved();
      onClose();
    } catch (e) {
      toast.error(await errorDetail(e, "Évaluation non enregistrée"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-3xl max-h-[92vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="font-display">Épreuve pratique — {candidat.student_name}</DialogTitle>
        </DialogHeader>
        <div className="grid sm:grid-cols-2 gap-3">
          <Select value={category} onValueChange={setCategory}>
            <SelectTrigger data-testid="caces-practical-category"><SelectValue placeholder="Catégorie" /></SelectTrigger>
            <SelectContent>{categories.map((c) => <SelectItem key={c} value={c}>Catégorie {c}</SelectItem>)}</SelectContent>
          </Select>
          <Input placeholder="Chariot utilisé (marque, modèle, n°)" value={chariot} onChange={(e) => setChariot(e.target.value)} />
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2" data-testid="caces-practical-horaires">
          <label className="text-[11px] text-gray-500">Début
            <Input type="time" value={horaires.heure_debut} onChange={(e) => majHoraires({ heure_debut: e.target.value })} />
          </label>
          <label className="text-[11px] text-gray-500">Fin{finAuto && horaires.heure_fin ? " (calculée)" : ""}
            <Input type="time" value={horaires.heure_fin} data-testid="caces-practical-fin"
              onChange={(e) => { setFinAuto(!e.target.value); setHoraires({ ...horaires, heure_fin: e.target.value }); }} />
          </label>
          {[["T1", "T1 prise de poste"], ["T2", "T2 conduite + manœuvres"], ["T3", "T3 fin de poste"]].map(([k, label]) => (
            <label key={k} className="text-[11px] text-gray-500">{label}
              <Input placeholder="ex. 4 min" value={horaires[k]} onChange={(e) => majHoraires({ [k]: e.target.value })}
                className={depasse(k) ? "border-red-400" : ""} data-testid={`caces-practical-${k}`} />
              {tempsRef?.[k] && (
                <span className={`block mt-0.5 ${depasse(k) ? "text-red-600 font-medium" : "text-gray-400"}`} data-testid={`caces-practical-ref-${k}`}>
                  Réf. {fmtMin(tempsRef[k].reference)} · max {fmtMin(tempsRef[k].max)}{depasse(k) ? " — dépassé" : ""}
                </span>
              )}
            </label>
          ))}
        </div>
        <p className="text-[11px] text-gray-400 -mt-1">
          L'heure de fin est proposée automatiquement : début + T1 + T2 + T3 (ex. « 4 min », « 4:30 », « 1h05 »). Vous pouvez la corriger.
          {tempsRef ? " Temps maximum = 130 % du temps de référence de la fiche officielle : un seul temps maximum dépassé et l'épreuve est échouée." : ""}
        </p>
        {["T1", "T2", "T3"].some(depasse) && (
          <p className="text-xs text-red-600" data-testid="caces-practical-temps-depasse">
            Temps maximum de la fiche officielle dépassé : {tempsDepasses.join(", ")} — épreuve échouée, même à 70 points ou plus.
          </p>
        )}
        {grille && (
          <>
            <p className="text-xs text-gray-500">{grille.libelle}</p>
            <Button variant="ghost" size="sm" onClick={fillMax} className="self-start">Tout mettre au maximum, puis retirer les points</Button>
            {grille.volets.map((v, vi) => (
              <div key={vi} className="space-y-3">
                {v.titre && <p className="font-semibold text-sm">{v.titre}</p>}
                {v.themes.map((t, ti) => (
                  <div key={t.titre} className="border border-gray-200 rounded-md">
                    <div className="flex justify-between bg-gray-50 px-3 py-2 text-sm font-medium">
                      <span>{t.titre}</span>
                      <span className={live[vi].themes[ti].ok ? "text-green-700" : "text-red-600"}>{live[vi].themes[ti].note} / {t.max}</span>
                    </div>
                    {t.points.map((p) => (
                      <div key={p.n} className="px-3 py-2 border-t border-gray-100">
                        <p className={`text-xs font-semibold ${live[vi].zeros.includes(p.n) ? "text-red-600" : ""}`}>{p.n}. {p.titre}</p>
                        {p.criteres.map((c) => (
                          <div key={c.id} className="flex items-center justify-between gap-3 mt-1">
                            <p className="text-xs text-gray-700">{c.label}</p>
                            <div className="flex items-center gap-1 shrink-0">
                              <Input
                                type="number" min={0} max={c.max} step="1" inputMode="numeric"
                                className="w-16 h-8 text-center" value={notes[`${vi}:${c.id}`] ?? ""}
                                onChange={(e) => setNote(`${vi}:${c.id}`, c.max, e.target.value)}
                              />
                              <span className="text-xs text-gray-500 w-6">/{c.max}</span>
                            </div>
                          </div>
                        ))}
                      </div>
                    ))}
                  </div>
                ))}
                <div className={`p-3 rounded-md text-sm font-medium ${live[vi].passed ? "bg-green-50 text-green-700" : "bg-red-50 text-red-700"}`}>
                  {live[vi].passed ? <CheckCircle size={16} className="inline mr-1" /> : <XCircle size={16} className="inline mr-1" />}
                  Total {live[vi].total} / 100 {live[vi].passed ? "— réussite" : "— échec"}
                  {live[vi].zeros.length > 0 && ` (note nulle au point ${live[vi].zeros.join(", ")})`}
                  {tempsDepasses.length > 0 && ` (temps maximum dépassé : ${tempsDepasses.join(", ")})`}
                </div>
              </div>
            ))}
            <Textarea placeholder="Observations (facultatif)" value={observations} onChange={(e) => setObservations(e.target.value)} />
          </>
        )}
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onClose}>Annuler</Button>
          <Button onClick={save} disabled={!grille || saving} className="bg-[#0a0a0a] hover:bg-[#1a1a1a] text-white">Enregistrer et archiver</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

// Examen d'adéquation sur le document officiel TDL 4.5.2 (2026-11-19) : à
// remplir chaque jour de test, en début de journée. Le testeur coche les
// catégories du jour ; seules les vérifications de ces catégories sont
// proposées (zone d'évolution, charges, palettier, camion) avec les documents
// de chaque machine. Le document est regénéré à l'identique, cases cochées.
function AdequationForm({ stage, state, isTesteur, onSaved }) {
  const items = state.adequation_officielle || [];
  const [cases, setCases] = useState(new Set());
  const [observations, setObservations] = useState("");
  const [saving, setSaving] = useState(false);
  const today = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" });
  const todayEntries = state.adequations.filter((a) => a.date === today);
  const categories = items.filter((c) => c.section === "categories");
  const selectedCats = categories.filter((c) => cases.has(c.key)).map((c) => c.categories[0]);
  const required = items.filter((c) => c.section === "documents"
    || (c.section !== "categories" && c.categories.some((cat) => selectedCats.includes(cat))));
  const missing = required.filter((c) => !cases.has(c.key));
  const sections = required.reduce((acc, c) => { (acc[c.section_label] = acc[c.section_label] || []).push(c); return acc; }, {});
  const toggle = (key) => setCases((x) => { const n = new Set(x); n.has(key) ? n.delete(key) : n.add(key); return n; });

  const save = async (conforme) => {
    setSaving(true);
    try {
      await api.post(`/caces/sessions/${stage.id}/adequation`, { cases: [...cases], conforme, observations });
      toast.success("Examen d'adéquation enregistré — document archivé");
      setCases(new Set());
      setObservations("");
      onSaved();
    } catch (e) {
      toast.error(await errorDetail(e, "Non enregistré"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className={`p-3 rounded-md text-sm ${todayEntries.length ? "bg-green-50 text-green-700" : "bg-amber-50 text-amber-800"}`}>
        {todayEntries.length
          ? `Examen d'adéquation fait aujourd'hui (${todayEntries.map((a) => a.categories || a.chariot_modele || a.chariot_numero).join(" ; ")}).`
          : "À faire chaque jour de test, en début de journée, avant les épreuves pratiques."}
      </div>
      {isTesteur && (
        <Card className="p-4 border border-gray-200 shadow-none space-y-4" data-testid="caces-adequation-form">
          <div>
            <p className="text-sm font-semibold mb-1">1. Catégories testées aujourd'hui</p>
            <div className="grid sm:grid-cols-2 gap-x-4">
              {categories.map((c) => (
                <label key={c.key} className="flex items-start gap-2 py-1 text-sm cursor-pointer">
                  <Checkbox checked={cases.has(c.key)} onCheckedChange={() => toggle(c.key)} className="mt-0.5" data-testid={`caces-adeq-${c.key}`} />
                  {c.label}
                </label>
              ))}
            </div>
          </div>
          {selectedCats.length > 0 && (
            <div>
              <p className="text-sm font-semibold mb-1">2. Vérifications du site et du matériel ({missing.length ? `${missing.length} restante(s)` : "tout est coché"})</p>
              {Object.entries(sections).map(([label, list]) => (
                <div key={label} className="mb-2">
                  <p className="text-xs font-semibold text-[#17375e] bg-[#dbe5f1] px-2 py-0.5 rounded">{label}</p>
                  {list.map((c) => (
                    <label key={c.key} className="flex items-start gap-2 py-1 text-sm cursor-pointer">
                      <Checkbox checked={cases.has(c.key)} onCheckedChange={() => toggle(c.key)} className="mt-0.5" data-testid={`caces-adeq-${c.key}`} />
                      <span>
                        {c.categories.length > 0 && <Badge variant="outline" className="mr-1 text-[10px]">{c.categories.join(", ")}</Badge>}
                        {c.label}
                      </span>
                    </label>
                  ))}
                </div>
              ))}
            </div>
          )}
          <Textarea placeholder="Observations (facultatif)" value={observations} onChange={(e) => setObservations(e.target.value)} />
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="outline" disabled={saving || !selectedCats.length} onClick={() => save(false)} className="text-red-700">
              Non adapté — enregistrer
            </Button>
            <Button disabled={saving || !selectedCats.length || missing.length > 0} onClick={() => save(true)}
              className="bg-[#0B7238] hover:bg-[#095c2d] text-white" data-testid="caces-adequation-ok">
              <CheckCircle size={14} className="mr-1" /> Adapté — enregistrer et générer le document
            </Button>
          </div>
        </Card>
      )}
      <div className="space-y-1">
        {state.adequations.map((a) => (
          <div key={a.id} className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-100 py-2 text-sm">
            <span>{formatDateFR(a.date)} — {a.officiel ? `catégories ${a.categories}` : [a.chariot_marque, a.chariot_modele, a.chariot_numero].filter(Boolean).join(" ")} — {a.testeur_name}</span>
            <span className="flex items-center gap-2">
              <Badge className={a.conforme ? "bg-green-100 text-green-700 hover:bg-green-100" : "bg-red-100 text-red-700 hover:bg-red-100"}>{a.conforme ? (a.officiel ? "Adapté" : "Apte") : (a.officiel ? "Non adapté" : "Non apte")}</Badge>
              {a.document_id && (
                <Button size="sm" variant="ghost" onClick={() => downloadPdf(`/caces/documents/${a.document_id}/download`, `adequation_${a.date}.pdf`)}>
                  <FilePdf size={14} />
                </Button>
              )}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}
