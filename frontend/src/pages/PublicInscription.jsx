import { useEffect, useState } from "react";
import { useSearchParams, Link, useNavigate } from "react-router-dom";
import { api } from "@/lib/api";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { CheckCircle, ArrowRight, ArrowLeft, CreditCard, XCircle, CalendarCheck, MapPin, Users, Hourglass } from "@phosphor-icons/react";
import { toast } from "sonner";
import { formatDateFR } from "@/lib/dateFormat";
import { trackCompleteRegistration, trackInitiateCheckout, trackPurchase, trackLead, newEventId, getFbCookies } from "@/lib/metaPixel";
import { setPageMeta } from "@/lib/seo";
import PrivacyConsentCheckbox from "@/components/PrivacyConsentCheckbox";
import ChatWidget from "@/components/ChatWidget";
import ContactBubble from "@/components/ContactBubble";
import { SESSIONS_PAR_PAGE } from "@/components/UpcomingSessions";
import FormulePicker, { formulesDe, formuleChoisie, prixFormation } from "@/components/FormulePicker";
import CacesCategoriesPicker, { CACES_CATEGORIES_PROPOSEES, isCacesR489, categoriesDepuisTitre } from "@/components/caces/CacesCategoriesPicker";
import CasStagePicker from "@/components/CasStagePicker";
import { estStagePoints } from "@/constants/casStage";

// Validation basique : téléphone français (avec ou sans +33, espaces/points/
// tirets tolérés) et email — pour éviter les dossiers avec un numéro
// incomplet (chiffre oublié) ou un email mal formé, impossibles à recontacter.
const PHONE_RE = /^(0[1-9]\d{8}|\+33[1-9]\d{8})$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const isValidPhone = (v) => PHONE_RE.test((v || "").replace(/[\s.\-]/g, ""));

// Choix de la session (date + centre) avant les infos personnelles : toujours
// pour la récupération de points (choix obligatoire), et depuis le 2026-12-14
// pour toute formation qui a des sessions à venir (choix facultatif) — sans
// session à venir, on passe directement aux coordonnées.
const SESSION_STEP_CATEGORIES = ["PERMIS"];
const choixSessionObligatoire = (f) => SESSION_STEP_CATEGORIES.includes(f?.category);

