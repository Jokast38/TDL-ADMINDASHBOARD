/**
 * Rendu dynamique à la demande (SEO) — appelé uniquement pour les requêtes
 * identifiées comme un bot/crawler par middleware.js, jamais pour un vrai
 * visiteur.
 *
 * Contrairement à une tentative précédente qui essayait de pré-rendre les
 * pages pendant `buildCommand` (le conteneur de build Vercel n'a pas les
 * libs système requises par Chromium, ex. libnss3, et on ne peut pas les
 * installer — pas de root), cette fonction lance Chromium au moment de la
 * requête, dans le runtime des fonctions serverless Vercel — c'est cet
 * environnement-là que @sparticuz/chromium cible réellement.
 *
 * middleware.js réécrit la requête d'un bot vers /api/render?path=<route>,
 * on charge cette route sur le déploiement en cours (avec un header qui
 * fait sauter la réécriture pour éviter une boucle infinie), on attend que
 * React ait fini de rendre, et on renvoie le HTML final — mis en cache par
 * le CDN Vercel pour éviter de relancer Chromium à chaque crawl.
 */
// @sparticuz/chromium only extracts the shared-libs pack (which contains
// libnss3.so and friends) and points LD_LIBRARY_PATH at it when it detects
// it's running inside real AWS Lambda (via AWS_EXECUTION_ENV /
// AWS_LAMBDA_JS_RUNTIME). Vercel's Node.js function runtime is Lambda-based
// under the hood but doesn't set those vars, so the package silently skips
// both steps — the chromium binary exists in /tmp but can't resolve its own
// libraries. Spoofing the env var (must happen before requiring the module,
// since the LD_LIBRARY_PATH side of this runs at module-load time) makes it
// go through the same code path it would on real Lambda.
// "al2" (non-Node20) pack turned out incomplete for Vercel's actual base OS
// (missing libnspr4.so even after libnss3.so resolved) — use the Node20
// code path instead, which extracts the newer "al2023" lib pack.
if (!process.env["AWS_EXECUTION_ENV"] && !process.env["AWS_LAMBDA_JS_RUNTIME"]) {
  process.env["AWS_EXECUTION_ENV"] = "AWS_Lambda_nodejs20.x";
}
const chromium = require("@sparticuz/chromium");
const puppeteer = require("puppeteer-core");

// Le mode graphique (SwiftShader, rendu 3D logiciel) est activé par défaut
// dans @sparticuz/chromium mais totalement inutile pour un simple instantané
// HTML — il fait grossir l'extraction et surtout la mémoire utilisée par
// Chromium, une ressource déjà rare dans l'environnement contraint d'une
// fonction serverless (cause probable des "net::ERR_INSUFFICIENT_RESOURCES"
// observés en prod sur ce endpoint).
chromium.setGraphicsMode = false;

let browserPromise = null;
async function launchBrowser() {
  const executablePath = await chromium.executablePath();
  // headless/defaultViewport : valeurs fournies par @sparticuz/chromium (mode
  // "shell", le binaire livré est un headless_shell). Avec `headless: true`,
  // puppeteer ajoute `--headless=new` en plus du `--headless='shell'` déjà
  // présent dans chromium.args : flags contradictoires, et le navigateur se
  // lance mais `newPage()` ne répond jamais (étape observée dans les logs).
  return puppeteer.launch({
    headless: chromium.headless,
    defaultViewport: chromium.defaultViewport,
    executablePath,
    args: chromium.args,
  });
}

async function getBrowser() {
  if (!browserPromise) {
    browserPromise = launchBrowser().catch((e) => {
      browserPromise = null;
      throw e;
    });
  }
  return browserPromise;
}

// Si le navigateur partagé (réutilisé entre requêtes tant que la fonction
// reste "chaude") se retrouve dans un état dégradé après une erreur de
// navigation, le garder en cache ferait échouer aussi toutes les requêtes
// suivantes sur cette même instance jusqu'à son recyclage naturel par
// Vercel. On le ferme et on force un relancement propre au prochain appel.
async function discardBrowser() {
  const current = browserPromise;
  browserPromise = null;
  try {
    const browser = await current;
    await browser?.close();
  } catch {
    // rien à faire : le navigateur était déjà dans un état incertain
  }
}

