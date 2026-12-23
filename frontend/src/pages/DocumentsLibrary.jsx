import { useEffect, useRef, useState } from "react";
import { api, API } from "@/lib/api";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { FilePdf, DownloadSimple, MagnifyingGlass, Plus, FileText, Trash, Warning, PenNib, Eraser, Eye, Link as LinkIcon, Copy, ClipboardText, EnvelopeSimple } from "@phosphor-icons/react";
import { toast } from "sonner";
import { formatDateFR } from "@/lib/dateFormat";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import SignatureCanvas from "react-signature-canvas";
import DevisFormationForm from "@/components/DevisFormationForm";

const TYPES = ["all", "attestation_presence", "attestation", "facture", "devis", "convention", "autre"];

const NIVEAU_LABEL = { bases_fragiles: "Bases fragiles", intermediaire: "Intermédiaire", satisfaisant: "Satisfaisant" };
const ADAPTATION_LABEL = { renforcement_cible: "Renforcement ciblé", parcours_standard: "Parcours standard" };

// Signatures prédéfinies proposées dans le dropdown (en plus du dessin manuel).
// La première est celle utilisée par défaut à l'ouverture du dialogue.
const PRESET_SIGNATURES = [
  { id: "tdl-default", label: "Signature TDL (par défaut)", src: "/doc/signature-withoutbg.png" },
];

// --- Infos fixes de l'entreprise, pré-remplies automatiquement dans le
// contexte de génération pour chaque modèle (évite de les retaper à chaque fois). ---
const COMPANY_DEFAULTS = {
  organisme_nom: "TOP DRIVE LEARNING",
  adresse: "59 avenue JOFFRE, 93800 EPINAY-SUR-SEINE",
  code_postal: "93800",
  ville: "EPINAY SUR SEINE",
  lieu_signature: "EPINAY SUR SEINE",
  email: "tdlparisformation@gmail.com",
  telephone: "01 80 90 72 49",
  siret: "90096880100010",
  numero_declaration_activite: "11930882293",
  region: "SEINE-SAINT-DENIS",
  region_prefet: "auprès du préfet de région de SEINE-SAINT-DENIS, n° 93300",
  representant_nom: "Tafial RODDY",
  signataire_nom: "Tafial RODDY",
  formateur_nom: "Tafial RODDY",
  service_nom: "Service secrétariat – TDL FORMATION",
  service_telephone: "01 80 90 72 49",
  service_email: "tdlparisformation@gmail.com",
  iban: "FR76 1695 8000 0118 4776 5970 980",
  bic: "",
  agrements: "VTC 93/22-02 | TAXI T22 093 00050",
  tribunal: "Bobigny",
};

// Champs reconnus comme des dates à pré-remplir avec la date du jour
const AUTO_DATE_FIELDS = ["date_emission", "date_signature"];

function todayFR() {
  return formatDateFR(new Date());
}

// Construit un contexte par défaut à partir des variables déclarées sur le modèle :
// - infos entreprise déjà connues -> pré-remplies
// - champs de date reconnus -> date du jour
// - reste (infos propres à l'élève / la formation) -> à compléter manuellement
function buildDefaultContext(template) {
  const vars = template?.variables?.length ? template.variables : Object.keys(COMPANY_DEFAULTS);
  const ctx = {};
  vars.forEach((v) => {
    if (COMPANY_DEFAULTS[v] !== undefined) ctx[v] = COMPANY_DEFAULTS[v];
    else if (AUTO_DATE_FIELDS.includes(v)) ctx[v] = todayFR();
    else ctx[v] = "";
  });
  return ctx;
}

