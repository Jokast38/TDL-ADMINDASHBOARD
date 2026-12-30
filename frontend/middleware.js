/**
 * Edge Middleware — détecte les crawlers/outils SEO (User-Agent) et
 * redirige leur requête vers /api/render, qui rend la page avec un vrai
 * Chromium avant de répondre. Les visiteurs humains ne passent jamais par
 * ce chemin : ils reçoivent le SPA normal, servi statiquement.
 *
 * Voir api/render.js pour le pourquoi de cette architecture (rendu à la
 * demande dans une fonction serverless, pas pendant le build).
 */
import { rewrite } from "@vercel/edge";

// "ahrefs" (pas juste "ahrefsbot") : l'outil Site Audit d'Ahrefs envoie un
// User-Agent "AhrefsSiteAudit", distinct du crawler de backlinks
// "AhrefsBot" — un match trop strict le loupait entièrement, si bien que
// Site Audit recevait la coquille vide du SPA et remontait "orphan page" /
// "no outgoing links" sur toutes les pages, homepage comprise.
const BOT_UA_REGEX =
  /googlebot|bingbot|yandexbot|baiduspider|duckduckbot|slurp|facebookexternalhit|twitterbot|linkedinbot|whatsapp|telegrambot|ahrefs|semrush|mj12bot|dotbot|rogerbot|applebot|discordbot|slackbot|pinterest|redditbot|petalbot|sogou|exabot|ia_archiver|embedly|quora link preview|showyoubot|outbrain|w3c_validator|screaming frog|headlesschrome/i;

// Filet de sécurité générique : une liste de noms de bots connus se périme
// vite (on vient de perdre Ahrefs Site Audit à cause de ça). Au lieu de
// rallonger la liste à chaque nouvel outil, on route aussi vers le rendu
// tout ce qui *ressemble* à un outil automatisé par son nom — les vrais
// navigateurs n'ont jamais "bot", "crawl", "spider", "audit"... dans leur
// User-Agent, donc le risque de faux positif est nul (et un faux positif
// serait de toute façon inoffensif : le SPA s'hydrate normalement par-dessus
// le HTML pré-rendu).
const GENERIC_TOOL_UA_REGEX = /bot|crawl|spider|audit|checker|scanner|monitor|validator|fetch|analyzer|lighthouse/i;

// Agents des IA qui lisent une page à la demande d'un utilisateur, sans
// « bot » dans leur nom (2026-12-04).
const AI_UA_REGEX = /chatgpt-user|claude-user|claude-web|anthropic-ai|perplexity-user|cohere-ai|google-extended|meta-externalagent|mistralai-user|youbot|diffbot/i;

// Articles et fiches formation : HTML de départ complet pour tout le monde
// (navigateur, robots, aperçus de liens), servi par api/page.js sans
// Chromium. Voir api/page.js.
const PAGE_SSR_REGEX = /^\/(blog|formations)\/[^/]+\/?$/;

// Pages connues du site (voir les <Route> de src/App.js). Toute autre
// adresse reçoit un vrai 404 (2026-12-10) au lieu d'un 200 avec la page
// d'erreur : avant, /page-xyz répondait 200 et pouvait être indexée.
// Penser à ajouter ici toute nouvelle page publique créée dans App.js.
const PAGES_FIXES = new Set([
  "/", "/login", "/forgot-password", "/reset-password", "/change-password", "/confirmer-email",
  "/inscription", "/formations", "/kami-street", "/blog", "/offre-fidelite",
  "/stage-recuperation-points", "/stage-recuperation-points/merci",
  "/offre-flash-point", "/offre-flash-points", "/offre-flash-points/merci",
  "/formation-ssiap", "/formation-taxi", "/mobilite-taxi", "/passerelle-taxi-banlieue-parisien",
  "/formation-vtc", "/formation-caces", "/mentions-legales", "/politique-de-confidentialite",
  "/faq", "/contact", "/verif-caces", "/espace-eleve", "/espace-animateur",
]);
// Anciennes adresses redirigées en 301 par vercel.json (« redirects ») :
// à garder ici pour qu'elles ne reçoivent jamais le 404.
const ANCIENNES_ADRESSES = [
  "/caces-debouches-metiers-cariste",
  "/passerelle-vtc-taxi",
  "/formation-caces-r489-chariots",
  "/financement-formation-taxi-cpf",
  "/renouvellement-carte-taxi",
  "/formation-caces-guide-complet",
  "/prix-formation-caces-financement-cpf",
  "/formation-caces-r482-engins-chantier",
  "/formation-caces-r486-nacelles",
  "/formation-taxi-initiale-programme",
  "/formation-taxi-guide-complet",
  "/licence-ads-taxi",
  "/stage-recuperation-points-guide",
  "/creer-entreprise-vtc-etapes",
  "/reussir-examen-vtc-conseils",
  "/formation-taxi-vs-vtc",
  "/devenir-chauffeur-vtc-guide",
];
for (const a of ANCIENNES_ADRESSES) PAGES_FIXES.add(a);

const PAGES_VARIABLES = [
  /^\/(test-positionnement|test-francais|verif-caces|caces-theorie|emargement)\/[^/]+$/,
  /^\/satisfaction\/[^/]+\/[^/]+$/,
  /^\/admin(\/.*)?$/, // espace privé : ses propres erreurs, jamais indexé
];

export function pageConnue(pathname) {
  const p = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
  return PAGES_FIXES.has(p) || PAGES_VARIABLES.some((re) => re.test(p));
}

function isBotRequest(ua) {
  return BOT_UA_REGEX.test(ua) || GENERIC_TOOL_UA_REGEX.test(ua) || AI_UA_REGEX.test(ua);
}

export default function middleware(request) {
  // Requête interne émise par api/render.js lui-même — ne pas la
  // réécrire, sinon boucle infinie.
  if (request.headers.get("x-prerender-bypass")) return;

  const url = new URL(request.url);
  if (PAGE_SSR_REGEX.test(url.pathname)) {
    const page = new URL("/api/page", url);
    page.searchParams.set("path", url.pathname + url.search);
    return rewrite(page);
  }

  if (!pageConnue(url.pathname)) {
    const page = new URL("/api/page", url);
    page.searchParams.set("path", url.pathname);
    page.searchParams.set("introuvable", "1");
    return rewrite(page);
  }

  const ua = request.headers.get("user-agent") || "";
  if (!isBotRequest(ua)) return;

  const target = new URL("/api/render", url);
  target.searchParams.set("path", url.pathname + url.search);
  return rewrite(target);
}

export const config = {
  // Toutes les routes "page" (pas les assets avec extension, pas /api).
  matcher: ["/((?!api/|static/|.*\\.[\\w]+$).*)"],
};