// Budget de temps pour le rendu Chromium. La fonction est tuée à 30s par Vercel
// (maxDuration) : si Chromium se fige (lancement, newPage, goto), on renvoyait
// un 504 FUNCTION_INVOCATION_TIMEOUT aux crawlers — pire qu'une page non
// rendue. Passé ce délai, on abandonne le rendu et on bascule sur le repli
// (SPA brute en 200), qui garde de la marge avant les 30s.
const RENDER_BUDGET_MS = 20000;
const FALLBACK_FETCH_TIMEOUT_MS = 5000;

// Requêtes inutiles pour produire le HTML (voir renderHtml).
// (Pas "other" : les pré-requêtes CORS vers l'API sont de ce type.)
const BLOCKED_TYPES = new Set(["image", "media", "font", "texttrack", "eventsource", "websocket", "manifest"]);
// Domaines autorisés en plus du site lui-même : notre API (api. / www.api.).
const ALLOWED_HOST_SUFFIXES = ["tdl-formation.fr"];
let ownHost = "";

async function renderHtml(target, state) {
  ownHost = new URL(target).hostname;
  // state.stage : dernière étape atteinte, pour savoir où Chromium se fige
  // quand le budget de temps est dépassé (visible dans les logs Vercel).
  state.stage = "launch";
  const browser = await getBrowser();
  state.stage = "newPage";
  state.page = await browser.newPage();
  state.stage = "goto";
  // Empêche middleware.js de re-router cette requête interne vers /api/render.
  await state.page.setExtraHTTPHeaders({ "x-prerender-bypass": "1" });
  // Seul le HTML compte : on ne charge que le site et son API (2026-12-02).
  // Images, polices, médias, analytics (GA, Meta), bulle Limova (toute une
  // appli dans une iframe)… ne servent à rien ici et, quand un crawler
  // (Ahrefs : 133 pages d'un coup) fait tourner beaucoup de Chromium en
  // parallèle, faisaient dépasser le délai : 8 pages sur 10 repartaient en
  // coquille vide (ni H1, ni liens, ni canonique) lors d'un test.
  await state.page.setRequestInterception(true);
  state.page.on("request", (r) => {
    if (r.isInterceptResolutionHandled()) return;
    let host = "";
    try { host = new URL(r.url()).hostname; } catch { /* data:, blob: */ }
    const utile = !BLOCKED_TYPES.has(r.resourceType())
      && (host === "" || host === ownHost || ALLOWED_HOST_SUFFIXES.some((s) => host === s || host.endsWith(`.${s}`)));
    if (utile) r.continue().catch(() => {});
    else r.abort().catch(() => {});
  });
  // "domcontentloaded" puis attente du contenu (ci-dessous) plutôt que
  // "networkidle2" seul : un appel réseau qui traîne ne fait plus échouer
  // tout le rendu.
  await state.page.goto(target, { waitUntil: "domcontentloaded", timeout: 12000 });
  // "networkidle2" ne garantit pas que React a fini d'afficher la page : on
  // pouvait capturer la coquille encore vide (titre générique, ni <h1> ni
  // lien) et la servir 24h depuis le CDN comme un rendu réussi. On attend un
  // vrai contenu ; sinon on lève une erreur → repli non mis en cache, le
  // passage suivant retente.
  state.stage = "hydratation";
  await state.page.waitForSelector("#root h1, #root a", { timeout: 8000 });
  state.stage = "content";
  // Laisse arriver les données de l'API (listes d'articles, sessions…),
  // sans bloquer au-delà de 5 s.
  await state.page.waitForNetworkIdle({ idleTime: 400, timeout: 5000 }).catch(() => {});
  // Widgets tiers éventuellement injectés (bloqués, donc vides) : retirés du
  // HTML servi.
  await state.page.evaluate(() => {
    document.querySelectorAll('iframe[src*="embededChatbot"], #limova-chatbot-loader').forEach((el) => el.remove());
  }).catch(() => {});
  const html = await state.page.content();
  // Plantage React pendant le rendu (ErrorBoundary : statut « Erreur », pas
  // un code HTTP) : souvent passager (chunk JS non chargé à froid). Servi en
  // 200 et mis en cache 24h, il remplaçait la vraie page pour tous les robots
  // (vu le 2026-11-16 sur /formation-caces). On le traite comme un rendu
  // raté : repli non mis en cache, le passage suivant retente.
  const code = html.match(/<meta[^>]+name="prerender-status-code"[^>]+content="([^"]*)"/i)?.[1];
  if (code !== undefined && !/^4\d\d$/.test(code)) {
    throw new Error(`page d'erreur rendue (statut « ${code} »)`);
  }
  return html;
}

