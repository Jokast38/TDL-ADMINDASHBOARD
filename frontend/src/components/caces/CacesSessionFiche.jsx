import { DemandeReouvertureButton, ReouverturesAValider, peutDemanderReouverture } from "@/components/stages/ReouvertureEmargement";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import {
  ArrowLeft, Users, Signature, ClipboardText, Trophy, Archive, FileZip, UploadSimple, Lock, LockOpen,
  PaperPlaneTilt, Certificate, Warning, CheckCircle, FilePdf, MapPin, Calendar,
} from "@phosphor-icons/react";
import { formatDateFR } from "@/lib/dateFormat";
import { toast } from "sonner";
import EmargementPanel from "@/components/stages/EmargementPanel";
import CacesExamPanel, { DocumentsList, downloadPdf } from "@/components/caces/CacesExamPanel";

// Fiche de session CACES (demande du 2026-12-14) — backend
// routers/caces_sessions.py. Une seule fiche par session pour tout le monde :
// équipe TDL et Admin CACES (droits.gestion), testeur, formateur. Chacun ne
// voit que ce que ses droits permettent ; tout le reste vient des écrans
// existants (émargement, épreuves du testeur).

export const PHASES = {
  en_cours: { label: "En cours", cls: "bg-green-100 text-green-800 hover:bg-green-100" },
  a_venir: { label: "À venir", cls: "bg-blue-100 text-blue-800 hover:bg-blue-100" },
  terminee: { label: "Terminée", cls: "bg-gray-100 text-gray-700 hover:bg-gray-100" },
  annulee: { label: "Annulée", cls: "bg-red-100 text-red-700 hover:bg-red-100" },
};

const STATUTS_EXAMEN = {
  valide: { label: "Réussi", cls: "text-green-700" },
  theorie_ok: { label: "Théorie OK", cls: "text-blue-700" },
  pratique_ok: { label: "Pratique OK", cls: "text-blue-700" },
  en_attente: { label: "En attente", cls: "text-gray-500" },
  expire: { label: "Délai dépassé", cls: "text-red-600" },
};

const errorDetail = (e, fallback) => e.response?.data?.detail || fallback;
const jourFR = (j) => (j ? `${j.slice(8, 10)}/${j.slice(5, 7)}` : "");

function Ok({ ok, children }) {
  if (ok === null || ok === undefined) return <span className="text-gray-400">—</span>;
  return <span className={ok ? "text-green-700" : "text-red-600"}>{children}</span>;
}