export default function PublicInscription() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const [formations, setFormations] = useState([]);
  const [step, setStep] = useState(1);
  const [formationId, setFormationId] = useState(params.get("formation") || "");
  const [form, setForm] = useState({ prenom: "", nom: "", student_email: "", student_phone: "", notes: "" });
  const [casStage, setCasStage] = useState("");
  const [success, setSuccess] = useState(null);
  const [paymentsEnabled, setPaymentsEnabled] = useState(false);
  const [allowKlarna, setAllowKlarna] = useState(false);
  // Choix requis uniquement pour une formation cpf_eligible (voir plus bas) —
  // "cpf" (prise en charge, pas de paiement en ligne, l'équipe recontacte)
  // ou "auto" (auto-financement, débloque le paiement Stripe/Klarna).
  const [financingMode, setFinancingMode] = useState(null);
  const [privacyConsent, setPrivacyConsent] = useState(false);
  // CACES : date de naissance obligatoire (imprimée sur la carte, 2026-12-09).
  const [dateNaissance, setDateNaissance] = useState("");
  const [payLoading, setPayLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [sessions, setSessions] = useState([]);
  const [loadingSessions, setLoadingSessions] = useState(false);
  const [visibleSessions, setVisibleSessions] = useState(SESSIONS_PAR_PAGE);
  const [selectedStageId, setSelectedStageId] = useState("");
  // CACES R.489 : catégories passées (1B, 3, 5), demande du 2026-11-26.
  const [cacesCategories, setCacesCategories] = useState([]);

  // Retour depuis Stripe Checkout : le navigateur recharge la page, l'état React
  // (étapes 1-3) est donc perdu — on affiche un écran dédié basé sur les paramètres
  // d'URL plutôt que d'essayer de restaurer le wizard.
  const paiementResult = params.get("paiement");
  const returnedInscriptionId = params.get("inscription");
  // ?paiement=succes seul n'est qu'une indication côté navigateur (fabricable à la main,
  // ou affiché malgré un paiement différé type Klarna finalement refusé) - on revérifie
  // le vrai statut côté serveur avant d'afficher la confirmation (30/11/2026, voir
  // GET /inscriptions/{id}/public-status). "checking" = en cours de vérification,
  // "confirmed" = paiement réellement reçu, "pending" = pas encore confirmé côté serveur.
  const [paymentVerification, setPaymentVerification] = useState(
    paiementResult === "succes" && returnedInscriptionId ? "checking" : null
  );
  useEffect(() => {
    if (paiementResult !== "succes" || !returnedInscriptionId) return;
    let cancelled = false;
    let attempts = 0;
    const check = () => {
      api.get(`/inscriptions/${returnedInscriptionId}/public-status`)
        .then(({ data }) => {
          if (cancelled) return;
          if (data.payment_status === "paid") {
            setPaymentVerification("confirmed");
          } else if (attempts < 8) {
            // Le webhook Stripe peut arriver quelques secondes après la redirection.
            attempts += 1;
            setTimeout(check, 1500);
          } else {
            setPaymentVerification("pending");
          }
        })
        .catch(() => !cancelled && setPaymentVerification("pending"));
    };
    check();
    return () => { cancelled = true; };
  }, [paiementResult, returnedInscriptionId]);

  // Sessions à venir de la formation : étape « Choisir une session » si la
  // formation en a (ou si le choix est obligatoire), sinon coordonnées.
  const ouvrirChoixSession = async (f, sessionVoulue) => {
    setLoadingSessions(true);
    setStep(1.5);
    let data = [];
    try {
      data = (await api.get("/stages/public/available", { params: { formation_id: f.id } })).data || [];
    } catch {
      data = [];
    }
    setSessions(data);
    setLoadingSessions(false);
    // Bouton « Réserver » d'une date (section « Nos prochaines dates »,
    // ?session=<id>, 2026-12-16) : la session est déjà choisie, on passe aux
    // coordonnées puis au paiement. Session complète ou passée : choix normal.
    if (sessionVoulue && data.some((s) => s.id === sessionVoulue)) {
      setSelectedStageId(sessionVoulue);
      setStep(2);
      return;
    }
    if (!data.length && !choixSessionObligatoire(f)) setStep(2);
  };

  useEffect(() => {
    api.get("/formations", { params: { active_only: true } }).then((r) => {
      setFormations(r.data);
      const preselected = formationId && r.data.find((f) => f.id === formationId);
      if (preselected) {
        // Arrivée directe depuis la fiche formation (lien "S'inscrire" avec
        // ?formation=... déjà renseigné) : sans ce bascule, on sautait tout
        // droit à l'étape 2 (infos perso) en court-circuitant le choix de
        // session — reproduit ici la même logique que pickFormation(), qui ne
        // s'exécute normalement que lors d'un choix fait DANS cette page.
        ouvrirChoixSession(preselected, params.get("session"));
      }
    });
    api.get("/payments/public-status").then((r) => setPaymentsEnabled(r.data.enabled)).catch(() => setPaymentsEnabled(false));
    setPageMeta({ title: "Inscription — TDL Formation", description: "Inscrivez-vous en ligne à votre formation TDL Formation en 3 étapes simples.", path: "/inscription" });
  }, []);

  // Retour de paiement Stripe réussi : on ne peut le déclencher qu'une fois
  // (sinon un refresh de la page renverrait l'événement Purchase à l'infini).
  useEffect(() => {
    // Déclenché seulement une fois le paiement réellement confirmé côté serveur
    // (30/11/2026) - avant, ?paiement=succes seul suffisait, ce qui pouvait envoyer un
    // évènement Purchase à Meta pour un paiement en réalité jamais abouti.
    if (paymentVerification === "confirmed") trackPurchase({ content_name: "inscription_formation" });
  }, [paymentVerification]);

  const payNow = async (inscriptionId, priceForTracking) => {
    setPayLoading(true);
    trackInitiateCheckout({ content_name: selected?.title, value: priceForTracking, currency: "EUR" });
    try {
      const { data } = await api.post("/payments/checkout", { inscription_id: inscriptionId, allow_klarna: allowKlarna, ...getFbCookies() });
      window.location.href = data.url;
    } catch (e) {
      toast.error(e.response?.data?.detail || "Erreur lors de la création du paiement");
      setPayLoading(false);
    }
  };

  const submit = async () => {
    // Garde anti-double-soumission : sans ça, un double-clic (ou un clic
    // impatient pendant que la requête précédente est encore en vol sur un
    // réseau lent) crée plusieurs inscriptions identiques en quelques
    // centaines de ms — observé en prod avec 2 à 3 doublons du même candidat.
    if (submitting) return;
    if (!privacyConsent) {
      return toast.error("Merci d'accepter l'utilisation de vos données pour continuer");
    }
    if (!form.prenom.trim() || !form.nom.trim()) {
      return toast.error("Merci de renseigner votre nom et votre prénom");
    }
    if (!EMAIL_RE.test(form.student_email.trim())) {
      return toast.error("Merci de vérifier le format de votre email");
    }
    if (isCacesR489(selected) && !cacesCategories.length) {
      return toast.error("Choisissez la ou les catégories CACES que vous souhaitez passer");
    }
    if (selected?.category === "CACES" && !dateNaissance) {
      return toast.error("Merci de renseigner votre date de naissance");
    }
    if (!form.student_phone.trim()) {
      return toast.error("Merci de renseigner votre numéro de téléphone");
    }
    if (!isValidPhone(form.student_phone)) {
      return toast.error("Merci de vérifier votre numéro de téléphone (10 chiffres, ex : 06 12 34 56 78)");
    }
    if (estStagePoints(selected) && !casStage) {
      return toast.error("Merci d'indiquer votre situation (cas n°1 à n°4)");
    }
    setSubmitting(true);
    try {
      const leadEventId = newEventId();
      const { prenom, nom, ...restForm } = form;
      const { data } = await api.post("/inscriptions", {
        formation_id: formationId, ...restForm,
        student_name: `${prenom.trim()} ${nom.trim()}`,
        stage_id: selectedStageId || undefined,
        source: "inscription_publique", landing_url: window.location.href,
        event_id: leadEventId, ...getFbCookies(),
        financing_mode: selected?.cpf_eligible ? financingMode : undefined,
        caces_categories: isCacesR489(selected) ? cacesCategories : undefined,
        date_naissance: selected?.category === "CACES" ? dateNaissance : undefined,
        cas_stage: estStagePoints(selected) ? casStage : undefined,
        formule: formuleSel?.cle,
      });
      setSuccess(data);
      setStep(3);
      toast.success("Inscription enregistrée");
      // "Lead" = signal de nouveau prospect pour le ciblage des campagnes ;
      // "CompleteRegistration" reste envoyé en plus, certaines campagnes
      // pouvant être optimisées sur l'un ou l'autre selon les objectifs.
      trackLead({ content_name: selected?.title, value: selected?.price, currency: "EUR" }, leadEventId, { ga: false });
      trackCompleteRegistration({ content_name: selected?.title, value: selected?.price, currency: "EUR" });
    } catch (e) {
      toast.error(e.response?.data?.detail || "Erreur");
    } finally {
      setSubmitting(false);
    }
  };

  const selected = formations.find((f) => f.id === formationId);
  // Formule (formation à plusieurs prix, 2026-11-30) : prix affiché et payé.
  const [formule, setFormule] = useState(params.get("formule") || "");
  const formuleSel = formuleChoisie(selected, formule);
  const prixChoisi = formuleSel ? formuleSel.prix : selected?.price;
  // Catégorie déjà écrite dans l'intitulé de la formation (« Cat. 3 ») : pré-cochée.
  useEffect(() => {
    setCacesCategories(categoriesDepuisTitre(selected?.title).filter((c) => CACES_CATEGORIES_PROPOSEES.includes(c)));
  }, [selected?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const needsSessionStep = selected && (choixSessionObligatoire(selected) || sessions.length > 0);

  const pickFormation = async (f) => {
    setFormationId(f.id);
    setSelectedStageId("");
    setVisibleSessions(SESSIONS_PAR_PAGE);
    await ouvrirChoixSession(f);
  };

  return (
    <div className="min-h-screen bg-gray-50" data-testid="public-inscription">
      <header className="bg-white border-b border-gray-200">
        <div className="max-w-4xl mx-auto px-6 h-16 flex items-center justify-between">
          <Link to="/" className="flex items-center gap-2">
            <img src="/logo-tdl.png" alt="TDL Formation" className="w-10 h-10 rounded object-contain bg-black" />
            <span className="font-display font-bold">TDL Formation</span>
          </Link>
          <Link to="/" className="text-sm text-gray-500 hover:text-[#0a0a0a] flex items-center gap-1">
            <ArrowLeft size={14} /> Retour
          </Link>
        </div>
      </header>

      <main className="max-w-4xl mx-auto px-6 py-10">
        {paymentVerification === "checking" && (
          <div className="text-center py-12" data-testid="payment-checking">
            <h1 className="font-display text-2xl font-bold tracking-tight">Vérification du paiement...</h1>
            <p className="text-gray-500 mt-3 max-w-md mx-auto">Merci de patienter quelques secondes.</p>
          </div>
        )}

        {paymentVerification === "confirmed" && (
          <div className="text-center py-12" data-testid="payment-success">
            <CheckCircle size={64} className="mx-auto text-[#0B7238] mb-4" weight="fill" />
            <h1 className="font-display text-3xl sm:text-4xl font-bold tracking-tight">Paiement confirmé !</h1>
            <p className="text-gray-500 mt-3 max-w-md mx-auto">
              Merci, votre paiement a bien été enregistré. Un conseiller TDL Formation revient vers vous pour la suite
              de votre dossier.
            </p>
            <div className="flex flex-col sm:flex-row justify-center gap-3 mt-8 px-4">
              <Link to="/" className="w-full sm:w-auto"><Button variant="outline" className="w-full">Retour à l'accueil</Button></Link>
              <Link to="/login" className="w-full sm:w-auto"><Button className="w-full bg-[#0a0a0a] hover:bg-[#1a1a1a] text-white">Accéder à mon espace</Button></Link>
            </div>
          </div>
        )}

        {paymentVerification === "pending" && (
          <div className="text-center py-12" data-testid="payment-pending">
            <Hourglass size={64} className="mx-auto text-amber-500 mb-4" weight="fill" />
            <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight">Paiement en cours de vérification</h1>
            <p className="text-gray-500 mt-3 max-w-md mx-auto">
              Stripe confirme parfois le paiement avec un léger différé. Si le statut ne change pas sous peu, contactez-nous
              directement - votre inscription reste bien enregistrée.
            </p>
            <div className="flex flex-col sm:flex-row justify-center gap-3 mt-8 px-4">
              <Link to="/" className="w-full sm:w-auto"><Button variant="outline" className="w-full">Retour à l'accueil</Button></Link>
            </div>
          </div>
        )}

        {paiementResult === "annule" && (
          <div className="text-center py-12" data-testid="payment-cancelled">
            <XCircle size={64} className="mx-auto text-amber-500 mb-4" weight="fill" />
            <h1 className="font-display text-3xl sm:text-4xl font-bold tracking-tight">Paiement annulé</h1>
            <p className="text-gray-500 mt-3 max-w-md mx-auto">
              Votre inscription reste bien enregistrée — seul le paiement a été annulé. Vous pouvez réessayer à tout
              moment, ou nous contacter directement.
            </p>
            <div className="flex flex-col sm:flex-row justify-center gap-3 mt-8 px-4">
              {returnedInscriptionId && (
                <Button onClick={() => payNow(returnedInscriptionId)} disabled={payLoading} className="w-full sm:w-auto bg-[#d4af37] text-black hover:bg-[#b8941f]">
                  {payLoading ? "Redirection..." : "Réessayer le paiement"}
                </Button>
              )}
              <Link to="/" className="w-full sm:w-auto"><Button variant="outline" className="w-full">Retour à l'accueil</Button></Link>
            </div>
          </div>
        )}

        {!paiementResult && (
        <>
        {/* Steps */}
        <div className="flex items-center gap-2 mb-8">
          {(needsSessionStep ? [1, 1.5, 2, 3] : [1, 2, 3]).map((s, idx, arr) => (
            <div key={s} className="flex items-center gap-2 flex-1">
              <div className={`w-8 h-8 rounded-full flex items-center justify-center text-sm font-semibold ${
                s <= step ? "bg-[#0a0a0a] text-white" : "bg-gray-200 text-gray-500"
              }`}>{idx + 1}</div>
              {idx < arr.length - 1 && <div className={`flex-1 h-0.5 ${s < step ? "bg-[#0a0a0a]" : "bg-gray-200"}`} />}
            </div>
          ))}
        </div>

        {step === 1 && (
          <div data-testid="step-1">
            <p className="overline">Étape 1 / 3</p>
            <h1 className="font-display text-3xl sm:text-4xl font-bold tracking-tight mt-1 mb-6">Choisir une formation</h1>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {formations.map((f) => (
                <Card
                  key={f.id}
                  onClick={() => pickFormation(f)}
                  className={`p-5 border rounded-md cursor-pointer transition-all hover:-translate-y-1 hover:shadow-lg ${
                    formationId === f.id ? "border-[#0a0a0a] ring-2 ring-[#0a0a0a]/20" : "border-gray-200"
                  }`}
                  data-testid={`pick-${f.id}`}
                >
                  <Badge variant="outline" className="text-xs mb-2">{f.category}</Badge>
                  <h3 className="font-display font-bold leading-tight">{f.title}</h3>
                  <p className="text-xs text-gray-500 mt-1 line-clamp-2">{f.description}</p>
                  <p className="font-display font-bold text-2xl mt-3">{prixFormation(f)}</p>
                </Card>
              ))}
            </div>
          </div>
        )}

        {step === 1.5 && selected && (
          <div data-testid="step-1-5">
            <p className="overline">Étape 2 / 4</p>
            <h1 className="font-display text-3xl sm:text-4xl font-bold tracking-tight mt-1 mb-2">Choisir une session</h1>
            <p className="text-gray-500 mb-6">Formation choisie : <strong>{selected.title}</strong> — places restantes en temps réel.</p>
            {!choixSessionObligatoire(selected) && sessions.length > 0 && (
              <p className="text-sm text-gray-500 -mt-4 mb-6">
                Aucune date ne vous convient ?{" "}
                <button type="button" className="underline font-medium text-black" onClick={() => { setSelectedStageId(""); setStep(2); }} data-testid="skip-session">
                  Continuer sans choisir de date
                </button>{" "}— un conseiller vous proposera la prochaine session.
              </p>
            )}
            {loadingSessions ? (
              <p className="text-gray-400 text-center py-12">Chargement des sessions disponibles...</p>
            ) : sessions.length ? (
              <>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {sessions.slice(0, visibleSessions).map((s) => (
                  <Card
                    key={s.id}
                    onClick={() => { setSelectedStageId(s.id); setStep(2); }}
                    className={`p-5 border rounded-md cursor-pointer transition-all hover:-translate-y-1 hover:shadow-lg ${
                      selectedStageId === s.id ? "border-[#0a0a0a] ring-2 ring-[#0a0a0a]/20" : "border-gray-200"
                    }`}
                    data-testid={`pick-session-${s.id}`}
                  >
                    <div className="flex items-center gap-2 text-sm font-semibold">
                      <CalendarCheck size={16} className="text-[#d4af37]" />
                      {formatDateFR(s.date_debut)} → {formatDateFR(s.date_fin)}
                      {s.creneau && (
                        <Badge variant="outline" className="text-[10px] font-normal">
                          {s.creneau === "JOUR" ? "Jour" : "Soir"}
                        </Badge>
                      )}
                    </div>
                    <div className="flex items-center gap-1 text-xs text-gray-500 mt-2">
                      <MapPin size={12} /> {s.lieu_ville}
                    </div>
                    <div className="flex items-center gap-1 text-xs text-gray-500 mt-1">
                      <Users size={12} /> {s.places_restantes} place{s.places_restantes > 1 ? "s" : ""} restante{s.places_restantes > 1 ? "s" : ""}
                    </div>
                  </Card>
                ))}
              </div>
              {sessions.length > visibleSessions && (
                <div className="text-center mt-6">
                  <Button variant="outline" onClick={() => setVisibleSessions((n) => n + SESSIONS_PAR_PAGE)} data-testid="more-sessions">
                    Voir plus de dates ({sessions.length - visibleSessions} restantes)
                  </Button>
                </div>
              )}
              </>
            ) : (
              <Card className="p-8 text-center border-dashed border-gray-200">
                <p className="text-gray-500">Aucune session disponible pour le moment — vous pourrez continuer votre inscription et une session vous sera proposée par notre équipe.</p>
                <Button className="mt-4 bg-[#0a0a0a] hover:bg-[#1a1a1a] text-white" onClick={() => setStep(2)}>Continuer sans choisir de session</Button>
              </Card>
            )}
            <div className="flex justify-start mt-6">
              <Button variant="outline" onClick={() => setStep(1)}><ArrowLeft size={14} className="mr-2" /> Modifier la formation</Button>
            </div>
          </div>
        )}

        {step === 2 && selected && (
          <div data-testid="step-2">
            <p className="overline">Étape {needsSessionStep ? "3 / 4" : "2 / 3"}</p>
            <h1 className="font-display text-3xl sm:text-4xl font-bold tracking-tight mt-1 mb-2">Vos informations</h1>
            <p className="text-gray-500 mb-6">Formation choisie : <strong>{selected.title}</strong>{formuleSel ? ` — ${formuleSel.libelle}` : ""} — {prixChoisi > 0 ? `${Number(prixChoisi).toLocaleString("fr-FR")} €` : "Sur devis"}</p>
            <Card className="p-6 border border-gray-200 rounded-md shadow-none">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="text-sm font-medium">Prénom *</label>
                  <Input value={form.prenom} onChange={(e) => setForm({ ...form, prenom: e.target.value })} data-testid="inscr-prenom" />
                </div>
                <div>
                  <label className="text-sm font-medium">Nom *</label>
                  <Input value={form.nom} onChange={(e) => setForm({ ...form, nom: e.target.value })} data-testid="inscr-nom" />
                </div>
                <div>
                  <label className="text-sm font-medium">Email *</label>
                  <Input type="email" value={form.student_email} onChange={(e) => setForm({ ...form, student_email: e.target.value })} data-testid="inscr-email" />
                </div>
                <div>
                  <label className="text-sm font-medium">Téléphone *</label>
                  <Input type="tel" value={form.student_phone} onChange={(e) => setForm({ ...form, student_phone: e.target.value })} placeholder="06 12 34 56 78" data-testid="inscr-phone" />
                  {form.student_phone.trim() && !isValidPhone(form.student_phone) && (
                    <p className="text-xs text-red-500 mt-1">Format invalide (ex : 06 12 34 56 78)</p>
                  )}
                </div>
                <div className="sm:col-span-2">
                  <label className="text-sm font-medium">Notes / questions</label>
                  <Textarea value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} rows={3} data-testid="inscr-notes" />
                </div>
              </div>

              {formulesDe(selected).length > 0 && (
                <div className="mt-4" data-testid="formule-section">
                  <label className="text-sm font-medium block mb-2">Formule *</label>
                  <FormulePicker formation={selected} value={formuleSel?.cle} onChange={setFormule} testId="inscr-formule" />
                </div>
              )}

              {isCacesR489(selected) && (
                <div className="mt-4" data-testid="caces-categories-section">
                  <label className="text-sm font-medium block mb-2">Catégorie(s) CACES® que vous souhaitez passer *</label>
                  <CacesCategoriesPicker value={cacesCategories} onChange={setCacesCategories} formule={formuleSel} testId="inscr-caces-categories" />
                </div>
              )}

              {estStagePoints(selected) && (
                <CasStagePicker className="mt-4" value={casStage} onChange={setCasStage} id="inscr-cas-stage" testId="inscr-cas-stage" />
              )}

              {selected?.category === "CACES" && (
                <div className="mt-4" data-testid="date-naissance-section">
                  <label className="text-sm font-medium block mb-2" htmlFor="inscr-date-naissance">Date de naissance *</label>
                  <Input id="inscr-date-naissance" type="date" className="max-w-[220px]" value={dateNaissance}
                    min={`${new Date().getFullYear() - 100}-01-01`} max={`${new Date().getFullYear() - 14}-12-31`}
                    onChange={(e) => setDateNaissance(e.target.value)} data-testid="inscr-date-naissance" />
                  <p className="text-xs text-gray-500 mt-1">Elle figurera sur votre carte CACES®.</p>
                </div>
              )}

              {selected?.cpf_eligible && (
                <div className="mt-4" data-testid="financing-mode-section">
                  <label className="text-sm font-medium block mb-2">Mode de financement *</label>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <label
                      className={`flex items-start gap-2 p-3 rounded-md border cursor-pointer text-sm transition-colors ${financingMode === "cpf" ? "border-[#d4af37] bg-[#d4af37]/5" : "border-gray-200"}`}
                    >
                      <input
                        type="radio" name="financing_mode" className="mt-0.5"
                        checked={financingMode === "cpf"}
                        onChange={() => setFinancingMode("cpf")}
                        data-testid="financing-mode-cpf"
                      />
                      <span>
                        <strong className="block">CPF</strong>
                        Prise en charge via votre Compte Personnel de Formation — aucun paiement maintenant, notre équipe vous recontacte pour finaliser votre dossier.
                      </span>
                    </label>
                    <label
                      className={`flex items-start gap-2 p-3 rounded-md border cursor-pointer text-sm transition-colors ${financingMode === "auto" ? "border-[#d4af37] bg-[#d4af37]/5" : "border-gray-200"}`}
                    >
                      <input
                        type="radio" name="financing_mode" className="mt-0.5"
                        checked={financingMode === "auto"}
                        onChange={() => setFinancingMode("auto")}
                        data-testid="financing-mode-auto"
                      />
                      <span>
                        <strong className="block">Auto-financement</strong>
                        Vous réglez vous-même par carte, en une fois ou en plusieurs fois avec Klarna, à l'étape suivante.
                      </span>
                    </label>
                  </div>
                </div>
              )}

              <div className="mt-4">
                <PrivacyConsentCheckbox checked={privacyConsent} onChange={setPrivacyConsent} testId="inscr-privacy-consent" />
              </div>
              <div className="flex flex-col-reverse sm:flex-row sm:justify-between gap-3 mt-4">
                <Button variant="outline" onClick={() => setStep(needsSessionStep ? 1.5 : 1)} className="w-full sm:w-auto">← {needsSessionStep ? "Modifier la session" : "Modifier la formation"}</Button>
                <Button
                  onClick={submit}
                  disabled={!form.prenom.trim() || !form.nom.trim() || !form.student_email || !form.student_phone.trim() || !privacyConsent || submitting || (selected?.cpf_eligible && !financingMode) || (isCacesR489(selected) && !cacesCategories.length) || (selected?.category === "CACES" && !dateNaissance)}
                  className="w-full sm:w-auto bg-[#0a0a0a] hover:bg-[#1a1a1a] text-white"
                  data-testid="inscr-submit"
                >
                  {submitting ? "Envoi en cours…" : (<>Valider mon inscription <ArrowRight size={16} className="ml-2" /></>)}
                </Button>
              </div>
            </Card>
          </div>
        )}

        {step === 3 && success && (
          <div data-testid="step-3" className="text-center py-12">
            <CheckCircle size={64} className="mx-auto text-[#0B7238] mb-4" weight="fill" />
            <h1 className="font-display text-3xl sm:text-4xl font-bold tracking-tight">Inscription confirmée !</h1>
            <p className="text-gray-500 mt-3 max-w-md mx-auto">
              Votre dossier <span className="font-mono">{success.dossier?.id?.slice(0, 8)}</span> a été créé.
              Vous allez recevoir un email avec les étapes suivantes.
            </p>

            {selected?.cpf_eligible && financingMode === "cpf" && (
              <Card className="max-w-md mx-auto mt-8 p-6 border border-gray-200 rounded-md shadow-none text-left" data-testid="cpf-followup-section">
                <div className="flex items-center gap-2 mb-2">
                  <CheckCircle size={20} className="text-[#0B7238]" weight="duotone" />
                  <h2 className="font-display text-lg font-bold">Financement CPF</h2>
                </div>
                <p className="text-sm text-gray-500">
                  Aucun paiement n'est requis de votre part. Notre équipe prépare votre dossier de prise en charge et
                  vous recontacte prochainement pour le finaliser.
                </p>
              </Card>
            )}

            {paymentsEnabled && (!selected?.cpf_eligible || financingMode === "auto") && prixChoisi > 0 && (
              <Card className="max-w-md mx-auto mt-8 p-6 border border-gray-200 rounded-md shadow-none text-left" data-testid="payment-section">
                <div className="flex items-center gap-2 mb-3">
                  <CreditCard size={20} className="text-[#d4af37]" weight="duotone" />
                  <h2 className="font-display text-lg font-bold">Payer maintenant (optionnel)</h2>
                </div>
                <p className="text-sm text-gray-500 mb-4">
                  Vous pouvez régler votre formation ({prixChoisi} €) dès maintenant par carte bancaire.
                </p>
                <label className="flex items-start gap-2 text-sm mb-4 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={allowKlarna}
                    onChange={(e) => setAllowKlarna(e.target.checked)}
                    className="mt-0.5"
                    data-testid="allow-klarna"
                  />
                  <span>
                    Payer en plusieurs fois avec Klarna — Klarna vous proposera de régler en 3x ou 4x sans frais
                    (selon votre éligibilité) sur la page de paiement sécurisée.
                  </span>
                </label>
                <Button
                  onClick={() => payNow(success.inscription.id, prixChoisi)}
                  disabled={payLoading}
                  className="w-full bg-[#d4af37] text-black hover:bg-[#b8941f]"
                  data-testid="pay-now-btn"
                >
                  {payLoading ? "Redirection..." : `Payer ${prixChoisi} €`}
                </Button>
              </Card>
            )}

            <div className="flex flex-col sm:flex-row justify-center gap-3 mt-8 px-4">
              <Link to="/" className="w-full sm:w-auto"><Button variant="outline" className="w-full">Retour à l'accueil</Button></Link>
              <Link to="/login" className="w-full sm:w-auto"><Button className="w-full bg-[#0a0a0a] hover:bg-[#1a1a1a] text-white">Accéder à mon espace</Button></Link>
            </div>
          </div>
        )}
        </>
        )}
      </main>
      <ChatWidget />
      <ContactBubble />
    </div>
  );
}
