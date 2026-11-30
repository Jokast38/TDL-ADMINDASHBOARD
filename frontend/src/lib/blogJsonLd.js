// Données structurées (JSON-LD) des articles du blog — demande SEO du
// 2026-11-30. Bloc « Article » généré à partir des champs de l'article,
// bloc « FAQPage » à partir de sa FAQ ; un JSON-LD libre saisi dans le
// formulaire remplace le tout (cas particuliers).
const SITE_URL = "https://www.tdl-formation.fr";
const LOGO_URL = `${SITE_URL}/logo-tdl.png`;

const AUTEUR = { "@type": "Organization", name: "TDL Formation", url: `${SITE_URL}/` };
const EDITEUR = {
  "@type": "Organization",
  name: "TDL Formation",
  legalName: "TOP DRIVE LEARNING",
  url: `${SITE_URL}/`,
  logo: { "@type": "ImageObject", url: LOGO_URL },
};

function absolue(url) {
  if (!url) return undefined;
  if (/^https?:\/\//i.test(url)) return url;
  return `${SITE_URL}${url.startsWith("/") ? "" : "/"}${url}`;
}

function jour(iso) {
  return iso ? String(iso).slice(0, 10) : undefined;
}

/** FAQ propre de l'article : [{question, reponse}] sans lignes vides. */
export function faqArticle(post) {
  return (post?.faq || []).filter((f) => f?.question?.trim() && f?.reponse?.trim());
}

/** JSON-LD libre analysé, ou null (vide ou invalide). */
export function jsonLdLibre(post) {
  const brut = (post?.json_ld || "").trim();
  if (!brut) return null;
  try {
    return JSON.parse(brut);
  } catch {
    return null;
  }
}

/** Bloc généré : « Article » + « FAQPage » si l'article a une FAQ. */
export function jsonLdGenere(post, { imageParDefaut } = {}) {
  const url = `${SITE_URL}/blog/${post.slug || ""}`;
  const publie = jour(post.published_at || post.created_at) || jour(new Date().toISOString());
  const graph = [{
    "@type": "Article",
    headline: post.seo_title || post.title,
    description: post.seo_description || post.excerpt || "",
    datePublished: publie,
    dateModified: jour(post.updated_at) || publie,
    inLanguage: "fr-FR",
    author: AUTEUR,
    publisher: EDITEUR,
    image: absolue(post.cover_image || imageParDefaut),
    mainEntityOfPage: url,
  }];
  const faq = faqArticle(post);
  if (faq.length) {
    graph.push({
      "@type": "FAQPage",
      mainEntity: faq.map((f) => ({
        "@type": "Question",
        name: f.question.trim(),
        acceptedAnswer: { "@type": "Answer", text: f.reponse.trim() },
      })),
    });
  }
  return { "@context": "https://schema.org", "@graph": graph };
}

/** Ce qui est réellement publié : le JSON-LD libre s'il est rempli, sinon le bloc généré. */
export function jsonLdArticle(post, options) {
  return jsonLdLibre(post) || jsonLdGenere(post, options);
}

/** Questions-réponses d'un bloc FAQPage (pour les afficher sur la page, comme Google l'exige). */
export function faqDepuisJsonLd(data) {
  const blocs = Array.isArray(data) ? data : data?.["@graph"] || (data ? [data] : []);
  const faq = blocs.find((b) => [].concat(b?.["@type"] || []).includes("FAQPage"));
  return [].concat(faq?.mainEntity || [])
    .map((q) => ({ q: q?.name || "", a: [].concat(q?.acceptedAnswer || [])[0]?.text || "" }))
    .filter((f) => f.q && f.a);
}
