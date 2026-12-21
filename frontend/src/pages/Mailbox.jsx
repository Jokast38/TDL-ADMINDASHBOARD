import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { api } from "@/lib/api";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { formatDateTimeFR } from "@/lib/dateFormat";
import {
  EnvelopeSimple, EnvelopeOpen, PaperPlaneTilt, Paperclip, DownloadSimple,
  Plus, ArrowClockwise, ArrowLeft, ArrowRight, X, PencilSimple, MagnifyingGlass, Trash, FloppyDisk,
} from "@phosphor-icons/react";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select";
import { toast } from "sonner";

const PAGE_SIZE = 25;

// Modèles de mail du compositeur (2026-12-21). Ceux-ci sont fournis d'office ;
// l'équipe enregistre les siens (« Enregistrer comme modèle »), partagés entre
// tous via /mailbox/templates. {{nom}} est remplacé par le nom du destinataire
// quand la messagerie est ouverte depuis une fiche, sinon retiré.
const MODELES_INTEGRES = [
  {
    id: "integre:documents",
    name: "Demande de documents manquants",
    subject: "Documents manquants pour votre dossier — TDL Formation",
    body: "Bonjour {{nom}},\n\nPour finaliser votre dossier d'inscription, il nous manque encore les documents suivants :\n\n- \n- \n\nVous pouvez nous les envoyer en réponse à ce mail ou les déposer depuis votre espace stagiaire.\n\nMerci d'avance,",
  },
  {
    id: "integre:paiement",
    name: "Relance de paiement",
    subject: "Votre inscription est en attente de paiement — TDL Formation",
    body: "Bonjour {{nom}},\n\nVotre place est réservée, mais nous n'avons pas encore reçu votre paiement. Votre convocation vous sera envoyée dès sa réception.\n\nN'hésitez pas à nous appeler au 01 80 90 72 49 si vous avez une question.\n\nCordialement,",
  },
  {
    id: "integre:caces",
    name: "Convocation CACES",
    subject: "Convocation — formation CACES",
    body: "Bonjour {{nom}},\n\nNous vous confirmons votre convocation à la formation CACES.\n\nDate : \nHoraires : de 8h à 16h\nLieu : 59 Avenue Joffre, 93800 Épinay-sur-Seine\n\nÉQUIPEMENTS OBLIGATOIRES : vous devez impérativement venir avec vos CHAUSSURES DE SÉCURITÉ et votre GILET de sécurité (haute visibilité). Sans ces équipements, vous ne pourrez pas participer aux épreuves pratiques.\n\nMerci de vous présenter avec une pièce d'identité valide.\n\nCordialement,",
  },
];

function remplirModele(texte, nom) {
  const t = texte || "";
  return nom ? t.split("{{nom}}").join(nom) : t.split(" {{nom}}").join("").split("{{nom}}").join("");
}

// Filtres rapides par objet — simples raccourcis qui préremplissent la
// recherche libre (même mécanisme côté serveur : SUBJECT contains, voir
// services/mailbox.py), pas une taxonomie distincte à maintenir.
const SUBJECT_QUICK_FILTERS = [
  { label: "Paiement", keyword: "paiement" },
  { label: "Inscription", keyword: "inscription" },
  { label: "Facture", keyword: "facture" },
  { label: "Convocation", keyword: "convocation" },
];

