import { useEffect, useRef, useState } from "react";
import { api } from "@/lib/api";
import { formatDateFR, formatDateTimeFR } from "@/lib/dateFormat";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Checkbox } from "@/components/ui/checkbox";
import { Plus, PencilSimple, Trash, Sparkle, Eye, ArrowSquareOut, MagicWand, UploadSimple, Image as ImageIcon, CloudArrowDown, CheckCircle, CloudArrowUp, ArrowCounterClockwise, X, ArrowLineDown, ArrowsClockwise } from "@phosphor-icons/react";
import { toast } from "sonner";
import CoverImage from "@/components/CoverImage";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import rehypeRaw from "rehype-raw";
import rehypeSanitize from "rehype-sanitize";
import { blogSanitizeSchema } from "@/lib/blogMarkdown";
import { jsonLdArticle } from "@/lib/blogJsonLd";

// Même pipeline de rendu que la page publique (BlogPost.jsx) — l'aperçu
// doit montrer fidèlement ce que verra le lecteur, pas une approximation.
function BlogContentPreview({ content }) {
  if (!content?.trim()) {
    return <p className="text-sm text-gray-400 border border-dashed border-gray-200 rounded-md p-6 text-center">Rien à prévisualiser pour l'instant.</p>;
  }
  return (
    <div className="border border-gray-200 rounded-md p-5 max-h-[500px] overflow-y-auto">
      <div className="prose prose-sm max-w-none
        prose-headings:font-display prose-headings:font-bold prose-headings:tracking-tight
        prose-h2:text-2xl prose-h2:mt-8 prose-h2:mb-3
        prose-h3:text-lg prose-h3:mt-6 prose-h3:mb-2
        prose-p:text-gray-700 prose-p:leading-relaxed
        prose-a:text-[#d4af37] prose-a:font-medium prose-a:no-underline hover:prose-a:underline
        prose-strong:text-gray-900
        prose-ul:my-3 prose-li:my-0.5
        prose-blockquote:border-l-[#d4af37] prose-blockquote:bg-gray-50 prose-blockquote:py-2 prose-blockquote:px-4 prose-blockquote:not-italic
      ">
        <ReactMarkdown
          remarkPlugins={[remarkGfm]}
          rehypePlugins={[rehypeRaw, [rehypeSanitize, blogSanitizeSchema]]}
          components={{
            img: ({ node, ...props }) => <img {...props} loading="lazy" className="rounded-md" />,
          }}
        >
          {content}
        </ReactMarkdown>
      </div>
    </div>
  );
}

const CATEGORIES = ["actualites", "conseils", "formations", "kami", "seo"];
const CONTENT_IMAGE_RE = /!\[[^\]]*\]\((https?:\/\/[^\s)]+)\)/g;

function extractContentImages(markdown) {
  const urls = [];
  let match;
  while ((match = CONTENT_IMAGE_RE.exec(markdown)) !== null) {
    if (!urls.includes(match[1])) urls.push(match[1]);
  }
  return urls;
}

const empty = {
  title: "", slug: "", excerpt: "", content: "", category: "actualites",
  cover_image: "", images: [], tags: [], seo_title: "", seo_description: "", status: "draft",
  faq: [], json_ld: "", formation_id: null
};

// JSON-LD libre : null si vide, sinon le message d'erreur (ou "" si valide).
function erreurJsonLd(texte) {
  const brut = (texte || "").trim().replace(/^<script[^>]*>|<\/script>$/gi, "").trim();
  if (!brut) return null;
  try { JSON.parse(brut); return ""; } catch (e) { return e.message; }
}

