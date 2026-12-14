import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import SignatureCanvas from "react-signature-canvas";
import { api, API } from "@/lib/api";
import { useAuth } from "@/contexts/AuthContext";
import { Card } from "@/components/ui/card";
import PhotoCapture from "@/components/PhotoCapture";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { formatDateFR } from "@/lib/dateFormat";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  SignOut, FileArrowUp, FolderOpen, Warning, CheckCircle, XCircle, ThumbsUp, ThumbsDown,
  CalendarCheck, ArrowSquareOut, CreditCard, Clock, Sparkle, MapPin, Eraser, FilePdf, Signature, UserCircle,
} from "@phosphor-icons/react";
import { toast } from "sonner";
import ChatWidget from "@/components/ChatWidget";
import ContactBubble from "@/components/ContactBubble";

// Seule cette catégorie de formation ("Récupération de points") donne lieu
// à l'attestation officielle de stage — doit rester synchronisé avec
// ATTESTATION_CATEGORY côté backend (routers/stage_attestations.py).
const ATTESTATION_CATEGORY = "PERMIS";

// 4 signatures par jour — doit rester synchronisé avec _PERIODES côté
// backend (routers/emargements.py).
const PERIODE_LABELS = { matin: "matin", midi: "midi", apres_midi: "après-midi", fin_apres_midi: "fin d'après-midi" };

const STATUS_LABEL = {
  nouveau: "Nouveau", en_verification: "En vérification", complet: "Complet",
  soumis_ants: "Soumis à l'ANTS", termine: "Terminé", rejete: "Rejeté"
};

const STATUS_COLOR = {
  nouveau: "bg-gray-100 text-gray-600",
  en_verification: "bg-amber-100 text-amber-700",
  complet: "bg-blue-100 text-blue-700",
  soumis_ants: "bg-[#0a0a0a]/10 text-[#0a0a0a]",
  termine: "bg-green-100 text-green-700",
  rejete: "bg-red-100 text-red-700",
};

// Libellés lisibles pour les types de documents (à étendre selon les besoins)
const DOC_TYPE_LABELS = {
  identite: "Pièce d'identité",
  photo: "Photo d'identité",
  permis: "Permis de conduire",
  justificatif_domicile: "Justificatif de domicile",
  casier_judiciaire: "Casier judiciaire (B3)",
  cv: "CV",
  diplome: "Diplôme",
  rib: "RIB",
  autre: "Autre document",
};

// Lien externe officiel pour consulter son résultat d'examen (même URL que
// backend/routers/exams.py:EXAMENT3P_URL — pas d'API, juste un lien).
const EXAMENT3P_URL = "https://www.exament3p.fr/id/14";

const REINSCRIPTION_PRICE = 119;

// La vérification de résultat sur le site de la CMA (exament3p.fr) ne
// concerne que les formations VTC / Taxi (VTC, passerelle VTC-Taxi, Taxi
// banlieue) et le permis B (catégorie AUTO_ECOLE) — explicitement pas
// l'ECSR, le TP Vente (VENTE), ni la récupération de points de permis
// (catégorie PERMIS, à ne pas confondre avec le permis B). Doit rester
// synchronisé avec CMA_CATEGORIES côté backend (routers/exams.py).
const CMA_CATEGORIES = ["VTC_TAXI", "AUTO_ECOLE"];

const ONBOARDING_STEPS = [
  {
    icon: Sparkle,
    title: "Bienvenue dans votre espace",
    text: "Retrouvez ici tous vos dossiers de formation, les documents à fournir et le suivi de vos examens — au même endroit, sur mobile comme sur ordinateur.",
  },
  {
    icon: FolderOpen,
    title: "Vos documents",
    text: "Chaque dossier indique les documents encore manquants. Ajoutez-les directement ici, ou venez avec en agence si c'est plus simple pour vous.",
  },
  {
    icon: ThumbsUp,
    title: "Vos résultats d'examen",
    text: "Dès que vous passez un examen, indiquez ici si vous avez réussi ou échoué avec le bouton dédié — nous mettons automatiquement votre dossier à jour et un conseiller est prévenu.",
  },
  {
    icon: CalendarCheck,
    title: "Vos rendez-vous",
    text: "Une fois votre examen théorique réussi, choisissez ici votre créneau de préparation à l'épreuve pratique parmi les disponibilités.",
  },
];