export default function DocumentsLibrary() {
  const [items, setItems] = useState([]);
  const [templates, setTemplates] = useState([]);
  const [type, setType] = useState("all");
  const [q, setQ] = useState("");
  const [genOpen, setGenOpen] = useState(false);
  const [tplId, setTplId] = useState("");
  const [ctx, setCtx] = useState({});
  const [previewing, setPreviewing] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [deletingId, setDeletingId] = useState(null);

  // Source des infos (base de données vs saisie manuelle) et destinataire
  // (téléchargement uniquement vs envoi par email) — s'appliquent à tous les
  // modèles du formulaire de génération.
  const [dossiers, setDossiers] = useState([]);
  const [sourceMode, setSourceMode] = useState("manual"); // "manual" | "db"
  const [dossierQuery, setDossierQuery] = useState("");
  const [selectedDossierId, setSelectedDossierId] = useState("");
  const [sendMode, setSendMode] = useState("download"); // "download" | "email"
  const [sendEmail, setSendEmail] = useState("");
  const [sendMessage, setSendMessage] = useState("");

  const [tests, setTests] = useState([]);
  const [testOpen, setTestOpen] = useState(false);
  const [testNom, setTestNom] = useState("");
  const [testCategory, setTestCategory] = useState("VTC_TAXI");
  const [testSession, setTestSession] = useState("");
  const [testEvaluateur, setTestEvaluateur] = useState("");
  const [staff, setStaff] = useState([]);
  const [creatingTest, setCreatingTest] = useState(false);
  const [testEmail, setTestEmail] = useState("");
  const [testDossierQuery, setTestDossierQuery] = useState("");
  const [deletingTestId, setDeletingTestId] = useState(null);
  const [sendTarget, setSendTarget] = useState(null); // { kind: "positioning"|"french", test }
  const [sendEmailInput, setSendEmailInput] = useState("");
  const [sendingLink, setSendingLink] = useState(false);

  const [frenchTests, setFrenchTests] = useState([]);
  const [ftOpen, setFtOpen] = useState(false);
  const [ftNom, setFtNom] = useState("");
  const [ftEmail, setFtEmail] = useState("");
  const [ftDossierQuery, setFtDossierQuery] = useState("");
  const [ftDossierId, setFtDossierId] = useState(null);
  const [ftCategory, setFtCategory] = useState("SSIAP");
  const [ftSession, setFtSession] = useState("");
  const [ftEvaluateur, setFtEvaluateur] = useState("");
  const [creatingFt, setCreatingFt] = useState(false);
  const [deletingFtId, setDeletingFtId] = useState(null);
  const [evalTarget, setEvalTarget] = useState(null);
  const [evalNiveau, setEvalNiveau] = useState("intermediaire");
  const [evalAdaptation, setEvalAdaptation] = useState("parcours_standard");
  const [evalNotes, setEvalNotes] = useState("");
  const [savingEval, setSavingEval] = useState(false);

  const [sigOpen, setSigOpen] = useState(false);
  const [hasSignature, setHasSignature] = useState(false);
  const [signatureUrl, setSignatureUrl] = useState(null);
  const [savingSig, setSavingSig] = useState(false);
  const [sigMode, setSigMode] = useState(PRESET_SIGNATURES[0].id); // "draw" ou l'id d'une signature prédéfinie
  const sigPadRef = useRef(null);

  const checkSignature = () => {
    api.get("/me/signature/image", { responseType: "blob" })
      .then((r) => { setHasSignature(true); setSignatureUrl(URL.createObjectURL(r.data)); })
      .catch(() => { setHasSignature(false); setSignatureUrl(null); });
  };

  const load = () => {
    const params = type === "all" ? {} : { params: { type_doc: type } };
    api.get("/documents-generated", params).then((r) => setItems(r.data));
  };

  const loadTests = () => { api.get("/positioning-tests").then((r) => setTests(r.data)); };
  const loadFrenchTests = () => { api.get("/french-tests").then((r) => setFrenchTests(r.data)); };

  useEffect(() => { load(); }, [type]);
  useEffect(() => { api.get("/doc-templates", { params: { integres: true } }).then((r) => setTemplates(r.data)); }, []);
  useEffect(() => { checkSignature(); }, []);
  useEffect(() => { loadTests(); }, []);
  useEffect(() => { loadFrenchTests(); }, []);
  useEffect(() => { api.get("/employees").then((r) => setStaff(r.data)).catch(() => {}); }, []);
  useEffect(() => { api.get("/dossiers").then((r) => setDossiers(r.data)).catch(() => {}); }, []);

  const filtered = items.filter((d) => (d.nom_fichier + (d.template_nom || "") + (d.type_doc || "")).toLowerCase().includes(q.toLowerCase()));

  const download = async (gid, name) => {
    try {
      const res = await api.get(`/documents-generated/${gid}/download`, { responseType: "blob" });
      const url = URL.createObjectURL(res.data);
      const a = document.createElement("a");
      a.href = url; a.download = name || "document.pdf"; a.click();
      URL.revokeObjectURL(url);
    } catch (e) { toast.error("Erreur téléchargement"); }
  };

  const view = (gid) => {
    const token = localStorage.getItem("tdl_token");
    fetch(`${API}/documents-generated/${gid}/download`, { headers: { Authorization: `Bearer ${token}` }})
      .then((r) => r.blob()).then((blob) => window.open(URL.createObjectURL(blob), "_blank"));
  };

  const selectedTemplate = templates.find((t) => t.id === tplId);
  const isStructuredTemplate = selectedTemplate?.generator === "stage_recup";
  // Devis par formation (2026-12-23) : formulaire dédié, voir DevisFormationForm.
  const isDevis = selectedTemplate?.generator === "devis_formation";

  const resetGenForm = () => {
    setTplId(""); setCtx({});
    setSourceMode("manual"); setDossierQuery(""); setSelectedDossierId("");
    setSendMode("download"); setSendEmail(""); setSendMessage("");
  };

  const selectTemplate = (id) => {
    setTplId(id);
    const tpl = templates.find((t) => t.id === id);
    if (tpl?.generator === "devis_formation") setCtx({ validite_jours: "30" });
    else if (tpl && tpl.generator !== "stage_recup") setCtx(buildDefaultContext(tpl));
    else setCtx({});
    setSelectedDossierId(""); setDossierQuery("");
    setSourceMode(tpl?.generator === "stage_recup" ? "db" : "manual");
  };

  // Pré-remplit les champs du formulaire à partir d'un dossier choisi dans la
  // base — couvre les correspondances évidentes (nom/email/formation) ainsi
  // que la session (dates/lieu) si l'apprenant est bien affecté à un stage
  // (voir dossier.stage, renvoyé par GET /dossiers) ; le reste des champs
  // (spécifiques au modèle) reste à compléter à la main.
  const applyDossierToContext = (dossier) => {
    setSelectedDossierId(dossier.id);
    setSendEmail(dossier.student_email || "");
    const stage = dossier.stage;
    if (!stage) {
      toast.warning(`${dossier.student_name || "Cet apprenant"} n'est affecté à aucune session pour le moment — les champs de dates/lieu ne seront pas pré-remplis.`);
    }
    setCtx((c) => {
      const next = { ...c };
      Object.keys(next).forEach((k) => {
        const key = k.toLowerCase();
        if (key.includes("email")) next[k] = dossier.student_email || next[k];
        else if (key.includes("formation")) next[k] = dossier.formation_title || next[k];
        else if (key.includes("nom") && !key.includes("organisme") && !key.includes("representant") && !key.includes("signataire") && !key.includes("formateur") && !key.includes("service")) {
          next[k] = dossier.student_name || next[k];
        } else if (stage && (key === "date_debut" || key === "date_debut_stage")) next[k] = stage.date_debut || next[k];
        else if (stage && (key === "date_fin" || key === "date_fin_stage")) next[k] = stage.date_fin || next[k];
        else if (stage && (key.includes("lieu") || key === "session")) {
          next[k] = key === "session"
            ? `${stage.date_debut || ""} au ${stage.date_fin || ""}`.trim()
            : `${stage.lieu_adresse || ""}, ${stage.lieu_ville || ""}`.replace(/^, |, $/g, "");
        } else if (dossier.price != null && key === "taux_tva") {
          // Organisme de formation en franchise en base de TVA (voir mention
          // légale "TVA non applicable - article 293B du CGI" sur le modèle
          // de facture) : pas de TVA facturée, le prix payé est déjà le TTC.
          next[k] = "0";
        } else if (dossier.price != null && key === "montant_tva") {
          next[k] = "0,00 €";
        } else if (dossier.price != null && (key === "total_ht" || key === "total_ttc" || key.includes("prix") || key.includes("montant"))) {
          // Sans TVA applicable, HT = TTC = prix payé par l'apprenant.
          next[k] = `${dossier.price.toFixed(2)} €`;
        }
      });
      return next;
    });
  };

  const filteredDossiers = dossiers.filter((d) =>
    !dossierQuery || (d.student_name || "").toLowerCase().includes(dossierQuery.toLowerCase())
  ).slice(0, 30);

  const generate = async () => {
    if (!tplId) return toast.error("Choisissez un modèle");
    if (isStructuredTemplate && !selectedDossierId) return toast.error("Choisissez un dossier (récupération de points)");
    if (isDevis && !ctx.formation_id) return toast.error("Choisissez la formation du devis");
    if (sendMode === "email" && !sendEmail.trim()) return toast.error("Indiquez l'email du destinataire");
    setGenerating(true);
    try {
      const { data } = await api.post("/documents-generated", {
        template_id: tplId, context: ctx,
        dossier_id: selectedDossierId || null,
        send_to_email: sendMode === "email" ? sendEmail : null,
        send_message: sendMode === "email" ? sendMessage : null,
      });
      toast.success(sendMode === "email" && data.sent_to_email ? `Document généré et envoyé à ${data.sent_to_email}` : "Document PDF généré");
      if (data.send_error) toast.error(`Généré, mais l'envoi par email a échoué : ${data.send_error}`);
      setGenOpen(false);
      resetGenForm();
      load();
    } catch (e) {
      toast.error(e.response?.data?.detail || "Erreur génération");
    } finally {
      setGenerating(false);
    }
  };

  const previewTemplate = async () => {
    if (!tplId) return toast.error("Choisissez un modèle");
    if (isStructuredTemplate) return toast.error("Aperçu non disponible pour ce modèle — utilisez directement « Générer »");
    setPreviewing(true);
    try {
      const res = await api.post("/documents-generated/preview", { template_id: tplId, context: ctx }, { responseType: "blob" });
      window.open(URL.createObjectURL(res.data), "_blank");
    } catch (e) {
      toast.error("Erreur lors de l'aperçu");
    } finally {
      setPreviewing(false);
    }
  };

  const createTest = async () => {
    if (!testNom.trim()) return toast.error("Indiquez le nom du candidat");
    setCreatingTest(true);
    try {
      const res = await api.post("/positioning-tests", { stagiaire_nom: testNom, stagiaire_email: testEmail || null, category: testCategory, session: testSession, evaluateur: testEvaluateur });
      await navigator.clipboard.writeText(res.data.link).catch(() => {});
      toast.success(res.data.email_sent ? "Lien créé, copié et envoyé par email" : "Lien créé et copié dans le presse-papiers");
      setTestOpen(false);
      setTestNom(""); setTestEmail(""); setTestSession(""); setTestEvaluateur("");
      loadTests();
    } catch (e) {
      toast.error(e.response?.data?.detail || "Erreur création du lien");
    } finally {
      setCreatingTest(false);
    }
  };

  const copyTestLink = (link) => {
    navigator.clipboard.writeText(link).then(() => toast.success("Lien copié")).catch(() => toast.error("Erreur copie"));
  };

  const downloadTestResult = async (t) => {
    try {
      const res = await api.get(`/positioning-tests/${t.id}/result/download`, { responseType: "blob" });
      window.open(URL.createObjectURL(res.data), "_blank");
    } catch (e) {
      toast.error(e.response?.data?.detail || "Résultat non disponible");
    }
  };

  const createFrenchTest = async () => {
    if (!ftNom.trim()) return toast.error("Indiquez le nom du candidat");
    setCreatingFt(true);
    try {
      const res = await api.post("/french-tests", {
        stagiaire_nom: ftNom, stagiaire_email: ftEmail || null, category: ftCategory,
        session: ftSession, evaluateur: ftEvaluateur, inscription_id: ftDossierId || null,
      });
      await navigator.clipboard.writeText(res.data.link).catch(() => {});
      toast.success(res.data.email_sent ? "Lien créé, copié et envoyé par email" : "Lien créé et copié dans le presse-papiers");
      setFtOpen(false);
      setFtNom(""); setFtEmail(""); setFtSession(""); setFtEvaluateur(""); setFtDossierId(null);
      loadFrenchTests();
    } catch (e) {
      toast.error(e.response?.data?.detail || "Erreur création du lien");
    } finally {
      setCreatingFt(false);
    }
  };

  const openEval = (t) => {
    setEvalTarget(t);
    setEvalNiveau(t.niveau || "intermediaire");
    setEvalAdaptation(t.adaptation || "parcours_standard");
    setEvalNotes(t.notes || "");
  };

  const saveEval = async () => {
    setSavingEval(true);
    try {
      await api.put(`/french-tests/${evalTarget.id}/evaluation`, { niveau: evalNiveau, adaptation: evalAdaptation, notes: evalNotes });
      toast.success("Évaluation enregistrée");
      setEvalTarget(null);
      loadFrenchTests();
    } catch (e) {
      toast.error(e.response?.data?.detail || "Erreur lors de l'enregistrement");
    } finally {
      setSavingEval(false);
    }
  };

  const downloadFrenchTestResult = async (t) => {
    try {
      const res = await api.get(`/french-tests/${t.id}/result/download`, { responseType: "blob" });
      window.open(URL.createObjectURL(res.data), "_blank");
    } catch (e) {
      toast.error(e.response?.data?.detail || "Résultat non disponible");
    }
  };

  const deletePositioningTest = async (id) => {
    try {
      await api.delete(`/positioning-tests/${id}`);
      toast.success("Test supprimé");
      loadTests();
    } catch (e) {
      toast.error(e.response?.data?.detail || "Erreur lors de la suppression");
    }
    setDeletingTestId(null);
  };

  const deleteFrenchTest = async (id) => {
    try {
      await api.delete(`/french-tests/${id}`);
      toast.success("Test supprimé");
      loadFrenchTests();
    } catch (e) {
      toast.error(e.response?.data?.detail || "Erreur lors de la suppression");
    }
    setDeletingFtId(null);
  };

  const openSendLink = (kind, test) => {
    setSendTarget({ kind, test });
    setSendEmailInput(test.stagiaire_email || "");
  };

  const sendLink = async () => {
    if (!sendEmailInput.trim()) return toast.error("Indiquez une adresse email");
    setSendingLink(true);
    try {
      const base = sendTarget.kind === "positioning" ? "/positioning-tests" : "/french-tests";
      await api.post(`${base}/${sendTarget.test.id}/send`, { email: sendEmailInput.trim() });
      toast.success("Lien envoyé par email");
      setSendTarget(null);
      sendTarget.kind === "positioning" ? loadTests() : loadFrenchTests();
    } catch (e) {
      toast.error(e.response?.data?.detail || "Erreur lors de l'envoi");
    } finally {
      setSendingLink(false);
    }
  };

  const signDocument = async (id) => {
    try {
      await api.put(`/documents-generated/${id}/sign`);
      toast.success("Document signé");
      load();
    } catch (e) {
      toast.error(e.response?.data?.detail || "Erreur lors de la signature");
    }
  };

  // Convertit une dataURL base64 en Blob à la main : plus fiable que
  // fetch(dataUrl), que certains navigateurs/CSP bloquent sur les URI data:.
  const dataUrlToBlob = (dataUrl) => {
    const [header, base64] = dataUrl.split(",");
    const mimeMatch = header.match(/data:(.*?);base64/);
    const mime = mimeMatch ? mimeMatch[1] : "image/png";
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return new Blob([bytes], { type: mime });
  };

  const saveSignature = async () => {
    setSavingSig(true);
    try {
      let blob;
      if (sigMode === "draw") {
        if (!sigPadRef.current || sigPadRef.current.isEmpty()) {
          toast.error("Dessinez votre signature d'abord");
          setSavingSig(false);
          return;
        }
        const dataUrl = sigPadRef.current.getCanvas().toDataURL("image/png");
        blob = dataUrlToBlob(dataUrl);
      } else {
        const preset = PRESET_SIGNATURES.find((p) => p.id === sigMode);
        const res = await fetch(preset.src);
        blob = await res.blob();
      }
      const fd = new FormData();
      fd.append("file", blob, "signature.png");
      await api.post("/me/signature", fd, { headers: { "Content-Type": "multipart/form-data" } });
      toast.success("Signature enregistrée");
      setSigOpen(false);
      checkSignature();
    } catch (e) {
      console.error("Erreur enregistrement signature:", e);
      toast.error(e.response?.data?.detail || e.message || "Erreur");
    }
    finally { setSavingSig(false); }
  };

  const removeSignature = async () => {
    try {
      await api.delete("/me/signature");
      toast.success("Signature supprimée");
      checkSignature();
    } catch { toast.error("Erreur"); }
  };

  const deleteDocument = async (id) => {
    try {
      await api.delete(`/documents-generated/${id}`);
      toast.success("Document supprimé");
      load();
    } catch (e) {
      toast.error(e.response?.data?.detail || "Erreur lors de la suppression");
    }
    setDeletingId(null);
  };

  return (
    <div className="space-y-6" data-testid="docs-library-page">
      <div className="flex items-end justify-between flex-wrap gap-4">
        <div>
          <p className="overline">Bibliothèque</p>
          <h1 className="font-display text-3xl sm:text-5xl font-bold tracking-tight mt-1">Documents générés</h1>
          <p className="text-gray-500 mt-2">{items.length} PDF — attestations signées, factures, devis, conventions.</p>
        </div>
        <div className="flex flex-wrap gap-2">
        <Dialog open={sigOpen} onOpenChange={setSigOpen}>
          <DialogTrigger asChild>
            <Button variant="outline" data-testid="my-signature-btn">
              <PenNib size={16} className="mr-1" /> Ma signature {hasSignature ? "✓" : ""}
            </Button>
          </DialogTrigger>
          <DialogContent>
            <DialogHeader><DialogTitle>Ma signature manuscrite</DialogTitle></DialogHeader>
            <p className="text-xs text-gray-500">
              Cette signature sera apposée automatiquement sur les documents que vous signez
              (bouton <PenNib size={11} className="inline" /> dans la liste). Le cachet et la signature
              officielle de TDL Formation restent apposés physiquement après impression.
            </p>
            {hasSignature && signatureUrl && (
              <div className="border border-gray-200 rounded-md p-3 bg-gray-50">
                <p className="text-xs font-medium mb-1">Signature actuelle :</p>
                <img src={signatureUrl} alt="Signature enregistrée" className="h-28" />
              </div>
            )}
            <div>
              <label className="text-sm font-medium mb-1 block">Source de la signature</label>
              <Select value={sigMode} onValueChange={setSigMode}>
                <SelectTrigger data-testid="sig-mode-select"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {PRESET_SIGNATURES.map((p) => (
                    <SelectItem key={p.id} value={p.id}>{p.label}</SelectItem>
                  ))}
                  <SelectItem value="draw">Dessiner ma propre signature</SelectItem>
                </SelectContent>
              </Select>
            </div>

            {sigMode === "draw" ? (
              <div>
                <p className="text-sm font-medium mb-1">{hasSignature ? "Remplacer par une nouvelle signature" : "Dessinez votre signature"}</p>
                <div className="border-2 border-dashed border-gray-300 rounded-md bg-white">
                  <SignatureCanvas
                    ref={sigPadRef}
                    canvasProps={{ width: 460, height: 160, className: "w-full rounded-md" }}
                    penColor="#0a0a0a"
                  />
                </div>
                <Button variant="ghost" size="sm" onClick={() => sigPadRef.current?.clear()} className="mt-1">
                  <Eraser size={12} className="mr-1" /> Effacer
                </Button>
              </div>
            ) : (
              <div>
                <p className="text-sm font-medium mb-1">Aperçu</p>
                <div className="border border-gray-200 rounded-md bg-gray-50 p-4 flex items-center justify-center">
                  <img
                    src={PRESET_SIGNATURES.find((p) => p.id === sigMode)?.src}
                    alt="Signature prédéfinie"
                    className="h-28"
                  />
                </div>
              </div>
            )}
            <div className="flex justify-between gap-2 mt-2">
              {hasSignature ? (
                <Button variant="outline" className="border-red-300 text-red-600 hover:bg-red-50" onClick={removeSignature}>
                  Supprimer ma signature
                </Button>
              ) : <span />}
              <div className="flex gap-2">
                <Button variant="outline" onClick={() => setSigOpen(false)}>Fermer</Button>
                <Button onClick={saveSignature} disabled={savingSig} className="bg-[#0a0a0a] hover:bg-[#1a1a1a] text-white">
                  {savingSig ? "Enregistrement..." : "Enregistrer"}
                </Button>
              </div>
            </div>
          </DialogContent>
        </Dialog>
        <Dialog open={testOpen} onOpenChange={setTestOpen}>
          <DialogTrigger asChild>
            <Button variant="outline" data-testid="new-test-btn">
              <LinkIcon size={16} className="mr-1" /> Test de positionnement
            </Button>
          </DialogTrigger>
          <DialogContent>
            <DialogHeader><DialogTitle>Envoyer un test de positionnement</DialogTitle></DialogHeader>
            <p className="text-xs text-gray-500">
              Génère un lien unique à envoyer au candidat : il répond en ligne, sans compte à créer.
              Le PDF récapitulatif (réponses cochées) est généré automatiquement à la soumission ; la partie évaluateur reste à compléter manuellement.
            </p>
            <div className="space-y-3">
              <div>
                <label className="text-sm font-medium">Choisir un apprenant existant (optionnel)</label>
                <Input
                  placeholder="Rechercher par nom..."
                  value={testDossierQuery}
                  onChange={(e) => setTestDossierQuery(e.target.value)}
                  className="mb-2"
                  data-testid="test-dossier-search"
                />
                {testDossierQuery && (
                  <div className="max-h-32 overflow-y-auto border border-gray-200 rounded-md divide-y">
                    {dossiers.filter((d) => d.student_name?.toLowerCase().includes(testDossierQuery.toLowerCase())).slice(0, 20).map((d) => (
                      <button
                        type="button" key={d.id}
                        onClick={() => { setTestNom(d.student_name); setTestEmail(d.student_email || ""); setTestDossierQuery(""); }}
                        className="w-full text-left px-3 py-2 text-sm hover:bg-gray-50"
                      >
                        <span className="font-medium">{d.student_name}</span>
                        <span className="text-xs text-gray-400 ml-2">{d.formation_title}</span>
                      </button>
                    ))}
                    {!dossiers.filter((d) => d.student_name?.toLowerCase().includes(testDossierQuery.toLowerCase())).length && (
                      <p className="px-3 py-2 text-xs text-gray-400">Aucun apprenant trouvé.</p>
                    )}
                  </div>
                )}
              </div>
              <div>
                <label className="text-sm font-medium">Nom du candidat</label>
                <Input value={testNom} onChange={(e) => setTestNom(e.target.value)} data-testid="test-nom" />
              </div>
              <div>
                <label className="text-sm font-medium">Email du candidat (optionnel)</label>
                <Input type="email" value={testEmail} onChange={(e) => setTestEmail(e.target.value)} placeholder="candidat@email.com" data-testid="test-email" />
                <p className="text-xs text-gray-500 mt-1">Si renseigné, le lien est envoyé par email en plus d'être copié.</p>
              </div>
              <div>
                <label className="text-sm font-medium">Catégorie de formation</label>
                <Select value={testCategory} onValueChange={setTestCategory}>
                  <SelectTrigger data-testid="test-category"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {["CACES", "PERMIS", "AUTO_ECOLE", "SSIAP", "VTC_TAXI", "ECSR", "VENTE"].map((c) => (
                      <SelectItem key={c} value={c}>{c}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p className="text-xs text-gray-500 mt-1">La première question du test est adaptée au thème de cette formation.</p>
              </div>
              <div>
                <label className="text-sm font-medium">Session (optionnel)</label>
                <Input value={testSession} onChange={(e) => setTestSession(e.target.value)} data-testid="test-session" />
              </div>
              <div>
                <label className="text-sm font-medium">Évaluateur assigné</label>
                <Select value={testEvaluateur} onValueChange={setTestEvaluateur}>
                  <SelectTrigger data-testid="test-evaluateur"><SelectValue placeholder="Choisir un évaluateur" /></SelectTrigger>
                  <SelectContent>
                    {staff.map((s) => <SelectItem key={s.id} value={s.name}>{s.name}</SelectItem>)}
                  </SelectContent>
                </Select>
                <p className="text-xs text-gray-500 mt-1">La personne qui complètera la partie évaluateur (score, niveau, conclusion) sur le PDF résultat.</p>
              </div>
            </div>
            <div className="flex justify-end gap-2 mt-2">
              <Button variant="outline" onClick={() => setTestOpen(false)}>Annuler</Button>
              <Button onClick={createTest} disabled={creatingTest} className="bg-[#0a0a0a] hover:bg-[#1a1a1a] text-white" data-testid="test-create-submit">
                {creatingTest ? "Création..." : "Créer le lien"}
              </Button>
            </div>
          </DialogContent>
        </Dialog>
        <Dialog open={ftOpen} onOpenChange={setFtOpen}>
          <DialogTrigger asChild>
            <Button variant="outline" data-testid="new-french-test-btn">
              <LinkIcon size={16} className="mr-1" /> Test de français
            </Button>
          </DialogTrigger>
          <DialogContent>
            <DialogHeader><DialogTitle>Envoyer un test de connaissance du français</DialogTitle></DialogHeader>
            <p className="text-xs text-gray-500">
              Génère un lien unique à envoyer au candidat : il répond en ligne, sans compte à créer. Le contenu
              (situation, QCM, calcul, phrases) est thématisé automatiquement selon la catégorie de formation choisie.
            </p>
            <div className="space-y-3">
              <div>
                <label className="text-sm font-medium">Choisir un apprenant existant (optionnel)</label>
                <Input
                  placeholder="Rechercher par nom..."
                  value={ftDossierQuery}
                  onChange={(e) => setFtDossierQuery(e.target.value)}
                  className="mb-2"
                  data-testid="ft-dossier-search"
                />
                {ftDossierQuery && (
                  <div className="max-h-32 overflow-y-auto border border-gray-200 rounded-md divide-y">
                    {dossiers.filter((d) => d.student_name?.toLowerCase().includes(ftDossierQuery.toLowerCase())).slice(0, 20).map((d) => (
                      <button
                        type="button" key={d.id}
                        onClick={() => {
                          setFtNom(d.student_name); setFtEmail(d.student_email || "");
                          // Thème du test aligné automatiquement sur la formation de
                          // l'apprenant choisi — avant ça, la catégorie restait sur sa
                          // valeur par défaut (SSIAP) tant que l'agent ne la changeait
                          // pas lui-même à la main.
                          if (d.category) setFtCategory(d.category);
                          setFtDossierId(d.inscription_id || null); setFtDossierQuery("");
                        }}
                        className="w-full text-left px-3 py-2 text-sm hover:bg-gray-50"
                      >
                        <span className="font-medium">{d.student_name}</span>
                        <span className="text-xs text-gray-400 ml-2">{d.formation_title}</span>
                      </button>
                    ))}
                    {!dossiers.filter((d) => d.student_name?.toLowerCase().includes(ftDossierQuery.toLowerCase())).length && (
                      <p className="px-3 py-2 text-xs text-gray-400">Aucun apprenant trouvé.</p>
                    )}
                  </div>
                )}
              </div>
              <div>
                <label className="text-sm font-medium">Nom du candidat</label>
                <Input value={ftNom} onChange={(e) => setFtNom(e.target.value)} data-testid="ft-nom" />
              </div>
              <div>
                <label className="text-sm font-medium">Email du candidat (optionnel)</label>
                <Input type="email" value={ftEmail} onChange={(e) => setFtEmail(e.target.value)} placeholder="candidat@email.com" data-testid="ft-email" />
                <p className="text-xs text-gray-500 mt-1">Si renseigné, le lien est envoyé par email en plus d'être copié.</p>
              </div>
              <div>
                <label className="text-sm font-medium">Catégorie de formation</label>
                <Select value={ftCategory} onValueChange={setFtCategory}>
                  <SelectTrigger data-testid="ft-category"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {["CACES", "PERMIS", "AUTO_ECOLE", "SSIAP", "VTC_TAXI", "ECSR", "VENTE"].map((c) => (
                      <SelectItem key={c} value={c}>{c}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <label className="text-sm font-medium">Session (optionnel)</label>
                <Input value={ftSession} onChange={(e) => setFtSession(e.target.value)} data-testid="ft-session" />
              </div>
              <div>
                <label className="text-sm font-medium">Évaluateur assigné</label>
                <Select value={ftEvaluateur} onValueChange={setFtEvaluateur}>
                  <SelectTrigger data-testid="ft-evaluateur"><SelectValue placeholder="Choisir un évaluateur" /></SelectTrigger>
                  <SelectContent>
                    {staff.map((s) => <SelectItem key={s.id} value={s.name}>{s.name}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="flex justify-end gap-2 mt-2">
              <Button variant="outline" onClick={() => setFtOpen(false)}>Annuler</Button>
              <Button onClick={createFrenchTest} disabled={creatingFt} className="bg-[#0a0a0a] hover:bg-[#1a1a1a] text-white" data-testid="ft-create-submit">
                {creatingFt ? "Création..." : "Créer le lien"}
              </Button>
            </div>
          </DialogContent>
        </Dialog>
        <Dialog open={genOpen} onOpenChange={(v) => { setGenOpen(v); if (!v) resetGenForm(); }}>
          <DialogTrigger asChild>
            <Button className="bg-[#0a0a0a] hover:bg-[#1a1a1a] text-white" data-testid="gen-doc-btn">
              <Plus size={16} className="mr-1" /> Générer un document
            </Button>
          </DialogTrigger>
          <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto" data-testid="gen-dialog">
            <DialogHeader><DialogTitle>Générer un PDF depuis un modèle</DialogTitle></DialogHeader>
            <div className="space-y-4 mt-2">
              <div>
                <label className="text-sm font-medium">Modèle</label>
                <Select value={tplId} onValueChange={selectTemplate}>
                  <SelectTrigger data-testid="gen-template"><SelectValue placeholder="Choisir un modèle" /></SelectTrigger>
                  <SelectContent>
                    {templates.map((t) => <SelectItem key={t.id} value={t.id}>{t.nom} ({t.type_doc})</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>

              {isDevis && (
                <DevisFormationForm ctx={ctx} setCtx={setCtx} dossiers={dossiers}
                  onDossier={(d) => { setSelectedDossierId(d.id); setSendEmail(d.student_email || ""); }} />
              )}

              {tplId && !isStructuredTemplate && !isDevis && (
                <div>
                  <label className="text-sm font-medium mb-1 block">Source des informations</label>
                  <div className="flex gap-2">
                    <button type="button" onClick={() => setSourceMode("manual")} className={`flex-1 text-sm px-3 py-2 rounded-md border ${sourceMode === "manual" ? "border-[#d4af37] bg-[#d4af37]/10" : "border-gray-200"}`}>
                      Saisie manuelle
                    </button>
                    <button type="button" onClick={() => setSourceMode("db")} className={`flex-1 text-sm px-3 py-2 rounded-md border ${sourceMode === "db" ? "border-[#d4af37] bg-[#d4af37]/10" : "border-gray-200"}`}>
                      Depuis un dossier (base de données)
                    </button>
                  </div>
                </div>
              )}

              {tplId && !isDevis && (sourceMode === "db" || isStructuredTemplate) && (
                <div>
                  <label className="text-sm font-medium">Dossier {isStructuredTemplate && "(récupération de points)"}</label>
                  <Input
                    placeholder="Rechercher un apprenant par nom..."
                    value={dossierQuery}
                    onChange={(e) => setDossierQuery(e.target.value)}
                    className="mb-2"
                    data-testid="gen-dossier-search"
                  />
                  <div className="max-h-40 overflow-y-auto border border-gray-200 rounded-md divide-y">
                    {filteredDossiers
                      .filter((d) => !isStructuredTemplate || d.category === "PERMIS")
                      .map((d) => (
                        <button
                          type="button"
                          key={d.id}
                          onClick={() => applyDossierToContext(d)}
                          className={`w-full text-left px-3 py-2 text-sm hover:bg-gray-50 ${selectedDossierId === d.id ? "bg-[#d4af37]/10" : ""}`}
                        >
                          <span className="font-medium">{d.student_name}</span>
                          <span className="text-xs text-gray-400 ml-2">{d.formation_title}</span>
                          {d.stage ? (
                            <span className="text-xs text-[#0B7238] ml-2">
                              Session du {d.stage.date_debut} au {d.stage.date_fin}
                            </span>
                          ) : (
                            <span className="text-xs text-amber-600 ml-2">Aucune session affectée</span>
                          )}
                        </button>
                      ))}
                    {!filteredDossiers.length && <p className="px-3 py-2 text-xs text-gray-400">Aucun dossier trouvé.</p>}
                  </div>
                </div>
              )}

              {tplId && !isStructuredTemplate && !isDevis && (
                <div>
                  <div className="flex items-center justify-between">
                    <label className="text-sm font-medium">Champs du modèle</label>
                    <button
                      type="button"
                      onClick={() => selectTemplate(tplId)}
                      className="text-xs text-gray-500 hover:text-gray-800 underline"
                    >
                      Réinitialiser depuis le modèle
                    </button>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mt-2 max-h-80 overflow-y-auto pr-1">
                    {Object.keys(ctx).map((k) => (
                      <div key={k}>
                        <label className="text-xs text-gray-500 block mb-1 font-mono">{k}</label>
                        <Input
                          value={ctx[k]}
                          onChange={(e) => setCtx((c) => ({ ...c, [k]: e.target.value }))}
                          data-testid={`gen-field-${k}`}
                        />
                      </div>
                    ))}
                  </div>
                  <p className="text-xs text-gray-500 mt-2">
                    Les infos entreprise et les dates sont pré-remplies automatiquement.
                    {sourceMode === "db" ? " Les champs correspondants ont été pré-remplis depuis le dossier sélectionné." : " Complétez les champs propres à l'élève / la formation."}
                  </p>
                </div>
              )}

              {tplId && (
                <div>
                  <label className="text-sm font-medium mb-1 block">Destinataire</label>
                  <div className="flex gap-2 mb-2">
                    <button type="button" onClick={() => setSendMode("download")} className={`flex-1 text-sm px-3 py-2 rounded-md border ${sendMode === "download" ? "border-[#d4af37] bg-[#d4af37]/10" : "border-gray-200"}`}>
                      Générer et télécharger depuis la bibliothèque
                    </button>
                    <button type="button" onClick={() => setSendMode("email")} className={`flex-1 text-sm px-3 py-2 rounded-md border ${sendMode === "email" ? "border-[#d4af37] bg-[#d4af37]/10" : "border-gray-200"}`}>
                      Envoyer par email
                    </button>
                  </div>
                  {sendMode === "email" && (
                    <div className="space-y-2">
                      <Input
                        type="email" placeholder="destinataire@email.com"
                        value={sendEmail} onChange={(e) => setSendEmail(e.target.value)}
                        data-testid="gen-send-email"
                      />
                      <Input
                        placeholder="Message (optionnel)"
                        value={sendMessage} onChange={(e) => setSendMessage(e.target.value)}
                      />
                      <p className="text-xs text-gray-400">Le document reste aussi enregistré dans la bibliothèque comme d'habitude.</p>
                    </div>
                  )}
                </div>
              )}
            </div>
            <div className="flex justify-end gap-2 mt-4">
              <Button variant="outline" onClick={() => setGenOpen(false)}>Annuler</Button>
              <Button variant="outline" onClick={previewTemplate} disabled={!tplId || previewing || isStructuredTemplate} data-testid="gen-preview">
                <Eye size={16} className="mr-1" /> {previewing ? "Aperçu..." : "Aperçu"}
              </Button>
              <Button onClick={generate} disabled={generating} className="bg-[#d4af37] text-black hover:bg-[#b8941f]" data-testid="gen-submit">
                {generating ? "Génération..." : "Générer"}
              </Button>
            </div>
          </DialogContent>
        </Dialog>
        </div>
      </div>

      {tests.length > 0 && (
        <Card className="overflow-hidden border border-gray-200 rounded-md shadow-none">
          <div className="px-4 py-3 border-b border-gray-200">
            <p className="overline">Tests de positionnement envoyés</p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-gray-50 text-left border-b border-gray-200">
                <tr>
                  <th className="py-2 px-4 overline">Candidat</th>
                  <th className="py-2 px-4 overline">Session</th>
                  <th className="py-2 px-4 overline">Évaluateur</th>
                  <th className="py-2 px-4 overline">Statut</th>
                  <th className="py-2 px-4 overline text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {tests.map((t) => (
                  <tr key={t.id} className="border-b border-gray-100 hover:bg-gray-50">
                    <td className="py-2 px-4 font-medium">{t.stagiaire_nom}</td>
                    <td className="py-2 px-4 text-xs text-gray-500">{t.session || "—"}</td>
                    <td className="py-2 px-4 text-xs text-gray-500">{t.evaluateur || "—"}</td>
                    <td className="py-2 px-4">
                      {t.status === "submitted"
                        ? <Badge className="bg-[#0B7238]/10 text-[#0B7238] hover:bg-[#0B7238]/10 text-xs">Complété</Badge>
                        : <Badge variant="outline" className="text-xs">En attente</Badge>}
                    </td>
                    <td className="py-2 px-4 text-right">
                      <div className="inline-flex gap-1">
                        {t.status === "pending" && (
                          <>
                            <button onClick={() => copyTestLink(t.link)} className="p-1.5 hover:bg-gray-100 rounded" title="Copier le lien">
                              <Copy size={14} />
                            </button>
                            <button onClick={() => openSendLink("positioning", t)} className="p-1.5 hover:bg-gray-100 rounded" title="Envoyer le lien par email">
                              <EnvelopeSimple size={14} />
                            </button>
                          </>
                        )}
                        {t.status === "submitted" && (
                          <button onClick={() => downloadTestResult(t)} className="p-1.5 hover:bg-gray-100 rounded" title="Voir le résultat">
                            <ClipboardText size={14} />
                          </button>
                        )}
                        <AlertDialog open={deletingTestId === t.id} onOpenChange={(v) => !v && setDeletingTestId(null)}>
                          <AlertDialogTrigger asChild>
                            <button onClick={() => setDeletingTestId(t.id)} className="p-1.5 hover:bg-red-50 rounded text-red-500 hover:text-red-600" title="Supprimer">
                              <Trash size={14} />
                            </button>
                          </AlertDialogTrigger>
                          <AlertDialogContent>
                            <AlertDialogHeader>
                              <AlertDialogTitle className="flex items-center gap-2"><Warning size={20} className="text-red-500" weight="fill" /> Supprimer le test</AlertDialogTitle>
                              <AlertDialogDescription>
                                Êtes-vous sûr de vouloir supprimer le test de <span className="font-semibold">{t.stagiaire_nom}</span> ?<br/>
                                <span className="text-xs text-red-500">Cette action est irréversible.</span>
                              </AlertDialogDescription>
                            </AlertDialogHeader>
                            <AlertDialogFooter>
                              <AlertDialogCancel>Annuler</AlertDialogCancel>
                              <AlertDialogAction onClick={() => deletePositioningTest(t.id)} className="bg-red-600 hover:bg-red-700 text-white">Supprimer</AlertDialogAction>
                            </AlertDialogFooter>
                          </AlertDialogContent>
                        </AlertDialog>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {frenchTests.length > 0 && (
        <Card className="overflow-hidden border border-gray-200 rounded-md shadow-none">
          <div className="px-4 py-3 border-b border-gray-200">
            <p className="overline">Tests de français envoyés</p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-gray-50 text-left border-b border-gray-200">
                <tr>
                  <th className="py-2 px-4 overline">Candidat</th>
                  <th className="py-2 px-4 overline">Catégorie</th>
                  <th className="py-2 px-4 overline">Session</th>
                  <th className="py-2 px-4 overline">Évaluateur</th>
                  <th className="py-2 px-4 overline">Statut</th>
                  <th className="py-2 px-4 overline">Niveau</th>
                  <th className="py-2 px-4 overline text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {frenchTests.map((t) => (
                  <tr key={t.id} className="border-b border-gray-100 hover:bg-gray-50">
                    <td className="py-2 px-4 font-medium">{t.stagiaire_nom}</td>
                    <td className="py-2 px-4 text-xs text-gray-500">{t.category}</td>
                    <td className="py-2 px-4 text-xs text-gray-500">{t.session || "—"}</td>
                    <td className="py-2 px-4 text-xs text-gray-500">{t.evaluateur || "—"}</td>
                    <td className="py-2 px-4">
                      {t.status === "submitted"
                        ? <Badge className="bg-[#0B7238]/10 text-[#0B7238] hover:bg-[#0B7238]/10 text-xs">Complété</Badge>
                        : <Badge variant="outline" className="text-xs">En attente</Badge>}
                    </td>
                    <td className="py-2 px-4">
                      {t.status !== "submitted" ? (
                        <span className="text-xs text-gray-300">—</span>
                      ) : t.niveau ? (
                        <button onClick={() => openEval(t)} data-testid={`eval-ft-${t.id}`}>
                          <Badge variant="outline" className="text-xs hover:bg-gray-100">{NIVEAU_LABEL[t.niveau] || t.niveau}</Badge>
                        </button>
                      ) : (
                        <button onClick={() => openEval(t)} className="text-xs text-[#d4af37] hover:underline" data-testid={`eval-ft-${t.id}`}>Noter</button>
                      )}
                    </td>
                    <td className="py-2 px-4 text-right">
                      <div className="inline-flex gap-1">
                        {t.status === "pending" && (
                          <>
                            <button onClick={() => copyTestLink(t.link)} className="p-1.5 hover:bg-gray-100 rounded" title="Copier le lien">
                              <Copy size={14} />
                            </button>
                            <button onClick={() => openSendLink("french", t)} className="p-1.5 hover:bg-gray-100 rounded" title="Envoyer le lien par email">
                              <EnvelopeSimple size={14} />
                            </button>
                          </>
                        )}
                        {t.status === "submitted" && (
                          <button onClick={() => downloadFrenchTestResult(t)} className="p-1.5 hover:bg-gray-100 rounded" title="Voir le résultat">
                            <ClipboardText size={14} />
                          </button>
                        )}
                        <AlertDialog open={deletingFtId === t.id} onOpenChange={(v) => !v && setDeletingFtId(null)}>
                          <AlertDialogTrigger asChild>
                            <button onClick={() => setDeletingFtId(t.id)} className="p-1.5 hover:bg-red-50 rounded text-red-500 hover:text-red-600" title="Supprimer">
                              <Trash size={14} />
                            </button>
                          </AlertDialogTrigger>
                          <AlertDialogContent>
                            <AlertDialogHeader>
                              <AlertDialogTitle className="flex items-center gap-2"><Warning size={20} className="text-red-500" weight="fill" /> Supprimer le test</AlertDialogTitle>
                              <AlertDialogDescription>
                                Êtes-vous sûr de vouloir supprimer le test de <span className="font-semibold">{t.stagiaire_nom}</span> ?<br/>
                                <span className="text-xs text-red-500">Cette action est irréversible.</span>
                              </AlertDialogDescription>
                            </AlertDialogHeader>
                            <AlertDialogFooter>
                              <AlertDialogCancel>Annuler</AlertDialogCancel>
                              <AlertDialogAction onClick={() => deleteFrenchTest(t.id)} className="bg-red-600 hover:bg-red-700 text-white">Supprimer</AlertDialogAction>
                            </AlertDialogFooter>
                          </AlertDialogContent>
                        </AlertDialog>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      <div className="flex flex-wrap gap-2 items-center">
        <Select value={type} onValueChange={setType}>
          <SelectTrigger className="w-56" data-testid="type-filter"><SelectValue /></SelectTrigger>
          <SelectContent>
            {TYPES.map((t) => <SelectItem key={t} value={t}>{t === "all" ? "Tous les types" : t}</SelectItem>)}
          </SelectContent>
        </Select>
        <div className="relative flex-1 max-w-md">
          <MagnifyingGlass size={16} className="absolute left-3 top-3 text-gray-400" />
          <Input placeholder="Rechercher..." value={q} onChange={(e) => setQ(e.target.value)} className="pl-9" data-testid="search" />
        </div>
      </div>

      <Card className="overflow-hidden border border-gray-200 rounded-md shadow-none">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 text-left border-b border-gray-200">
              <tr>
                <th className="py-3 px-4 overline">Document</th>
                <th className="py-3 px-4 overline">Type</th>
                <th className="py-3 px-4 overline">Signé</th>
                <th className="py-3 px-4 overline">Généré par</th>
                <th className="py-3 px-4 overline">Date</th>
                <th className="py-3 px-4 overline text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((d) => (
                <tr key={d.id} className="border-b border-gray-100 hover:bg-gray-50" data-testid={`row-${d.id}`}>
                  <td className="py-3 px-4">
                    <div className="flex items-center gap-2">
                      <FilePdf size={16} className="text-[#d0021b]" weight="fill" />
                      <span className="font-medium">{d.nom_fichier}</span>
                    </div>
                    {d.template_nom && <p className="text-xs text-gray-500 ml-6">{d.template_nom}</p>}
                  </td>
                  <td className="py-3 px-4"><Badge variant="outline" className="text-xs">{d.type_doc}</Badge></td>
                  <td className="py-3 px-4">
                    {d.signed ? <Badge className="bg-[#0B7238]/10 text-[#0B7238] hover:bg-[#0B7238]/10 text-xs">Signé</Badge> : <span className="text-xs text-gray-400">—</span>}
                  </td>
                  <td className="py-3 px-4 text-xs">{d.generated_by_name || "—"}</td>
                  <td className="py-3 px-4 text-xs text-gray-500 font-mono">{formatDateFR(d.generated_at)}</td>
                  <td className="py-3 px-4 text-right">
                    <div className="inline-flex gap-1">
                      <button onClick={() => view(d.id)} className="p-1.5 hover:bg-gray-100 rounded" title="Voir"><FileText size={14} /></button>
                      <button onClick={() => download(d.id, d.nom_fichier)} className="p-1.5 hover:bg-gray-100 rounded" title="Télécharger" data-testid={`dl-${d.id}`}><DownloadSimple size={14} /></button>
                      {!d.signed && (
                        <button onClick={() => signDocument(d.id)} className="p-1.5 hover:bg-gray-100 rounded text-[#d4af37]" title="Signer avec ma signature enregistrée" data-testid={`sign-${d.id}`}>
                          <PenNib size={14} />
                        </button>
                      )}
                      <AlertDialog>
                        <AlertDialogTrigger asChild>
                          <button 
                            className="p-1.5 hover:bg-red-50 rounded text-red-500 hover:text-red-600" 
                            title="Supprimer"
                            data-testid={`delete-${d.id}`}
                          >
                            <Trash size={14} />
                          </button>
                        </AlertDialogTrigger>
                        <AlertDialogContent>
                          <AlertDialogHeader>
                            <AlertDialogTitle className="flex items-center gap-2">
                              <Warning size={20} className="text-red-500" weight="fill" />
                              Supprimer le document
                            </AlertDialogTitle>
                            <AlertDialogDescription>
                              Êtes-vous sûr de vouloir supprimer le document <span className="font-semibold">{d.nom_fichier}</span> ?<br/>
                              <span className="text-xs text-red-500">Cette action est irréversible.</span>
                            </AlertDialogDescription>
                          </AlertDialogHeader>
                          <AlertDialogFooter>
                            <AlertDialogCancel>Annuler</AlertDialogCancel>
                            <AlertDialogAction 
                              onClick={() => deleteDocument(d.id)}
                              className="bg-red-600 hover:bg-red-700 text-white"
                            >
                              Supprimer
                            </AlertDialogAction>
                          </AlertDialogFooter>
                        </AlertDialogContent>
                      </AlertDialog>
                    </div>
                  </td>
                </tr>
              ))}
              {!filtered.length && <tr><td colSpan="6" className="py-12 text-center text-gray-400">Aucun document.</td></tr>}
            </tbody>
          </table>
        </div>
      </Card>

      <Dialog open={!!sendTarget} onOpenChange={(v) => !v && setSendTarget(null)}>
        <DialogContent>
          <DialogHeader><DialogTitle>Envoyer le lien par email</DialogTitle></DialogHeader>
          {sendTarget && (
            <div className="space-y-3 mt-2">
              <p className="text-sm text-gray-500">Candidat : <b>{sendTarget.test.stagiaire_nom}</b></p>
              <div>
                <label className="text-sm font-medium">Adresse email</label>
                <Input type="email" value={sendEmailInput} onChange={(e) => setSendEmailInput(e.target.value)} placeholder="candidat@email.com" data-testid="send-link-email" />
              </div>
              <div className="flex justify-end gap-2 mt-2">
                <Button variant="outline" onClick={() => setSendTarget(null)}>Annuler</Button>
                <Button onClick={sendLink} disabled={sendingLink} className="bg-[#0a0a0a] hover:bg-[#1a1a1a] text-white">
                  {sendingLink ? "Envoi..." : "Envoyer"}
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={!!evalTarget} onOpenChange={(v) => !v && setEvalTarget(null)}>
        <DialogContent>
          <DialogHeader><DialogTitle>Évaluer le test de français</DialogTitle></DialogHeader>
          {evalTarget && (
            <div className="space-y-3 mt-2">
              <p className="text-sm text-gray-500">Candidat : <b>{evalTarget.stagiaire_nom}</b></p>
              <div>
                <label className="text-sm font-medium">Niveau de français observé</label>
                <Select value={evalNiveau} onValueChange={setEvalNiveau}>
                  <SelectTrigger data-testid="eval-niveau"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {Object.entries(NIVEAU_LABEL).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <label className="text-sm font-medium">Adaptation pédagogique</label>
                <Select value={evalAdaptation} onValueChange={setEvalAdaptation}>
                  <SelectTrigger data-testid="eval-adaptation"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {Object.entries(ADAPTATION_LABEL).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <label className="text-sm font-medium">Notes (optionnel)</label>
                <Textarea rows={3} value={evalNotes} onChange={(e) => setEvalNotes(e.target.value)} data-testid="eval-notes" />
              </div>
              <div className="flex justify-end gap-2 mt-2">
                <Button variant="outline" onClick={() => setEvalTarget(null)}>Annuler</Button>
                <Button onClick={saveEval} disabled={savingEval} className="bg-[#0a0a0a] hover:bg-[#1a1a1a] text-white" data-testid="eval-save">
                  {savingEval ? "Enregistrement..." : "Enregistrer"}
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}