import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { toast } from "sonner";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { CreditCard, PaperPlaneTilt, LinkSimple, MagnifyingGlass, ChatCircleText, ArrowsClockwise, Copy, ShareNetwork, WhatsappLogo } from "@phosphor-icons/react";
import { formatDateFR } from "@/lib/dateFormat";

const fmtSessionLabel = (s) => `${s.date_debut} → ${s.date_fin}${s.lieu_ville ? ` — ${s.lieu_ville}` : ""}`;

const PHONE_RE = /^(0[1-9]\d{8}|\+33[1-9]\d{8})$/;
const isValidPhone = (v) => PHONE_RE.test((v || "").replace(/[\s.\-]/g, ""));

// Page dédiée (pas un onglet) : envoi d'un lien de paiement Stripe à prix
// libre — distincte du tunnel d'inscription standard, toujours au tarif
// catalogue d'une formation (voir routers/custom_payments.py).
// Statut d'un canal d'envoi du lien (email, WhatsApp, SMS) — l'erreur
// complète est dans l'infobulle.
function StatutEnvoi({ status, opened }) {
  if (!status || status === "disabled") return <span className="text-xs text-gray-300">—</span>;
  if (status === "sent" || status === "mocked" || status === "delivered") {
    return (
      <span className="inline-flex items-center gap-1 text-xs text-[#0B7238]">
        <ChatCircleText size={13} weight="fill" /> {opened ? "Ouvert" : status === "delivered" ? "Reçu" : "Envoyé"}
      </span>
    );
  }
  // SMS confié au serveur SMS personnel, pas encore parti du téléphone (2026-12-21).
  if (status === "pending") {
    return <span className="inline-flex items-center gap-1 text-xs text-amber-600"><ChatCircleText size={13} /> En attente</span>;
  }
  return <span className="inline-flex items-center gap-1 text-xs text-red-500" title={status}><ChatCircleText size={13} /> Échec</span>;
}

// Copier le lien (2026-12-22) : l'agent l'envoie lui-même depuis son téléphone.
async function copierTexte(texte) {
  try {
    await navigator.clipboard.writeText(texte);
  } catch {
    const t = document.createElement("textarea");
    t.value = texte;
    document.body.appendChild(t);
    t.select();
    document.execCommand("copy");
    t.remove();
  }
  toast.success("Lien de paiement copié");
}

const messageLien = (l) => `TDL Formation : voici votre lien de paiement pour ${l.title} (${Number(l.price).toFixed(2)} €) : ${l.stripe_url}`;
const telInternational = (tel) => {
  const d = (tel || "").replace(/\D/g, "");
  return d.startsWith("33") ? d : d.startsWith("0") ? `33${d.slice(1)}` : d;
};

