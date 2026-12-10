/**
 * HTML de départ des pages /blog/<article> et /formations/<formation>
 * (2026-12-04), pour TOUS les visiteurs, robots compris.
 *
 * Avant, le HTML reçu (Ctrl+U, robots d'IA, aperçus WhatsApp / LinkedIn)
 * était celui de la page d'accueil : même titre, même description, et
 * seulement « Veuillez activer JavaScript ». Le vrai titre n'apparaissait
 * qu'après exécution du JavaScript. api/render.js (Chromium) ne servait que
 * les robots reconnus, et retombait sur cette coquille vide quand Chromium
 * échouait.
 *
 * Ici, pas de navigateur : on prend index.html du déploiement en cours et
 * on y insère ce que renvoie l'API (/api/public/page-seo) : <title>,
 * description, canonique, og:image / og:title…, JSON-LD, et dans #root le
 * contenu complet (titre, texte, liens, images, FAQ, bouton « S'inscrire »).
 * React remplace ensuite ce contenu par la page interactive.
 *
 * Anciennes adresses (espaces, doublons, article renommé, formation par
 * identifiant) : redirection 301 vers la bonne.
 *
 * Sert aussi les adresses inconnues du site (?introuvable=1, posé par
 * middleware.js) : index.html avec le statut 404 et noindex.
 */
const API = (process.env.SSR_API_URL || process.env.REACT_APP_BACKEND_URL || "https://api.tdl-formation.fr").replace(/\/+$/, "");

let template = null;
let templateAt = 0;
const TEMPLATE_TTL_MS = 5 * 60 * 1000;

async function getTemplate(host) {
  if (template && Date.now() - templateAt < TEMPLATE_TTL_MS) return template;
  const r = await fetch(`https://${host}/index.html`, {
    headers: { "x-prerender-bypass": "1" },
    signal: AbortSignal.timeout(5000),
  });
  if (!r.ok) throw new Error(`index.html ${r.status}`);
  template = await r.text();
  templateAt = Date.now();
  return template;
}

// Balises du <head> de la page d'accueil remplacées par celles de la page.
const HEAD_A_RETIRER = [
  /<title>[\s\S]*?<\/title>/gi,
  /<meta\s[^>]*name="description"[^>]*>/gi,
  /<meta\s[^>]*property="og:[^"]*"[^>]*>/gi,
  /<meta\s[^>]*name="twitter:[^"]*"[^>]*>/gi,
  /<link\s[^>]*rel="canonical"[^>]*>/gi,
];

function injecter(html, headHtml, bodyHtml) {
  let out = html;
  for (const re of HEAD_A_RETIRER) out = out.replace(re, "");
  out = out.replace(/<\/head>/i, `${headHtml}\n</head>`);
  return out.replace(/<div id="root"><\/div>/i, `<div id="root">${bodyHtml}</div>`);
}

function envoyerHtml(res, status, html, cache) {
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.setHeader("Cache-Control", cache);
  res.status(status).send(html);
}

module.exports = async (req, res) => {
  const raw = typeof req.query.path === "string" ? req.query.path : "/";
  const path = raw.startsWith("/") ? raw : `/${raw}`;
  const [pathname, query = ""] = path.split("?");
  const host = req.headers.host;

  let html;
  try {
    html = await getTemplate(host);
  } catch (e) {
    console.warn("[page] index.html indisponible :", e.message);
    res.status(503).setHeader("Retry-After", "5");
    res.end("Service momentanément indisponible");
    return;
  }

  // Adresse inconnue du site (voir pageConnue() dans middleware.js) :
  // vrai 404, la page d'erreur React s'affiche par-dessus.
  if (req.query.introuvable) {
    const page = html.replace(/<\/head>/i, '<meta name="robots" content="noindex" />\n</head>');
    envoyerHtml(res, 404, page, "public, max-age=0, s-maxage=300");
    return;
  }

  let data;
  try {
    const r = await fetch(`${API}/api/public/page-seo?path=${encodeURIComponent(pathname)}`, {
      signal: AbortSignal.timeout(7000),
    });
    if (!r.ok) throw new Error(`API ${r.status}`);
    data = await r.json();
  } catch (e) {
    // API injoignable : la page reste utilisable (React la charge), sans
    // mise en cache pour que le passage suivant retente.
    console.warn(`[page] API indisponible pour ${pathname} :`, e.message);
    envoyerHtml(res, 200, html, "no-store");
    return;
  }

  if (data.status === 301 && data.location) {
    res.setHeader("Cache-Control", "public, max-age=3600, s-maxage=86400");
    res.redirect(301, data.location + (query ? `?${query}` : ""));
    return;
  }
  if (data.status !== 200) {
    const page = html.replace(/<\/head>/i, '<meta name="robots" content="noindex" />\n</head>');
    envoyerHtml(res, 404, page, "public, max-age=0, s-maxage=300");
    return;
  }
  envoyerHtml(
    res,
    200,
    injecter(html, data.head_html || "", data.body_html || ""),
    "public, max-age=0, s-maxage=600, stale-while-revalidate=86400",
  );
};

module.exports.config = { api: { bodyParser: false } };
