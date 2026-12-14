/* Google Analytics pour les pages HTML autonomes (hors application React),
 * ex. /2-formation-vtc.html et les pages pré-rendues du collègue (2026-12-14).
 * Même tag unique que le site (ID lu dans Paramètres via l'API, jamais un
 * second tag), même consentement (clé localStorage « tdl_cookie_consent »,
 * partagée avec le bandeau du site), mêmes conversions :
 *   - formulaire_inscription : envoi réussi vers /api/inscriptions
 *   - appel : clic sur un lien tel:
 * À inclure une fois par page : <script src="/ga-tdl.js" defer></script>
 */
(function () {
  if (window.__gaTdl) return;
  window.__gaTdl = true;
  var KEY = "tdl_cookie_consent";
  var API = "https://api.tdl-formation.fr/api/public/site-config";
  var gaId = null;

  function consent() {
    try { return JSON.parse(localStorage.getItem(KEY) || "null"); } catch (e) { return null; }
  }
  function charger() {
    var c = consent();
    if (!gaId || !c || !c.analytics || document.getElementById("ga4-tag")) return;
    var s = document.createElement("script");
    s.id = "ga4-tag"; s.async = true;
    s.src = "https://www.googletagmanager.com/gtag/js?id=" + gaId;
    document.head.appendChild(s);
    window.dataLayer = window.dataLayer || [];
    window.gtag = window.gtag || function () { window.dataLayer.push(arguments); };
    window.gtag("js", new Date());
    window.gtag("config", gaId);
  }
  function evenement(nom, params) {
    var c = consent();
    if (!c || !c.analytics || typeof window.gtag !== "function") return;
    try { window.gtag("event", nom, Object.assign({ page_path: location.pathname }, params || {})); } catch (e) { /* jamais bloquant */ }
  }

  // Bandeau minimal si le visiteur n'a encore rien choisi (CNIL : rien avant accord).
  function bandeau() {
    if (consent() || document.getElementById("tdl-consent")) return;
    var b = document.createElement("div");
    b.id = "tdl-consent";
    b.setAttribute("style", "position:fixed;left:12px;right:12px;bottom:12px;z-index:99999;background:#0a0a0a;color:#fff;" +
      "padding:14px 16px;border-radius:10px;font:14px/1.4 system-ui,sans-serif;display:flex;flex-wrap:wrap;gap:10px;align-items:center;justify-content:space-between");
    b.innerHTML = '<span>Nous utilisons des cookies de mesure d\'audience pour améliorer le site. ' +
      '<a href="/politique-de-confidentialite" style="color:#fff;text-decoration:underline">En savoir plus</a></span>' +
      '<span style="display:flex;gap:8px"><button data-v="0" style="background:transparent;color:#fff;border:1px solid #fff;border-radius:6px;padding:6px 12px;cursor:pointer">Refuser</button>' +
      '<button data-v="1" style="background:#fff;color:#0a0a0a;border:0;border-radius:6px;padding:6px 12px;cursor:pointer">Accepter</button></span>';
    b.addEventListener("click", function (ev) {
      var v = ev.target && ev.target.getAttribute && ev.target.getAttribute("data-v");
      if (v === null || v === undefined) return;
      var ok = v === "1";
      try { localStorage.setItem(KEY, JSON.stringify({ necessary: true, analytics: ok, marketing: ok, date: new Date().toISOString() })); } catch (e) { /* ignore */ }
      b.remove();
      charger();
    });
    document.body.appendChild(b);
  }

  // Conversion « appel » : tout clic sur un numéro.
  document.addEventListener("click", function (ev) {
    var a = ev.target && ev.target.closest && ev.target.closest('a[href^="tel:"]');
    if (a) evenement("appel", { phone_number: a.getAttribute("href").slice(4) });
  }, true);

  // Conversion « formulaire_inscription » : envoi réussi vers /api/inscriptions.
  if (typeof window.fetch === "function") {
    var fetchOrigine = window.fetch;
    window.fetch = function (url, opts) {
      var p = fetchOrigine.apply(this, arguments);
      try {
        var u = String(url && url.url ? url.url : url);
        if (u.indexOf("/api/inscriptions") !== -1 && (!opts || String(opts.method || "GET").toUpperCase() === "POST")) {
          p.then(function (r) { if (r && r.ok) evenement("formulaire_inscription", { form_type: "page_formation" }); }, function () {});
        }
      } catch (e) { /* ignore */ }
      return p;
    };
  }

  var xhr = new XMLHttpRequest();
  xhr.open("GET", API);
  xhr.onload = function () {
    try { gaId = (JSON.parse(xhr.responseText) || {}).google_analytics_id || null; } catch (e) { gaId = null; }
    charger();
  };
  xhr.send();
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", bandeau); else bandeau();
})();
