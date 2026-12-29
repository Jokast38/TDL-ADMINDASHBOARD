import { useEffect, useMemo, useState } from "react";
import NomPrenomChamps, { NOM_PRENOM_VIDE, erreurNomPrenom, formaterNom, formaterPrenom, nomComplet, separerNom } from "@/components/NomPrenomChamps";
import { useLocation, useNavigate } from "react-router-dom";
import { api } from "@/lib/api";
import { selectableStages } from "@/lib/selectableStages";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { formatDateFR, formatDateTimeFR } from "@/lib/dateFormat";
import { PAYMENT_LABEL, PAYMENT_PAID_LIKE, stripeStatusLabel } from "@/lib/paymentStatus";
import InscriptionNotesDialog from "@/components/InscriptionNotesDialog";
import ReinscriptionCmaChamps, { REINSC_VIDE, estReinscriptionCma, erreurReinscription, champsReinscription, formationAvecMontant } from "@/components/ReinscriptionCmaChamps";
import CacesCategoriesPicker, { isCacesR489, categoriesDepuisTitre } from "@/components/caces/CacesCategoriesPicker";
import { CAS_STAGE_OPTIONS, estStagePoints } from "@/constants/casStage";
import CasStagePicker from "@/components/CasStagePicker";
import FormulePicker, { formulesDe, formuleChoisie } from "@/components/FormulePicker";
import PaiementInscriptionChoix, { PAIEMENT_INITIAL, erreurPaiement, envoyerLienPaiement } from "@/components/PaiementInscriptionChoix";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger
} from "@/components/ui/alert-dialog";
import { NotePencil } from "@phosphor-icons/react";
import { MagnifyingGlass, PencilSimple, XCircle, ArrowCounterClockwise, PhoneCall, Check, Trash, GraduationCap, Hourglass, CaretRight, CaretDown, Plus, CreditCard, CalendarCheck, ArrowsClockwise, DownloadSimple } from "@phosphor-icons/react";
import { toast } from "sonner";
import { telechargerCsv, dansPeriode } from "@/lib/exportCsv";
import { erreurTelephone } from "@/lib/telephone";

const fmtMoney = (n) => new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR" }).format(n || 0);

// "cpf_valide"/"cpf_attente" couvrent le financement CPF (dossier de
// financement validé ou pas encore) — distinct de "paid"/"pending" qui
// concernent un règlement direct (carte, espèces...). CPF validé est traité
// visuellement comme un paiement acquis (vert), comme "Payé".
// Libellés partagés (lib/paymentStatus.js) : « Paiement en cours » manquait,
// le sélecteur s'affichait vide pour ces inscriptions.

// Mode de règlement réel — distinct de payment_status (payé/en attente).
// "CMA" n'est pas un mode de paiement (juste le statut du compte CMA, déjà
// suivi dans sa propre colonne) donc volontairement absent d'ici.
const PAYMENT_METHOD_LABEL = {
  carte: "Carte bancaire", especes: "Espèces", virement: "Virement",
  cheque: "Chèque", cpf: "CPF", klarna: "Klarna", autre: "Autre",
};

// Options CMA — la "CMA" ici signifie juste que le compte CMA du candidat a
// été créé, pas un financement ; statuts de suivi de ce compte.
const CMA_OPTIONS = ["OUI", "NON", "En vérification", "A payer", "Pièces refusées"];
// Options CPF — financement par le Compte Personnel de Formation ; si "OUI",
// voir le champ titulaire juste à côté (CpfCell ci-dessous).
// "En attente France Travail" (demande de Lina, 23/12) : une demande d'aide au
// financement a été faite auprès de France Travail, on suit le dossier
// jusqu'à leur réponse — filtrable via le filtre « CPF » de la liste.
const CPF_ATTENTE_FT = "En attente France Travail";
const CPF_OPTIONS = ["OUI", "NON", "En attente", CPF_ATTENTE_FT];
// Catégories de formation pour lesquelles la CMA n'a pas de sens (ex:
// récupération de points — pas de compte CMA à créer pour ce type de stage).
const NO_CMA_CATEGORIES = ["PERMIS"];
const VTC_TAXI_CATEGORY = "VTC_TAXI";

function FundingCell({ value, onSave, disabled, testId, options }) {
  const isPreset = options.includes(value);
  const isCustom = !!value && !isPreset;
  const [mode, setMode] = useState(isCustom ? "autre" : "preset");
  const [customValue, setCustomValue] = useState(isCustom ? value : "");
  // Focus seulement quand l'agent vient de choisir « Autre... » (2026-12-10) :
  // avec autoFocus permanent, chaque ligne ayant une note libre volait le focus
  // à son affichage — la page s'ouvrait défilée sur la colonne CMA et la frappe
  // dans la recherche partait dans la note libre dès que le tableau se filtrait.
  const [focusNote, setFocusNote] = useState(false);

  const handleSelect = (v) => {
    if (v === "autre") {
      setMode("autre");
      setFocusNote(true);
      return;
    }
    setMode("preset");
    onSave(v === "vide" ? "" : v);
  };

  const saveCustom = () => {
    if (customValue !== (isCustom ? value : "")) onSave(customValue);
  };

  if (mode === "autre") {
    return (
      <div className="flex items-center gap-1">
        <input
          autoFocus={focusNote}
          value={customValue}
          onChange={(e) => setCustomValue(e.target.value)}
          onBlur={saveCustom}
          placeholder="Note libre"
          className="w-24 text-xs border border-gray-200 rounded px-1.5 py-1 focus:outline-none focus:ring-1 focus:ring-[#d4af37]"
          disabled={disabled}
          data-testid={testId}
        />
        <button
          type="button"
          onClick={() => { setMode("preset"); setCustomValue(""); if (value) onSave(""); }}
          className="text-[10px] text-gray-400 hover:text-red-600"
          title="Revenir aux options"
        >×</button>
      </div>
    );
  }

  return (
    <Select value={isPreset ? value : (value ? "autre" : "vide")} onValueChange={handleSelect} disabled={disabled}>
      <SelectTrigger className={`h-7 text-xs border-gray-200 ${value === CPF_ATTENTE_FT ? "w-32 text-[#F5A623]" : "w-24"}`} data-testid={testId} title={value === CPF_ATTENTE_FT ? "CPF – En attente de validation France Travail" : undefined}>
        <SelectValue placeholder="—" />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="vide">—</SelectItem>
        {options.map((o) => <SelectItem key={o} value={o}>{o === CPF_ATTENTE_FT ? "CPF – En attente de validation France Travail" : o}</SelectItem>)}
        <SelectItem value="autre">Autre...</SelectItem>
      </SelectContent>
    </Select>
  );
}

// Tag de suivi commercial manuel — distinct du statut du dossier (traitement
// administratif) et du statut de l'inscription (active/annulée) : c'est le
// suivi "où en est le contact avec cette personne" (voir backend/models/
// inscription.py:InscriptionUpdate.contact_status).
const CONTACT_STATUS_LABEL = {
  en_cours: "En cours d'inscription", a_contacter: "À contacter",
  sans_reponse: "Sans réponse", finalisee: "Inscription finalisée",
  non_qualifie: "Prospect non qualifié",
};
const CONTACT_STATUS_COLOR = {
  en_cours: "bg-blue-100 text-blue-700 hover:bg-blue-100",
  a_contacter: "bg-[#F5A623]/10 text-[#F5A623] hover:bg-[#F5A623]/10",
  sans_reponse: "bg-red-100 text-red-700 hover:bg-red-100",
  finalisee: "bg-[#0B7238]/10 text-[#0B7238] hover:bg-[#0B7238]/10",
  non_qualifie: "bg-gray-200 text-gray-600 hover:bg-gray-200",
};

// Statut du dossier de traitement (voir backend/routers/inscriptions.py — collection
// dossiers). "nouveau" est le seul statut qui déclenche le récap matinal envoyé aux
// employés (voir services/staff_notify.py) : dès qu'on le fait passer à un statut
// suivant, le dossier sort automatiquement de ce récap.
const DOSSIER_STATUS_LABEL = {
  nouveau: "À traiter", en_verification: "En cours", complet: "Complet",
  soumis_ants: "Soumis ANTS", termine: "Terminé", rejete: "À corriger",
};

// Catégorie de formation déduite côté backend (voir routers/callback.py) selon
// l'origine du formulaire — mêmes libellés que Employees.jsx (attribution).
const CATEGORY_LABELS = {
  CACES: "CACES", PERMIS: "Récupération de points", AUTO_ECOLE: "Auto-école",
  SSIAP: "SSIAP", VTC_TAXI: "VTC / Taxi", ECSR: "ECSR", VENTE: "Conseiller de Vente",
};

const callbackInterest = (c) => {
  if (c.source === "offre_fidelite" && c.session) {
    return `Offre fidélité — session du ${c.session}`;
  }
  if (c.interest && CATEGORY_LABELS[c.interest]) {
    return CATEGORY_LABELS[c.interest];
  }
  if (c.source === "contact_form") {
    return c.message?.trim() ? c.message.trim() : "Formulaire de contact du site";
  }
  return "Non précisé";
};

// Origine de l'inscription — le champ `source` est en texte libre (attribution
// marketing), on le regroupe ici en 3 catégories utiles pour l'équipe : le
// site public (formulaire d'inscription ou landing page), une inscription
// saisie sur place par un agent, et un import en masse (Excel) qui suit un
// traitement différent (financement CPF à instruire, pas de contact initial
// à passer) — d'où l'intérêt de pouvoir l'isoler.
// "meta_ads" n'est pas une vraie valeur d'origine (c'est un sous-ensemble de
// ORIGIN_WEBSITE, détecté via `from_meta_ads` — voir backend/routers/
// inscriptions.py) mais on la propose dans le même filtre "Origine" par
// commodité : c'est la question qu'on se pose le plus souvent ("est-ce que ça
// vient de la pub ?"), pas la peine d'ajouter un filtre séparé pour ça.
const ORIGIN_META_ADS = "meta_ads";
const ORIGIN_IMPORTED = "imported";
const ORIGIN_WALKIN = "walkin";
const ORIGIN_WEBSITE = "website";
const ORIGIN_LABEL = {
  [ORIGIN_WEBSITE]: "Site internet", [ORIGIN_META_ADS]: "Pub Meta",
  [ORIGIN_WALKIN]: "Sur place (agent)", [ORIGIN_IMPORTED]: "Import Excel",
};
const ORIGIN_COLOR = {
  [ORIGIN_WEBSITE]: "bg-blue-50 text-blue-700 border-blue-200",
  [ORIGIN_META_ADS]: "bg-indigo-50 text-indigo-700 border-indigo-200",
  [ORIGIN_WALKIN]: "bg-purple-50 text-purple-700 border-purple-200",
  [ORIGIN_IMPORTED]: "bg-teal-50 text-teal-700 border-teal-200",
};
const getOrigin = (i) => {
  // Prospect Meta retrouvé (même email ou téléphone, arrivé avant) : la vraie
  // origine est la pub Meta, même saisi sur place (rapprochement du 2026-11-24).
  if (i.origine_reelle === "meta") return ORIGIN_META_ADS;
  if ((i.source || "").startsWith("excel_import")) return ORIGIN_IMPORTED;
  if (i.source === "admin_walkin") return ORIGIN_WALKIN;
  if (i.from_meta_ads) return ORIGIN_META_ADS;
  return ORIGIN_WEBSITE;
};