// Boîte de messagerie interne (contact@tdl-formation.fr) — réception et
// envoi via services/mailbox.py (IMAP + SMTP o2switch), distincte des
// envois automatiques transactionnels (Brevo, voir services/email.py).
export default function Mailbox() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [folder, setFolder] = useState("inbox");
  const [messages, setMessages] = useState([]);
  const [total, setTotal] = useState(0);
  const [offset, setOffset] = useState(0);
  const [loading, setLoading] = useState(false);
  const [configured, setConfigured] = useState(true);
  const [selected, setSelected] = useState(null); // { uid } résumé cliqué
  const [detail, setDetail] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [composeOpen, setComposeOpen] = useState(false);
  const [signatureOpen, setSignatureOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [deletingUid, setDeletingUid] = useState(null);

  useEffect(() => {
    api.get("/mailbox/status").then((r) => setConfigured(r.data.configured)).catch(() => setConfigured(false));
  }, []);

  const load = useCallback(() => {
    setLoading(true);
    api.get(`/mailbox/${folder}`, { params: { limit: PAGE_SIZE, offset, subject: search.trim() || undefined } })
      .then((r) => { setMessages(r.data.messages); setTotal(r.data.total); })
      .catch((e) => toast.error(e.response?.data?.detail || "Erreur de chargement de la messagerie"))
      .finally(() => setLoading(false));
  }, [folder, offset, search]);

  useEffect(() => { if (configured) load(); }, [configured, load]);

  // Repart en page 1 à chaque changement de recherche (sinon l'offset courant
  // peut dépasser le total filtré et renvoyer une page vide).
  useEffect(() => { setOffset(0); }, [search]);

  const deleteMessage = async (uid) => {
    if (!window.confirm("Supprimer définitivement ce message ?")) return;
    setDeletingUid(uid);
    try {
      await api.delete(`/mailbox/${folder}/${uid}`);
      toast.success("Message supprimé");
      if (selected?.uid === uid) { setSelected(null); setDetail(null); }
      load();
    } catch (e) {
      toast.error(e.response?.data?.detail || "Erreur lors de la suppression");
    } finally {
      setDeletingUid(null);
    }
  };

  useEffect(() => {
    // Ouvre directement le compositeur pré-rempli si on arrive depuis une
    // fiche apprenant/lead (ex: lien "Envoyer un email" -> /admin/messagerie?to=...&nom=...).
    if (searchParams.get("to")) setComposeOpen(true);
  }, [searchParams]);

  const openMessage = async (m) => {
    setSelected(m);
    setDetailLoading(true);
    setDetail(null);
    try {
      const r = await api.get(`/mailbox/${folder}/${m.uid}`);
      setDetail(r.data);
      if (folder === "inbox" && !m.seen) {
        setMessages((prev) => prev.map((x) => (x.uid === m.uid ? { ...x, seen: true } : x)));
      }
    } catch (e) {
      toast.error(e.response?.data?.detail || "Erreur lors de l'ouverture du message");
    } finally {
      setDetailLoading(false);
    }
  };

  const downloadAttachment = async (uid, part) => {
    try {
      const res = await api.get(`/mailbox/${folder}/${uid}/attachment/${part.part_index}`, { responseType: "blob" });
      const url = URL.createObjectURL(res.data);
      const a = document.createElement("a");
      a.href = url; a.download = part.filename; a.click();
      URL.revokeObjectURL(url);
    } catch {
      toast.error("Erreur de téléchargement");
    }
  };

  const changeFolder = (f) => { setFolder(f); setOffset(0); setSelected(null); setDetail(null); };

  if (!configured) {
    return (
      <Card className="p-12 text-center border-dashed">
        <EnvelopeSimple size={32} className="mx-auto mb-3 text-gray-300" />
        <h2 className="font-display text-xl font-bold mb-1">Messagerie non configurée</h2>
        <p className="text-gray-500 text-sm">
          Variables manquantes côté serveur : IMAP_HOST, SMTP2_HOST, MAILBOX_USER, MAILBOX_PASSWORD.
        </p>
      </Card>
    );
  }

  return (
    <div className="space-y-6" data-testid="mailbox-page">
      <div className="flex items-end justify-between flex-wrap gap-4">
        <div>
          <p className="overline">Messagerie</p>
          <h1 className="font-display text-3xl sm:text-5xl font-bold tracking-tight mt-1">contact@tdl-formation.fr</h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => setSignatureOpen(true)} data-testid="mailbox-signature-btn">
            <PencilSimple size={16} className="mr-1" /> Ma signature
          </Button>
          <Button variant="outline" size="sm" onClick={load} disabled={loading} data-testid="mailbox-refresh">
            <ArrowClockwise size={16} className={loading ? "animate-spin" : ""} />
          </Button>
          <Button className="bg-[#0a0a0a] hover:bg-[#1a1a1a] text-white" onClick={() => setComposeOpen(true)} data-testid="mailbox-compose-btn">
            <Plus size={16} className="mr-1" /> Nouveau message
          </Button>
        </div>
      </div>

      <Tabs value={folder} onValueChange={changeFolder}>
        <TabsList>
          <TabsTrigger value="inbox" data-testid="mailbox-tab-inbox">Réception</TabsTrigger>
          <TabsTrigger value="sent" data-testid="mailbox-tab-sent">Envoyés</TabsTrigger>
        </TabsList>
      </Tabs>

      <div className="flex items-center gap-2 flex-wrap">
        <div className="relative w-full max-w-xs">
          <MagnifyingGlass size={14} className="absolute left-3 top-2.5 text-gray-400" />
          <Input
            placeholder="Rechercher dans l'objet..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="pl-8 h-9 text-sm"
            data-testid="mailbox-search"
          />
        </div>
        {SUBJECT_QUICK_FILTERS.map((f) => (
          <button
            key={f.keyword}
            onClick={() => setSearch((s) => (s === f.keyword ? "" : f.keyword))}
            className={`text-xs px-3 py-1.5 rounded-md border transition-colors ${search === f.keyword ? "bg-[#0a0a0a] text-white border-[#0a0a0a]" : "border-gray-200 text-gray-600 hover:border-[#d4af37] hover:text-[#d4af37]"}`}
            data-testid={`mailbox-filter-${f.keyword}`}
          >
            {f.label}
          </button>
        ))}
        {search && (
          <button className="text-xs text-gray-400 hover:text-red-600 underline" onClick={() => setSearch("")}>
            Réinitialiser
          </button>
        )}
      </div>

      <div className="grid lg:grid-cols-[380px_1fr] gap-4 items-start">
        <Card className="border border-gray-200 rounded-md shadow-none overflow-hidden">
          <div className="divide-y divide-gray-100 max-h-[70vh] overflow-y-auto">
            {loading && !messages.length && <div className="p-6 text-center text-gray-400 text-sm">Chargement...</div>}
            {!loading && !messages.length && <div className="p-6 text-center text-gray-400 text-sm">Aucun message.</div>}
            {messages.map((m) => (
              <div
                key={m.uid}
                className={`group relative w-full text-left px-4 py-3 hover:bg-gray-50 transition-colors ${selected?.uid === m.uid ? "bg-gray-50" : ""}`}
              >
                <button onClick={() => openMessage(m)} className="w-full text-left pr-6" data-testid={`mailbox-msg-${m.uid}`}>
                  <div className="flex items-center gap-2">
                    {m.seen ? <EnvelopeOpen size={14} className="text-gray-300 shrink-0" /> : <EnvelopeSimple size={14} className="text-[#d4af37] shrink-0" />}
                    <span className={`text-sm truncate ${!m.seen ? "font-bold" : "font-medium"}`}>
                      {folder === "inbox" ? m.from : m.to}
                    </span>
                  </div>
                  <p className={`text-sm mt-0.5 truncate ${!m.seen ? "font-semibold text-gray-900" : "text-gray-600"}`}>{m.subject}</p>
                  <p className="text-[11px] text-gray-400 mt-0.5">{m.date ? formatDateTimeFR(m.date) : ""}</p>
                </button>
                <button
                  onClick={(e) => { e.stopPropagation(); deleteMessage(m.uid); }}
                  disabled={deletingUid === m.uid}
                  className="absolute top-3 right-3 p-1 text-gray-300 hover:text-red-600 hover:bg-red-50 rounded opacity-0 group-hover:opacity-100 transition-opacity"
                  title="Supprimer"
                  data-testid={`mailbox-delete-${m.uid}`}
                >
                  <Trash size={14} />
                </button>
              </div>
            ))}
          </div>
          {total > PAGE_SIZE && (
            <div className="flex items-center justify-between px-4 py-2 border-t border-gray-100 text-xs text-gray-500">
              <span>{offset + 1}–{Math.min(offset + PAGE_SIZE, total)} sur {total}</span>
              <div className="flex gap-1">
                <Button size="icon" variant="outline" className="h-7 w-7" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))}>
                  <ArrowLeft size={12} />
                </Button>
                <Button size="icon" variant="outline" className="h-7 w-7" disabled={offset + PAGE_SIZE >= total} onClick={() => setOffset(offset + PAGE_SIZE)}>
                  <ArrowRight size={12} />
                </Button>
              </div>
            </div>
          )}
        </Card>

        <Card className="border border-gray-200 rounded-md shadow-none p-6 min-h-[300px]">
          {!selected && <div className="text-center text-gray-400 text-sm py-16">Sélectionnez un message pour l'afficher.</div>}
          {selected && detailLoading && <div className="text-center text-gray-400 text-sm py-16">Chargement...</div>}
          {selected && !detailLoading && detail && (
            <div data-testid="mailbox-detail">
              <h2 className="font-display text-xl font-bold mb-2">{detail.subject}</h2>
              <div className="text-xs text-gray-500 space-y-0.5 mb-4 pb-4 border-b border-gray-100">
                <p><strong>De :</strong> {detail.from}</p>
                <p><strong>À :</strong> {detail.to}</p>
                {detail.cc && <p><strong>Cc :</strong> {detail.cc}</p>}
                <p>{detail.date ? formatDateTimeFR(detail.date) : ""}</p>
              </div>
              {detail.body_html ? (
                <div className="prose prose-sm max-w-none" dangerouslySetInnerHTML={{ __html: detail.body_html }} />
              ) : (
                <p className="whitespace-pre-wrap text-sm text-gray-700">{detail.body_text || "(message vide)"}</p>
              )}
              {!!detail.attachments?.length && (
                <div className="mt-6 pt-4 border-t border-gray-100">
                  <p className="text-xs font-mono uppercase tracking-wider text-gray-500 mb-2">Pièces jointes ({detail.attachments.length})</p>
                  <div className="flex flex-wrap gap-2">
                    {detail.attachments.map((a) => (
                      <button
                        key={a.part_index}
                        onClick={() => downloadAttachment(detail.uid, a)}
                        className="flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs border border-gray-200 hover:border-[#d4af37] hover:text-[#d4af37] transition-colors"
                      >
                        <Paperclip size={12} /> {a.filename} <DownloadSimple size={12} />
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </Card>
      </div>

      <ComposeDialog
        open={composeOpen}
        onOpenChange={(v) => {
          setComposeOpen(v);
          if (!v && searchParams.get("to")) {
            const next = new URLSearchParams(searchParams);
            next.delete("to"); next.delete("nom"); next.delete("subject");
            setSearchParams(next, { replace: true });
          }
        }}
        onSent={() => { if (folder === "sent") load(); }}
        prefill={{
          to: searchParams.get("to") || "",
          subject: searchParams.get("subject") || "",
          // Texte simple (pas de balises) : le compositeur envoie du texte
          // brut, mis en forme et habillé du gabarit TDL côté serveur
          // (render_branded_email) au moment de l'envoi.
          body: searchParams.get("nom") ? `Bonjour ${searchParams.get("nom")},\n\n` : "",
          nom: searchParams.get("nom") || "",
        }}
      />
      <SignatureDialog open={signatureOpen} onOpenChange={setSignatureOpen} />
    </div>
  );
}

function SignatureDialog({ open, onOpenChange }) {
  const [signature, setSignature] = useState("");
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setLoading(true);
    api.get("/mailbox/me/signature")
      .then((r) => setSignature(r.data.signature))
      .catch(() => toast.error("Erreur de chargement de la signature"))
      .finally(() => setLoading(false));
  }, [open]);

  const save = async () => {
    setSaving(true);
    try {
      await api.put("/mailbox/me/signature", { signature });
      toast.success("Signature enregistrée");
      onOpenChange(false);
    } catch (e) {
      toast.error(e.response?.data?.detail || "Erreur lors de l'enregistrement");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader><DialogTitle>Ma signature</DialogTitle></DialogHeader>
        <p className="text-xs text-gray-500 -mt-2">
          Ajoutée automatiquement à la fin de chaque email que vous envoyez depuis la messagerie.
        </p>
        <Textarea
          rows={5}
          value={signature}
          onChange={(e) => setSignature(e.target.value)}
          disabled={loading}
          data-testid="signature-textarea"
        />
        <div className="flex justify-end gap-2 mt-2">
          <Button variant="outline" onClick={() => onOpenChange(false)}>Annuler</Button>
          <Button onClick={save} disabled={saving || loading} className="bg-[#0a0a0a] hover:bg-[#1a1a1a] text-white" data-testid="signature-save">
            {saving ? "Enregistrement..." : "Enregistrer"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function ComposeDialog({ open, onOpenChange, onSent, prefill }) {
  const [to, setTo] = useState("");
  const [cc, setCc] = useState("");
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [showButton, setShowButton] = useState(false);
  const [buttonLabel, setButtonLabel] = useState("");
  const [buttonUrl, setButtonUrl] = useState("");
  const [files, setFiles] = useState([]);
  const [libraryDocs, setLibraryDocs] = useState([]);
  const [selectedLibraryIds, setSelectedLibraryIds] = useState([]);
  const [showLibrary, setShowLibrary] = useState(false);
  const [sending, setSending] = useState(false);
  const [modeles, setModeles] = useState([]); // modèles enregistrés par l'équipe
  const [modeleId, setModeleId] = useState("libre");
  const [nomModele, setNomModele] = useState(null); // null = champ de nom fermé
  const [savingModele, setSavingModele] = useState(false);

  const chargerModeles = useCallback(() => {
    api.get("/mailbox/templates/list").then((r) => setModeles(r.data)).catch(() => setModeles([]));
  }, []);

  useEffect(() => {
    if (open) {
      setTo(prefill.to); setSubject(prefill.subject); setBody(prefill.body);
      setCc(""); setFiles([]); setSelectedLibraryIds([]); setShowLibrary(false);
      setShowButton(false); setButtonLabel(""); setButtonUrl("");
      setModeleId("libre"); setNomModele(null);
      chargerModeles();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const modeleEnregistre = modeles.find((m) => m.id === modeleId) || null;

  const appliquerModele = (id) => {
    if (id === "libre") {
      setModeleId(id);
      return;
    }
    const m = MODELES_INTEGRES.find((x) => x.id === id) || modeles.find((x) => x.id === id);
    if (!m) return;
    const dejaEcrit = body.trim() && body !== prefill.body;
    if (dejaEcrit && !window.confirm("Remplacer l'objet et le message déjà écrits par ce modèle ?")) return;
    setModeleId(id);
    setSubject(remplirModele(m.subject, prefill.nom));
    setBody(remplirModele(m.body, prefill.nom));
    const avecBouton = !!(m.button_label && m.button_url);
    setShowButton(avecBouton);
    setButtonLabel(avecBouton ? m.button_label : "");
    setButtonUrl(avecBouton ? m.button_url : "");
  };

  // Le nom du destinataire est remis en {{nom}} avant l'enregistrement, pour
  // que le modèle serve à tout le monde.
  const contenuModele = () => {
    const generique = (t) => (prefill.nom ? t.split(prefill.nom).join("{{nom}}") : t);
    return {
      subject: generique(subject), body: generique(body),
      button_label: showButton ? buttonLabel : "", button_url: showButton ? buttonUrl : "",
    };
  };

  const enregistrerModele = async () => {
    if (!nomModele?.trim()) return toast.error("Donnez un nom au modèle");
    if (!subject.trim() && !body.trim()) return toast.error("Écrivez d'abord l'objet ou le message");
    setSavingModele(true);
    try {
      const r = await api.post("/mailbox/templates/list", { name: nomModele.trim(), ...contenuModele() });
      toast.success("Modèle enregistré");
      setNomModele(null);
      setModeles((prev) => [...prev, r.data].sort((a, b) => a.name.localeCompare(b.name)));
      setModeleId(r.data.id);
    } catch (e) {
      toast.error(e.response?.data?.detail || "Erreur lors de l'enregistrement");
    } finally {
      setSavingModele(false);
    }
  };

  const mettreAJourModele = async () => {
    if (!modeleEnregistre) return;
    if (!window.confirm(`Remplacer le modèle « ${modeleEnregistre.name} » par l'objet et le message actuels ?`)) return;
    try {
      const r = await api.put(`/mailbox/templates/${modeleEnregistre.id}`, { name: modeleEnregistre.name, ...contenuModele() });
      setModeles((prev) => prev.map((m) => (m.id === r.data.id ? r.data : m)));
      toast.success("Modèle mis à jour");
    } catch (e) {
      toast.error(e.response?.data?.detail || "Erreur lors de la mise à jour");
    }
  };

  const supprimerModele = async () => {
    if (!modeleEnregistre) return;
    if (!window.confirm(`Supprimer le modèle « ${modeleEnregistre.name} » pour toute l'équipe ?`)) return;
    try {
      await api.delete(`/mailbox/templates/${modeleEnregistre.id}`);
      setModeles((prev) => prev.filter((m) => m.id !== modeleEnregistre.id));
      setModeleId("libre");
      toast.success("Modèle supprimé");
    } catch (e) {
      toast.error(e.response?.data?.detail || "Erreur lors de la suppression");
    }
  };

  const openLibrary = () => {
    setShowLibrary(true);
    if (!libraryDocs.length) {
      api.get("/mailbox/library/documents").then((r) => setLibraryDocs(r.data)).catch(() => toast.error("Erreur de chargement de la bibliothèque"));
    }
  };

  const toggleLibraryDoc = (id) => {
    setSelectedLibraryIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const send = async () => {
    if (!to.trim()) return toast.error("Destinataire requis");
    if (!subject.trim()) return toast.error("Objet requis");
    if (showButton && (!buttonLabel.trim() || !buttonUrl.trim())) {
      return toast.error("Renseignez le texte et le lien du bouton, ou décochez-le");
    }
    setSending(true);
    try {
      const fd = new FormData();
      fd.append("to", to.trim());
      fd.append("cc", cc.trim());
      fd.append("subject", subject.trim());
      fd.append("body", body);
      if (showButton) {
        fd.append("button_label", buttonLabel.trim());
        fd.append("button_url", buttonUrl.trim());
      }
      fd.append("library_document_ids", selectedLibraryIds.join(","));
      files.forEach((f) => fd.append("files", f));
      await api.post("/mailbox/send", fd, { headers: { "Content-Type": "multipart/form-data" } });
      toast.success("Message envoyé");
      onSent?.();
      onOpenChange(false);
    } catch (e) {
      toast.error(e.response?.data?.detail || "Échec de l'envoi");
    } finally {
      setSending(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl">
        <DialogHeader><DialogTitle>Nouveau message</DialogTitle></DialogHeader>
        <div className="space-y-3 mt-2">
          <div className="flex items-center gap-2 flex-wrap">
            <Select value={modeleId} onValueChange={appliquerModele}>
              <SelectTrigger className="w-full sm:w-80" data-testid="compose-modele"><SelectValue placeholder="Modèle" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="libre">Message libre (sans modèle)</SelectItem>
                <SelectGroup>
                  <SelectLabel>Modèles fournis</SelectLabel>
                  {MODELES_INTEGRES.map((m) => <SelectItem key={m.id} value={m.id}>{m.name}</SelectItem>)}
                </SelectGroup>
                {modeles.length > 0 && (
                  <SelectGroup>
                    <SelectLabel>Modèles de l'équipe</SelectLabel>
                    {modeles.map((m) => <SelectItem key={m.id} value={m.id}>{m.name}</SelectItem>)}
                  </SelectGroup>
                )}
              </SelectContent>
            </Select>
            {modeleEnregistre && (
              <>
                <Button type="button" variant="outline" size="sm" onClick={mettreAJourModele} data-testid="compose-modele-maj">
                  <FloppyDisk size={14} className="mr-1" /> Mettre à jour
                </Button>
                <Button type="button" variant="outline" size="sm" onClick={supprimerModele} className="text-red-600" data-testid="compose-modele-suppr">
                  <Trash size={14} />
                </Button>
              </>
            )}
          </div>
          <Input placeholder="À" value={to} onChange={(e) => setTo(e.target.value)} data-testid="compose-to" />
          <Input placeholder="Cc (facultatif, séparés par des virgules)" value={cc} onChange={(e) => setCc(e.target.value)} data-testid="compose-cc" />
          <Input placeholder="Objet" value={subject} onChange={(e) => setSubject(e.target.value)} data-testid="compose-subject" />
          <Textarea rows={8} placeholder="Votre message..." value={body} onChange={(e) => setBody(e.target.value)} data-testid="compose-body" />
          <p className="text-[11px] text-gray-400 -mt-2">
            Texte simple — l'email envoyé reprend automatiquement l'habillage TDL Formation, votre signature (réglable via "Ma signature") et vous met en copie.
          </p>

          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <label className="inline-block">
                <input type="file" multiple className="hidden" onChange={(e) => setFiles([...files, ...Array.from(e.target.files || [])])} />
                <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs border border-gray-200 hover:border-[#d4af37] hover:text-[#d4af37] transition-colors cursor-pointer">
                  <Paperclip size={12} /> Joindre un fichier
                </span>
              </label>
              <button
                type="button"
                onClick={openLibrary}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs border border-gray-200 hover:border-[#d4af37] hover:text-[#d4af37] transition-colors"
              >
                <Paperclip size={12} /> Depuis la bibliothèque {selectedLibraryIds.length > 0 && `(${selectedLibraryIds.length})`}
              </button>
              <button
                type="button"
                onClick={() => setShowButton((v) => !v)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs border transition-colors ${showButton ? "border-[#d4af37] text-[#d4af37]" : "border-gray-200 hover:border-[#d4af37] hover:text-[#d4af37]"}`}
                data-testid="compose-toggle-button"
              >
                <Plus size={12} /> Bouton d'action
              </button>
              <button
                type="button"
                onClick={() => setNomModele((v) => (v === null ? "" : null))}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs border transition-colors ${nomModele !== null ? "border-[#d4af37] text-[#d4af37]" : "border-gray-200 hover:border-[#d4af37] hover:text-[#d4af37]"}`}
                data-testid="compose-modele-enregistrer"
              >
                <FloppyDisk size={12} /> Enregistrer comme modèle
              </button>
            </div>

            {nomModele !== null && (
              <div className="flex gap-2 mt-2">
                <Input
                  placeholder="Nom du modèle (ex : Rectification horaires CACES)"
                  value={nomModele}
                  onChange={(e) => setNomModele(e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Enter") enregistrerModele(); }}
                  data-testid="compose-modele-nom"
                />
                <Button type="button" onClick={enregistrerModele} disabled={savingModele} className="bg-[#0a0a0a] hover:bg-[#1a1a1a] text-white" data-testid="compose-modele-valider">
                  {savingModele ? "..." : "Enregistrer"}
                </Button>
              </div>
            )}

            {showButton && (
              <div className="grid grid-cols-2 gap-2 mt-2">
                <Input placeholder="Texte du bouton (ex: Voir ma formation)" value={buttonLabel} onChange={(e) => setButtonLabel(e.target.value)} data-testid="compose-button-label" />
                <Input placeholder="Lien du bouton (https://...)" value={buttonUrl} onChange={(e) => setButtonUrl(e.target.value)} data-testid="compose-button-url" />
              </div>
            )}

            {files.length > 0 && (
              <div className="flex flex-wrap gap-2 mt-2">
                {files.map((f, i) => (
                  <span key={i} className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs bg-gray-100">
                    {f.name}
                    <button onClick={() => setFiles(files.filter((_, idx) => idx !== i))}><X size={10} /></button>
                  </span>
                ))}
              </div>
            )}

            {showLibrary && (
              <div className="mt-3 border border-gray-200 rounded-md max-h-48 overflow-y-auto">
                {!libraryDocs.length && <p className="p-3 text-xs text-gray-400">Aucun document dans la bibliothèque.</p>}
                {libraryDocs.map((d) => (
                  <label key={d.id} className="flex items-center gap-2 px-3 py-2 text-sm hover:bg-gray-50 cursor-pointer border-b border-gray-100 last:border-0">
                    <Checkbox checked={selectedLibraryIds.includes(d.id)} onCheckedChange={() => toggleLibraryDoc(d.id)} />
                    {d.nom}
                    <span className="text-gray-400 text-xs">({d.original_filename})</span>
                  </label>
                ))}
              </div>
            )}
          </div>
        </div>
        <div className="flex justify-end gap-2 mt-4">
          <Button variant="outline" onClick={() => onOpenChange(false)}>Annuler</Button>
          <Button onClick={send} disabled={sending} className="bg-[#0a0a0a] hover:bg-[#1a1a1a] text-white" data-testid="compose-send">
            <PaperPlaneTilt size={14} className="mr-1" /> {sending ? "Envoi..." : "Envoyer"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
