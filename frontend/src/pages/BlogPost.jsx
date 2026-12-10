import { useEffect, useState } from "react";
import { Link, useParams, useNavigate } from "react-router-dom";
import { TopBar } from "@/components/StageLandingPage";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import rehypeRaw from "rehype-raw";
import rehypeSanitize from "rehype-sanitize";
import { blogSanitizeSchema } from "@/lib/blogMarkdown";
import { api } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { ArrowLeft, Calendar, Eye, ShareNetwork, Tag } from "@phosphor-icons/react";
import { toast } from "sonner";
import { formatDateFR } from "@/lib/dateFormat";
import FAQSection from "@/components/FAQSection";
import { faqsForCategory } from "@/constants/formationFaqs";
import { heroForCategory } from "@/constants/formationAssets";
import { useReveal } from "@/hooks/useReveal";
import { setPageMeta, setJsonLd } from "@/lib/seo";
import { jsonLdArticle, jsonLdLibre, faqArticle, faqDepuisJsonLd } from "@/lib/blogJsonLd";
import ChatWidget from "@/components/ChatWidget";
import ContactBubble from "@/components/ContactBubble";
import CoverImage from "@/components/CoverImage";

const CATEGORY_TO_FORMATION = {
  actualites: "VTC_TAXI",
  conseils: "VTC_TAXI",
  formations: "VTC_TAXI",
  kami: "AUTO_ECOLE",
  seo: "VTC_TAXI",
};