function Onboarding({ userId }) {
  const storageKey = `tdl_student_onboarding_seen_${userId}`;
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState(0);

  useEffect(() => {
    try {
      if (!localStorage.getItem(storageKey)) setOpen(true);
    } catch { /* stockage indisponible : pas d'onboarding, tant pis */ }
  }, [storageKey]);

  const close = () => {
    try { localStorage.setItem(storageKey, "1"); } catch { /* ignore */ }
    setOpen(false);
  };

  const current = ONBOARDING_STEPS[step];
  const Icon = current.icon;

  return (
    <Dialog open={open} onOpenChange={(v) => !v && close()}>
      <DialogContent className="max-w-sm text-center" data-testid="student-onboarding">
        <div className="w-14 h-14 rounded-full bg-[#d4af37]/10 text-[#d4af37] flex items-center justify-center mx-auto mt-2">
          <Icon size={28} weight="fill" />
        </div>
        <DialogHeader>
          <DialogTitle className="font-display text-center">{current.title}</DialogTitle>
        </DialogHeader>
        <p className="text-sm text-gray-600">{current.text}</p>
        <div className="flex items-center justify-center gap-1.5 my-2">
          {ONBOARDING_STEPS.map((_, i) => (
            <span key={i} className={`h-1.5 rounded-full transition-all ${i === step ? "w-5 bg-[#d4af37]" : "w-1.5 bg-gray-200"}`} />
          ))}
        </div>
        <div className="flex justify-center gap-2">
          {step > 0 && <Button variant="outline" onClick={() => setStep((s) => s - 1)}>Précédent</Button>}
          {step < ONBOARDING_STEPS.length - 1 ? (
            <Button onClick={() => setStep((s) => s + 1)} className="bg-[#0a0a0a] hover:bg-[#1a1a1a] text-white">Suivant</Button>
          ) : (
            <Button onClick={close} className="bg-[#0a0a0a] hover:bg-[#1a1a1a] text-white">C'est parti !</Button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function ExamTheoriqueSection({ dossier, onNotified }) {
  const [loading, setLoading] = useState(false);

  const notify = async (result) => {
    setLoading(true);
    try {
      await api.post(`/dossiers/${dossier.id}/exam-theorique/notify`, { result });
      toast.success(result === "reussi" ? "Bravo, félicitations !" : "Résultat enregistré, courage pour la suite !");
      onNotified();
    } catch (e) {
      toast.error(e.response?.data?.detail || "Erreur");
    } finally {
      setLoading(false);
    }
  };

  if (!dossier.exam_theorique_result) {
    return (
      <div className="bg-gray-50 border border-gray-200 rounded-md p-4 mb-4">
        <p className="text-sm font-medium mb-3 flex items-center gap-2"><Sparkle size={16} className="text-[#d4af37]" /> Résultat de votre examen théorique</p>
        <div className="flex gap-2">
          <Button size="sm" disabled={loading} onClick={() => notify("reussi")} className="bg-[#0B7238] hover:bg-[#0a6230] text-white" data-testid={`exam-theo-reussi-${dossier.id}`}>
            <ThumbsUp size={14} className="mr-1" /> Réussi
          </Button>
          <Button size="sm" disabled={loading} variant="outline" onClick={() => notify("echoue")} className="border-red-300 text-red-600 hover:bg-red-50" data-testid={`exam-theo-echoue-${dossier.id}`}>
            <ThumbsDown size={14} className="mr-1" /> Échoué
          </Button>
        </div>
      </div>
    );
  }

  if (dossier.exam_theorique_result === "reussi") {
    return (
      <div className="bg-green-50 border border-green-200 rounded-md p-4 mb-4 text-sm text-green-800 flex items-center gap-2">
        <CheckCircle size={16} weight="fill" /> Examen théorique réussi — voir les prochaines étapes ci-dessous.
      </div>
    );
  }
  return (
    <div className="bg-amber-50 border border-amber-200 rounded-md p-4 mb-4 text-sm text-amber-800">
      Résultat déclaré : échec à l'examen théorique. Un conseiller va revenir vers vous pour la suite.
    </div>
  );
}

function SlotPicker({ dossierId, onBooked }) {
  const [slots, setSlots] = useState([]);
  const [loading, setLoading] = useState(true);
  const [booking, setBooking] = useState(null);

  useEffect(() => {
    api.get("/slots", { params: { type: "formation_pratique" } })
      .then((r) => setSlots(r.data))
      .catch(() => setSlots([]))
      .finally(() => setLoading(false));
  }, []);

  const byDate = useMemo(() => {
    const map = new Map();
    for (const s of slots) {
      if (s.places_disponibles <= 0) continue;
      if (!map.has(s.date)) map.set(s.date, []);
      map.get(s.date).push(s);
    }
    return Array.from(map.entries()).slice(0, 7); // pas plus d'une semaine affichée à la fois
  }, [slots]);

  const book = async (slotId) => {
    setBooking(slotId);
    try {
      await api.post(`/slots/${slotId}/book`, { dossier_id: dossierId });
      toast.success("Créneau réservé !");
      onBooked();
    } catch (e) {
      toast.error(e.response?.data?.detail || "Erreur de réservation");
    } finally {
      setBooking(null);
    }
  };

  if (loading) return <p className="text-xs text-gray-400">Chargement des créneaux...</p>;
  if (!byDate.length) return <p className="text-xs text-gray-400">Aucun créneau disponible pour le moment — revenez bientôt.</p>;

  return (
    <div className="space-y-3">
      {byDate.map(([date, daySlots]) => (
        <div key={date}>
          <p className="text-xs font-medium text-gray-500 mb-1">{formatDateFR(date)}</p>
          <div className="flex flex-wrap gap-2">
            {daySlots.map((s) => (
              <button
                key={s.id}
                onClick={() => book(s.id)}
                disabled={booking === s.id}
                className="text-xs px-3 py-1.5 rounded-full border border-gray-300 hover:border-[#d4af37] hover:text-[#d4af37] transition-colors inline-flex items-center gap-1"
                data-testid={`slot-${s.id}`}
              >
                <Clock size={12} /> {s.heure_debut} ({s.places_disponibles} place{s.places_disponibles > 1 ? "s" : ""})
              </button>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

function ExamPratiqueSection({ dossier, refresh }) {
  const [paying, setPaying] = useState(false);

  const pay = async () => {
    setPaying(true);
    try {
      const { data } = await api.post("/payments/checkout", { inscription_id: dossier.reinscription_inscription_id, allow_klarna: false });
      window.location.href = data.url;
    } catch (e) {
      toast.error(e.response?.data?.detail || "Le paiement en ligne n'est pas disponible pour le moment — contactez l'agence.");
    } finally {
      setPaying(false);
    }
  };

  return (
    <div className="space-y-3 mb-4">
      <a href={EXAMENT3P_URL} target="_blank" rel="noreferrer" className="block">
        <Button variant="outline" className="w-full sm:w-auto" data-testid={`check-result-${dossier.id}`}>
          <ArrowSquareOut size={14} className="mr-1" /> Vérifier mon résultat (site CMA)
        </Button>
      </a>

      {dossier.exam_theorique_result === "reussi" && !dossier.exam_pratique_date && (
        <div className="bg-gray-50 border border-gray-200 rounded-md p-4">
          <p className="text-sm font-medium mb-3 flex items-center gap-2"><CalendarCheck size={16} className="text-[#d4af37]" /> Choisissez votre créneau de préparation pratique</p>
          <SlotPicker dossierId={dossier.id} onBooked={refresh} />
        </div>
      )}

      {dossier.exam_pratique_date && !dossier.exam_pratique_result && (
        <div className="bg-blue-50 border border-blue-200 rounded-md p-4 text-sm text-blue-800 flex items-start gap-2">
          <CalendarCheck size={16} className="mt-0.5 flex-shrink-0" />
          <div>
            <p className="font-medium">Examen pratique prévu le {formatDateFR(dossier.exam_pratique_date)}</p>
            {dossier.exam_pratique_department && <p className="text-xs mt-0.5">Département : {dossier.exam_pratique_department}</p>}
          </div>
        </div>
      )}

      {dossier.exam_jour_date && (
        <div className="bg-gray-50 border border-gray-200 rounded-md p-4 text-sm flex items-center gap-2">
          <MapPin size={16} className="text-[#d4af37]" />
          <span>Jour d'examen : <b>{formatDateFR(dossier.exam_jour_date)}</b>{dossier.exam_jour_confirmed && <Badge className="ml-2 bg-green-100 text-green-700 hover:bg-green-100">Confirmé</Badge>}</span>
        </div>
      )}

      {dossier.exam_pratique_result === "echoue" && (
        <div className="bg-amber-50 border border-amber-200 rounded-md p-4 text-sm text-amber-800">
          <p className="font-medium mb-1">Résultat : à repasser</p>
          <p className="mb-2">
            Pas d'inquiétude, le parcours est à refaire. Une réinscription de <b>{REINSCRIPTION_PRICE} €</b> est nécessaire pour reprendre.
            {dossier.exam_cma_next_date && <> Prochaine date d'examen (CMA) : <b>{formatDateFR(dossier.exam_cma_next_date)}</b>.</>}
          </p>
          {dossier.reinscription_inscription_id && !dossier.reinscription_paid && (
            <Button size="sm" disabled={paying} onClick={pay} className="bg-[#0a0a0a] hover:bg-[#1a1a1a] text-white" data-testid={`pay-reinscription-${dossier.id}`}>
              <CreditCard size={14} className="mr-1" /> Payer {REINSCRIPTION_PRICE} € pour reprendre
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

const EMPTY_IDENTITY = {
  adresse: "", ville: "", date_naissance: "", lieu_naissance: "",
  numero_permis: "", date_delivrance_permis: "", prefecture_delivrance: "",
};

function AttestationSection({ dossierId }) {
  const [info, setInfo] = useState(null);
  const [identity, setIdentity] = useState(EMPTY_IDENTITY);
  const [savingIdentity, setSavingIdentity] = useState(false);
  const [signing, setSigning] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const padRef = useRef(null);

  const load = () => {
    api.get(`/dossiers/${dossierId}/attestation`).then((r) => {
      setInfo(r.data);
      setIdentity({ ...EMPTY_IDENTITY, ...r.data.identity });
    }).catch(() => setInfo(null));
  };
  useEffect(() => { load(); }, [dossierId]);

  if (!info || !info.disponible) return null;

  const identityComplete = Object.values(identity).every((v) => (v || "").trim());

  const saveIdentity = async () => {
    if (!identityComplete) return toast.error("Merci de compléter tous les champs");
    setSavingIdentity(true);
    try {
      await api.put(`/dossiers/${dossierId}/attestation/identity`, identity);
      toast.success("Fiche identité enregistrée");
      load();
    } catch (e) {
      toast.error(e.response?.data?.detail || "Erreur");
    } finally {
      setSavingIdentity(false);
    }
  };

  const sign = async () => {
    if (padRef.current?.isEmpty()) return toast.error("Signez d'abord dans la zone");
    setSigning(true);
    try {
      const dataUrl = padRef.current.getCanvas().toDataURL("image/png");
      await api.post(`/dossiers/${dossierId}/attestation/sign`, { signature_data_url: dataUrl });
      toast.success("Attestation signée !");
      load();
    } catch (e) {
      toast.error(e.response?.data?.detail || "Erreur");
    } finally {
      setSigning(false);
    }
  };

  const download = async () => {
    setDownloading(true);
    try {
      const token = localStorage.getItem("tdl_token");
      const res = await fetch(`${API}/dossiers/${dossierId}/attestation/download`, { headers: { Authorization: `Bearer ${token}` } });
      const blob = await res.blob();
      window.open(URL.createObjectURL(blob), "_blank");
    } catch {
      toast.error("Erreur de téléchargement");
    } finally {
      setDownloading(false);
    }
  };

  if (info.signed) {
    return (
      <div className="bg-green-50 border border-green-200 rounded-md p-4 mb-4 flex items-center justify-between flex-wrap gap-2">
        <p className="text-sm text-green-800 flex items-center gap-2"><CheckCircle size={16} weight="fill" /> Votre attestation de stage est signée. <Badge className="bg-amber-500 text-white hover:bg-amber-500 text-[10px] px-1.5 py-0 shrink-0">BÊTA</Badge></p>
        <Button size="sm" variant="outline" onClick={download} disabled={downloading} data-testid={`download-attestation-${dossierId}`}>
          <FilePdf size={14} className="mr-1" /> {downloading ? "..." : "Télécharger"}
        </Button>
      </div>
    );
  }

  return (
    <div className="bg-gray-50 border border-gray-200 rounded-md p-4 mb-4">
      <p className="text-sm font-medium mb-3 flex items-center gap-2"><Signature size={16} className="text-[#d4af37]" /> Votre attestation de stage est disponible — complétez et signez-la <Badge className="bg-amber-500 text-white hover:bg-amber-500 text-[10px] px-1.5 py-0 shrink-0">BÊTA</Badge></p>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 mb-3">
        <Input placeholder="Adresse" value={identity.adresse} onChange={(e) => setIdentity((i) => ({ ...i, adresse: e.target.value }))} />
        <Input placeholder="Ville" value={identity.ville} onChange={(e) => setIdentity((i) => ({ ...i, ville: e.target.value }))} />
        <Input type="date" placeholder="Date de naissance" value={identity.date_naissance} onChange={(e) => setIdentity((i) => ({ ...i, date_naissance: e.target.value }))} />
        <Input placeholder="Lieu de naissance" value={identity.lieu_naissance} onChange={(e) => setIdentity((i) => ({ ...i, lieu_naissance: e.target.value }))} />
        <Input placeholder="Numéro de permis" value={identity.numero_permis} onChange={(e) => setIdentity((i) => ({ ...i, numero_permis: e.target.value }))} />
        <Input type="date" placeholder="Date de délivrance du permis" value={identity.date_delivrance_permis} onChange={(e) => setIdentity((i) => ({ ...i, date_delivrance_permis: e.target.value }))} />
        <Input placeholder="Préfecture de délivrance" value={identity.prefecture_delivrance} onChange={(e) => setIdentity((i) => ({ ...i, prefecture_delivrance: e.target.value }))} />
      </div>
      <Button size="sm" variant="outline" onClick={saveIdentity} disabled={savingIdentity} className="mb-4" data-testid={`save-identity-${dossierId}`}>
        {savingIdentity ? "..." : "Enregistrer ma fiche identité"}
      </Button>

      {identityComplete && (
        <div className="border-t border-gray-200 pt-3">
          <p className="text-sm font-medium mb-1">Ma signature</p>
          <div className="border-2 border-dashed border-gray-300 rounded-md bg-white">
            <SignatureCanvas
              ref={padRef}
              canvasProps={{ width: 460, height: 160, className: "w-full rounded-md", "data-testid": `attestation-signature-pad-${dossierId}` }}
              penColor="#0a0a0a"
            />
          </div>
          <div className="flex items-center gap-2 mt-2">
            <Button variant="ghost" size="sm" onClick={() => padRef.current?.clear()}><Eraser size={12} className="mr-1" /> Effacer</Button>
            <Button size="sm" onClick={sign} disabled={signing} className="bg-[#0a0a0a] hover:bg-[#1a1a1a] text-white" data-testid={`sign-attestation-${dossierId}`}>
              {signing ? "Signature..." : "Signer mon attestation"}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

// Checklist des documents requis pour un dossier, avec dépôt par
// glisser-déposer pour chaque document manquant — utilisée dans l'onglet
// Accueil (partie statut du dossier). `dossier.documents_manquants` fait
// foi (calculé côté backend, voir _missing_docs) plutôt que la simple
// présence d'un document du bon type : un document rejeté redevient
// "manquant" jusqu'à ce qu'il soit renvoyé.
function DocumentChecklist({ dossier, docs, onUpload }) {
  const [dragOver, setDragOver] = useState(null);
  const requis = dossier.documents_requis || [];
  const missing = new Set(dossier.documents_manquants || []);

  if (!requis.length) {
    return <p className="text-xs text-gray-400">Aucun document requis pour cette formation.</p>;
  }

  return (
    <div className="space-y-2">
      {requis.map((docType) => {
        const label = DOC_TYPE_LABELS[docType] || docType;
        const isMissing = missing.has(docType);
        const existing = [...docs].reverse().find((d) => d.doc_type === docType);

        if (!isMissing) {
          return (
            <div key={docType} className="flex items-center justify-between text-sm p-2.5 border border-green-200 bg-green-50 rounded-md">
              <span className="flex items-center gap-2 text-green-800"><CheckCircle size={16} weight="fill" className="text-green-600 shrink-0" /> {label}</span>
              {existing && (
                <Badge variant="outline" className={
                  existing.verification_status === "approved" ? "border-green-500 text-green-600 text-[10px]" : "text-gray-500 text-[10px]"
                }>{existing.verification_status === "approved" ? "Approuvé" : "Transmis"}</Badge>
              )}
            </div>
          );
        }

        return (
          <label
            key={docType}
            onDragOver={(e) => { e.preventDefault(); setDragOver(docType); }}
            onDragLeave={() => setDragOver((d) => (d === docType ? null : d))}
            onDrop={(e) => {
              e.preventDefault();
              setDragOver((d) => (d === docType ? null : d));
              const file = e.dataTransfer.files?.[0];
              if (file) onUpload(file, docType);
            }}
            className={`flex items-center justify-between text-sm p-2.5 border-2 border-dashed rounded-md cursor-pointer transition-colors ${
              dragOver === docType ? "border-[#d4af37] bg-[#fff8e1]" : "border-gray-300 hover:border-gray-400 bg-white"
            }`}
            data-testid={`dropzone-${dossier.id}-${docType}`}
          >
            <span className="flex items-center gap-2 text-gray-600">
              <FileArrowUp size={16} className="shrink-0" />
              {label} {existing?.verification_status === "rejected" ? "— rejeté, à renvoyer" : "— glissez-déposez ou cliquez"}
            </span>
            <input
              type="file"
              className="hidden"
              onChange={(e) => { const f = e.target.files?.[0]; if (f) onUpload(f, docType); e.target.value = ""; }}
            />
          </label>
        );
      })}
    </div>
  );
}

export default function StudentSpace() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const [dossiers, setDossiers] = useState([]);
  const [docsByDossier, setDocsByDossier] = useState({});
  const [emargementRequests, setEmargementRequests] = useState([]);
  const [activeTab, setActiveTab] = useState("accueil"); // "accueil" | "dossiers"
  const [signEmargementTarget, setSignEmargementTarget] = useState(null);
  const [signingEmargement, setSigningEmargement] = useState(false);
  const emargementPadRef = useRef(null);
  const [frenchTests, setFrenchTests] = useState([]);

  useEffect(() => { fetchDossiers(); fetchEmargementRequests(); fetchFrenchTests(); }, []);

  const fetchFrenchTests = async () => {
    try {
      const { data } = await api.get("/french-tests/me");
      setFrenchTests(data);
    } catch {
      setFrenchTests([]);
    }
  };

  const fetchDossiers = async () => {
    try {
      const { data } = await api.get("/dossiers/me");
      setDossiers(data);
      // Charge la liste détaillée des documents déjà envoyés pour chaque dossier
      data.forEach((d) => loadDocs(d.id));
    } catch {
      setDossiers([]);
    }
  };

  const fetchEmargementRequests = async () => {
    try {
      const { data } = await api.get("/me/emargement-requests");
      setEmargementRequests(data);
    } catch {
      setEmargementRequests([]);
    }
  };

  const submitEmargementSign = async () => {
    if (emargementPadRef.current?.isEmpty()) {
      return toast.error("Veuillez signer dans la zone prévue");
    }
    const dataUrl = emargementPadRef.current.getCanvas().toDataURL("image/png");
    setSigningEmargement(true);
    try {
      await api.post("/me/emargements/sign", { request_id: signEmargementTarget.id, signature_data_url: dataUrl });
      toast.success("Émargement signé · attestation (bêta) disponible dans votre espace");
      setSignEmargementTarget(null);
      fetchEmargementRequests();
    } catch (e) {
      toast.error(e.response?.data?.detail || "Erreur lors de la signature");
    } finally {
      setSigningEmargement(false);
    }
  };

  const loadDocs = async (dossierId) => {
    try {
      const { data } = await api.get(`/dossiers/${dossierId}/documents`);
      setDocsByDossier((prev) => ({ ...prev, [dossierId]: data }));
    } catch {
      setDocsByDossier((prev) => ({ ...prev, [dossierId]: [] }));
    }
  };

  const uploadFile = async (file, dossierId, docType) => {
    if (!file) return;
    const fd = new FormData();
    fd.append("file", file);
    fd.append("doc_type", docType || "autre");
    try {
      const { data: uploaded } = await api.post(`/dossiers/${dossierId}/documents`, fd, {
        headers: { "Content-Type": "multipart/form-data" }
      });
      // Le document est TOUJOURS accepté — cette alerte n'est qu'un avertissement
      // (l'analyse automatique n'y a pas retrouvé grand-chose de lisible), jamais
      // un blocage : un document illisible à tort ne doit pas empêcher un dossier
      // d'admission d'avancer. Voir routers/documents.py (legibility_warning).
      if (uploaded?.legibility_warning) {
        toast.warning("Document envoyé, mais il semble difficile à lire (flou, mal cadré...). Vous pouvez le redéposer si vous en avez une meilleure version.", { duration: 8000 });
      } else {
        toast.success("Document envoyé !");
      }
      loadDocs(dossierId);
      fetchDossiers(); // recalcule le compteur de documents manquants et le statut affiché à l'Accueil
    } catch (e) {
      toast.error(e.response?.data?.detail || "Erreur");
    }
  };

  // Liste visuelle des documents requis par la formation choisie — chaque
  // pièce est directement cliquable (pas de menu déroulant à choisir avant
  // d'ajouter le fichier), pour que l'apprenant sache immédiatement quoi
  // déposer et où.
  const uploadForType = async (e, dossierId, docType) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      await uploadFile(file, dossierId, docType);
    } finally {
      e.target.value = "";
    }
  };

  // Synthèse pour l'onglet Accueil — dérivée des dossiers déjà chargés, sans
  // appel réseau supplémentaire : documents encore manquants (tous dossiers
  // confondus), prochaine session à venir (la plus proche parmi les stages
  // affectés), et total des documents déjà transmis.
  const todayIso = new Date().toISOString().slice(0, 10);
  const missingByDossier = dossiers
    .map((d) => ({ dossier: d, manquants: d.documents_manquants || [] }))
    .filter((x) => x.manquants.length > 0);
  const totalDocsSent = Object.values(docsByDossier).reduce((sum, docs) => sum + docs.length, 0);
  const upcomingSessions = dossiers
    .filter((d) => d.stage?.date_debut && d.stage.date_debut >= todayIso)
    .sort((a, b) => a.stage.date_debut.localeCompare(b.stage.date_debut));
  const nextSession = upcomingSessions[0];
  const needsAttention = dossiers.filter((d) => d.status === "rejete");
  const photoRequests = dossiers.filter((d) => d.photo_carte_manquante);

  return (
    <div className="min-h-screen bg-gray-50" data-testid="student-space">
      {user?.id && <Onboarding userId={user.id} />}
      <header className="bg-white border-b border-gray-200 sticky top-0 z-10">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between">
          <Link to="/" className="flex items-center gap-2">
            <img src="/logo-tdl.png" alt="TDL Formation" className="w-10 h-10 rounded object-contain bg-black" />
            <span className="font-display font-bold hidden sm:inline">TDL Formation</span>
          </Link>
          <div className="flex items-center gap-2 sm:gap-3">
            <span className="text-sm hidden md:inline">Bonjour, <b>{user?.name}</b></span>
            <Button variant="outline" size="sm" onClick={() => navigate("/change-password")} data-testid="student-mon-compte" title="Changer mon email ou mon mot de passe">
              <UserCircle size={14} className="sm:mr-1" /> <span className="hidden sm:inline">Mon compte</span>
            </Button>
            <Button variant="outline" size="sm" onClick={async () => { await logout(); navigate("/"); }} data-testid="student-logout">
              <SignOut size={14} className="sm:mr-1" /> <span className="hidden sm:inline">Déconnexion</span>
            </Button>
          </div>
        </div>
      </header>

      <main className="max-w-5xl mx-auto px-4 sm:px-6 py-6 sm:py-10">
        <p className="overline">Mon espace</p>
        <h1 className="font-display text-3xl sm:text-4xl font-bold tracking-tight mt-1 mb-6">Bonjour {user?.name?.split(" ")[0] || ""}</h1>

        <div className="flex gap-2 mb-6 border-b border-gray-200">
          {[["accueil", "Accueil"], ["dossiers", "Mes dossiers"]].map(([key, label]) => (
            <button
              key={key}
              onClick={() => setActiveTab(key)}
              className={`px-4 py-2.5 text-sm font-medium border-b-2 -mb-px transition-colors ${
                activeTab === key ? "border-[#0a0a0a] text-[#0a0a0a]" : "border-transparent text-gray-400 hover:text-gray-600"
              }`}
              data-testid={`student-tab-${key}`}
            >
              {label}
            </button>
          ))}
        </div>

        {activeTab === "accueil" && (
          <div className="space-y-5" data-testid="student-home">
            {emargementRequests.length > 0 && (
              <div className="space-y-2" data-testid="emargement-requests">
                {emargementRequests.map((r) => (
                  <Card key={r.id} className="p-4 border border-amber-300 bg-amber-50 rounded-md shadow-none flex items-center justify-between flex-wrap gap-3">
                    <div className="flex items-start gap-2">
                      <Signature size={18} className="text-amber-700 mt-0.5 shrink-0" />
                      <div>
                        <p className="text-sm font-medium text-amber-900 flex items-center gap-2 flex-wrap">
                          Émargement à signer — {r.formation_titre || "votre formation"} <Badge className="bg-amber-500 text-white hover:bg-amber-500 text-[10px] px-1.5 py-0 shrink-0">BÊTA</Badge>
                        </p>
                        <p className="text-xs text-amber-800">
                          Version en test : seul l'émargement sur la feuille papier fournie par Lydia est valable.
                        </p>
                        <p className="text-xs text-amber-700">
                          Session du {formatDateFR(r.session_date)}
                          {r.periode ? ` · ${PERIODE_LABELS[r.periode] || r.periode}` : ""}
                          {r.lieu_ville ? ` · ${r.lieu_ville}` : ""}
                        </p>
                      </div>
                    </div>
                    <Button size="sm" className="bg-[#0a0a0a] hover:bg-[#1a1a1a] text-white" onClick={() => setSignEmargementTarget(r)} data-testid={`sign-emargement-${r.id}`}>
                      <Signature size={14} className="mr-1" /> Signer maintenant
                    </Button>
                  </Card>
                ))}
              </div>
            )}

            {frenchTests.filter((t) => t.status === "pending").map((t) => (
              <Card key={t.id} className="p-4 border border-amber-300 bg-amber-50 rounded-md shadow-none flex items-center justify-between flex-wrap gap-3">
                <div className="flex items-start gap-2">
                  <Sparkle size={18} className="text-amber-700 mt-0.5 shrink-0" />
                  <p className="text-sm font-medium text-amber-900">Test de connaissance du français à compléter</p>
                </div>
                <a href={`/test-francais/${t.token}`} target="_blank" rel="noopener noreferrer">
                  <Button size="sm" className="bg-[#0a0a0a] hover:bg-[#1a1a1a] text-white" data-testid={`start-french-test-${t.id}`}>
                    Passer le test
                  </Button>
                </a>
              </Card>
            ))}

            {missingByDossier.map(({ dossier, manquants }) => (
              <Card key={dossier.id} className="p-4 border border-amber-300 bg-amber-50 rounded-md shadow-none">
                <div className="flex items-start gap-2">
                  <Warning size={18} weight="fill" className="text-amber-700 mt-0.5 shrink-0" />
                  <div>
                    <p className="text-sm font-medium text-amber-900">
                      {manquants.length} document{manquants.length > 1 ? "s" : ""} manquant{manquants.length > 1 ? "s" : ""} — {dossier.formation_title}
                    </p>
                    <p className="text-xs text-amber-700 mt-0.5">{manquants.map((m) => DOC_TYPE_LABELS[m] || m).join(", ")}</p>
                  </div>
                </div>
              </Card>
            ))}

            {/* Photo de la carte CACES encore absente : demandée ici, avec la
                prise de vue directement dans la carte (recadrage automatique). */}
            {photoRequests.map((d) => (
              <Card key={`photo-${d.id}`} className="p-4 border border-amber-300 bg-amber-50 rounded-md shadow-none" data-testid={`photo-request-${d.id}`}>
                <div className="flex items-start gap-2 mb-3">
                  <Warning size={18} weight="fill" className="text-amber-700 mt-0.5 shrink-0" />
                  <div>
                    <p className="text-sm font-medium text-amber-900">Photo d'identité à prendre — {d.formation_title}</p>
                    <p className="text-xs text-amber-700 mt-0.5">Elle sera imprimée sur votre carte CACES. Prenez-la maintenant avec votre téléphone ou votre webcam.</p>
                  </div>
                </div>
                <PhotoCapture
                  label="Photo pour votre carte CACES"
                  uploadUrl={`/caces/me/dossiers/${d.id}/photo`}
                  fetchUrl={`/caces/me/dossiers/${d.id}/photo`}
                  onSaved={fetchDossiers}
                  testId={`caces-photo-request-${d.id}`}
                />
              </Card>
            ))}

            {needsAttention.map((d) => (
              <Card key={d.id} className="p-4 border border-red-300 bg-red-50 rounded-md shadow-none">
                <div className="flex items-start gap-2">
                  <Warning size={18} weight="fill" className="text-red-600 mt-0.5 shrink-0" />
                  <p className="text-sm font-medium text-red-700">
                    Votre dossier « {d.formation_title} » nécessite une correction — consultez vos emails ou contactez-nous.
                  </p>
                </div>
              </Card>
            ))}

            {!emargementRequests.length && !missingByDossier.length && !needsAttention.length && !photoRequests.length && !frenchTests.some((t) => t.status === "pending") && (
              <Card className="p-4 border border-green-200 bg-green-50 rounded-md shadow-none flex items-center gap-2">
                <CheckCircle size={18} weight="fill" className="text-green-600 shrink-0" />
                <p className="text-sm text-green-700">Rien à signaler — tout est à jour de votre côté.</p>
              </Card>
            )}

            <div className="grid sm:grid-cols-2 gap-4">
              <Card className="p-5 border border-gray-200 rounded-md shadow-none">
                <p className="overline mb-1">Prochaine session</p>
                {nextSession ? (
                  <>
                    <p className="font-display font-bold text-lg">{formatDateFR(nextSession.stage.date_debut)}</p>
                    <p className="text-xs text-gray-500 mt-1">{nextSession.formation_title}</p>
                    {nextSession.stage.lieu_ville && <p className="text-xs text-gray-400 flex items-center gap-1 mt-1"><MapPin size={12} /> {nextSession.stage.lieu_ville}</p>}
                  </>
                ) : (
                  <p className="text-sm text-gray-400 mt-2">Aucune session programmée pour le moment.</p>
                )}
              </Card>
              <Card className="p-5 border border-gray-200 rounded-md shadow-none">
                <p className="overline mb-1">Documents transmis</p>
                <p className="font-display font-bold text-lg">{totalDocsSent}</p>
                <p className="text-xs text-gray-500 mt-1">document{totalDocsSent > 1 ? "s" : ""} envoyé{totalDocsSent > 1 ? "s" : ""} au total</p>
              </Card>
            </div>

            <div>
              <p className="overline mb-2">Statut de mon dossier</p>
              <div className="space-y-3">
                {dossiers.length ? dossiers.map((d) => (
                  <Card key={d.id} className="p-4 sm:p-5 border border-gray-200 rounded-md shadow-none" data-testid={`home-dossier-${d.id}`}>
                    <div className="flex items-center justify-between gap-3 mb-3">
                      <p className="font-display font-bold">{d.formation_title}</p>
                      <Badge className={`${STATUS_COLOR[d.status] || ""} hover:${STATUS_COLOR[d.status] || ""} text-[10px] shrink-0`}>{STATUS_LABEL[d.status] || d.status}</Badge>
                    </div>
                    <DocumentChecklist dossier={d} docs={docsByDossier[d.id] || []} onUpload={(file, docType) => uploadFile(file, d.id, docType)} />
                    {d.category === "CACES" && !d.photo_carte_manquante && (
                      <div className="mt-4 pt-4 border-t border-gray-100">
                        <PhotoCapture
                          label="Photo pour votre carte CACES"
                          uploadUrl={`/caces/me/dossiers/${d.id}/photo`}
                          fetchUrl={`/caces/me/dossiers/${d.id}/photo`}
                          testId={`caces-photo-${d.id}`}
                        />
                      </div>
                    )}
                  </Card>
                )) : <p className="text-sm text-gray-400">Aucun dossier</p>}
              </div>
            </div>
          </div>
        )}

        {activeTab === "dossiers" && (
        <div className="space-y-4">
          {dossiers.map((d) => {
            const docs = docsByDossier[d.id] || [];
            const manquants = d.documents_manquants || [];
            return (
              <Card key={d.id} className="p-4 sm:p-6 border border-gray-200 rounded-md shadow-none" data-testid={`student-dossier-${d.id}`}>
                <div className="flex items-start justify-between flex-wrap gap-3 mb-3">
                  <div>
                    <Badge variant="outline" className="text-xs mb-1">{d.category}</Badge>
                    <h3 className="font-display font-bold text-lg">{d.formation_title}</h3>
                  </div>
                  <Badge className={`${STATUS_COLOR[d.status] || ""} hover:${STATUS_COLOR[d.status] || ""}`}>{STATUS_LABEL[d.status] || d.status}</Badge>
                </div>
                <p className="text-sm text-gray-500 mb-4">Dossier #{d.id.slice(0, 8)} · créé le {formatDateFR(d.created_at)}</p>
                {d.notes && <p className="text-sm bg-gray-50 p-3 rounded-md mb-4 border border-gray-200">{d.notes}</p>}

                {manquants.length > 0 ? (
                  <div className="flex items-start gap-2 bg-amber-50 border border-amber-200 rounded-md p-3 mb-4 text-sm text-amber-800">
                    <Warning size={16} weight="fill" className="mt-0.5 flex-shrink-0" />
                    <div>
                      <p className="font-medium">{manquants.length} document{manquants.length > 1 ? "s" : ""} manquant{manquants.length > 1 ? "s" : ""}</p>
                      <p className="text-xs mt-1">{manquants.map((m) => DOC_TYPE_LABELS[m] || m).join(", ")} — vous pouvez aussi venir en agence avec ces documents.</p>
                    </div>
                  </div>
                ) : (d.documents_requis || []).length > 0 ? (
                  <div className="flex items-center gap-2 bg-green-50 border border-green-200 rounded-md p-3 mb-4 text-sm text-green-700">
                    <CheckCircle size={16} weight="fill" /> Tous les documents requis ont été envoyés.
                  </div>
                ) : null}

                {CMA_CATEGORIES.includes(d.category) && (
                  <>
                    <ExamTheoriqueSection dossier={d} onNotified={fetchDossiers} />
                    <ExamPratiqueSection dossier={d} refresh={fetchDossiers} />
                  </>
                )}
                {d.category === ATTESTATION_CATEGORY && <AttestationSection dossierId={d.id} />}

                {docs.length > 0 && (
                  <div className="space-y-1 mb-4">
                    {docs.map((doc) => (
                      <div key={doc.id} className="flex items-center justify-between text-xs border border-gray-100 rounded px-3 py-2">
                        <span className="truncate">{DOC_TYPE_LABELS[doc.doc_type] || doc.doc_type} — {doc.original_filename}</span>
                        <Badge variant="outline" className={
                          doc.verification_status === "approved" ? "border-green-500 text-green-600" :
                          doc.verification_status === "rejected" ? "border-red-500 text-red-600" : "text-gray-500"
                        }>{doc.verification_status === "approved" ? "Approuvé" : doc.verification_status === "rejected" ? "Rejeté" : "En attente"}</Badge>
                      </div>
                    ))}
                  </div>
                )}

                <p className="overline mb-2">Documents à déposer pour cette formation</p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {(d.documents_requis?.length ? d.documents_requis : Object.keys(DOC_TYPE_LABELS)).map((t) => {
                    const existing = docs.find((doc) => doc.doc_type === t);
                    const status = existing?.verification_status;
                    return (
                      <label
                        key={t}
                        className={`flex items-center justify-between gap-2 text-sm border rounded-md px-3 py-2.5 cursor-pointer transition-colors ${
                          status === "approved" ? "border-green-300 bg-green-50" :
                          status === "rejected" ? "border-red-300 bg-red-50" :
                          existing ? "border-blue-200 bg-blue-50" :
                          "border-dashed border-gray-300 hover:border-[#d4af37] hover:bg-gray-50"
                        }`}
                        data-testid={`doc-upload-${d.id}-${t}`}
                      >
                        <span className="flex items-center gap-2 min-w-0">
                          {status === "approved" ? <CheckCircle size={16} weight="fill" className="text-green-600 shrink-0" /> :
                           status === "rejected" ? <XCircle size={16} weight="fill" className="text-red-500 shrink-0" /> :
                           existing ? <Clock size={16} className="text-blue-500 shrink-0" /> :
                           <FileArrowUp size={16} className="text-gray-400 shrink-0" />}
                          <span className="truncate">{DOC_TYPE_LABELS[t] || t}</span>
                        </span>
                        <span className="text-xs text-gray-400 shrink-0">
                          {status === "approved" ? "Approuvé" : status === "rejected" ? "Rejeté — à redéposer" : existing ? "Envoyé" : "Ajouter"}
                        </span>
                        <input type="file" className="hidden" onChange={(e) => uploadForType(e, d.id, t)} />
                      </label>
                    );
                  })}
                </div>
              </Card>
            );
          })}
          {!dossiers.length && (
            <Card className="p-12 text-center border-dashed">
              <FolderOpen size={32} className="mx-auto text-gray-400 mb-3" />
              <p className="text-gray-500 mb-4">Aucun dossier. Inscrivez-vous à une formation.</p>
              <Link to="/inscription"><Button className="bg-[#0a0a0a] hover:bg-[#1a1a1a] text-white">Voir les formations</Button></Link>
            </Card>
          )}
        </div>
        )}
      </main>

      <Dialog open={!!signEmargementTarget} onOpenChange={(v) => !v && setSignEmargementTarget(null)}>
        <DialogContent className="max-w-sm" data-testid="emargement-sign-dialog">
          {signEmargementTarget && (
            <>
              <DialogHeader>
                <DialogTitle className="font-display">Signer mon émargement</DialogTitle>
              </DialogHeader>
              <p className="text-sm text-gray-500 -mt-2 mb-2">
                {signEmargementTarget.formation_titre} — session du {formatDateFR(signEmargementTarget.session_date)}
                {signEmargementTarget.periode ? ` (${PERIODE_LABELS[signEmargementTarget.periode] || signEmargementTarget.periode})` : ""}
              </p>
              <div className="border-2 border-dashed border-gray-300 rounded-md bg-white">
                <SignatureCanvas
                  ref={emargementPadRef}
                  canvasProps={{ width: 400, height: 160, className: "w-full rounded-md", "data-testid": "emargement-signature-pad" }}
                  penColor="#0a0a0a"
                />
              </div>
              <div className="flex items-center justify-between gap-2 mt-2">
                <Button variant="ghost" size="sm" onClick={() => emargementPadRef.current?.clear()}><Eraser size={12} className="mr-1" /> Effacer</Button>
                <Button size="sm" onClick={submitEmargementSign} disabled={signingEmargement} className="bg-[#0a0a0a] hover:bg-[#1a1a1a] text-white" data-testid="emargement-sign-submit">
                  {signingEmargement ? "Signature..." : "Confirmer ma présence"}
                </Button>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>

      <ChatWidget />
      <ContactBubble />
    </div>
  );
}