export default function CacesSessionFiche({ sessionId, onBack }) {
  const [fiche, setFiche] = useState(null);
  const [busy, setBusy] = useState(null);
  const [tab, setTab] = useState("candidats");

  const load = () => api.get(`/caces/sessions/${sessionId}/fiche`)
    .then((r) => setFiche(r.data))
    .catch((e) => { toast.error(errorDetail(e, "Session non chargée")); setFiche(false); });
  useEffect(() => { setFiche(null); load(); }, [sessionId]); // eslint-disable-line react-hooks/exhaustive-deps

  if (fiche === null) return <p className="text-sm text-gray-400">Chargement…</p>;
  if (fiche === false) return <Button variant="outline" size="sm" onClick={onBack}><ArrowLeft size={14} className="mr-1" /> Retour</Button>;

  const { stage, droits, candidats, acces_formateur: acces } = fiche;
  const phase = PHASES[fiche.phase] || PHASES.a_venir;
  const nbReussis = candidats.filter((c) => c.reussi).length;

  const setAcces = async (action) => {
    setBusy("acces");
    try {
      await api.post(`/stages/${stage.id}/acces`, { action });
      toast.success(action === "ouvrir" ? "Session ouverte aux formateurs pour aujourd'hui" : "Session fermée aux formateurs");
      load();
    } catch (e) {
      toast.error(errorDetail(e, "Action impossible"));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-4" data-testid="caces-fiche">
      <Button variant="outline" size="sm" onClick={onBack}><ArrowLeft size={14} className="mr-1" /> Retour aux sessions</Button>
      {droits.ouvrir_session && <ReouverturesAValider stageId={stage.id} onChange={load} />}

      <Card className="p-5 border border-gray-200 rounded-md shadow-none">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-display text-2xl font-bold">{stage.formation_titre}</h2>
              <Badge className={phase.cls}>{phase.label}</Badge>
            </div>
            <p className="text-sm text-gray-600 flex flex-wrap items-center gap-x-3 gap-y-1">
              <span className="flex items-center gap-1"><Calendar size={14} /> {formatDateFR(stage.date_debut)} → {formatDateFR(stage.date_fin)}</span>
              <span className="flex items-center gap-1"><MapPin size={14} /> {[stage.lieu_adresse, stage.lieu_ville].filter(Boolean).join(", ")}</span>
              <span>Examen théorique le {formatDateFR(fiche.date_examen)}</span>
            </p>
            <p className="text-sm text-gray-600">
              Testeur : <b>{fiche.testeurs.join(", ") || "—"}</b> · Formateur : <b>{fiche.formateurs.join(", ") || "—"}</b>
              {" "}· {candidats.length} candidat(s){fiche.phase === "terminee" ? ` · ${nbReussis} réussite(s)` : ""}
            </p>
          </div>
          {fiche.phase !== "terminee" && fiche.phase !== "annulee" && (
            <div className="text-right space-y-2">
              <p className={`text-xs font-medium flex items-center justify-end gap-1 ${acces.ouvert ? "text-green-700" : "text-gray-500"}`}>
                {acces.ouvert ? <LockOpen size={12} weight="bold" /> : <Lock size={12} weight="bold" />}
                Accès formateurs : {acces.ouvert ? "ouvert" : "fermé"} — {acces.message}
              </p>
              {droits.ouvrir_session && fiche.phase === "en_cours" && (
                acces.ouvert ? (
                  <Button size="sm" variant="outline" disabled={busy === "acces"} onClick={() => setAcces("fermer")} data-testid="fiche-fermer">
                    <Lock size={14} className="mr-1" /> Fermer aux formateurs
                  </Button>
                ) : (
                  <Button size="sm" disabled={busy === "acces"} onClick={() => setAcces("ouvrir")} className="bg-[#0B7238] hover:bg-[#095c2d] text-white" data-testid="fiche-ouvrir">
                    <LockOpen size={14} className="mr-1" /> Ouvrir aux formateurs
                  </Button>
                )
              )}
            </div>
          )}
        </div>
        {droits.gestion && (
          fiche.manques.length ? (
            <details className="mt-4 rounded-md border border-amber-200 bg-amber-50 p-3 text-sm" data-testid="fiche-manques">
              <summary className="cursor-pointer font-medium text-amber-800 flex items-center gap-1">
                <Warning size={14} /> Dossier incomplet : {fiche.manques.length} point(s) à régler
              </summary>
              <ul className="mt-2 list-disc pl-5 text-amber-900 space-y-0.5">
                {fiche.manques.map((m) => <li key={m}>{m}</li>)}
              </ul>
            </details>
          ) : (
            <p className="mt-4 text-sm text-green-700 flex items-center gap-1"><CheckCircle size={14} /> Dossier complet</p>
          )
        )}
      </Card>

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList className="flex-wrap h-auto">
          <TabsTrigger value="candidats"><Users size={14} className="mr-1" /> Candidats ({candidats.length})</TabsTrigger>
          <TabsTrigger value="emargement"><Signature size={14} className="mr-1" /> Émargement</TabsTrigger>
          <TabsTrigger value="examens"><ClipboardText size={14} className="mr-1" /> Examens</TabsTrigger>
          {droits.gestion && <TabsTrigger value="resultats"><Trophy size={14} className="mr-1" /> Résultats</TabsTrigger>}
          <TabsTrigger value="dossier"><Archive size={14} className="mr-1" /> Documents ({fiche.documents.length})</TabsTrigger>
        </TabsList>

        <TabsContent value="candidats"><CandidatsTable fiche={fiche} /></TabsContent>
        <TabsContent value="emargement"><EmargementTab fiche={fiche} onChange={load} /></TabsContent>
        <TabsContent value="examens">
          <CacesExamPanel stage={stage} key={`${stage.id}-${tab}`} />
        </TabsContent>
        {droits.gestion && <TabsContent value="resultats"><ResultatsTab fiche={fiche} onChange={load} /></TabsContent>}
        <TabsContent value="dossier"><DossierTab fiche={fiche} onChange={load} /></TabsContent>
      </Tabs>
    </div>
  );
}

function CandidatsTable({ fiche }) {
  const { candidats, droits } = fiche;
  if (!candidats.length) return <p className="text-sm text-gray-500">Aucun candidat inscrit à cette session.</p>;
  return (
    <Card className="border border-gray-200 rounded-md shadow-none overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="bg-gray-50 text-xs text-gray-500 text-left">
          <tr>
            <th className="p-3">Candidat</th>
            <th className="p-3">Émargement</th>
            <th className="p-3">Théorie</th>
            <th className="p-3">Pratique</th>
            <th className="p-3">Résultat</th>
            {droits.gestion && <th className="p-3">Carte</th>}
            <th className="p-3">Attestation</th>
          </tr>
        </thead>
        <tbody>
          {candidats.map((c) => {
            const th = c.theorie || (c.examens.find((x) => x.theorie)?.theorie);
            const pratiques = c.pratiques.length
              ? c.pratiques.map((p) => ({ category: p.category, passed: p.passed }))
              : c.examens.filter((x) => x.pratique).map((x) => ({ category: x.category, passed: x.pratique.passed }));
            const cert = c.certificat;
            return (
              <tr key={c.inscription_id} className="border-t border-gray-100 align-top" data-testid={`fiche-candidat-${c.inscription_id}`}>
                <td className="p-3">
                  <p className="font-medium">{c.student_name}</p>
                  {c.student_email && <p className="text-xs text-gray-500">{c.student_email}</p>}
                </td>
                <td className="p-3 text-xs">
                  {c.emargement.signatures || c.emargement.absences
                    ? <>{c.emargement.signatures} signature(s){c.emargement.absences ? <span className="text-red-600"> · {c.emargement.absences} absence(s)</span> : ""}</>
                    : <span className="text-gray-400">Papier / non saisi</span>}
                </td>
                <td className="p-3 text-xs">
                  {th ? <Ok ok={th.passed}>{th.passed ? "Réussie" : "Échouée"}{th.pct != null ? ` (${th.pct} %)` : ""}</Ok> : <span className="text-gray-400">—</span>}
                </td>
                <td className="p-3 text-xs space-y-0.5">
                  {pratiques.length ? pratiques.map((p, i) => (
                    <p key={`${p.category}-${i}`}><Ok ok={p.passed}>Cat. {p.category} {p.passed ? "✓" : "✗"}</Ok></p>
                  )) : <span className="text-gray-400">—</span>}
                </td>
                <td className="p-3 text-xs">
                  {c.examens.length ? (
                    <>
                      <Ok ok={c.reussi}>{c.reussi ? "Réussi" : "Non obtenu"}</Ok>
                      {c.examens.some((x) => x.results_sent_at) && <p className="text-gray-500">Résultats envoyés</p>}
                    </>
                  ) : <span className="text-gray-400">—</span>}
                </td>
                {droits.gestion && (
                  <td className="p-3 text-xs">
                    {!cert ? <span className="text-gray-400">—</span>
                      : cert.carte_envoyee_at ? <span className="text-green-700">Envoyée le {formatDateFR(cert.carte_envoyee_at.slice(0, 10))}</span>
                        : cert.carte_envoi_bloque ? <span className="text-red-600">Bloquée : {cert.carte_envoi_bloque}</span>
                          : cert.carte_envoi_prevu_le ? <span>Prévue le {formatDateFR(cert.carte_envoi_prevu_le)}</span>
                            : <span className="text-gray-500">Créée</span>}
                  </td>
                )}
                <td className="p-3 text-xs">
                  {c.attestation ? <span className="text-green-700">Générée</span> : <span className="text-gray-400">—</span>}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </Card>
  );
}

function EmargementTab({ fiche, onChange }) {
  const { stage, droits, acces_formateur: acces, jours, jours_emarges: emarges } = fiche;
  const today = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" });
  const signer = droits.gestion || acces.ouvert;
  // Fiche ouverte avant l'heure (2026-12-28, Wilfrid « souvent bloqué ») :
  // l'état d'accès n'était lu qu'au chargement, il fallait recharger la page
  // pour voir la signature s'ouvrir. On le relit chaque minute le jour même.
  const attendOuverture = !signer && fiche.phase === "en_cours";
  useEffect(() => {
    if (!attendOuverture) return undefined;
    const t = setInterval(onChange, 60000);
    return () => clearInterval(t);
  }, [attendOuverture, onChange]);
  return (
    <div className="space-y-4">
      <Card className="p-5 border border-gray-200 rounded-md shadow-none space-y-3">
        <p className="font-medium">Feuilles d'émargement par jour</p>
        <div className="flex flex-wrap gap-2">
          {jours.map((j) => (
            <Badge key={j} variant="outline" className={emarges[j] ? "border-green-300 text-green-800" : j <= today ? "border-amber-300 text-amber-800" : "text-gray-500"}>
              {jourFR(j)} : {emarges[j] === "papier" ? "feuille signée déposée" : emarges[j] === "en_ligne" ? "signatures en ligne" : j <= today ? "à déposer" : "à venir"}
            </Badge>
          ))}
        </div>
        <DepotDocument fiche={fiche} onDone={onChange} />
        {droits.gestion && <FeuilleVierge stage={stage} />}
      </Card>
      {signer ? (
        <Card className="p-5 border border-gray-200 rounded-md shadow-none">
          <p className="font-medium">Signature sur l'écran</p>
          <EmargementPanel stage={stage} todayOnly={!droits.gestion} today={acces.jour}
            onAccessLost={(msg) => { toast.error(msg || "Session fermée"); onChange(); }} />
        </Card>
      ) : (
        <div className="space-y-2">
          <p className="text-sm text-gray-500">La signature sur l'écran n'est possible que lorsque la session est ouverte ({acces.message}).</p>
          {/* Après l'horaire : le formateur demande à l'Admin CACES de rouvrir (2026-12-22). */}
          {peutDemanderReouverture({ ...stage, category: "CACES", acces_formateur: acces }) && (
            <DemandeReouvertureButton stage={{ ...stage, category: "CACES" }} />
          )}
        </div>
      )}
    </div>
  );
}

function FeuilleVierge({ stage }) {
  // Toute la session sur une feuille, formateur et testeur séparés (2026-12-23).
  return (
    <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-gray-100">
      <Button size="sm" variant="outline" onClick={() => downloadPdf(`/caces/sessions/${stage.id}/emargement.pdf`, `feuille_presence_caces_${(stage.date_debut || "").slice(0, 10)}.pdf`)}>
        <FilePdf size={14} className="mr-1" /> Feuille de présence (toute la session, matin / après-midi)
      </Button>
    </div>
  );
}

function DepotDocument({ fiche, onDone }) {
  const { stage, jours } = fiche;
  const today = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" });
  const passes = jours.filter((j) => j <= today);
  const [type, setType] = useState("emargement_signe");
  const [jour, setJour] = useState(passes[passes.length - 1] || jours[0]);
  const [titre, setTitre] = useState("");
  const [file, setFile] = useState(null);
  const [busy, setBusy] = useState(false);

  const envoyer = async () => {
    if (!file) return toast.error("Choisissez le fichier (PDF, photo JPG ou PNG)");
    if (type === "autre" && !titre.trim()) return toast.error("Donnez un titre au document");
    const fd = new FormData();
    fd.append("type", type);
    if (type === "emargement_signe") fd.append("jour", jour);
    if (titre.trim()) fd.append("titre", titre.trim());
    fd.append("file", file);
    setBusy(true);
    try {
      await api.post(`/caces/sessions/${stage.id}/documents`, fd, { headers: { "Content-Type": "multipart/form-data" } });
      toast.success("Document déposé dans le dossier de la session");
      setFile(null);
      setTitre("");
      onDone();
    } catch (e) {
      toast.error(errorDetail(e, "Dépôt impossible"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-wrap items-end gap-2 pt-3 border-t border-gray-100" data-testid="fiche-depot">
      <div>
        <p className="text-xs text-gray-600 mb-1">Déposer</p>
        <Select value={type} onValueChange={setType}>
          <SelectTrigger className="w-56 h-9"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="emargement_signe">Feuille d'émargement signée</SelectItem>
            <SelectItem value="autre">Autre document de la session</SelectItem>
          </SelectContent>
        </Select>
      </div>
      {type === "emargement_signe" ? (
        <div>
          <p className="text-xs text-gray-600 mb-1">Jour</p>
          <Select value={jour} onValueChange={setJour}>
            <SelectTrigger className="w-36 h-9"><SelectValue /></SelectTrigger>
            <SelectContent>{jours.map((j) => <SelectItem key={j} value={j}>{formatDateFR(j)}</SelectItem>)}</SelectContent>
          </Select>
        </div>
      ) : (
        <div>
          <p className="text-xs text-gray-600 mb-1">Titre</p>
          <Input className="h-9 w-56" value={titre} onChange={(e) => setTitre(e.target.value)} placeholder="Ex. Fiche de liaison" />
        </div>
      )}
      <Input type="file" accept="application/pdf,image/jpeg,image/png" className="h-9 w-64" onChange={(e) => setFile(e.target.files?.[0] || null)} />
      <Button size="sm" disabled={busy} onClick={envoyer} className="bg-[#0a0a0a] hover:bg-[#1a1a1a] text-white h-9">
        <UploadSimple size={14} className="mr-1" /> {busy ? "Envoi…" : "Déposer"}
      </Button>
    </div>
  );
}

function ResultatsTab({ fiche, onChange }) {
  const [busy, setBusy] = useState(null);
  const { candidats } = fiche;

  const envoyerResultats = async (c) => {
    const attempt = c.examens.find((x) => x.theorie || x.pratique);
    if (!attempt) return;
    const deja = c.examens.some((x) => x.results_sent_at);
    if (deja && !window.confirm(`Les résultats de ${c.student_name} ont déjà été envoyés. Les renvoyer ?`)) return;
    setBusy(`res-${c.inscription_id}`);
    try {
      const { data } = await api.post(`/caces/exam-attempts/${attempt.id}/send-results`);
      toast.success(`Résultats envoyés à ${c.student_name} (cat. ${(data.categories_envoyees || [attempt.category]).join(", ")})`);
      if (data.carte_envoi_prevu_le) toast.info(`Carte CACES envoyée automatiquement le ${formatDateFR(data.carte_envoi_prevu_le)}`);
      if (data.carte_envoi_prevu_le && !data.attestation_jointe) toast.warning(`Attestation non jointe : ${data.attestation_absente_raison || "raison inconnue"}`);
      onChange();
    } catch (e) {
      toast.error(errorDetail(e, "Échec de l'envoi des résultats"));
    } finally {
      setBusy(null);
    }
  };

  const envoyerCarte = async (c) => {
    const cert = c.certificat;
    const deja = cert.carte_envoyee_at ? ` Elle a déjà été envoyée le ${formatDateFR(cert.carte_envoyee_at.slice(0, 10))}.` : "";
    if (!window.confirm(`Envoyer maintenant la carte CACES de ${c.student_name} par email ?${deja}`)) return;
    setBusy(`carte-${c.inscription_id}`);
    try {
      const { data } = await api.post(`/caces/certificates/${cert.id}/send-card`);
      toast.success(`Carte envoyée à ${data.carte_envoi_email}`);
      onChange();
    } catch (e) {
      toast.error(errorDetail(e, "Échec de l'envoi de la carte"));
    } finally {
      setBusy(null);
    }
  };

  if (!candidats.length) return <p className="text-sm text-gray-500">Aucun candidat inscrit à cette session.</p>;
  return (
    <div className="space-y-2">
      {candidats.map((c) => (
        <Card key={c.inscription_id} className="p-4 border border-gray-200 rounded-md shadow-none">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1 min-w-0">
              <p className="font-medium">{c.student_name}</p>
              {c.examens.length ? (
                <div className="flex flex-wrap gap-2 text-xs">
                  {c.examens.map((x) => {
                    const st = STATUTS_EXAMEN[x.status] || STATUTS_EXAMEN.en_attente;
                    return <Badge key={x.id} variant="outline" className={st.cls}>Cat. {x.category} : {st.label}</Badge>;
                  })}
                </div>
              ) : <p className="text-xs text-gray-400">Aucun résultat saisi (onglet Examens, ou « Nouvel examen » sur la page CACES).</p>}
              {c.examens.some((x) => x.results_sent_at) && (
                <p className="text-xs text-gray-500">
                  Résultats envoyés le {formatDateFR(c.examens.find((x) => x.results_sent_at).results_sent_at.slice(0, 10))}
                </p>
              )}
            </div>
            <div className="flex flex-wrap gap-2">
              {c.attestation && (
                <Button size="sm" variant="outline" onClick={() => downloadPdf(`/caces/attestations-formation/${c.attestation.id}/download`, `attestation_${c.student_name}.pdf`)}>
                  <FilePdf size={14} className="mr-1" /> Attestation
                </Button>
              )}
              {c.certificat && (
                <Button size="sm" variant="outline" disabled={busy === `carte-${c.inscription_id}`} onClick={() => envoyerCarte(c)}>
                  <Certificate size={14} className="mr-1" /> {c.certificat.carte_envoyee_at ? "Renvoyer la carte" : "Envoyer la carte"}
                </Button>
              )}
              <Button size="sm" disabled={!c.examens.length || busy === `res-${c.inscription_id}`} onClick={() => envoyerResultats(c)}
                className="bg-[#0a0a0a] hover:bg-[#1a1a1a] text-white" data-testid={`fiche-resultats-${c.inscription_id}`}>
                <PaperPlaneTilt size={14} className="mr-1" /> {c.examens.some((x) => x.results_sent_at) ? "Renvoyer les résultats" : "Envoyer les résultats"}
              </Button>
            </div>
          </div>
        </Card>
      ))}
    </div>
  );
}

function DossierTab({ fiche, onChange }) {
  const { stage, droits, documents } = fiche;
  const [zipping, setZipping] = useState(false);
  const zip = async () => {
    setZipping(true);
    await downloadPdf(`/caces/sessions/${stage.id}/dossier.zip`, `dossier_caces_${(stage.date_debut || "").slice(0, 10)}.zip`);
    setZipping(false);
  };
  return (
    <Card className="p-5 border border-gray-200 rounded-md shadow-none space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-gray-500">
          Tous les documents remplis de la session : émargements, examen d'adéquation, questionnaires et copies, grilles pratiques, cartes.
          {droits.gestion ? " Le dossier complet ajoute les attestations de formation et un récapitulatif." : ""}
        </p>
        {droits.gestion && (
          <Button size="sm" disabled={zipping} onClick={zip} className="bg-[#0a0a0a] hover:bg-[#1a1a1a] text-white" data-testid="fiche-zip">
            <FileZip size={14} className="mr-1" /> {zipping ? "Préparation…" : "Télécharger le dossier complet (zip)"}
          </Button>
        )}
      </div>
      <DocumentsList documents={documents} />
      {!droits.gestion && <DepotDocument fiche={fiche} onDone={onChange} />}
    </Card>
  );
}