// Lien créé : copier, partager (téléphone), SMS ou WhatsApp depuis l'appareil de l'agent.
function LienCree({ lien, onClose }) {
  const partager = async () => {
    try {
      await navigator.share({ title: `Paiement — ${lien.title}`, text: messageLien(lien) });
    } catch { /* partage annulé */ }
  };
  const tel = (lien.recipient_phone || "").replace(/\s/g, "");
  return (
    <Card className="p-4 border border-[#0B7238] bg-[#0B7238]/5 rounded-md shadow-none max-w-xl space-y-3" data-testid="custom-payment-lien">
      <div className="flex items-start justify-between gap-2">
        <div className="text-sm">
          <p className="font-medium">Lien de paiement prêt — {lien.title} ({Number(lien.price).toFixed(2)} €)</p>
          {lien.inscription_label && <p className="text-xs text-gray-600">Payé, il passera l'inscription « {lien.inscription_label} » en payé.</p>}
          <p className="text-xs text-gray-500">Lien Stripe valable 24 h.</p>
        </div>
        <button type="button" className="text-xs text-gray-400 hover:underline" onClick={onClose}>Fermer</button>
      </div>
      <p className="text-xs font-mono break-all bg-white border border-gray-200 rounded p-2">{lien.stripe_url}</p>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" onClick={() => copierTexte(lien.stripe_url)} className="bg-[#0a0a0a] hover:bg-[#1a1a1a] text-white" data-testid="custom-payment-copier">
          <Copy size={14} className="mr-1" /> Copier le lien
        </Button>
        <Button size="sm" variant="outline" onClick={() => copierTexte(messageLien(lien))}>
          <Copy size={14} className="mr-1" /> Copier avec le message
        </Button>
        {typeof navigator !== "undefined" && navigator.share && (
          <Button size="sm" variant="outline" onClick={partager}><ShareNetwork size={14} className="mr-1" /> Partager</Button>
        )}
        <a className="inline-flex items-center h-9 px-3 rounded-md border border-gray-200 text-sm hover:bg-gray-50"
          href={`sms:${tel}?&body=${encodeURIComponent(messageLien(lien))}`}>
          <ChatCircleText size={14} className="mr-1" /> SMS
        </a>
        <a className="inline-flex items-center h-9 px-3 rounded-md border border-gray-200 text-sm hover:bg-gray-50" target="_blank" rel="noreferrer"
          href={`https://wa.me/${tel ? telInternational(tel) : ""}?text=${encodeURIComponent(messageLien(lien))}`}>
          <WhatsappLogo size={14} className="mr-1" /> WhatsApp
        </a>
      </div>
    </Card>
  );
}

export default function CustomPayment() {
  const [formations, setFormations] = useState([]);
  const [titleMode, setTitleMode] = useState("formation"); // "formation" | "libre"
  const [formationId, setFormationId] = useState("");
  const [customTitle, setCustomTitle] = useState("");
  const [price, setPrice] = useState("");
  const [recipientName, setRecipientName] = useState("");
  const [recipientEmail, setRecipientEmail] = useState("");
  const [recipientPhone, setRecipientPhone] = useState("");
  const [sending, setSending] = useState(false);
  const [history, setHistory] = useState([]);
  const [loadingHistory, setLoadingHistory] = useState(true);
  const [personQuery, setPersonQuery] = useState("");
  const [personResults, setPersonResults] = useState([]);
  const [searchingPerson, setSearchingPerson] = useState(false);
  const [sessions, setSessions] = useState([]);
  const [sessionId, setSessionId] = useState("");
  // « plateforme » : email + WhatsApp/SMS envoyés d'ici ; « manuel » : lien à copier.
  const [envoi, setEnvoi] = useState("plateforme");
  const [inscriptions, setInscriptions] = useState([]);
  const [inscriptionId, setInscriptionId] = useState("");
  const [lienCree, setLienCree] = useState(null);

  useEffect(() => {
    api.get("/formations", { params: { active_only: true } }).then((r) => setFormations(r.data)).catch(() => {});
    loadHistory();
    verifierStripe(false);
    // Le statut "Payé" est posé par le webhook Stripe dès que le paiement
    // aboutit (voir routers/payments.py) — un simple rafraîchissement
    // périodique suffit à le refléter sans action manuelle, pas besoin de
    // websocket pour une page peu critique en latence.
    const id = setInterval(loadHistory, 15000);
    return () => clearInterval(id);
  }, []);

  // Recherche de personne déjà en base (Prospects ou apprenants) pour
  // préremplir nom/email sans ressaisie — évite une faute de frappe sur
  // l'email qui rendrait le lien de paiement injoignable.
  useEffect(() => {
    const q = personQuery.trim();
    if (q.length < 2) { setPersonResults([]); return; }
    setSearchingPerson(true);
    const t = setTimeout(() => {
      api.get("/custom-payments/search-person", { params: { q } })
        .then((r) => setPersonResults(r.data))
        .catch(() => setPersonResults([]))
        .finally(() => setSearchingPerson(false));
    }, 300);
    return () => clearTimeout(t);
  }, [personQuery]);

  // Inscriptions pas encore payées de la personne : le lien payé les passe en « Payé ».
  useEffect(() => {
    const email = recipientEmail.trim();
    const phone = recipientPhone.trim();
    const nom = recipientName.trim();
    if (!email && !phone && nom.length < 3) { setInscriptions([]); return undefined; }
    const t = setTimeout(() => {
      api.get("/custom-payments/inscriptions", { params: { email: email || undefined, phone: phone || undefined, q: !email && !phone ? nom : undefined } })
        .then((r) => {
          setInscriptions(r.data);
          setInscriptionId((cur) => (cur && r.data.some((i) => i.id === cur) ? cur : r.data.length === 1 ? r.data[0].id : ""));
        })
        .catch(() => setInscriptions([]));
    }, 400);
    return () => clearTimeout(t);
  }, [recipientEmail, recipientPhone, recipientName]);

  const choisirInscription = (id) => {
    setInscriptionId(id);
    const i = inscriptions.find((x) => x.id === id);
    if (!i) return;
    if (i.formation_id && formations.some((f) => f.id === i.formation_id)) { setTitleMode("formation"); setFormationId(i.formation_id); }
    if (!price && i.price) setPrice(String(i.price));
  };

  const pickPerson = (p) => {
    setRecipientName(p.name || "");
    setRecipientEmail(p.email || "");
    setRecipientPhone(p.phone || "");
    setPersonQuery("");
    setPersonResults([]);
  };

  // Sessions disponibles pour la formation choisie — facultatif (beaucoup de
  // paiements personnalisés ne concernent aucune session précise, ex: solde
  // CMA), mais précise au destinataire par email de quelle date il s'agit
  // quand c'en est une (voir GET /stages/public/available).
  useEffect(() => {
    setSessionId("");
    if (titleMode !== "formation" || !formationId) { setSessions([]); return; }
    api.get("/stages/public/available", { params: { formation_id: formationId } })
      .then((r) => setSessions(r.data))
      .catch(() => setSessions([]));
  }, [titleMode, formationId]);

  // Relit sur Stripe les liens en attente (2026-11-27) : à l'ouverture de la
  // page et sur le bouton, au cas où le webhook n'est pas arrivé.
  const [verifying, setVerifying] = useState(false);
  const verifierStripe = async (manuel = true) => {
    setVerifying(true);
    try {
      const { data } = await api.post("/custom-payments/sync");
      if (data.updated) toast.success(`${data.updated} paiement(s) confirmé(s) par Stripe`);
      else if (manuel) toast.info("Aucun nouveau paiement sur Stripe");
      if (data.updated || manuel) loadHistory();
    } catch (e) {
      if (manuel) toast.error(e.response?.data?.detail || "Vérification Stripe impossible");
    } finally { setVerifying(false); }
  };

  const loadHistory = () => {
    setLoadingHistory(true);
    api.get("/custom-payments").then((r) => setHistory(r.data)).catch(() => {}).finally(() => setLoadingHistory(false));
  };

  const title = titleMode === "formation"
    ? formations.find((f) => f.id === formationId)?.title || ""
    : customTitle.trim();

  const send = async () => {
    if (!title) return toast.error("Choisissez ou saisissez un intitulé");
    if (!price || Number(price) <= 0) return toast.error("Le prix doit être supérieur à 0");
    if (envoi === "plateforme" && !recipientEmail.trim()) return toast.error("Email du destinataire requis (ou choisissez « Je l'envoie moi-même »)");
    if (recipientPhone.trim() && !isValidPhone(recipientPhone)) {
      return toast.error("Numéro de téléphone invalide (ex : 06 12 34 56 78)");
    }
    setSending(true);
    try {
      const session = sessions.find((s) => s.id === sessionId);
      const { data } = await api.post("/custom-payments", {
        title, price: Number(price), recipient_name: recipientName.trim() || null, recipient_email: recipientEmail.trim() || null,
        recipient_phone: recipientPhone.trim() || null,
        session_label: session ? fmtSessionLabel(session) : null,
        envoyer: envoi === "plateforme", inscription_id: inscriptionId || null,
        // Sans inscription reliée, le paiement crée l'inscription (2026-12-29).
        formation_id: titleMode === "formation" ? formationId || null : null,
        stage_id: titleMode === "formation" && session ? session.id : null,
        hors_inscription: inscriptions.length > 0 && !inscriptionId,
      });
      setLienCree(data);
      if (envoi === "manuel") {
        await copierTexte(data.stripe_url);
      } else {
        toast.success(recipientPhone.trim() ? "Lien de paiement envoyé par email et WhatsApp" : "Lien de paiement envoyé par email");
      }
      setPrice(""); setRecipientName(""); setRecipientEmail(""); setRecipientPhone(""); setCustomTitle(""); setFormationId(""); setSessionId("");
      setInscriptionId(""); setInscriptions([]);
      loadHistory();
    } catch (e) {
      toast.error(e.response?.data?.detail || "Erreur lors de l'envoi");
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="space-y-6" data-testid="custom-payment-page">
      <div>
        <p className="overline flex items-center gap-2"><CreditCard size={12} /> Paiement par lien Stripe</p>
        <h1 className="font-display text-3xl sm:text-5xl font-bold tracking-tight mt-1">Paiement personnalisé</h1>
        <p className="text-gray-500 mt-2">Envoyez un lien de paiement Stripe à prix libre — solde, frais additionnels, ou tout autre paiement hors tunnel d'inscription standard.</p>
      </div>

      <Card className="p-6 border border-gray-200 rounded-md shadow-none max-w-xl space-y-4">
        <div>
          <label className="text-sm font-medium block mb-1">Intitulé</label>
          <div className="flex border border-gray-200 rounded-md overflow-hidden mb-2 w-fit">
            <button
              className={`px-3 py-1.5 text-xs ${titleMode === "formation" ? "bg-[#0a0a0a] text-white" : "bg-white text-gray-600"}`}
              onClick={() => setTitleMode("formation")}
            >Formation existante</button>
            <button
              className={`px-3 py-1.5 text-xs ${titleMode === "libre" ? "bg-[#0a0a0a] text-white" : "bg-white text-gray-600"}`}
              onClick={() => setTitleMode("libre")}
            >Texte libre</button>
          </div>
          {titleMode === "formation" ? (
            <Select value={formationId} onValueChange={setFormationId}>
              <SelectTrigger data-testid="custom-payment-formation"><SelectValue placeholder="Choisir une formation" /></SelectTrigger>
              <SelectContent>
                {formations.map((f) => <SelectItem key={f.id} value={f.id}>{f.title}</SelectItem>)}
              </SelectContent>
            </Select>
          ) : (
            <Input value={customTitle} onChange={(e) => setCustomTitle(e.target.value)} placeholder="Ex: Solde CMA, Frais additionnels..." data-testid="custom-payment-title" />
          )}
        </div>

        {titleMode === "formation" && formationId && sessions.length > 0 && (
          <div>
            <label className="text-sm font-medium block mb-1">Session concernée (facultatif)</label>
            <Select value={sessionId || "aucune"} onValueChange={(v) => setSessionId(v === "aucune" ? "" : v)}>
              <SelectTrigger data-testid="custom-payment-session"><SelectValue placeholder="Aucune session précise" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="aucune">Aucune session précise</SelectItem>
                {sessions.map((s) => <SelectItem key={s.id} value={s.id}>{fmtSessionLabel(s)}</SelectItem>)}
              </SelectContent>
            </Select>
            <p className="text-xs text-gray-400 mt-1">Précisée dans l'email envoyé au destinataire.</p>
          </div>
        )}

        <div>
          <label className="text-sm font-medium block mb-1">Prix (€)</label>
          <Input type="number" min="0" step="0.01" value={price} onChange={(e) => setPrice(e.target.value)} placeholder="Ex: 150" data-testid="custom-payment-price" />
        </div>

        <div className="relative">
          <label className="text-sm font-medium block mb-1">Rechercher une personne déjà en base</label>
          <div className="relative">
            <MagnifyingGlass size={14} className="absolute left-3 top-2.5 text-gray-400" />
            <Input
              value={personQuery}
              onChange={(e) => setPersonQuery(e.target.value)}
              placeholder="Nom, email ou téléphone..."
              className="pl-8"
              data-testid="custom-payment-person-search"
            />
          </div>
          {(searchingPerson || personResults.length > 0) && personQuery.trim().length >= 2 && (
            <div className="absolute z-10 mt-1 w-full bg-white border border-gray-200 rounded-md shadow-md max-h-48 overflow-y-auto">
              {searchingPerson && <p className="px-3 py-2 text-xs text-gray-400">Recherche...</p>}
              {!searchingPerson && !personResults.length && (
                <p className="px-3 py-2 text-xs text-gray-400">Aucun résultat.</p>
              )}
              {personResults.map((p, idx) => (
                <button
                  key={idx}
                  type="button"
                  onClick={() => pickPerson(p)}
                  className="w-full text-left px-3 py-2 text-sm hover:bg-gray-50 border-b border-gray-50 last:border-0"
                >
                  <p className="font-medium">{p.name || "—"}</p>
                  <p className="text-xs text-gray-400">{p.email}{p.phone ? ` · ${p.phone}` : ""}</p>
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="text-sm font-medium block mb-1">Nom du destinataire</label>
            <Input value={recipientName} onChange={(e) => setRecipientName(e.target.value)} data-testid="custom-payment-name" />
          </div>
          <div>
            <label className="text-sm font-medium block mb-1">Email du destinataire{envoi === "manuel" ? " (facultatif)" : ""}</label>
            <Input type="email" value={recipientEmail} onChange={(e) => setRecipientEmail(e.target.value)} data-testid="custom-payment-email" />
          </div>
          <div>
            <label className="text-sm font-medium block mb-1">Téléphone (facultatif)</label>
            <Input
              type="tel"
              value={recipientPhone}
              onChange={(e) => setRecipientPhone(e.target.value)}
              placeholder="06 12 34 56 78"
              data-testid="custom-payment-phone"
            />
            {recipientPhone.trim() && !isValidPhone(recipientPhone) && (
              <p className="text-xs text-red-500 mt-1">Format invalide (ex : 06 12 34 56 78 ou +33612345678)</p>
            )}
            {envoi === "plateforme" && recipientPhone.trim() && isValidPhone(recipientPhone) && (
              <p className="text-xs text-gray-400 mt-1">Le lien sera aussi envoyé par WhatsApp (par SMS si WhatsApp échoue).</p>
            )}
          </div>
        </div>

        {inscriptions.length > 0 && (
          <div>
            <label className="text-sm font-medium block mb-1">Inscription réglée par ce lien</label>
            <Select value={inscriptionId || "aucune"} onValueChange={(v) => choisirInscription(v === "aucune" ? "" : v)}>
              <SelectTrigger data-testid="custom-payment-inscription"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="aucune">Aucune (paiement hors inscription)</SelectItem>
                {inscriptions.map((i) => (
                  <SelectItem key={i.id} value={i.id}>
                    {i.student_name} — {i.formation_title}{i.session ? ` (${i.session})` : ""}{i.price ? ` · ${i.price} €` : ""}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-xs text-gray-400 mt-1">Dès que Stripe confirme le paiement, l'inscription passe en « Payé » (reçu, convocation, prospect « Inscrit »).</p>
          </div>
        )}
        {!inscriptions.length && titleMode === "formation" && formationId && (
          <p className="text-xs text-gray-500" data-testid="custom-payment-inscription-auto">
            Aucune inscription trouvée pour cette personne : dès le paiement, elle est inscrite à cette formation
            {sessionId ? " et à la session choisie" : ""} (confirmation, reçu, convocation). Il faut son email.
          </p>
        )}

        <div>
          <label className="text-sm font-medium block mb-1">Envoi du lien</label>
          <div className="flex border border-gray-200 rounded-md overflow-hidden w-fit">
            <button type="button" className={`px-3 py-1.5 text-xs ${envoi === "plateforme" ? "bg-[#0a0a0a] text-white" : "bg-white text-gray-600"}`}
              onClick={() => setEnvoi("plateforme")} data-testid="custom-payment-envoi-plateforme">Envoyé par la plateforme (email, WhatsApp)</button>
            <button type="button" className={`px-3 py-1.5 text-xs ${envoi === "manuel" ? "bg-[#0a0a0a] text-white" : "bg-white text-gray-600"}`}
              onClick={() => setEnvoi("manuel")} data-testid="custom-payment-envoi-manuel">Je l'envoie moi-même (copier le lien)</button>
          </div>
        </div>

        <Button onClick={send} disabled={sending} className="bg-[#0a0a0a] hover:bg-[#1a1a1a] text-white w-full" data-testid="custom-payment-send">
          {envoi === "manuel"
            ? <><LinkSimple size={14} className="mr-1.5" /> {sending ? "Création..." : "Créer et copier le lien"}</>
            : <><PaperPlaneTilt size={14} className="mr-1.5" /> {sending ? "Envoi..." : "Envoyer le lien de paiement"}</>}
        </Button>
      </Card>

      {lienCree && <LienCree lien={lienCree} onClose={() => setLienCree(null)} />}

      <Card className="border border-gray-200 rounded-md shadow-none overflow-hidden">
        <div className="px-5 pt-5 pb-3 flex items-center justify-between gap-3">
          <p className="font-display text-lg font-bold">Historique</p>
          <Button size="sm" variant="outline" onClick={() => verifierStripe(true)} disabled={verifying} data-testid="custom-payments-sync">
            <ArrowsClockwise size={14} className={`mr-1 ${verifying ? "animate-spin" : ""}`} /> Vérifier sur Stripe
          </Button>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 text-left border-y border-gray-200">
              <tr>
                <th className="py-2.5 px-4 overline">Intitulé</th>
                <th className="py-2.5 px-4 overline">Destinataire</th>
                <th className="py-2.5 px-4 overline text-right">Prix</th>
                <th className="py-2.5 px-4 overline">Statut</th>
                <th className="py-2.5 px-4 overline">Email</th>
                <th className="py-2.5 px-4 overline">WhatsApp</th>
                <th className="py-2.5 px-4 overline">SMS</th>
                <th className="py-2.5 px-4 overline">Envoyé le</th>
                <th className="py-2.5 px-4 overline">Envoyé par</th>
                <th className="py-2.5 px-4 overline text-right">Lien</th>
              </tr>
            </thead>
            <tbody>
              {!loadingHistory && !history.length && (
                <tr><td colSpan="10" className="py-10 text-center text-gray-400">Aucun paiement personnalisé envoyé.</td></tr>
              )}
              {history.map((h) => (
                <tr key={h.id} className="border-b border-gray-100">
                  <td className="py-2.5 px-4">
                    <p>{h.title}</p>
                    {h.session_label && <p className="text-xs text-gray-400">{h.session_label}</p>}
                    {h.inscription_label && (
                      <p className={`text-xs ${h.inscription_payee_at ? "text-[#0B7238]" : "text-gray-500"}`}>
                        Inscription : {h.inscription_label}{h.inscription_payee_at ? " — passée en payé" : ""}
                      </p>
                    )}
                  </td>
                  <td className="py-2.5 px-4">
                    <p>{h.recipient_name || "—"}</p>
                    <p className="text-xs text-gray-400">{h.recipient_email}</p>
                  </td>
                  <td className="py-2.5 px-4 text-right font-mono">{Number(h.price).toFixed(2)} €</td>
                  <td className="py-2.5 px-4">
                    {h.status === "paid" ? (
                      <Badge className="bg-[#0B7238]/10 text-[#0B7238] hover:bg-[#0B7238]/10">Payé</Badge>
                    ) : h.stripe_status === "expired" ? (
                      <Badge className="bg-gray-100 text-gray-500 hover:bg-gray-100" title="Le lien Stripe a expiré sans paiement : renvoyez un nouveau lien si besoin">Expiré</Badge>
                    ) : (
                      <Badge className="bg-[#F5A623]/10 text-[#F5A623] hover:bg-[#F5A623]/10">En attente</Badge>
                    )}
                    {h.paid_at && h.status === "paid" && <p className="text-[10px] text-gray-400 mt-0.5">le {formatDateFR(h.paid_at)}</p>}
                  </td>
                  <td className="py-2.5 px-4">
                    {h.envoi === "manuel" ? <span className="text-xs text-gray-500">Envoyé par l'agent</span> : <StatutEnvoi status={h.email_status} opened={h.email_opened} />}
                  </td>
                  <td className="py-2.5 px-4"><StatutEnvoi status={h.whatsapp_status} /></td>
                  <td className="py-2.5 px-4"><StatutEnvoi status={h.sms_status} /></td>
                  <td className="py-2.5 px-4 text-xs text-gray-500 font-mono whitespace-nowrap">
                    {h.created_at ? formatDateFR(h.created_at) : "—"}
                  </td>
                  <td className="py-2.5 px-4 text-xs text-gray-600">{h.created_by_name || <span className="text-gray-300">—</span>}</td>
                  <td className="py-2.5 px-4 text-right whitespace-nowrap">
                    {/* Sur toutes les lignes (2026-12-22) : même envoyé par la plateforme,
                        l'agent peut recopier le lien et l'envoyer lui-même. */}
                    <button type="button" data-testid={`custom-payment-copier-${h.id}`}
                      onClick={() => {
                        copierTexte(h.stripe_url);
                        if (h.status === "paid") toast.info("Ce lien est déjà payé");
                        else if (h.stripe_status === "expired") toast.warning("Ce lien Stripe a expiré : créez-en un nouveau pour un paiement");
                      }}
                      className={`inline-flex items-center gap-1 text-xs hover:underline mr-3 ${h.status !== "paid" && h.stripe_status !== "expired" ? "text-[#0a0a0a]" : "text-gray-400"}`}>
                      <Copy size={12} /> Copier
                    </button>
                    {h.status !== "paid" && h.stripe_status !== "expired" && (
                      <a href={`https://wa.me/${h.recipient_phone ? telInternational(h.recipient_phone) : ""}?text=${encodeURIComponent(messageLien(h))}`}
                        target="_blank" rel="noreferrer" title="Envoyer depuis votre WhatsApp"
                        className="inline-flex items-center gap-1 text-xs text-[#0a0a0a] hover:underline mr-3">
                        <WhatsappLogo size={12} /> WhatsApp
                      </a>
                    )}
                    {h.status !== "paid" && h.stripe_status !== "expired" && (
                      <a href={`sms:${(h.recipient_phone || "").replace(/\s/g, "")}?&body=${encodeURIComponent(messageLien(h))}`}
                        title="Envoyer par SMS depuis votre téléphone"
                        className="inline-flex items-center gap-1 text-xs text-[#0a0a0a] hover:underline mr-3">
                        <ChatCircleText size={12} /> SMS
                      </a>
                    )}
                    <a href={h.stripe_url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs text-[#0a0a0a] hover:underline">
                      <LinkSimple size={12} /> Ouvrir
                    </a>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