export default function AdminBlog() {
  const [items, setItems] = useState([]);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState(empty);
  const [editId, setEditId] = useState(null);
  const [aiOpen, setAiOpen] = useState(false);
  const [aiTopic, setAiTopic] = useState("");
  const [aiCategory, setAiCategory] = useState("conseils");
  const [aiKeywords, setAiKeywords] = useState("");
  const [aiLoading, setAiLoading] = useState(false);
  const [tagsInput, setTagsInput] = useState("");
  const [coverUploading, setCoverUploading] = useState(false);
  const [galleryUploading, setGalleryUploading] = useState(false);
  // Le clic déclenchant l'input file passe par une ref plutôt que par le
  // pattern classique <label><input hidden/><Button/></label> : à
  // l'intérieur d'un Dialog Radix, la couche de gestion du focus intercepte
  // le clic avant qu'il n'atteigne le label, et le sélecteur de fichiers ne
  // s'ouvrait jamais (observé en prod — le bouton "Choisir" ne faisait rien).
  const coverInputRef = useRef(null);
  const galleryInputRef = useRef(null);
  const contentRef = useRef(null);
  const [showPreview, setShowPreview] = useState(false);
  const [seeding, setSeeding] = useState(false);
  const [fixingImages, setFixingImages] = useState(false);
  const [wpOpen, setWpOpen] = useState(false);
  const [wpLoading, setWpLoading] = useState(false);
  const [wpImporting, setWpImporting] = useState(false);
  const [wpPosts, setWpPosts] = useState([]);
  const [wpRankMathAvailable, setWpRankMathAvailable] = useState(false);
  const [wpSelected, setWpSelected] = useState([]);
  const [autoSync, setAutoSync] = useState(null);
  const [autoSyncToggling, setAutoSyncToggling] = useState(false);
  // Formations proposées dans « Formation liée » (bouton « S'inscrire » en
  // bas de l'article publié).
  const [formations, setFormations] = useState([]);

  const load = () => api.get("/blog/admin/posts").then((r) => setItems(r.data));
  const loadAutoSync = () => api.get("/wordpress/blog/auto-sync").then((r) => setAutoSync(r.data)).catch(() => {});
  useEffect(() => {
    load(); loadAutoSync();
    api.get("/formations", { params: { active_only: true } })
      .then((r) => setFormations([...r.data].sort((a, b) => (a.title || "").localeCompare(b.title || "", "fr"))))
      .catch(() => {});
  }, []);

  const toggleAutoSync = async () => {
    setAutoSyncToggling(true);
    try {
      const { data } = await api.put("/wordpress/blog/auto-sync", { enabled: !autoSync?.enabled });
      setAutoSync((a) => ({ ...a, enabled: data.enabled }));
      toast.success(data.enabled ? "Synchro automatique WordPress activée" : "Synchro automatique WordPress désactivée");
    } catch (e) {
      toast.error(e.response?.data?.detail || "Erreur");
    } finally {
      setAutoSyncToggling(false);
    }
  };

  const openEdit = async (id) => {
    const { data } = await api.get(`/blog/admin/posts/${id}`);
    const existingImages = data.images || [];
    const contentImages = extractContentImages(data.content || "");
    const mergedImages = [...existingImages, ...contentImages.filter((u) => !existingImages.includes(u))];
    setForm({ ...empty, ...data, faq: data.faq || [], json_ld: data.json_ld || "", images: mergedImages });
    setTagsInput((data.tags || []).join(", "));
    setEditId(id);
    setOpen(true);
  };

  const save = async () => {
    try {
      if (erreurJsonLd(form.json_ld)) {
        toast.error("Le JSON-LD n'est pas un JSON valide : corrigez-le ou videz le champ.");
        return;
      }
      const payload = {
        ...form,
        tags: tagsInput.split(",").map((t) => t.trim()).filter(Boolean),
        faq: (form.faq || []).filter((f) => f.question?.trim() && f.reponse?.trim()),
        formation_id: form.formation_id || null,
      };
      if (editId) {
        await api.put(`/blog/posts/${editId}`, payload);
        toast.success("Article enregistré");
      } else {
        await api.post("/blog/posts", payload);
        toast.success("Article créé");
      }
      setOpen(false); setForm(empty); setEditId(null); setTagsInput("");
      load();
    } catch (e) {
      toast.error(e.response?.data?.detail || "Erreur");
    }
  };

  const uploadCover = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const fd = new FormData();
    fd.append("file", file);
    setCoverUploading(true);
    try {
      const { data } = await api.post("/blog/upload-image", fd, {
        headers: { "Content-Type": "multipart/form-data" },
      });
      setForm((f) => ({ ...f, cover_image: data.url }));
      toast.success("Image téléversée");
    } catch (err) {
      toast.error(err.response?.data?.detail || "Erreur upload image");
    } finally {
      setCoverUploading(false);
      e.target.value = "";
    }
  };

  const uploadGalleryImages = async (e) => {
    const files = Array.from(e.target.files || []);
    if (!files.length) return;
    setGalleryUploading(true);
    try {
      const urls = [];
      for (const file of files) {
        const fd = new FormData();
        fd.append("file", file);
        const { data } = await api.post("/blog/upload-image", fd, {
          headers: { "Content-Type": "multipart/form-data" },
        });
        urls.push(data.url);
      }
      setForm((f) => ({ ...f, images: [...(f.images || []), ...urls] }));
      toast.success(`${urls.length} image(s) téléversée(s)`);
    } catch (err) {
      toast.error(err.response?.data?.detail || "Erreur upload image");
    } finally {
      setGalleryUploading(false);
      e.target.value = "";
    }
  };

  const removeGalleryImage = (url) => {
    setForm((f) => ({ ...f, images: (f.images || []).filter((u) => u !== url) }));
  };

  // Insère au curseur plutôt qu'en fin de contenu — avant ce correctif,
  // chaque image insérée via la galerie atterrissait systématiquement à la
  // toute fin de l'article, quel que soit l'endroit où l'autrice avait
  // positionné son curseur (voir signalement du 2026-10-20).
  const insertImageInContent = (url) => {
    const textarea = contentRef.current;
    const markdown = `![](${url})`;
    if (!textarea) {
      setForm((f) => ({ ...f, content: `${f.content}${f.content.endsWith("\n") || !f.content ? "" : "\n\n"}${markdown}\n` }));
      toast.success("Image insérée dans le contenu");
      return;
    }
    const start = textarea.selectionStart ?? textarea.value.length;
    const end = textarea.selectionEnd ?? start;
    const before = form.content.slice(0, start);
    const after = form.content.slice(end);
    const needsLeadingBreak = before && !before.endsWith("\n\n") ? (before.endsWith("\n") ? "\n" : "\n\n") : "";
    const needsTrailingBreak = after && !after.startsWith("\n") ? "\n\n" : "\n";
    const insertion = `${needsLeadingBreak}${markdown}${needsTrailingBreak}`;
    const nextContent = `${before}${insertion}${after}`;
    setForm((f) => ({ ...f, content: nextContent }));
    const caret = (before + insertion).length;
    requestAnimationFrame(() => {
      textarea.focus();
      textarea.setSelectionRange(caret, caret);
    });
    toast.success("Image insérée dans le contenu");
  };

  const remove = async (id) => {
    if (!window.confirm("Supprimer cet article ?")) return;
    await api.delete(`/blog/posts/${id}`);
    toast.success("Supprimé");
    load();
  };

  const toggleStatus = async (p) => {
    const nextStatus = p.status === "published" ? "draft" : "published";
    try {
      await api.put(`/blog/posts/${p.id}`, { status: nextStatus });
      toast.success(nextStatus === "published" ? "Article publié" : "Repassé en brouillon");
      load();
    } catch (e) {
      toast.error(e.response?.data?.detail || "Erreur");
    }
  };

  const generate = async () => {
    if (!aiTopic) return toast.error("Sujet requis");
    setAiLoading(true);
    try {
      const { data } = await api.post("/blog/generate", {
        topic: aiTopic, category: aiCategory, keywords: aiKeywords
      });
      setForm({ ...empty, ...data });
      setTagsInput((data.tags || []).join(", "));
      setEditId(null);
      setAiOpen(false);
      setOpen(true);
      toast.success("Brouillon IA généré ! Relisez puis publiez.");
    } catch (e) {
      toast.error(e.response?.data?.detail || "Erreur génération");
    } finally {
      setAiLoading(false);
    }
  };

  const seedArticles = async () => {
    if (!window.confirm("Générer 8 articles SEO via Claude (≈ 5 min) ? Les articles déjà existants seront ignorés.")) return;
    setSeeding(true);
    toast.info("Génération en cours... Cela peut prendre quelques minutes.");
    try {
      const { data } = await api.post("/blog/seed", null, { timeout: 600000 });
      const created = data.results.filter((r) => r.status === "created").length;
      const skipped = data.results.filter((r) => r.status === "skipped").length;
      const errors = data.results.filter((r) => r.status === "error").length;
      toast.success(`${created} créés · ${skipped} ignorés · ${errors} erreurs`);
      load();
    } catch (e) {
      toast.error(e.response?.data?.detail || "Erreur seed");
    } finally {
      setSeeding(false);
    }
  };

  const fixImageHosts = async () => {
    setFixingImages(true);
    try {
      const { data } = await api.post("/wordpress/blog/fix-image-hosts");
      toast.success(`${data.fixed.length} article(s) corrigé(s) sur ${data.checked}`);
      load();
    } catch (e) {
      toast.error(e.response?.data?.detail || "Erreur lors de la correction des images");
    } finally {
      setFixingImages(false);
    }
  };

  const openWpImport = async () => {
    setWpOpen(true);
    setWpLoading(true);
    try {
      const { data } = await api.get("/wordpress/blog/import-preview");
      setWpPosts(data.posts);
      setWpRankMathAvailable(data.rank_math_available);
      setWpSelected(data.posts.filter((p) => !p.already_imported).map((p) => p.wp_id));
    } catch (e) {
      toast.error(e.response?.data?.detail || "Erreur de connexion à WordPress");
    } finally {
      setWpLoading(false);
    }
  };

  const toggleWpSelected = (wpId) => {
    setWpSelected((sel) => (sel.includes(wpId) ? sel.filter((id) => id !== wpId) : [...sel, wpId]));
  };

  const importFromWordpress = async () => {
    if (!wpSelected.length) return toast.error("Sélectionnez au moins un article");
    setWpImporting(true);
    try {
      const { data } = await api.post("/wordpress/blog/import", { wp_ids: wpSelected, status: "draft" });
      const imported = data.results.filter((r) => r.status === "imported").length;
      const skipped = data.results.filter((r) => r.status !== "imported").length;
      toast.success(`${imported} article(s) importé(s) en brouillon${skipped ? ` · ${skipped} déjà présents` : ""}`);
      setWpOpen(false);
      load();
    } catch (e) {
      toast.error(e.response?.data?.detail || "Erreur import WordPress");
    } finally {
      setWpImporting(false);
    }
  };

  return (
    <div className="space-y-6" data-testid="admin-blog-page">
      <div className="flex items-end justify-between flex-wrap gap-4">
        <div>
          <p className="overline">Contenu & SEO</p>
          <h1 className="font-display text-4xl sm:text-5xl font-bold tracking-tight mt-1">Blog</h1>
          <p className="text-gray-500 mt-2">{items.length} article(s). Attirez du trafic organique grâce au contenu.</p>
        </div>
        <div className="flex gap-2 flex-wrap">
          <Button variant="outline" onClick={seedArticles} disabled={seeding} className="border-[#d4af37] text-[#d4af37] hover:bg-[#d4af37]/10 hover:text-[#d4af37]" data-testid="seed-btn">
            <MagicWand size={16} className="mr-1" weight="fill" /> {seeding ? "Génération..." : "Seed 8 articles SEO"}
          </Button>
          <Button variant="outline" onClick={fixImageHosts} disabled={fixingImages} title="Corrige les images d'articles importés dont l'URL pointe vers un domaine cassé/parqué" data-testid="fix-images-btn">
            <ImageIcon size={16} className="mr-1" /> {fixingImages ? "Correction..." : "Réparer les images"}
          </Button>
          <Button
            variant="outline"
            onClick={toggleAutoSync}
            disabled={autoSyncToggling || autoSync === null}
            title={autoSync?.last_run_at ? `Dernière synchro : ${formatDateTimeFR(autoSync.last_run_at)}` : "Importe automatiquement en brouillon les nouveaux articles WordPress toutes les 15 min"}
            className={autoSync?.enabled ? "border-[#0B7238] text-[#0B7238] hover:bg-[#0B7238]/10 hover:text-[#0B7238]" : ""}
            data-testid="wp-autosync-toggle"
          >
            <ArrowsClockwise size={16} className="mr-1" weight={autoSync?.enabled ? "fill" : "regular"} />
            Synchro auto WordPress : {autoSync?.enabled ? "ON" : "OFF"}
          </Button>
          <Dialog open={wpOpen} onOpenChange={setWpOpen}>
            <DialogTrigger asChild>
              <Button variant="outline" onClick={openWpImport} data-testid="wp-import-btn">
                <CloudArrowDown size={16} className="mr-1" /> Importer depuis WordPress
              </Button>
            </DialogTrigger>
            <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto" data-testid="wp-import-dialog">
              <DialogHeader>
                <DialogTitle>Importer les articles WordPress (tdl-formation.fr)</DialogTitle>
              </DialogHeader>
              {wpLoading ? (
                <p className="text-sm text-gray-400 py-8 text-center">Connexion à WordPress...</p>
              ) : (
                <>
                  {!wpRankMathAvailable && (
                    <div className="bg-amber-50 border border-amber-200 rounded p-3 text-xs text-amber-900">
                      <b>ℹ️ Rank Math :</b> les métadonnées SEO (titre/description) de Rank Math ne sont pas exposées par
                      l'API WordPress. Activez <b>Rank Math &gt; Réglages généraux &gt; Autres &gt; API REST</b> pour
                      les récupérer automatiquement ; en attendant, le titre et l'extrait WordPress classiques sont
                      utilisés pour le SEO.
                    </div>
                  )}
                  <div className="max-h-[50vh] overflow-y-auto space-y-1 mt-2">
                    {wpPosts.map((p) => (
                      <label
                        key={p.wp_id}
                        className={`flex items-start gap-3 p-3 rounded-md border ${p.already_imported ? "border-gray-100 bg-gray-50 opacity-60" : "border-gray-200 hover:border-[#d4af37]"}`}
                      >
                        <Checkbox
                          checked={wpSelected.includes(p.wp_id)}
                          onCheckedChange={() => toggleWpSelected(p.wp_id)}
                          disabled={p.already_imported}
                          className="mt-1"
                        />
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-medium truncate">{p.title}</p>
                          <p className="text-xs text-gray-400">
                            {p.categories?.join(", ") || "Sans catégorie"} · {formatDateFR(p.date)}
                          </p>
                        </div>
                        {p.already_imported && (
                          <Badge className="bg-[#0B7238]/10 text-[#0B7238] hover:bg-[#0B7238]/10 shrink-0">
                            <CheckCircle size={12} className="mr-1" weight="fill" /> Importé
                          </Badge>
                        )}
                      </label>
                    ))}
                    {!wpPosts.length && (
                      <p className="text-sm text-gray-400 py-8 text-center">Aucun article publié trouvé sur WordPress.</p>
                    )}
                  </div>
                  <div className="flex justify-end gap-2 mt-4">
                    <Button variant="outline" onClick={() => setWpOpen(false)}>Annuler</Button>
                    <Button
                      onClick={importFromWordpress}
                      disabled={wpImporting || !wpSelected.length}
                      className="bg-[#0a0a0a] hover:bg-[#1a1a1a] text-white"
                      data-testid="wp-import-confirm"
                    >
                      {wpImporting ? "Import..." : `Importer (${wpSelected.length}) en brouillon`}
                    </Button>
                  </div>
                </>
              )}
            </DialogContent>
          </Dialog>
          <Dialog open={aiOpen} onOpenChange={setAiOpen}>
            <DialogTrigger asChild>
              <Button variant="outline" className="border-[#d4af37] text-[#d4af37] hover:bg-[#d4af37]/10 hover:text-[#d4af37]" data-testid="ai-generate-btn">
                <Sparkle size={16} className="mr-1" weight="fill" /> Générer avec l'IA
              </Button>
            </DialogTrigger>
            <DialogContent data-testid="ai-dialog">
              <DialogHeader><DialogTitle>Générer un article avec Claude</DialogTitle></DialogHeader>
              <div className="space-y-4 mt-2">
                <div>
                  <label className="text-sm font-medium">Sujet / titre proposé *</label>
                  <Input value={aiTopic} onChange={(e) => setAiTopic(e.target.value)} placeholder="Ex: Tout savoir sur le CACES R489 en 2026" data-testid="ai-topic" />
                </div>
                <div>
                  <label className="text-sm font-medium">Catégorie</label>
                  <Select value={aiCategory} onValueChange={setAiCategory}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {CATEGORIES.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <label className="text-sm font-medium">Mots-clés SEO (virgule)</label>
                  <Input value={aiKeywords} onChange={(e) => setAiKeywords(e.target.value)} placeholder="formation CACES Paris, R489 cat 3, prix CACES" />
                </div>
              </div>
              <div className="flex justify-end gap-2 mt-4">
                <Button variant="outline" onClick={() => setAiOpen(false)}>Annuler</Button>
                <Button onClick={generate} disabled={aiLoading} className="bg-[#0a0a0a] hover:bg-[#1a1a1a] text-white" data-testid="ai-generate-go">
                  {aiLoading ? "Génération..." : "Générer (≈10s)"}
                </Button>
              </div>
            </DialogContent>
          </Dialog>

          <Dialog open={open} onOpenChange={(v) => { setOpen(v); if (!v) { setForm(empty); setEditId(null); setTagsInput(""); } }}>
            <DialogTrigger asChild>
              <Button className="bg-[#0a0a0a] hover:bg-[#1a1a1a] text-white" data-testid="new-post-btn">
                <Plus size={16} className="mr-1" /> Nouvel article
              </Button>
            </DialogTrigger>
            <DialogContent className="max-w-4xl max-h-[90vh] overflow-y-auto">
              <DialogHeader><DialogTitle>{editId ? "Modifier l'article" : "Nouvel article"}</DialogTitle></DialogHeader>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mt-2">
                <div className="sm:col-span-2">
                  <label className="text-sm font-medium">Titre *</label>
                  <Input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} data-testid="post-title" />
                </div>
                <div>
                  <label className="text-sm font-medium">Slug (auto si vide)</label>
                  <Input value={form.slug} onChange={(e) => setForm({ ...form, slug: e.target.value })} placeholder="caces-r489-2026" data-testid="post-slug" />
                </div>
                <div>
                  <label className="text-sm font-medium">Catégorie</label>
                  <Select value={form.category} onValueChange={(v) => setForm({ ...form, category: v })}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {CATEGORIES.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
                <div className="sm:col-span-2">
                  <label className="text-sm font-medium">Formation liée</label>
                  <Select
                    value={form.formation_id || "aucune"}
                    onValueChange={(v) => setForm({ ...form, formation_id: v === "aucune" ? null : v })}
                  >
                    <SelectTrigger data-testid="post-formation"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="aucune">Aucune</SelectItem>
                      {formations.map((f) => <SelectItem key={f.id} value={f.id}>{f.title}</SelectItem>)}
                    </SelectContent>
                  </Select>
                  <p className="text-xs text-gray-500 mt-1">
                    Affiche un bouton « S&apos;inscrire » en bas de l&apos;article, vers la page de cette formation.
                  </p>
                </div>
                <div className="sm:col-span-2">
                  <label className="text-sm font-medium">Résumé (excerpt)</label>
                  <Textarea rows={2} value={form.excerpt} onChange={(e) => setForm({ ...form, excerpt: e.target.value })} data-testid="post-excerpt" />
                </div>
                <div className="sm:col-span-2">
                  <label className="text-sm font-medium">Image de couverture</label>
                  <div className="flex gap-2 mt-1">
                    <Input
                      value={form.cover_image || ""}
                      onChange={(e) => setForm({ ...form, cover_image: e.target.value })}
                      placeholder="https://... ou téléversez un fichier"
                      data-testid="post-cover-url"
                    />
                    <input ref={coverInputRef} type="file" accept="image/*" className="hidden" onChange={uploadCover} data-testid="post-cover-upload" />
                    <Button
                      type="button" variant="outline" disabled={coverUploading} className="shrink-0"
                      onClick={() => coverInputRef.current?.click()}
                    >
                      <UploadSimple size={14} className="mr-1" /> {coverUploading ? "Envoi..." : "Choisir"}
                    </Button>
                  </div>
                  {form.cover_image ? (
                    <div className="mt-3 aspect-video w-full max-w-xs bg-gray-100 rounded-md overflow-hidden border border-gray-200">
                      <CoverImage
                        src={form.cover_image}
                        alt="Aperçu couverture"
                        className="w-full h-full"
                        onError={(e) => { e.currentTarget.onerror = null; e.currentTarget.src = ""; e.currentTarget.classList.add("opacity-0"); }}
                      />
                    </div>
                  ) : (
                    <div className="mt-3 aspect-video w-full max-w-xs bg-gray-50 rounded-md border border-dashed border-gray-200 flex items-center justify-center text-gray-400">
                      <ImageIcon size={24} />
                    </div>
                  )}
                </div>
                <div className="sm:col-span-2">
                  <label className="text-sm font-medium">Images supplémentaires</label>
                  <p className="text-xs text-gray-400 mb-2">Détectées automatiquement dans le contenu Markdown, plus celles que vous téléversez ici. Cliquez sur une image pour l'insérer dans le contenu, ou pour la retirer.</p>
                  <input ref={galleryInputRef} type="file" accept="image/*" multiple className="hidden" onChange={uploadGalleryImages} data-testid="post-images-upload" />
                  <Button
                    type="button" variant="outline" disabled={galleryUploading}
                    onClick={() => galleryInputRef.current?.click()}
                  >
                    <UploadSimple size={14} className="mr-1" /> {galleryUploading ? "Envoi..." : "Ajouter des images"}
                  </Button>
                  {form.images?.length > 0 && (
                    <div className="mt-3 grid grid-cols-3 sm:grid-cols-4 gap-3">
                      {form.images.map((url) => (
                        <div key={url} className="relative group aspect-square bg-gray-100 rounded-md overflow-hidden border border-gray-200">
                          <img
                            src={url}
                            alt="Image supplémentaire"
                            className="w-full h-full object-cover"
                            onError={(e) => { e.currentTarget.onerror = null; e.currentTarget.classList.add("opacity-0"); }}
                          />
                          <div className="absolute inset-0 bg-black/50 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center gap-1">
                            <button
                              type="button"
                              title="Insérer dans le contenu"
                              onClick={() => insertImageInContent(url)}
                              className="p-1.5 bg-white/90 rounded hover:bg-white"
                            >
                              <ArrowLineDown size={14} />
                            </button>
                            <button
                              type="button"
                              title="Supprimer"
                              onClick={() => removeGalleryImage(url)}
                              className="p-1.5 bg-white/90 rounded hover:bg-white text-red-600"
                            >
                              <X size={14} />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
                <div className="sm:col-span-2">
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-sm font-medium">Contenu (Markdown) *</label>
                    <button
                      type="button"
                      onClick={() => setShowPreview((v) => !v)}
                      className="text-xs font-medium text-gray-500 hover:text-[#d4af37] inline-flex items-center gap-1"
                      data-testid="post-content-preview-toggle"
                    >
                      <Eye size={13} /> {showPreview ? "Revenir à l'édition" : "Aperçu avant publication"}
                    </button>
                  </div>
                  {showPreview ? (
                    <BlogContentPreview content={form.content} />
                  ) : (
                    <Textarea
                      ref={contentRef}
                      rows={14}
                      value={form.content}
                      onChange={(e) => setForm({ ...form, content: e.target.value })}
                      className="font-mono text-sm"
                      data-testid="post-content"
                    />
                  )}
                </div>
                <div className="sm:col-span-2">
                  <label className="text-sm font-medium">Tags (virgule)</label>
                  <Input value={tagsInput} onChange={(e) => setTagsInput(e.target.value)} placeholder="CACES, formation, R489" />
                </div>
                <div>
                  <label className="text-sm font-medium">SEO title (max 60)</label>
                  <Input value={form.seo_title || ""} onChange={(e) => setForm({ ...form, seo_title: e.target.value })} maxLength={60} />
                </div>
                <div>
                  <label className="text-sm font-medium">SEO description (max 160)</label>
                  <Input value={form.seo_description || ""} onChange={(e) => setForm({ ...form, seo_description: e.target.value })} maxLength={160} />
                </div>
                <div className="sm:col-span-2 border rounded-md p-3 bg-gray-50" data-testid="post-faq">
                  <div className="flex items-center justify-between mb-2">
                    <label className="text-sm font-medium">FAQ de l'article (bloc FAQPage pour Google et les IA)</label>
                    <Button type="button" size="sm" variant="outline"
                      onClick={() => setForm({ ...form, faq: [...(form.faq || []), { question: "", reponse: "" }] })}>
                      <Plus size={14} className="mr-1" /> Ajouter une question
                    </Button>
                  </div>
                  {(form.faq || []).length === 0 && (
                    <p className="text-xs text-gray-500">Aucune question : seul le bloc « Article » est généré.</p>
                  )}
                  {(form.faq || []).map((f, i) => (
                    <div key={i} className="flex gap-2 items-start mb-2">
                      <div className="flex-1 space-y-1">
                        <Input placeholder="Question" value={f.question}
                          onChange={(e) => setForm({ ...form, faq: form.faq.map((x, j) => (j === i ? { ...x, question: e.target.value } : x)) })} />
                        <Textarea rows={2} placeholder="Réponse" value={f.reponse}
                          onChange={(e) => setForm({ ...form, faq: form.faq.map((x, j) => (j === i ? { ...x, reponse: e.target.value } : x)) })} />
                      </div>
                      <Button type="button" size="icon" variant="ghost" title="Retirer"
                        onClick={() => setForm({ ...form, faq: form.faq.filter((_, j) => j !== i) })}>
                        <Trash size={16} />
                      </Button>
                    </div>
                  ))}
                  <p className="text-xs text-gray-500">Les questions sont aussi affichées en bas de l'article (Google exige qu'elles soient visibles).</p>
                </div>
                <div className="sm:col-span-2">
                  <label className="text-sm font-medium">Données structurées (JSON-LD) — cas particuliers</label>
                  <Textarea rows={6} className="font-mono text-xs" value={form.json_ld || ""}
                    onChange={(e) => setForm({ ...form, json_ld: e.target.value })}
                    placeholder='{"@context": "https://schema.org", "@graph": [ ... ]}' data-testid="post-jsonld" />
                  {erreurJsonLd(form.json_ld) === null && (
                    <p className="text-xs text-gray-500 mt-1">Vide : le bloc « Article » (+ « FAQPage ») est généré automatiquement à partir des champs.</p>
                  )}
                  {erreurJsonLd(form.json_ld) === "" && (
                    <p className="text-xs text-amber-700 mt-1">
                      JSON valide — il REMPLACE le bloc généré.
                      {/\[À VÉRIFIER/i.test(form.json_ld) && " Attention : il reste des « [À VÉRIFIER …] » à compléter."}
                    </p>
                  )}
                  {erreurJsonLd(form.json_ld) && (
                    <p className="text-xs text-red-600 mt-1">JSON invalide : {erreurJsonLd(form.json_ld)}</p>
                  )}
                  <details className="mt-2">
                    <summary className="text-xs text-gray-600 cursor-pointer">Voir le JSON-LD qui sera publié</summary>
                    <pre className="text-[11px] bg-gray-900 text-gray-100 p-2 rounded mt-1 max-h-64 overflow-auto whitespace-pre-wrap">
                      {erreurJsonLd(form.json_ld)
                        ? "JSON invalide"
                        : JSON.stringify(jsonLdArticle({ ...form, slug: form.slug || "(slug)", json_ld: (form.json_ld || "").trim().replace(/^<script[^>]*>|<\/script>$/gi, "") }), null, 2)}
                    </pre>
                  </details>
                </div>
                <div>
                  <label className="text-sm font-medium">Statut</label>
                  <Select value={form.status} onValueChange={(v) => setForm({ ...form, status: v })}>
                    <SelectTrigger data-testid="post-status"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="draft">Brouillon</SelectItem>
                      <SelectItem value="published">Publié</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>
              <div className="flex justify-end gap-2 mt-4 sticky bottom-0 bg-white pt-2 border-t">
                <Button variant="outline" onClick={() => setOpen(false)}>Annuler</Button>
                <Button onClick={save} className="bg-[#0a0a0a] hover:bg-[#1a1a1a] text-white" data-testid="post-save">
                  {editId ? "Enregistrer" : "Créer"}
                </Button>
              </div>
            </DialogContent>
          </Dialog>
        </div>
      </div>

      <Card className="overflow-hidden border border-gray-200 rounded-md shadow-none">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 text-left border-b border-gray-200">
              <tr>
                <th className="py-3 px-4 overline">Titre</th>
                <th className="py-3 px-4 overline">Catégorie</th>
                <th className="py-3 px-4 overline">Statut</th>
                <th className="py-3 px-4 overline">Vues</th>
                <th className="py-3 px-4 overline">Date</th>
                <th className="py-3 px-4 overline text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {items.map((p) => (
                <tr key={p.id} className="border-b border-gray-100 hover:bg-gray-50" data-testid={`row-${p.id}`}>
                  <td className="py-3 px-4">
                    <p className="font-medium">{p.title}</p>
                    <p className="text-xs text-gray-500 font-mono">/blog/{p.slug}</p>
                  </td>
                  <td className="py-3 px-4"><Badge variant="outline">{p.category}</Badge></td>
                  <td className="py-3 px-4">
                    <button
                      onClick={() => toggleStatus(p)}
                      title={p.status === "published" ? "Repasser en brouillon" : "Publier"}
                      data-testid={`toggle-status-${p.id}`}
                    >
                      <Badge className={`cursor-pointer transition-colors ${p.status === "published"
                        ? "bg-[#0B7238]/10 text-[#0B7238] hover:bg-[#0B7238]/20"
                        : "bg-gray-100 text-gray-700 hover:bg-gray-200"}`}>
                        {p.status === "published" ? "Publié" : "Brouillon"}
                      </Badge>
                    </button>
                  </td>
                  <td className="py-3 px-4 font-mono">{p.views || 0}</td>
                  <td className="py-3 px-4 text-xs text-gray-500 font-mono">
                    {formatDateFR(p.updated_at)}
                  </td>
                  <td className="py-3 px-4 text-right">
                    <div className="inline-flex gap-1">
                      <button
                        onClick={() => toggleStatus(p)}
                        className={`p-1.5 rounded ${p.status === "published" ? "hover:bg-gray-100 text-gray-600" : "hover:bg-[#0B7238]/10 text-[#0B7238]"}`}
                        title={p.status === "published" ? "Repasser en brouillon" : "Publier"}
                        data-testid={`publish-toggle-${p.id}`}
                      >
                        {p.status === "published" ? <ArrowCounterClockwise size={14} /> : <CloudArrowUp size={14} />}
                      </button>
                      {p.status === "published" && (
                        <a href={`/blog/${p.slug}`} target="_blank" rel="noreferrer" className="p-1.5 hover:bg-gray-100 rounded" title="Voir">
                          <ArrowSquareOut size={14} />
                        </a>
                      )}
                      <button onClick={() => openEdit(p.id)} className="p-1.5 hover:bg-gray-100 rounded" data-testid={`edit-${p.id}`}>
                        <PencilSimple size={14} />
                      </button>
                      <button onClick={() => remove(p.id)} className="p-1.5 hover:bg-red-50 text-red-600 rounded" data-testid={`del-${p.id}`}>
                        <Trash size={14} />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
              {!items.length && (
                <tr><td colSpan="6" className="py-12 text-center text-gray-400">Aucun article. Commencez par "Générer avec l'IA" pour démarrer.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