// La landing Meta (StageRecuperationPointsLanding.jsx) renvoie vers la fiche
// publique à 200€ tout visiteur sans preuve d'origine Meta (fbclid, cookie
// _fbc, referrer) — pour qu'un agent puisse quand même prévisualiser la
// vraie page depuis le dashboard (ex: landing_url enregistrée il y a
// longtemps, fbclid expiré), on ajoute ce paramètre que la page reconnaît
// comme un accès de prévisualisation légitime.
const previewLandingUrl = (url) => {
  try {
    const u = new URL(url);
    u.searchParams.set("preview", "admin");
    return u.toString();
  } catch {
    return url;
  }
};

const PAGE_SIZE = 25;

export default function Inscriptions() {
  const location = useLocation();
  const navigate = useNavigate();
  const [items, setItems] = useState([]);
  // Redirection depuis le bilan détaillé d'un employé (EmployeeAudit.jsx)
  const [q, setQ] = useState(location.state?.prefillSearch || new URLSearchParams(location.search).get("q") || "");
  const [paymentFilter, setPaymentFilter] = useState("all"); // all | paid | unpaid
  const [traitementFilter, setTraitementFilter] = useState("all"); // all | traite | non_traite
  const [statusFilter, setStatusFilter] = useState("all"); // all | active | cloturee
  const [contactFilter, setContactFilter] = useState("all"); // all | en_cours | a_contacter | sans_reponse | finalisee
  const [formationFilter, setFormationFilter] = useState("all");
  const [originFilter, setOriginFilter] = useState("all"); // all | website | walkin | imported
  const [monthFilter, setMonthFilter] = useState("all"); // all | "YYYY-MM" (mois de la session de formation)
  const [lieuFilter, setLieuFilter] = useState("all"); // all | lieu_ville exact
  const [cpfFilter, setCpfFilter] = useState("all"); // all | une valeur de CPF_OPTIONS
  // 2026-12-28 : par défaut la liste ne montre plus les dossiers terminés
  // (payés ET inscription finalisée) — vue « Terminées » ou « Toutes » pour les revoir.
  const [vueFilter, setVueFilter] = useState("a_traiter"); // a_traiter | terminees | all
  const [cmaFilter, setCmaFilter] = useState("all"); // all | une valeur de CMA_OPTIONS | vide
  const [agentFilter, setAgentFilter] = useState("all"); // all | processed_by_name | aucun
  // Période sur la date d'inscription (2026-12-07) — sert aussi à l'export CSV.
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [page, setPage] = useState(1);

  // Section "Demandes de rappel" : repliée par défaut pour laisser la place à
  // la liste des inscriptions ; dépliée automatiquement s'il y a de nouvelles
  // demandes non traitées, tant que l'utilisateur n'a pas lui-même choisi un
  // état (callbacksToggled).
  const [callbacksCollapsed, setCallbacksCollapsed] = useState(true);
  const [callbacksToggled, setCallbacksToggled] = useState(false);

  const [editOpen, setEditOpen] = useState(false);
  const [editItem, setEditItem] = useState(null);
  // Notes datées et signées (fenêtre dédiée) et catégories CACES modifiables
  // depuis la liste (demande du 2026-11-26).
  const [notesFor, setNotesFor] = useState(null);
  const [catsFor, setCatsFor] = useState(null); // { item, value }
  const [savingCats, setSavingCats] = useState(false);
  const saveCats = async () => {
    setSavingCats(true);
    try {
      await api.put(`/inscriptions/${catsFor.item.id}`, { caces_categories: catsFor.value });
      toast.success("Catégories CACES enregistrées");
      setCatsFor(null);
      load();
    } catch (e) { toast.error(e.response?.data?.detail || "Catégories non enregistrées"); }
    finally { setSavingCats(false); }
  };
  const [editForm, setEditForm] = useState({ student_name: "", student_phone: "", notes: "", price: "" });
  const [saving, setSaving] = useState(false);

  const [callbacks, setCallbacks] = useState([]);

  const [formations, setFormations] = useState([]);
  const [stages, setStages] = useState([]);
  const [assignTarget, setAssignTarget] = useState(null); // inscription en cours de (ré)affectation
  const [assignStageId, setAssignStageId] = useState("");
  // Sessions passées proposées aussi (inscrit oublié, venu sur place).
  const [assignPassees, setAssignPassees] = useState(false);
  const [assigning, setAssigning] = useState(false);
  const [enrollOpen, setEnrollOpen] = useState(false);
  const [enrollCallback, setEnrollCallback] = useState(null);
  const [enrollForm, setEnrollForm] = useState({ formation_id: "", ...NOM_PRENOM_VIDE, email: "", phone: "", notes: "", caces_categories: [] });
  const [enrolling, setEnrolling] = useState(false);
  const [enrollPaiement, setEnrollPaiement] = useState({ ...PAIEMENT_INITIAL, mode: "aucun" });

  // Inscription sur place par un agent (walk-in), avec paiement carte
  // (Stripe) immédiat — distinct du flux "Inscrire" ci-dessus qui part d'une
  // demande de rappel existante et ne déclenche pas de paiement.
  const [walkinOpen, setWalkinOpen] = useState(false);
  const [walkinForm, setWalkinForm] = useState({ formation_id: "", ...NOM_PRENOM_VIDE, email: "", phone: "", notes: "", cma: "", cma_dossier_number: "", cpf: "", cpf_titulaire: "", caces_categories: [] });
  const [walkinSubmitting, setWalkinSubmitting] = useState(false);
  // Paiement à la création (2026-12-08) : encaisser, envoyer un lien au prix
  // proposé (email / SMS) ou rien — voir PaiementInscriptionChoix.jsx.
  const [walkinPaiement, setWalkinPaiement] = useState({ ...PAIEMENT_INITIAL, mode: "maintenant" });

  const openWalkin = () => {
    setWalkinForm({ formation_id: formations[0]?.id || "", ...NOM_PRENOM_VIDE, email: "", phone: "", notes: "", cma: "", cma_dossier_number: "", cpf: "", cpf_titulaire: "", caces_categories: [], ...REINSC_VIDE });
    setWalkinPaiement({ ...PAIEMENT_INITIAL, mode: "maintenant" });
    setWalkinOpen(true);
  };

  const submitWalkin = async () => {
    if (!walkinForm.formation_id) return toast.error("Choisissez une formation");
    const errNomWalkin = erreurNomPrenom(walkinForm);
    if (errNomWalkin) return toast.error(errNomWalkin);
    if (!walkinForm.email.trim()) return toast.error("Un email est requis pour créer l'inscription");
    const errTelWalkin = erreurTelephone(walkinForm.phone);
    if (errTelWalkin) return toast.error(errTelWalkin);
    const walkinCaces = isCacesR489(formations.find((f) => f.id === walkinForm.formation_id));
    if (walkinCaces && !walkinForm.caces_categories.length) return toast.error("Choisissez au moins une catégorie CACES");
    const walkinPoints = estStagePoints(formations.find((f) => f.id === walkinForm.formation_id));
    if (walkinPoints && !walkinForm.cas_stage) return toast.error("Indiquez le cas du stage (n°1 à n°4)");
    const walkinReinsc = estReinscriptionCma(formations.find((f) => f.id === walkinForm.formation_id));
    const errReinscWalkin = walkinReinsc && erreurReinscription(walkinForm);
    if (errReinscWalkin) return toast.error(errReinscWalkin);
    const errPaiement = erreurPaiement(walkinPaiement, walkinForm.phone);
    if (errPaiement) return toast.error(errPaiement);
    setWalkinSubmitting(true);
    try {
      const { data } = await api.post("/inscriptions", {
        formation_id: walkinForm.formation_id,
        student_name: nomComplet(walkinForm),
        student_nom: formaterNom(walkinForm.nom),
        student_prenom: formaterPrenom(walkinForm.prenom),
        student_email: walkinForm.email,
        student_phone: walkinForm.phone || null,
        notes: walkinForm.notes,
        source: "admin_walkin",
        caces_categories: walkinCaces ? walkinForm.caces_categories : undefined,
        cas_stage: walkinPoints ? walkinForm.cas_stage : undefined,
        date_naissance: walkinForm.date_naissance || undefined,
        formule: walkinForm.formule || undefined,
        ...(walkinReinsc ? champsReinscription(walkinForm) : {}),
        // Formation éligible CPF payée par la personne elle-même (sur place ou par lien).
        financing_mode: walkinPaiement.mode !== "aucun" && formations.find((f) => f.id === walkinForm.formation_id)?.cpf_eligible ? "auto" : undefined,
      });
      // CMA/CPF ne font pas partie du formulaire de création (InscriptionIn)
      // — saisis uniquement pour les formations VTC/Taxi (voir VTC_TAXI_CATEGORY
      // plus bas), appliqués juste après via la même route PUT que la colonne
      // CMA/CPF de la liste des inscriptions.
      const inscription = data.inscription || data;
      const fundingUpdate = {};
      if (walkinForm.cma) fundingUpdate.cma = walkinForm.cma;
      if (walkinForm.cma_dossier_number) fundingUpdate.cma_dossier_number = walkinForm.cma_dossier_number;
      if (walkinForm.cpf) fundingUpdate.cpf = walkinForm.cpf;
      if (walkinForm.cpf_titulaire) fundingUpdate.cpf_titulaire = walkinForm.cpf_titulaire;
      if (Object.keys(fundingUpdate).length) {
        try { await api.put(`/inscriptions/${inscription.id}`, fundingUpdate); } catch (e) { /* non bloquant */ }
      }
      const formation = formations.find((f) => f.id === walkinForm.formation_id);
      if (walkinPaiement.mode === "lien") {
        try {
          toast.success(await envoyerLienPaiement(inscription.id, walkinPaiement));
        } catch (e) {
          toast.error(e.response?.data?.detail || "Inscription créée, mais le lien de paiement n'a pas pu être envoyé");
        }
      }
      if (walkinPaiement.mode === "maintenant") {
        try {
          const { data: checkout } = await api.post("/payments/checkout", {
            inscription_id: inscription.id, allow_klarna: false,
          });
          if (checkout.url) {
            window.location.href = checkout.url;
            return;
          }
        } catch (e) {
          toast.error(e.response?.data?.detail || "Inscription créée, mais le paiement n'a pas pu être lancé — encaissez manuellement");
        }
      }
      toast.success("Inscription créée");
      setWalkinOpen(false);
      load();
    } catch (e) { toast.error(e.response?.data?.detail || "Erreur lors de l'inscription"); }
    finally { setWalkinSubmitting(false); }
  };

  const load = () => api.get("/inscriptions").then((r) => setItems(r.data)).catch(() => toast.error("Erreur de chargement"));
  const loadCallbacks = () => api.get("/callback-requests").then((r) => setCallbacks(r.data)).catch(() => {});

  useEffect(() => {
    load();
    loadCallbacks();
    api.get("/formations", { params: { active_only: true } }).then((r) => {
      setFormations(r.data);
      // Réinscription à l'examen CMA (formation interne, hors catalogue public).
      api.get("/inscriptions/reinscription-cma/formation")
        .then((x) => setFormations((l) => (l.some((f) => f.id === x.data.id) ? l : [...l, x.data])))
        .catch(() => {});
    }).catch(() => {});
    api.get("/stages").then((r) => setStages(r.data)).catch(() => {});
  }, []);

  const openAssignStage = (i) => {
    setAssignTarget(i);
    setAssignPassees(false);
    setAssignStageId(i.stage_id || "");
  };

  const submitAssignStage = async () => {
    if (!assignTarget) return;
    setAssigning(true);
    try {
      await api.put(`/inscriptions/${assignTarget.id}/stage`, { stage_id: assignStageId || null });
      toast.success(assignStageId ? "Session affectée" : "Session retirée");
      setAssignTarget(null);
      load();
    } catch (e) {
      toast.error(e.response?.data?.detail || "Erreur");
    } finally {
      setAssigning(false);
    }
  };

  useEffect(() => {
    if (callbacksToggled) return;
    setCallbacksCollapsed(callbacks.filter((c) => !c.handled).length === 0);
  }, [callbacks, callbacksToggled]);

  const markCallbackHandled = async (id, handled) => {
    try { await api.put(`/callback-requests/${id}`, { handled }); loadCallbacks(); }
    catch { toast.error("Erreur"); }
  };

  // Bouton vert (demande du 2026-11-26) : la demande est prise en charge,
  // elle quitte cette liste et on ouvre sa fiche dans la page Rappels pour
  // saisir le résultat de l'appel et la note.
  const prendreEnCharge = async (c) => {
    try {
      await api.post(`/call-center/rappels/${c.id}/prise-en-charge`);
      setCallbacks((list) => list.filter((x) => x.id !== c.id));
      navigate(`/admin/rappels?rappel=${c.id}`);
    } catch (e) { toast.error(e.response?.data?.detail || "Prise en charge impossible"); }
  };

  const deleteCallback = async (id) => {
    try { await api.delete(`/callback-requests/${id}`); toast.success("Demande supprimée"); loadCallbacks(); }
    catch { toast.error("Erreur"); }
  };

  const openEnroll = (c) => {
    setEnrollCallback(c);
    setEnrollForm({
      formation_id: formations[0]?.id || "",
      ...separerNom("", c.prenom, c.nom),
      email: c.email || "",
      phone: c.telephone || "",
      notes: c.message || "",
      caces_categories: [],
      ...REINSC_VIDE,
    });
    setEnrollPaiement({ ...PAIEMENT_INITIAL, mode: "aucun" });
    setEnrollOpen(true);
  };

  const submitEnroll = async () => {
    if (!enrollForm.formation_id) return toast.error("Choisissez une formation");
    const errNomEnroll = erreurNomPrenom(enrollForm);
    if (errNomEnroll) return toast.error(errNomEnroll);
    if (!enrollForm.email.trim()) return toast.error("Un email est requis pour créer l'inscription");
    const errTelEnroll = erreurTelephone(enrollForm.phone);
    if (errTelEnroll) return toast.error(errTelEnroll);
    const enrollCaces = isCacesR489(formations.find((f) => f.id === enrollForm.formation_id));
    if (enrollCaces && !enrollForm.caces_categories.length) return toast.error("Choisissez au moins une catégorie CACES");
    const enrollPoints = estStagePoints(formations.find((f) => f.id === enrollForm.formation_id));
    if (enrollPoints && !enrollForm.cas_stage) return toast.error("Indiquez le cas du stage (n°1 à n°4)");
    const enrollReinsc = estReinscriptionCma(formations.find((f) => f.id === enrollForm.formation_id));
    const errReinscEnroll = enrollReinsc && erreurReinscription(enrollForm);
    if (errReinscEnroll) return toast.error(errReinscEnroll);
    const errPaiement = erreurPaiement(enrollPaiement, enrollForm.phone);
    if (errPaiement) return toast.error(errPaiement);
    setEnrolling(true);
    try {
      const { data } = await api.post("/inscriptions", {
        formation_id: enrollForm.formation_id,
        student_name: nomComplet(enrollForm),
        student_nom: formaterNom(enrollForm.nom),
        student_prenom: formaterPrenom(enrollForm.prenom),
        student_email: enrollForm.email,
        student_phone: enrollForm.phone || null,
        notes: enrollForm.notes,
        caces_categories: enrollCaces ? enrollForm.caces_categories : undefined,
        cas_stage: enrollPoints ? enrollForm.cas_stage : undefined,
        date_naissance: enrollForm.date_naissance || undefined,
        formule: enrollForm.formule || undefined,
        ...(enrollReinsc ? champsReinscription(enrollForm) : {}),
      });
      toast.success("Inscription créée");
      if (enrollPaiement.mode === "lien") {
        try {
          toast.success(await envoyerLienPaiement((data.inscription || data).id, enrollPaiement));
        } catch (e) {
          toast.error(e.response?.data?.detail || "Inscription créée, mais le lien de paiement n'a pas pu être envoyé");
        }
      }
      if (enrollCallback) await markCallbackHandled(enrollCallback.id, true);
      setEnrollOpen(false);
      load();
    } catch (e) { toast.error(e.response?.data?.detail || "Erreur lors de l'inscription"); }
    finally { setEnrolling(false); }
  };

  // Nombre d'inscriptions traitées par agent (processed_by_name, posé côté
  // serveur dès qu'un agent change le tag de suivi — voir update_inscription)
  // — pour voir d'un coup d'œil qui fait avancer quoi, pas seulement les
  // stats globales déjà visibles sur la page Activité.
  const byAgent = useMemo(() => {
    const counts = new Map();
    for (const i of items) {
      if (!i.processed_by_name) continue;
      counts.set(i.processed_by_name, (counts.get(i.processed_by_name) || 0) + 1);
    }
    return Array.from(counts.entries()).sort((a, b) => b[1] - a[1]);
  }, [items]);

  const formationOptions = useMemo(() => {
    const map = new Map();
    items.forEach((i) => {
      if (i.formation_id && !map.has(i.formation_id)) map.set(i.formation_id, i.reinscription_cma ? "Réinscriptions CMA (après échec)" : i.formation_title);
    });
    return Array.from(map.entries()).sort((a, b) => a[1].localeCompare(b[1]));
  }, [items]);

  // Mois des sessions de formation réellement affectées (session_month,
  // posé côté serveur depuis stages.date_debut) — pour filtrer par mois de
  // session plutôt que par date de création de l'inscription.
  const monthOptions = useMemo(() => {
    const set = new Set();
    items.forEach((i) => { if (i.session_month) set.add(i.session_month); });
    return Array.from(set).sort();
  }, [items]);
  const monthLabel = (m) => {
    const [y, mo] = m.split("-");
    return `${["", "Janvier", "Février", "Mars", "Avril", "Mai", "Juin", "Juillet", "Août", "Septembre", "Octobre", "Novembre", "Décembre"][+mo]} ${y}`;
  };

  // Lieu de la formation (Épinay-sur-Seine / Creil...) — posé côté serveur
  // depuis la session affectée, ou le centre saisi à l'import à défaut.
  const lieuOptions = useMemo(() => {
    const set = new Set();
    items.forEach((i) => { if (i.lieu_ville) set.add(i.lieu_ville); });
    return Array.from(set).sort();
  }, [items]);

  const nbTerminees = useMemo(() => items.filter((i) => PAYMENT_PAID_LIKE.includes(i.payment_status) && i.contact_status === "finalisee").length, [items]);
  const agentOptions = useMemo(() => Array.from(new Set(items.map((i) => i.processed_by_name).filter(Boolean))).sort(), [items]);

  const filtered = useMemo(() => items.filter((i) => {
    const matchesQuery = (i.student_name + i.student_email + (i.student_phone || "") + i.formation_title).toLowerCase().includes(q.toLowerCase());
    const matchesPayment =
      paymentFilter === "all" ? true :
      paymentFilter === "paid" ? PAYMENT_PAID_LIKE.includes(i.payment_status) :
      paymentFilter === "unpaid" ? !PAYMENT_PAID_LIKE.includes(i.payment_status) :
      paymentFilter === "paid_sans_cpf" ? i.payment_status === "paid" :
      i.payment_status === paymentFilter;
    const termine = PAYMENT_PAID_LIKE.includes(i.payment_status) && i.contact_status === "finalisee";
    // Une recherche (nom, email, téléphone) trouve aussi les inscriptions payées et
    // finalisées (29/12/2026 : Anaïs ne retrouvait pas un apprenant qu'elle venait de
    // réinscrire, masqué par la vue « à traiter »).
    const matchesVue = vueFilter === "all" || (vueFilter === "a_traiter" && q.trim()) ? true : vueFilter === "terminees" ? termine : !termine;
    const matchesCma = cmaFilter === "all" ? true : cmaFilter === "vide" ? !i.cma : i.cma === cmaFilter;
    const matchesAgent = agentFilter === "all" ? true : agentFilter === "aucun" ? !i.processed_by_name : i.processed_by_name === agentFilter;
    const isTraite = i.contact_status === "finalisee" || (!!i.dossier_status && i.dossier_status !== "nouveau");
    const matchesTraitement =
      traitementFilter === "all" ? true :
      traitementFilter === "traite" ? isTraite :
      !isTraite;
    const matchesStatus =
      statusFilter === "all" ? true :
      statusFilter === "cloturee" ? i.status === "annulee" :
      i.status !== "annulee";
    const matchesContact = contactFilter === "all" ? true : (i.contact_status || "en_cours") === contactFilter;
    const matchesFormation = formationFilter === "all" ? true : i.formation_id === formationFilter;
    const matchesOrigin = originFilter === "all" ? true : getOrigin(i) === originFilter;
    const matchesMonth = monthFilter === "all" ? true : i.session_month === monthFilter;
    const matchesLieu = lieuFilter === "all" ? true : i.lieu_ville === lieuFilter;
    const matchesCpf = cpfFilter === "all" ? true : i.cpf === cpfFilter;
    const matchesDate = dansPeriode(i.created_at, dateFrom, dateTo);
    return matchesQuery && matchesPayment && matchesVue && matchesCma && matchesAgent && matchesTraitement && matchesStatus && matchesContact && matchesFormation && matchesOrigin && matchesMonth && matchesLieu && matchesCpf && matchesDate;
  }), [items, q, paymentFilter, traitementFilter, statusFilter, contactFilter, formationFilter, originFilter, monthFilter, lieuFilter, cpfFilter, dateFrom, dateTo, vueFilter, cmaFilter, agentFilter]);

  useEffect(() => { setPage(1); }, [vueFilter, cmaFilter, agentFilter, q, paymentFilter, traitementFilter, statusFilter, contactFilter, formationFilter, originFilter, monthFilter, lieuFilter, cpfFilter, dateFrom, dateTo]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const paged = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  const updateContactStatus = async (id, contact_status) => {
    try { await api.put(`/inscriptions/${id}`, { contact_status }); toast.success("Tag mis à jour"); load(); }
    catch (e) { toast.error(e.response?.data?.detail || "Erreur"); }
  };

  const [syncingId, setSyncingId] = useState(null);
  const syncPaymentFromStripe = async (id) => {
    setSyncingId(id);
    try {
      const { data } = await api.post(`/payments/${id}/sync`);
      if (data.updated) toast.success("Paiement confirmé sur Stripe — statut mis à jour");
      else toast.info(`Stripe indique : ${data.stripe_payment_status ? stripeStatusLabel(data.stripe_payment_status) : "aucun paiement confirmé"}`);
      load();
    } catch (e) {
      toast.error(e.response?.data?.detail || "Erreur de vérification Stripe");
    } finally {
      setSyncingId(null);
    }
  };

  // Financement CMA/CPF — édition en ligne (texte libre : "OUI"/"NON", un
  // montant, ou une note, comme sur le fichier de suivi Excel existant).
  const updateFunding = async (id, field, value) => {
    try { await api.put(`/inscriptions/${id}`, { [field]: value }); load(); }
    catch (e) { toast.error(e.response?.data?.detail || "Erreur"); }
  };

  const updatePaymentMethod = async (id, payment_method) => {
    try { await api.put(`/inscriptions/${id}`, { payment_method }); load(); }
    catch (e) { toast.error(e.response?.data?.detail || "Erreur"); }
  };


  const updatePaymentStatus = async (id, payment_status) => {
    try { await api.put(`/inscriptions/${id}`, { payment_status }); toast.success("Statut de paiement mis à jour"); load(); }
    catch (e) { toast.error(e.response?.data?.detail || "Erreur"); }
  };

  const cancelInscription = async (id) => {
    try { await api.post(`/inscriptions/${id}/cancel`); toast.success("Inscription annulée"); load(); }
    catch (e) { toast.error(e.response?.data?.detail || "Erreur"); }
  };

  const reactivateInscription = async (id) => {
    try { await api.post(`/inscriptions/${id}/reactivate`); toast.success("Inscription réactivée"); load(); }
    catch (e) { toast.error(e.response?.data?.detail || "Erreur"); }
  };

  const deleteInscription = async (id) => {
    try { await api.delete(`/inscriptions/${id}`); toast.success("Inscription supprimée"); load(); }
    catch (e) { toast.error(e.response?.data?.detail || "Erreur"); }
  };

  const startProcessing = async (dossierId) => {
    try {
      await api.put(`/dossiers/${dossierId}`, { status: "en_verification" });
      toast.success("Traitement en cours — ne recevra plus le récap matinal");
      load();
    } catch (e) { toast.error(e.response?.data?.detail || "Erreur"); }
  };

  const openEdit = (i) => {
    setEditItem(i);
    setEditForm({
      student_name: i.student_name || "", student_phone: i.student_phone || "", price: i.price ?? "",
      student_email: (i.student_email || "").endsWith(".invalid") ? "" : i.student_email || "",
      caces_categories: i.caces_categories?.length ? i.caces_categories : categoriesDepuisTitre(i.formation_title),
      formule: i.formule || "",
      cas_stage: i.cas_stage || "",
    });
    setEditOpen(true);
  };

  const saveEdit = async () => {
    if (!editItem) return;
    const errTelEdit = erreurTelephone(editForm.student_phone);
    if (errTelEdit) return toast.error(errTelEdit);
    setSaving(true);
    try {
      const payload = {
        ...editForm, price: editForm.price === "" ? undefined : +editForm.price,
        student_email: editForm.student_email?.trim() && editForm.student_email.trim().toLowerCase() !== (editItem.student_email || "").toLowerCase()
          ? editForm.student_email.trim() : undefined,
        caces_categories: isCacesR489({ category: editItem.category, title: editItem.formation_title }) ? editForm.caces_categories : undefined,
        formule: editForm.formule && editForm.formule !== editItem.formule ? editForm.formule : undefined,
        cas_stage: editForm.cas_stage && editForm.cas_stage !== editItem.cas_stage ? editForm.cas_stage : undefined,
      };
      await api.put(`/inscriptions/${editItem.id}`, payload);
      toast.success("Inscription mise à jour");
      setEditOpen(false);
      load();
    } catch (e) { toast.error(e.response?.data?.detail || "Erreur"); }
    finally { setSaving(false); }
  };

  // Seules les demandes que personne n'a encore prises en charge restent
  // ici ; le suivi (tentatives, notes, traitées) se fait dans Rappels.
  const pendingCallbacks = callbacks.filter((c) => !c.handled && (!c.statut || c.statut === "a_rappeler"));

  return (
    <div className="space-y-6" data-testid="inscriptions-page">
      <div className="flex items-end justify-between flex-wrap gap-4">
        <div>
          <p className="overline">Liste complète</p>
          <h1 className="font-display text-3xl sm:text-5xl font-bold tracking-tight mt-1">Inscriptions</h1>
          <p className="text-gray-500 mt-2">{items.length} inscription(s) au total.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            disabled={!filtered.length}
            onClick={() => {
              telechargerCsv("inscriptions", filtered, ["student_name", "student_email", "student_phone", "formation_title", "category",
                "lieu_ville", "session_month", "payment_status", "contact_status", "processed_by_name", "price", "amount_paid", "created_at"]);
              toast.success(`${filtered.length} inscription(s) exportée(s)`);
            }}
            data-testid="inscriptions-export-csv"
          >
            <DownloadSimple size={16} className="mr-1" /> Exporter en CSV ({filtered.length})
          </Button>
          <Button className="bg-[#0a0a0a] hover:bg-[#1a1a1a] text-white" onClick={openWalkin} data-testid="walkin-btn">
            <Plus size={16} className="mr-1" /> Inscrire sur place
          </Button>
        </div>
      </div>

      {pendingCallbacks.length > 0 && (
        <Card className="border border-amber-200 bg-amber-50/50 rounded-md shadow-none p-5" data-testid="callback-requests-card">
          <button
            type="button"
            onClick={() => { setCallbacksToggled(true); setCallbacksCollapsed((v) => !v); }}
            className="flex items-center gap-2 mb-1 w-full text-left"
            data-testid="callback-requests-toggle"
          >
            {callbacksCollapsed ? <CaretRight size={14} className="text-amber-700" /> : <CaretDown size={14} className="text-amber-700" />}
            <PhoneCall size={16} className="text-amber-700" />
            <h2 className="font-display text-lg font-bold">Demandes de rappel</h2>
            <Badge className="bg-amber-200 text-amber-900 hover:bg-amber-200">{pendingCallbacks.length} en attente</Badge>
          </button>
          {!callbacksCollapsed && (
          <>
          <p className="text-xs text-gray-500 mb-4">
            Formulaire "Être rappelé" du site. Le bouton vert prend la demande en charge et ouvre sa fiche dans{" "}
            <button type="button" onClick={() => navigate("/admin/rappels")} className="underline hover:text-gray-800">Rappels</button>{" "}
            pour noter le résultat de l'appel.
          </p>
          <div className="space-y-2">
            {pendingCallbacks.map((c) => (
              <div
                key={c.id}
                className={`flex items-center justify-between gap-3 bg-white border border-gray-200 rounded-md px-4 py-2.5 ${c.handled ? "opacity-50" : ""}`}
                data-testid={`callback-row-${c.id}`}
              >
                <div className="min-w-0">
                  <p className="font-medium text-sm">{c.prenom} {c.nom}</p>
                  <p className="text-xs text-gray-500">
                    {c.telephone}{c.email && <span> · {c.email}</span>}
                    <span className="ml-2 text-gray-400">{formatDateFR(c.created_at)}</span>
                  </p>
                  <p className="text-xs text-amber-700 mt-0.5">
                    Intérêt : {callbackInterest(c)}
                  </p>
                  {c.center && <p className="text-xs text-gray-500 mt-0.5">Centre : {c.center}</p>}
                  {c.from_meta_ads && (
                    <Badge variant="outline" className="text-[10px] mt-1 bg-indigo-50 text-indigo-700 border-indigo-200">
                      Pub Meta
                    </Badge>
                  )}
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    onClick={() => openEnroll(c)}
                    className="p-1.5 text-[#0a0a0a] hover:bg-gray-100 rounded"
                    title="Inscrire à une formation"
                  >
                    <GraduationCap size={14} />
                  </button>
                  <button
                    onClick={() => prendreEnCharge(c)}
                    className="p-1.5 text-green-600 hover:bg-green-50 rounded"
                    title="Prendre en charge et noter le résultat dans Rappels"
                    data-testid={`callback-prendre-${c.id}`}
                  >
                    <Check size={14} />
                  </button>
                  <button onClick={() => deleteCallback(c.id)} className="p-1.5 text-red-600 hover:bg-red-50 rounded" title="Supprimer">
                    <Trash size={14} />
                  </button>
                </div>
              </div>
            ))}
          </div>
          </>
          )}
        </Card>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <div className="relative max-w-md flex-1 min-w-[220px]">
          <MagnifyingGlass size={16} className="absolute left-3 top-3 text-gray-400" />
          <Input
            placeholder="Rechercher un étudiant, téléphone, formation..."
            value={q} onChange={(e) => setQ(e.target.value)}
            className="pl-9" data-testid="search-input"
          />
        </div>
        <Select value={vueFilter} onValueChange={setVueFilter}>
          <SelectTrigger className="w-52" data-testid="filter-vue"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="a_traiter">À traiter (hors payées + finalisées)</SelectItem>
            <SelectItem value="terminees">Terminées (payées + finalisées)</SelectItem>
            <SelectItem value="all">Toutes les inscriptions</SelectItem>
          </SelectContent>
        </Select>
        <Select value={paymentFilter} onValueChange={setPaymentFilter}>
          <SelectTrigger className="w-48" data-testid="filter-payment"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Paiement : tous</SelectItem>
            <SelectItem value="paid">Payées (CPF ou non)</SelectItem>
            <SelectItem value="paid_sans_cpf">Payé sans CPF</SelectItem>
            <SelectItem value="cpf_valide">CPF validé</SelectItem>
            <SelectItem value="cpf_attente">CPF en attente</SelectItem>
            <SelectItem value="unpaid">Non payées</SelectItem>
          </SelectContent>
        </Select>
        <Select value={cmaFilter} onValueChange={setCmaFilter}>
          <SelectTrigger className="w-44" data-testid="filter-cma"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">CMA : tous</SelectItem>
            {CMA_OPTIONS.map((c) => <SelectItem key={c} value={c}>CMA : {c}</SelectItem>)}
            <SelectItem value="vide">CMA : non renseigné</SelectItem>
          </SelectContent>
        </Select>
        <Select value={agentFilter} onValueChange={setAgentFilter}>
          <SelectTrigger className="w-44" data-testid="filter-agent"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Traité par : tous</SelectItem>
            {agentOptions.map((n) => <SelectItem key={n} value={n}>{n}</SelectItem>)}
            <SelectItem value="aucun">Traité par : personne</SelectItem>
          </SelectContent>
        </Select>
        <Select value={traitementFilter} onValueChange={setTraitementFilter}>
          <SelectTrigger className="w-44" data-testid="filter-traitement"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Traitement : tous</SelectItem>
            <SelectItem value="traite">Traitées</SelectItem>
            <SelectItem value="non_traite">Non traitées</SelectItem>
          </SelectContent>
        </Select>
        <Select value={statusFilter} onValueChange={setStatusFilter}>
          <SelectTrigger className="w-40" data-testid="filter-status"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Statut : tous</SelectItem>
            <SelectItem value="active">Actives</SelectItem>
            <SelectItem value="cloturee">Clôturées</SelectItem>
          </SelectContent>
        </Select>
        <Select value={contactFilter} onValueChange={setContactFilter}>
          <SelectTrigger className="w-48" data-testid="filter-contact"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Tag : tous</SelectItem>
            {Object.entries(CONTACT_STATUS_LABEL).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={formationFilter} onValueChange={setFormationFilter}>
          <SelectTrigger className="w-56" data-testid="filter-formation"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Formation : toutes</SelectItem>
            {formationOptions.map(([id, title]) => <SelectItem key={id} value={id}>{title}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={originFilter} onValueChange={setOriginFilter}>
          <SelectTrigger className="w-52" data-testid="filter-origin"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Origine : toutes</SelectItem>
            {Object.entries(ORIGIN_LABEL).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={monthFilter} onValueChange={setMonthFilter}>
          <SelectTrigger className="w-48" data-testid="filter-month"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Mois de session : tous</SelectItem>
            {monthOptions.map((m) => <SelectItem key={m} value={m}>{monthLabel(m)}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={lieuFilter} onValueChange={setLieuFilter}>
          <SelectTrigger className="w-44" data-testid="filter-lieu"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Lieu : tous</SelectItem>
            {lieuOptions.map((l) => <SelectItem key={l} value={l}>{l}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={cpfFilter} onValueChange={setCpfFilter}>
          <SelectTrigger className="w-56" data-testid="filter-cpf"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">CPF : tous</SelectItem>
            <SelectItem value="OUI">CPF : OUI</SelectItem>
            <SelectItem value="En attente">CPF : En attente</SelectItem>
            <SelectItem value={CPF_ATTENTE_FT}>CPF : En attente France Travail</SelectItem>
            <SelectItem value="NON">CPF : NON</SelectItem>
          </SelectContent>
        </Select>
        <label className="text-xs text-gray-600 flex items-center gap-1" title="Date d'inscription">
          Inscrit du <Input type="date" className="w-36 h-9" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} data-testid="filter-date-from" />
        </label>
        <label className="text-xs text-gray-600 flex items-center gap-1">
          au <Input type="date" className="w-36 h-9" value={dateTo} min={dateFrom || undefined} onChange={(e) => setDateTo(e.target.value)} data-testid="filter-date-to" />
        </label>
        {(dateFrom || dateTo) && <Button variant="ghost" size="sm" onClick={() => { setDateFrom(""); setDateTo(""); }}>Toutes les dates</Button>}
      </div>

      {vueFilter === "a_traiter" && nbTerminees > 0 && !q.trim() && (
        <p className="text-xs text-gray-500" data-testid="inscriptions-terminees-masquees">
          {nbTerminees} inscription(s) payée(s) et finalisée(s) masquée(s) —{" "}
          <button type="button" className="underline" onClick={() => setVueFilter("terminees")}>les voir</button>
        </p>
      )}
      {byAgent.length > 0 && (
        <div className="flex items-center gap-2 flex-wrap" data-testid="inscriptions-by-agent">
          <span className="text-xs text-gray-400">Inscriptions traitées par agent :</span>
          {byAgent.map(([name, count]) => (
            <Badge key={name} variant="outline" className="text-xs">{name} · {count}</Badge>
          ))}
        </div>
      )}

      <Card className="overflow-hidden border border-gray-200 rounded-md shadow-none">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 text-left border-b border-gray-200">
              <tr>
                <th className="py-3 px-4 overline">Date</th>
                <th className="py-3 px-4 overline">Étudiant</th>
                <th className="py-3 px-4 overline">Formation</th>
                <th className="py-3 px-4 overline">Catégorie</th>
                <th className="py-3 px-4 overline">Lieu</th>
                <th className="py-3 px-4 overline">Origine</th>
                <th className="py-3 px-4 overline">Paiement</th>
                <th className="py-3 px-4 overline">Mode de paiement</th>
                <th className="py-3 px-4 overline">Statut</th>
                <th className="py-3 px-4 overline">Traitement</th>
                <th className="py-3 px-4 overline">Traité par</th>
                <th className="py-3 px-4 overline">Tag</th>
                <th className="py-3 px-4 overline">CMA</th>
                <th className="py-3 px-4 overline">CPF</th>
                <th className="py-3 px-4 overline">Session</th>
                <th className="py-3 px-4 overline">Notes</th>
                <th className="py-3 px-4 overline text-right">Prix</th>
                <th className="py-3 px-4 overline text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {paged.map((i) => {
                const cancelled = i.status === "annulee";
                return (
                  <tr key={i.id} className={`border-b border-gray-100 hover:bg-gray-50 ${cancelled ? "opacity-50" : ""}`} data-testid={`inscription-row-${i.id}`}>
                    <td className="py-3 px-4 text-xs text-gray-500 font-mono whitespace-nowrap">
                      {formatDateFR(i.created_at)}
                    </td>
                    <td className="py-3 px-4">
                      <p className="font-medium">{i.student_name}</p>
                      <p className="text-xs text-gray-500">{i.student_email}</p>
                      {i.student_phone && <p className="text-xs text-gray-400">{i.student_phone}</p>}
                    </td>
                    <td className="py-3 px-4">
                      {i.formation_title}
                      {i.reinscription_cma && <Badge className="ml-1 text-[10px] px-1.5 py-0 bg-orange-100 text-orange-800 border border-orange-200 hover:bg-orange-100" data-testid={`insc-reinsc-${i.id}`}>Réinscription CMA</Badge>}
                      {i.formule_libelle && <Badge variant="outline" className="ml-1 text-[10px] px-1.5 py-0">{i.formule_libelle}</Badge>}
                      {isCacesR489({ category: i.category, title: i.formation_title }) && (() => {
                        const cats = i.caces_categories?.length ? i.caces_categories : categoriesDepuisTitre(i.formation_title);
                        return (
                          <button type="button" onClick={() => setCatsFor({ item: i, value: cats })} data-testid={`insc-caces-cats-${i.id}`}
                            className="flex flex-wrap items-center gap-1 mt-1 group" title="Modifier ou ajouter des catégories CACES">
                            {cats.map((c) => <Badge key={c} variant="outline" className="text-[10px] px-1.5 py-0">Cat. {c}</Badge>)}
                            {!cats.length && <span className="text-[11px] text-amber-600">Catégorie à préciser</span>}
                            <PencilSimple size={11} className="text-gray-400 group-hover:text-gray-700" />
                          </button>
                        );
                      })()}
                    </td>
                    <td className="py-3 px-4"><Badge variant="outline">{i.category}</Badge></td>
                    <td className="py-3 px-4 text-xs text-gray-600">{i.lieu_ville || <span className="text-gray-300">—</span>}</td>
                    <td className="py-3 px-4">
                      {i.landing_url ? (
                        <a
                          href={previewLandingUrl(i.landing_url)}
                          target="_blank"
                          rel="noopener noreferrer"
                          title={`Voir la page d'origine : ${i.landing_url}`}
                        >
                          <Badge variant="outline" className={`text-[10px] hover:underline cursor-pointer ${ORIGIN_COLOR[getOrigin(i)]}`}>
                            {ORIGIN_LABEL[getOrigin(i)]}{i.origine_reelle === "meta" && i.source === "admin_walkin" ? " · inscrit sur place" : ""}
                          </Badge>
                        </a>
                      ) : (
                        <Badge variant="outline" className={`text-[10px] ${ORIGIN_COLOR[getOrigin(i)]}`}>
                          {ORIGIN_LABEL[getOrigin(i)]}{getOrigin(i) === ORIGIN_WALKIN && i.created_by_name ? ` — ${i.created_by_name}` : ""}{i.origine_reelle === "meta" && i.source === "admin_walkin" ? ` · inscrit sur place${i.created_by_name ? ` (${i.created_by_name})` : ""}` : ""}
                        </Badge>
                      )}
                    </td>
                    <td className="py-3 px-4">
                      <div className="flex items-center gap-1">
                        <Select value={i.payment_status} onValueChange={(v) => updatePaymentStatus(i.id, v)} disabled={cancelled}>
                          <SelectTrigger className={`h-7 text-xs w-32 border-0 ${
                            PAYMENT_PAID_LIKE.includes(i.payment_status) ? "bg-[#0B7238]/10 text-[#0B7238]"
                            : i.payment_status === "refunded" ? "bg-gray-200 text-gray-600"
                            : "bg-[#F5A623]/10 text-[#F5A623]"
                          }`}>
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {Object.entries(PAYMENT_LABEL).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}
                          </SelectContent>
                        </Select>
                        {!PAYMENT_PAID_LIKE.includes(i.payment_status) && i.stripe_session_id && (
                          <button
                            onClick={() => syncPaymentFromStripe(i.id)}
                            disabled={syncingId === i.id}
                            className="p-1 text-gray-400 hover:text-[#d4af37] hover:bg-gray-100 rounded shrink-0"
                            title="Vérifier auprès de Stripe (si le paiement a réussi mais n'apparaît pas ici)"
                            data-testid={`sync-stripe-${i.id}`}
                          >
                            <ArrowsClockwise size={13} className={syncingId === i.id ? "animate-spin" : ""} />
                          </button>
                        )}
                      </div>
                    </td>
                    <td className="py-3 px-4">
                      <Select value={i.payment_method || "vide"} onValueChange={(v) => updatePaymentMethod(i.id, v === "vide" ? "" : v)} disabled={cancelled}>
                        <SelectTrigger className="h-7 text-xs w-32 border-gray-200" data-testid={`payment-method-${i.id}`}>
                          <SelectValue placeholder="—" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="vide">—</SelectItem>
                          {Object.entries(PAYMENT_METHOD_LABEL).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}
                        </SelectContent>
                      </Select>
                    </td>
                    <td className="py-3 px-4">
                      <Badge className={cancelled ? "bg-red-100 text-red-700 hover:bg-red-100" : "bg-green-100 text-green-700 hover:bg-green-100"}>
                        {cancelled ? "Annulée" : "Active"}
                      </Badge>
                    </td>
                    <td className="py-3 px-4">
                      {i.contact_status === "finalisee" || ["complet", "soumis_ants", "termine"].includes(i.dossier_status) ? (
                        <Badge className="bg-green-100 text-green-700 hover:bg-green-100 text-xs">Traité</Badge>
                      ) : i.dossier_status === "nouveau" ? (
                        <Button
                          size="sm" variant="outline"
                          onClick={() => startProcessing(i.dossier_id)}
                          className="h-7 text-xs border-[#d4af37] text-[#d4af37] hover:bg-[#d4af37]/10 hover:text-[#d4af37]"
                          title="Marque le dossier en cours de traitement — il ne sera plus inclus dans le récap matinal envoyé par email"
                          data-testid={`start-processing-${i.id}`}
                        >
                          <Hourglass size={12} className="mr-1" /> Traiter
                        </Button>
                      ) : i.dossier_status ? (
                        <Badge variant="outline" className="text-xs">{DOSSIER_STATUS_LABEL[i.dossier_status] || i.dossier_status}</Badge>
                      ) : (
                        <span className="text-xs text-gray-300">—</span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-xs text-gray-600">{i.processed_by_name || <span className="text-gray-300">—</span>}</td>
                    <td className="py-3 px-4">
                      <Select value={i.contact_status || "en_cours"} onValueChange={(v) => updateContactStatus(i.id, v)} disabled={cancelled}>
                        <SelectTrigger className={`h-7 text-xs w-44 border-0 ${CONTACT_STATUS_COLOR[i.contact_status || "en_cours"]}`} data-testid={`contact-status-${i.id}`}>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {Object.entries(CONTACT_STATUS_LABEL).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}
                        </SelectContent>
                      </Select>
                    </td>
                    <td className="py-3 px-4">
                      {NO_CMA_CATEGORIES.includes(i.category) ? (
                        <span className="text-xs text-gray-300" title="Pas de compte CMA pour cette formation">N/A</span>
                      ) : (
                        <div className="flex flex-col gap-1">
                          <FundingCell value={i.cma} onSave={(v) => updateFunding(i.id, "cma", v)} disabled={cancelled} testId={`cma-${i.id}`} options={CMA_OPTIONS} />
                          {i.cma === "OUI" && (
                            <input
                              defaultValue={i.cma_dossier_number || ""}
                              onBlur={(e) => { if (e.target.value !== (i.cma_dossier_number || "")) updateFunding(i.id, "cma_dossier_number", e.target.value); }}
                              placeholder="N° dossier CMA"
                              className="w-28 text-[11px] border border-gray-200 rounded px-1.5 py-0.5 focus:outline-none focus:ring-1 focus:ring-[#d4af37]"
                              disabled={cancelled}
                              data-testid={`cma-dossier-${i.id}`}
                            />
                          )}
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-4">
                      <div className="flex flex-col gap-1">
                        <FundingCell value={i.cpf} onSave={(v) => updateFunding(i.id, "cpf", v)} disabled={cancelled} testId={`cpf-${i.id}`} options={CPF_OPTIONS} />
                        {i.cpf === "OUI" && (
                          <input
                            defaultValue={i.cpf_titulaire || ""}
                            onBlur={(e) => { if (e.target.value !== (i.cpf_titulaire || "")) updateFunding(i.id, "cpf_titulaire", e.target.value); }}
                            placeholder="Nom du titulaire CPF"
                            title="Si différent de l'inscrit, préciser le nom du titulaire du compte CPF ; sinon mettre le nom de l'inscrit"
                            className="w-28 text-[11px] border border-gray-200 rounded px-1.5 py-0.5 focus:outline-none focus:ring-1 focus:ring-[#d4af37]"
                            disabled={cancelled}
                            data-testid={`cpf-titulaire-${i.id}`}
                          />
                        )}
                      </div>
                    </td>
                    <td className="py-3 px-4">
                      <button
                        onClick={() => openAssignStage(i)}
                        className={`inline-flex items-center gap-1 text-xs px-2 py-1 rounded-md border ${i.stage_id ? "border-[#0B7238] text-[#0B7238] bg-[#0B7238]/5" : "border-gray-200 text-gray-500 hover:border-[#d4af37] hover:text-[#d4af37]"}`}
                        title={i.stage_id ? "Réaffecter à une autre session" : "Affecter à une session"}
                        data-testid={`assign-stage-${i.id}`}
                      >
                        <CalendarCheck size={12} />
                        {(() => {
                          const st = stages.find((s) => s.id === i.stage_id);
                          return st ? `${st.date_debut} → ${st.date_fin}` : "Non affecté";
                        })()}
                      </button>
                      {/* Stage réservé sur le site sans payer (2026-11-27). */}
                      {i.reservation_non_payee && (() => {
                        const st = stages.find((s) => s.id === i.stage_choisi_id);
                        return (
                          <p className="text-[10px] text-amber-700 mt-1 max-w-[180px]" data-testid={`insc-resa-non-payee-${i.id}`}
                            title="Pas dans la session tant que le paiement n'est pas « Payé » ; session retirée le jour J sans paiement">
                            Session choisie{st ? ` : ${st.date_debut}` : ""} — en attente de paiement
                          </p>
                        );
                      })()}
                      {!i.stage_id && i.en_attente_placement && (
                        <p className="text-[10px] text-red-700 mt-1 max-w-[180px]" data-testid={`insc-attente-placement-${i.id}`}
                          title={i.session_choisie_retiree?.motif || ""}>
                          En attente de placement
                          {i.session_choisie_retiree?.date_debut ? ` — session du ${formatDateFR(i.session_choisie_retiree.date_debut)} retirée` : ""}
                        </p>
                      )}
                    </td>
                    <td className="py-3 px-4 max-w-[200px]">
                      <button type="button" onClick={() => setNotesFor(i)} className="text-left w-full group" data-testid={`insc-notes-${i.id}`}
                        title="Voir, ajouter ou modifier les notes">
                        {i.notes ? (
                          <>
                            <p className="text-xs text-gray-700 truncate group-hover:underline">{i.notes}</p>
                            <p className="text-[10px] text-gray-400">
                              {formatDateTimeFR(i.notes_updated_at || i.created_at)}
                              {(i.notes_updated_by_name || (!i.notes_history?.length && i.created_by_name)) ? ` — ${i.notes_updated_by_name || i.created_by_name}` : ""}
                              {i.notes_history?.length > 1 ? ` · ${i.notes_history.length} notes` : ""}
                            </p>
                          </>
                        ) : (
                          <span className="text-xs text-gray-400 inline-flex items-center gap-1 group-hover:text-gray-700"><Plus size={11} /> Note</span>
                        )}
                      </button>
                    </td>
                    <td className="py-3 px-4 text-right font-mono whitespace-nowrap">{fmtMoney(i.price)}</td>
                    <td className="py-3 px-4 text-right">
                      <div className="flex justify-end items-center gap-1">
                        <button onClick={() => openEdit(i)} className="p-1.5 text-gray-600 hover:bg-gray-100 rounded" title="Modifier">
                          <PencilSimple size={14} />
                        </button>
                        {cancelled ? (
                          <button onClick={() => reactivateInscription(i.id)} className="p-1.5 text-green-600 hover:bg-green-50 rounded" title="Réactiver">
                            <ArrowCounterClockwise size={14} />
                          </button>
                        ) : (
                          <AlertDialog>
                            <AlertDialogTrigger asChild>
                              <button className="p-1.5 text-red-600 hover:bg-red-50 rounded" title="Annuler l'inscription">
                                <XCircle size={14} />
                              </button>
                            </AlertDialogTrigger>
                            <AlertDialogContent>
                              <AlertDialogHeader>
                                <AlertDialogTitle>Annuler cette inscription ?</AlertDialogTitle>
                                <AlertDialogDescription>
                                  <span className="font-semibold">{i.student_name}</span> — {i.formation_title}. L'inscription restera visible mais marquée comme annulée.
                                </AlertDialogDescription>
                              </AlertDialogHeader>
                              <AlertDialogFooter>
                                <AlertDialogCancel>Retour</AlertDialogCancel>
                                <AlertDialogAction onClick={() => cancelInscription(i.id)} className="bg-red-600 hover:bg-red-700 text-white">
                                  Annuler l'inscription
                                </AlertDialogAction>
                              </AlertDialogFooter>
                            </AlertDialogContent>
                          </AlertDialog>
                        )}
                        <AlertDialog>
                          <AlertDialogTrigger asChild>
                            <button className="p-1.5 text-red-600 hover:bg-red-50 rounded" title="Supprimer définitivement">
                              <Trash size={14} />
                            </button>
                          </AlertDialogTrigger>
                          <AlertDialogContent>
                            <AlertDialogHeader>
                              <AlertDialogTitle>Supprimer définitivement cette inscription ?</AlertDialogTitle>
                              <AlertDialogDescription>
                                <span className="font-semibold">{i.student_name}</span> — {i.formation_title}. Cette action est irréversible
                                (contrairement à "Annuler", qui garde une trace). Le dossier associé n'est pas supprimé.
                              </AlertDialogDescription>
                            </AlertDialogHeader>
                            <AlertDialogFooter>
                              <AlertDialogCancel>Retour</AlertDialogCancel>
                              <AlertDialogAction onClick={() => deleteInscription(i.id)} className="bg-red-600 hover:bg-red-700 text-white">
                                Supprimer définitivement
                              </AlertDialogAction>
                            </AlertDialogFooter>
                          </AlertDialogContent>
                        </AlertDialog>
                      </div>
                    </td>
                  </tr>
                );
              })}
              {!paged.length && (
                <tr><td colSpan="17" className="py-12 text-center text-gray-400">Aucune inscription.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </Card>

      {filtered.length > 0 && (
        <div className="flex items-center justify-between text-sm text-gray-500">
          <p>
            {(page - 1) * PAGE_SIZE + 1}–{Math.min(page * PAGE_SIZE, filtered.length)} sur {filtered.length}
          </p>
          <div className="flex items-center gap-2">
            <Button
              variant="outline" size="sm" disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              data-testid="inscriptions-prev-page"
            >
              Précédent
            </Button>
            <span className="text-xs">Page {page} / {totalPages}</span>
            <Button
              variant="outline" size="sm" disabled={page >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              data-testid="inscriptions-next-page"
            >
              Suivant
            </Button>
          </div>
        </div>
      )}

      <InscriptionNotesDialog inscription={notesFor} onClose={() => setNotesFor(null)} onChanged={load} />

      <Dialog open={!!catsFor} onOpenChange={(o) => !o && setCatsFor(null)}>
        <DialogContent>
          <DialogHeader><DialogTitle>Catégories CACES — {catsFor?.item.student_name}</DialogTitle></DialogHeader>
          <p className="text-sm text-gray-500">Cochez les catégories passées par le candidat. Elles sont proposées au testeur pour la déclaration des admis et la carte.</p>
          {catsFor && <CacesCategoriesPicker value={catsFor.value} onChange={(v) => setCatsFor({ ...catsFor, value: v })} testId="insc-cats-picker" />}
          <div className="flex justify-end gap-2 mt-2">
            <Button variant="outline" onClick={() => setCatsFor(null)} disabled={savingCats}>Annuler</Button>
            <Button onClick={saveCats} disabled={savingCats || !catsFor?.value.length} className="bg-[#0a0a0a] hover:bg-[#1a1a1a] text-white" data-testid="insc-cats-save">Enregistrer</Button>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={editOpen} onOpenChange={setEditOpen}>
        <DialogContent>
          <DialogHeader><DialogTitle>Modifier l'inscription</DialogTitle></DialogHeader>
          <div className="space-y-3 mt-2">
            <div>
              <label className="text-sm font-medium">Nom de l'étudiant</label>
              <Input value={editForm.student_name} onChange={(e) => setEditForm({ ...editForm, student_name: e.target.value })} />
            </div>
            <div>
              <label className="text-sm font-medium">Email</label>
              <Input type="email" value={editForm.student_email || ""} data-testid="edit-student-email"
                placeholder={(editItem?.student_email || "").endsWith(".invalid") ? "Pas d'email : saisissez la vraie adresse" : ""}
                onChange={(e) => setEditForm({ ...editForm, student_email: e.target.value })} />
              <p className="text-xs text-gray-500 mt-1">Modifié aussi sur son compte, ses dossiers et ses examens CACES.</p>
            </div>
            <div>
              <label className="text-sm font-medium">Téléphone <span className="text-red-500">*</span></label>
              <Input value={editForm.student_phone} onChange={(e) => setEditForm({ ...editForm, student_phone: e.target.value })} />
            </div>
            {formulesDe(formations.find((f) => f.id === editItem?.formation_id)).length > 0 && (
              <div>
                <label className="text-sm font-medium">Formule</label>
                <div className="mt-1">
                  <FormulePicker formation={formations.find((f) => f.id === editItem?.formation_id)} value={editForm.formule}
                    testId="edit-formule"
                    onChange={(v) => {
                      const f = formuleChoisie(formations.find((x) => x.id === editItem?.formation_id), v);
                      const paye = ["paid", "cpf_valide"].includes(editItem?.payment_status);
                      setEditForm({ ...editForm, formule: v, price: paye ? editForm.price : f?.prix ?? editForm.price });
                    }} />
                </div>
              </div>
            )}
            {editItem && estStagePoints(editItem) && (
              <div>
                <label className="text-sm font-medium">Cas du stage (imprimé sur l'attestation)</label>
                <select
                  className="mt-1 w-full border border-input rounded-md px-3 py-2 text-sm bg-white"
                  value={editForm.cas_stage || ""}
                  onChange={(e) => setEditForm({ ...editForm, cas_stage: e.target.value })}
                  data-testid="edit-cas-stage"
                >
                  <option value="" disabled>Non renseigné (Cas n°1 par défaut)</option>
                  {CAS_STAGE_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.shortName}</option>)}
                </select>
              </div>
            )}
            {isCacesR489({ category: editItem?.category, title: editItem?.formation_title }) && (
              <div>
                <label className="text-sm font-medium">Catégories CACES passées</label>
                <div className="mt-1"><CacesCategoriesPicker value={editForm.caces_categories || []} onChange={(v) => setEditForm({ ...editForm, caces_categories: v })} formule={formuleChoisie(formations.find((f) => f.id === editItem?.formation_id), editForm.formule)} testId="edit-caces-categories" /></div>
              </div>
            )}
            <div>
              <label className="text-sm font-medium">Prix (€)</label>
              <Input
                type="number" step="0.01" min="0"
                value={editForm.price}
                onChange={(e) => setEditForm({ ...editForm, price: e.target.value })}
                placeholder={editItem?.price != null ? String(editItem.price) : "0"}
                data-testid="edit-inscription-price"
              />
            </div>
            <div>
              <label className="text-sm font-medium">Notes</label>
              <div className="mt-1">
                <Button type="button" size="sm" variant="outline" onClick={() => setNotesFor(editItem)}>
                  <NotePencil size={14} className="mr-1" /> Voir, ajouter ou modifier les notes
                </Button>
              </div>
            </div>
          </div>
          <div className="flex justify-end gap-2 mt-4">
            <Button variant="outline" onClick={() => setEditOpen(false)} disabled={saving}>Annuler</Button>
            <Button onClick={saveEdit} disabled={saving} className="bg-[#0a0a0a] hover:bg-[#1a1a1a] text-white">
              {saving ? "Enregistrement..." : "Enregistrer"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={enrollOpen} onOpenChange={setEnrollOpen}>
        <DialogContent>
          <DialogHeader><DialogTitle>Inscrire {enrollCallback?.prenom} {enrollCallback?.nom} à une formation</DialogTitle></DialogHeader>
          <div className="space-y-3 mt-2">
            <div>
              <label className="text-sm font-medium">Formation</label>
              <Select value={enrollForm.formation_id} onValueChange={(v) => setEnrollForm({ ...enrollForm, formation_id: v })}>
                <SelectTrigger><SelectValue placeholder="Choisir une formation" /></SelectTrigger>
                <SelectContent>
                  {formations.map((f) => (
                    <SelectItem key={f.id} value={f.id}>{f.title}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {estReinscriptionCma(formations.find((f) => f.id === enrollForm.formation_id)) && (
              <ReinscriptionCmaChamps form={enrollForm} onChange={setEnrollForm} testId="enroll-reinsc" />
            )}
            {estStagePoints(formations.find((f) => f.id === enrollForm.formation_id)) && (
              <CasStagePicker value={enrollForm.cas_stage || ""} onChange={(v) => setEnrollForm({ ...enrollForm, cas_stage: v })}
                id="enroll-cas-stage" testId="enroll-cas-stage" label="Cas du stage" />
            )}
            {formulesDe(formations.find((f) => f.id === enrollForm.formation_id)).length > 0 && (
              <div>
                <label className="text-sm font-medium">Formule</label>
                <div className="mt-1"><FormulePicker formation={formations.find((f) => f.id === enrollForm.formation_id)} value={enrollForm.formule}
                  onChange={(v) => setEnrollForm({ ...enrollForm, formule: v })} testId="enroll-formule" /></div>
              </div>
            )}
            {isCacesR489(formations.find((f) => f.id === enrollForm.formation_id)) && (
              <div>
                <label className="text-sm font-medium">Catégories CACES passées <span className="text-red-500">*</span></label>
                <div className="mt-1"><CacesCategoriesPicker value={enrollForm.caces_categories} onChange={(v) => setEnrollForm({ ...enrollForm, caces_categories: v })} formule={formuleChoisie(formations.find((f) => f.id === enrollForm.formation_id), enrollForm.formule)} testId="enroll-caces-categories" /></div>
              </div>
            )}
            {formations.find((f) => f.id === enrollForm.formation_id)?.category === "CACES" && (
              <div>
                <label className="text-sm font-medium">Date de naissance <span className="text-xs text-gray-400 font-normal">(imprimée sur la carte CACES)</span></label>
                <Input type="date" className="w-44" value={enrollForm.date_naissance || ""} onChange={(e) => setEnrollForm({ ...enrollForm, date_naissance: e.target.value })} data-testid="enroll-date-naissance" />
              </div>
            )}
            <NomPrenomChamps form={enrollForm} onChange={(v) => setEnrollForm({ ...enrollForm, ...v })} testid="enroll" />
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-sm font-medium">Email <span className="text-red-500">*</span></label>
                <Input value={enrollForm.email} onChange={(e) => setEnrollForm({ ...enrollForm, email: e.target.value })} />
                <p className="text-xs text-gray-400 mt-1">Requis pour créer l'inscription (non collecté par le formulaire de rappel).</p>
              </div>
              <div>
                <label className="text-sm font-medium">Téléphone <span className="text-red-500">*</span></label>
                <Input type="tel" value={enrollForm.phone} onChange={(e) => setEnrollForm({ ...enrollForm, phone: e.target.value })} />
              </div>
            </div>
            <div>
              <label className="text-sm font-medium">Notes</label>
              <Textarea rows={2} value={enrollForm.notes} onChange={(e) => setEnrollForm({ ...enrollForm, notes: e.target.value })} />
            </div>
            <PaiementInscriptionChoix
              formation={formationAvecMontant(formations.find((f) => f.id === enrollForm.formation_id), enrollForm)} formule={enrollForm.formule}
              phone={enrollForm.phone} value={enrollPaiement} onChange={setEnrollPaiement} allowNow={false} testId="enroll-paiement" />
          </div>
          <div className="flex justify-end gap-2 mt-4">
            <Button variant="outline" onClick={() => setEnrollOpen(false)} disabled={enrolling}>Annuler</Button>
            <Button onClick={submitEnroll} disabled={enrolling} className="bg-[#0a0a0a] hover:bg-[#1a1a1a] text-white">
              {enrolling ? "Inscription..." : enrollPaiement.mode === "lien" ? "Inscrire et envoyer le lien" : "Inscrire"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={!!assignTarget} onOpenChange={(v) => !v && setAssignTarget(null)}>
        <DialogContent data-testid="assign-stage-dialog">
          <DialogHeader><DialogTitle>Affecter une session — {assignTarget?.student_name}</DialogTitle></DialogHeader>
          <div className="space-y-3 mt-2">
            <p className="text-xs text-gray-500">
              Choisissez la session de stage correspondant à <b>{assignTarget?.formation_title}</b>. Pour un repassage
              (ex: nouvel examen VTC), réaffectez simplement cette inscription à une nouvelle session — inutile de recréer une inscription.
            </p>
            <Select value={assignStageId || "none"} onValueChange={(v) => setAssignStageId(v === "none" ? "" : v)}>
              <SelectTrigger data-testid="assign-stage-select"><SelectValue placeholder="Choisir une session" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="none">Aucune (retirer l'affectation)</SelectItem>
                {(assignPassees
                  ? stages.filter((s) => s.formation_id === assignTarget?.formation_id && s.statut !== "annule" && !s.is_test)
                    .sort((a, b) => (b.date_debut || "").localeCompare(a.date_debut || ""))
                  : selectableStages(stages.filter((s) => s.formation_id === assignTarget?.formation_id), assignTarget?.stage_id)).map((s) => (
                  <SelectItem key={s.id} value={s.id}>{s.date_debut} → {s.date_fin} — {s.lieu_ville}{s.creneau ? ` (${s.creneau === "JOUR" ? "Jour" : "Soir"})` : ""}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <label className="flex items-center gap-2 text-xs text-gray-600 cursor-pointer">
              <input type="checkbox" checked={assignPassees} onChange={(e) => setAssignPassees(e.target.checked)} data-testid="assign-stage-passees" />
              Afficher aussi les sessions passées (inscrit oublié, venu sur place) — ajouté sans quota ni convocation
            </label>
            {assignTarget && !assignPassees && !selectableStages(stages.filter((s) => s.formation_id === assignTarget.formation_id)).length && (
              <p className="text-xs text-amber-600">Aucune session à venir pour cette formation — créez-en une depuis la page Sessions de formation.</p>
            )}
          </div>
          <div className="flex justify-end gap-2 mt-4">
            <Button variant="outline" onClick={() => setAssignTarget(null)} disabled={assigning}>Annuler</Button>
            <Button onClick={submitAssignStage} disabled={assigning} className="bg-[#0a0a0a] hover:bg-[#1a1a1a] text-white" data-testid="assign-stage-submit">
              {assigning ? "..." : "Enregistrer"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={walkinOpen} onOpenChange={setWalkinOpen}>
        <DialogContent data-testid="walkin-dialog">
          <DialogHeader><DialogTitle>Inscrire une personne sur place</DialogTitle></DialogHeader>
          <div className="space-y-3 mt-2">
            <div>
              <label className="text-sm font-medium">Formation</label>
              <Select value={walkinForm.formation_id} onValueChange={(v) => setWalkinForm({ ...walkinForm, formation_id: v })}>
                <SelectTrigger data-testid="walkin-formation"><SelectValue placeholder="Choisir une formation" /></SelectTrigger>
                <SelectContent>
                  {formations.map((f) => (
                    <SelectItem key={f.id} value={f.id}>{f.title}{f.cpf_eligible ? " (CPF)" : ""}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <NomPrenomChamps form={walkinForm} onChange={(v) => setWalkinForm({ ...walkinForm, ...v })} testid="walkin" />
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-sm font-medium">Email <span className="text-red-500">*</span></label>
                <Input value={walkinForm.email} onChange={(e) => setWalkinForm({ ...walkinForm, email: e.target.value })} data-testid="walkin-email" />
              </div>
              <div>
                <label className="text-sm font-medium">Téléphone <span className="text-red-500">*</span></label>
                <Input type="tel" value={walkinForm.phone} onChange={(e) => setWalkinForm({ ...walkinForm, phone: e.target.value })} data-testid="walkin-phone" />
              </div>
            </div>
            <div>
              <label className="text-sm font-medium">Notes</label>
              <Textarea rows={2} value={walkinForm.notes} onChange={(e) => setWalkinForm({ ...walkinForm, notes: e.target.value })} data-testid="walkin-notes" />
            </div>
            {estReinscriptionCma(formations.find((f) => f.id === walkinForm.formation_id)) && (
              <ReinscriptionCmaChamps form={walkinForm} onChange={setWalkinForm} testId="walkin-reinsc" />
            )}
            {estStagePoints(formations.find((f) => f.id === walkinForm.formation_id)) && (
              <CasStagePicker value={walkinForm.cas_stage || ""} onChange={(v) => setWalkinForm({ ...walkinForm, cas_stage: v })}
                id="walkin-cas-stage" testId="walkin-cas-stage" label="Cas du stage" />
            )}
            {formulesDe(formations.find((f) => f.id === walkinForm.formation_id)).length > 0 && (
              <div>
                <label className="text-sm font-medium">Formule</label>
                <div className="mt-1"><FormulePicker formation={formations.find((f) => f.id === walkinForm.formation_id)} value={walkinForm.formule}
                  onChange={(v) => setWalkinForm({ ...walkinForm, formule: v })} testId="walkin-formule" /></div>
              </div>
            )}
            {isCacesR489(formations.find((f) => f.id === walkinForm.formation_id)) && (
              <div>
                <label className="text-sm font-medium">Catégories CACES passées <span className="text-red-500">*</span></label>
                <div className="mt-1"><CacesCategoriesPicker value={walkinForm.caces_categories} onChange={(v) => setWalkinForm({ ...walkinForm, caces_categories: v })} formule={formuleChoisie(formations.find((f) => f.id === walkinForm.formation_id), walkinForm.formule)} testId="walkin-caces-categories" /></div>
              </div>
            )}
            {formations.find((f) => f.id === walkinForm.formation_id)?.category === "CACES" && (
              <div>
                <label className="text-sm font-medium">Date de naissance <span className="text-xs text-gray-400 font-normal">(imprimée sur la carte CACES)</span></label>
                <Input type="date" className="w-44" value={walkinForm.date_naissance || ""} onChange={(e) => setWalkinForm({ ...walkinForm, date_naissance: e.target.value })} data-testid="walkin-date-naissance" />
              </div>
            )}
            {formations.find((f) => f.id === walkinForm.formation_id)?.category === VTC_TAXI_CATEGORY && (
              <div className="border border-gray-200 rounded-md p-3 space-y-2 bg-gray-50/50">
                <p className="text-xs font-medium text-gray-500">Financement (VTC/Taxi)</p>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="text-sm font-medium">CMA</label>
                    <Select value={walkinForm.cma || "vide"} onValueChange={(v) => setWalkinForm({ ...walkinForm, cma: v === "vide" ? "" : v })}>
                      <SelectTrigger data-testid="walkin-cma"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="vide">—</SelectItem>
                        {CMA_OPTIONS.map((o) => <SelectItem key={o} value={o}>{o}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </div>
                  <div>
                    <label className="text-sm font-medium">CPF</label>
                    <Select value={walkinForm.cpf || "vide"} onValueChange={(v) => setWalkinForm({ ...walkinForm, cpf: v === "vide" ? "" : v })}>
                      <SelectTrigger data-testid="walkin-cpf"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="vide">—</SelectItem>
                        {CPF_OPTIONS.map((o) => <SelectItem key={o} value={o}>{o}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </div>
                </div>
                {walkinForm.cma === "OUI" && (
                  <Input
                    value={walkinForm.cma_dossier_number}
                    onChange={(e) => setWalkinForm({ ...walkinForm, cma_dossier_number: e.target.value })}
                    placeholder="N° dossier CMA" data-testid="walkin-cma-dossier"
                  />
                )}
                {walkinForm.cpf === "OUI" && (
                  <Input
                    value={walkinForm.cpf_titulaire}
                    onChange={(e) => setWalkinForm({ ...walkinForm, cpf_titulaire: e.target.value })}
                    placeholder="Nom du titulaire CPF (si différent de l'inscrit)" data-testid="walkin-cpf-titulaire"
                  />
                )}
              </div>
            )}
            <PaiementInscriptionChoix
              formation={formationAvecMontant(formations.find((f) => f.id === walkinForm.formation_id), walkinForm)} formule={walkinForm.formule}
              phone={walkinForm.phone} value={walkinPaiement} onChange={setWalkinPaiement} testId="walkin-paiement" />
          </div>
          <div className="flex justify-end gap-2 mt-4">
            <Button variant="outline" onClick={() => setWalkinOpen(false)} disabled={walkinSubmitting}>Annuler</Button>
            <Button onClick={submitWalkin} disabled={walkinSubmitting} className="bg-[#0a0a0a] hover:bg-[#1a1a1a] text-white" data-testid="walkin-submit">
              {walkinSubmitting ? "..." : walkinPaiement.mode === "maintenant" ? (
                <><CreditCard size={16} className="mr-1" /> Inscrire et encaisser</>
              ) : walkinPaiement.mode === "lien" ? "Inscrire et envoyer le lien" : "Inscrire"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