export default function BlogPost() {
  const { slug } = useParams();
  const navigate = useNavigate();
  const [post, setPost] = useState(null);
  const revealRef = useReveal();

  useEffect(() => {
    api.get(`/blog/posts/${slug}`).then((r) => {
      // Ancien article en double : remplacé par l'article gardé (ou le blog).
      if (r.data.redirect_path) {
        navigate(r.data.redirect_path, { replace: true });
        return;
      }
      // Ancienne adresse (espaces, doublon, article renommé) : on affiche la bonne.
      if (r.data.redirect_to && r.data.redirect_to !== slug) {
        navigate(`/blog/${r.data.redirect_to}`, { replace: true });
        return;
      }
      setPost(r.data);
      setPageMeta({
        title: `${r.data.seo_title || r.data.title} — TDL Formation`,
        description: r.data.seo_description || r.data.excerpt || "",
        path: `/blog/${r.data.slug || slug}`,
      });
    }).catch(() => navigate("/blog"));
    window.scrollTo(0, 0);
  }, [slug, navigate]);

  // Données structurées dans le <head> (Article + FAQPage, ou JSON-LD libre).
  useEffect(() => {
    if (!post) return undefined;
    setJsonLd("article-jsonld", jsonLdArticle(post, {
      imageParDefaut: heroForCategory(CATEGORY_TO_FORMATION[post.category] || "VTC_TAXI"),
    }));
    return () => setJsonLd("article-jsonld", null);
  }, [post]);

  const share = () => {
    if (navigator.share) {
      navigator.share({ title: post.title, url: window.location.href });
    } else {
      navigator.clipboard.writeText(window.location.href);
      toast.success("Lien copié !");
    }
  };

  if (!post) return <div className="min-h-screen flex items-center justify-center text-gray-400">Chargement…</div>;

  const faqCategory = CATEGORY_TO_FORMATION[post.category];
  // FAQ propre à l'article (champs FAQ, sinon celle du JSON-LD libre) :
  // affichée sur la page, comme Google l'exige pour un bloc FAQPage. Sinon
  // la FAQ générale de la catégorie, sans bloc FAQPage (souvent hors sujet).
  const faqPropre = faqArticle(post).length
    ? faqArticle(post).map((f) => ({ q: f.question, a: f.reponse }))
    : faqDepuisJsonLd(jsonLdLibre(post));

  return (
    <div className="min-h-screen bg-white" data-testid="blog-post-page" ref={revealRef}>
      <TopBar />
      <header className="bg-white border-b border-gray-200 sticky top-0 z-50">
        <div className="max-w-4xl mx-auto px-6 h-16 flex items-center justify-between">
          <Link to="/" className="flex items-center gap-2">
            <img src="/logo-tdl.png" alt="TDL" className="w-10 h-10 rounded object-contain bg-black" />
            <span className="font-display font-bold text-lg hidden sm:inline">TDL Formation</span>
          </Link>
          <Link to="/blog" className="text-sm text-gray-600 hover:text-[#d4af37] inline-flex items-center gap-1">
            <ArrowLeft size={14} /> Tous les articles
          </Link>
        </div>
      </header>

      <article className="max-w-3xl mx-auto px-6 py-10 lg:py-16 animate-fade-in-up">
        <Badge variant="outline" className="mb-4">{post.category}</Badge>
        <h1 className="font-display text-4xl sm:text-5xl lg:text-6xl font-bold tracking-tighter leading-[1.05] mb-6">
          {post.title}
        </h1>
        {post.excerpt && (
          <p className="text-xl text-gray-600 leading-relaxed mb-6">{post.excerpt}</p>
        )}
        <div className="flex items-center gap-4 text-sm text-gray-500 border-y border-gray-200 py-4 mb-8">
          <span className="inline-flex items-center gap-1"><Calendar size={14} /> {formatDateFR(post.published_at || post.created_at)}</span>
          <span className="inline-flex items-center gap-1"><Eye size={14} /> {post.views || 0} vues</span>
          <button onClick={share} className="ml-auto inline-flex items-center gap-1 hover:text-[#d4af37]" data-testid="share-btn">
            <ShareNetwork size={14} /> Partager
          </button>
        </div>

        <div className="aspect-video bg-gray-100 rounded-md overflow-hidden mb-10">
          <CoverImage
            src={post.cover_image || heroForCategory(faqCategory || "VTC_TAXI")}
            alt={post.title || "Article TDL Formation"}
            className="w-full h-full"
            onError={(e) => {
              const fallback = heroForCategory(faqCategory || "VTC_TAXI");
              if (e.currentTarget.src !== fallback) e.currentTarget.src = fallback;
            }}
          />
        </div>

        <div className="prose prose-lg max-w-none
          prose-headings:font-display prose-headings:font-bold prose-headings:tracking-tight
          prose-h2:text-3xl prose-h2:mt-12 prose-h2:mb-4
          prose-h3:text-xl prose-h3:mt-8 prose-h3:mb-3
          prose-p:text-gray-700 prose-p:leading-relaxed
          prose-a:text-[#d4af37] prose-a:font-medium prose-a:no-underline hover:prose-a:underline
          prose-strong:text-gray-900
          prose-ul:my-4 prose-li:my-1
          prose-blockquote:border-l-[#d4af37] prose-blockquote:bg-gray-50 prose-blockquote:py-2 prose-blockquote:px-4 prose-blockquote:not-italic
          prose-code:bg-gray-100 prose-code:px-1.5 prose-code:py-0.5 prose-code:rounded prose-code:text-sm prose-code:before:content-none prose-code:after:content-none
        " data-testid="post-content">
          <ReactMarkdown
            remarkPlugins={[remarkGfm]}
            rehypePlugins={[rehypeRaw, [rehypeSanitize, blogSanitizeSchema]]}
            components={{
              // Liens [texte](url) du contenu : vrais liens cliquables ; ceux
              // vers notre site restent dans l'appli, les autres s'ouvrent
              // dans un nouvel onglet.
              a: ({ node, href = "", children, ...props }) => {
                const interne = href.match(/^https?:\/\/(?:www\.)?tdl-formation\.fr(\/[^\s]*)?$/i);
                if (interne || href.startsWith("/")) {
                  return <Link to={interne ? interne[1] || "/" : href} {...props}>{children}</Link>;
                }
                if (!/^https?:/i.test(href)) return <a href={href} {...props}>{children}</a>;
                return <a href={href} target="_blank" rel="noopener noreferrer" {...props}>{children}</a>;
              },
              img: ({ node, ...props }) => (
                <img
                  {...props}
                  loading="lazy"
                  className="rounded-md"
                  onError={(e) => { e.currentTarget.style.display = "none"; }}
                />
              ),
            }}
          >
            {post.content}
          </ReactMarkdown>
        </div>

        {post.tags?.length > 0 && (
          <div className="mt-12 pt-6 border-t border-gray-200">
            <p className="overline mb-3">Tags</p>
            <div className="flex flex-wrap gap-2">
              {post.tags.map((t) => (
                <Badge key={t} variant="outline" className="text-xs"><Tag size={10} className="mr-1" /> {t}</Badge>
              ))}
            </div>
          </div>
        )}

        {faqPropre.length > 0
          ? <FAQSection faqs={faqPropre} jsonLd={false} />
          : faqCategory && <FAQSection faqs={faqsForCategory(faqCategory)} jsonLd={false} />}

        <div className="mt-16 p-8 bg-black text-white rounded-md" data-testid="cta-block">
          <p className="overline mb-2" style={{ color: "#d4af37" }}>Passer à l'action</p>
          {post.formation ? (
            <>
              <h3 className="font-display text-2xl font-bold mb-3">{post.formation.title}</h3>
              <p className="text-gray-300 mb-5">Inscription en ligne, dossier suivi, accompagnement personnalisé.</p>
              <Link to={post.formation.url} data-testid="post-inscription-cta">
                <Button className="bg-[#d4af37] text-black hover:bg-[#b8941f] hover:text-black">
                  S&apos;inscrire
                </Button>
              </Link>
            </>
          ) : (
            <>
              <h3 className="font-display text-2xl font-bold mb-3">Prêt à vous former chez TDL ?</h3>
              <p className="text-gray-300 mb-5">Inscription en ligne, dossier ANTS suivi, accompagnement personnalisé.</p>
              <Link to="/inscription">
                <Button className="bg-[#d4af37] text-black hover:bg-[#b8941f] hover:text-black">
                  Voir les formations
                </Button>
              </Link>
            </>
          )}
        </div>
      </article>
      <ChatWidget />
      <ContactBubble />
    </div>
  );
}