module.exports = async (req, res) => {
  const routePath = typeof req.query.path === "string" ? req.query.path : "/";
  const safePath = routePath.startsWith("/") ? routePath : `/${routePath}`;
  const target = `https://${req.headers.host}${safePath}`;

  const state = {};
  let timer;
  try {
    const html = await Promise.race([
      renderHtml(target, state),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`rendu Chromium > ${RENDER_BUDGET_MS}ms`)), RENDER_BUDGET_MS);
      }),
    ]);
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    // La SPA signale ses pages d'erreur (404...) via <meta name=
    // "prerender-status-code"> : on la traduit en vrai statut HTTP, sinon
    // toute URL inexistante ressort en 200 (soft 404) pour les crawlers.
    const statusMatch = html.match(/<meta[^>]+name="prerender-status-code"[^>]+content="(\d{3})"/i);
    const status = statusMatch ? Number(statusMatch[1]) : 200;
    // Le HTML rendu ne change pas d'une requête à l'autre pour un même
    // contenu : on laisse le CDN le servir directement aux crawlers
    // suivants pendant 24h plutôt que de relancer Chromium à chaque fois.
    // Cache plus court pour une page d'erreur (l'URL peut être créée ensuite).
    res.setHeader(
      "Cache-Control",
      status === 200
        ? "public, max-age=0, s-maxage=86400, stale-while-revalidate=604800"
        : "public, max-age=0, s-maxage=3600"
    );
    res.status(status).send(html);
  } catch (e) {
    console.warn(`[render] Échec sur ${safePath} (étape : ${state.stage}), repli sur le SPA brut :`, e.message);
    // Sans await : si Chromium est figé, fermer le navigateur peut lui aussi
    // se figer, et on ne doit plus rien bloquer à partir d'ici.
    discardBrowser();
    // ?debug=1 : renvoie l'erreur en clair au lieu du repli silencieux, pour
    // diagnostiquer un souci de lancement de Chromium sans dépendre des
    // logs Vercel.
    if (req.query.debug) {
      res.status(500).json({ stage: state.stage, error: e.message, stack: e.stack });
      return;
    }
    // Best-effort : si Chromium échoue pour une raison quelconque, on
    // renvoie quand même la page (SPA brute, non pré-rendue) en 200 — un
    // 302 ou un 504 ici ferait remonter ces pages comme "non indexables"
    // côté outils SEO. Pas de cache sur ce repli (pas de s-maxage), pour que
    // le prochain passage retente un vrai rendu.
    try {
      const fallback = await fetch(target, {
        headers: { "x-prerender-bypass": "1" },
        signal: AbortSignal.timeout(FALLBACK_FETCH_TIMEOUT_MS),
      });
      const body = await fallback.text();
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      res.status(200).send(body);
    } catch (fallbackError) {
      console.warn(`[render] Repli SPA brut également en échec sur ${safePath} :`, fallbackError.message);
      res.status(200).setHeader("Content-Type", "text/html; charset=utf-8");
      res.end("<!DOCTYPE html><html><head><title>TDL Formation</title></head><body></body></html>");
    }
  } finally {
    clearTimeout(timer);
    state.page?.close().catch(() => {});
  }
};

module.exports.config = { api: { bodyParser: false } };
