// Le domaine sans "www" redirige (308) vers celui-ci — un canonical qui
// pointe vers une URL qui redirige elle-même est un signal négatif fort
// pour Google (et ce qu'Ahrefs remonte comme "Canonical points to
// redirect" sur la quasi-totalité des pages). Toujours utiliser le domaine
// final ici.
const SITE_URL = "https://www.tdl-formation.fr";

function upsertMeta(attr, key, content) {
  let el = document.head.querySelector(`meta[${attr}="${key}"]`);
  if (!el) {
    el = document.createElement("meta");
    el.setAttribute(attr, key);
    document.head.appendChild(el);
  }
  el.setAttribute("content", content);
}

// Bloc <script type="application/ld+json"> dans le <head> (identifié par
// `id`, remplacé à chaque appel). Les robots reçoivent la page rendue par
// api/render.js, donc ce bloc figure dans le HTML qui leur est servi.
// `data` = objet ou null (retire le bloc). « < » échappé : un texte
// contenant « </script> » ne peut pas fermer la balise.
export function setJsonLd(id, data) {
  let el = document.getElementById(id);
  if (!data) {
    if (el) el.remove();
    return;
  }
  if (!el) {
    el = document.createElement("script");
    el.type = "application/ld+json";
    el.id = id;
    document.head.appendChild(el);
  }
  el.textContent = JSON.stringify(data).replace(/</g, "\\u003c");
}

// Définit titre, description et lien canonique de la page courante — même
// esprit que les `document.title = ...` déjà utilisés dans ce codebase,
// étendu pour couvrir ce que l'audit SEO signalait manquant (canonique
// dupliqué/absent sur une SPA sans rendu serveur par page).
export function setPageMeta({ title, description, path = window.location.pathname }) {
  if (title) {
    document.title = title;
    upsertMeta("property", "og:title", title);
  }
  if (description) {
    upsertMeta("name", "description", description);
    upsertMeta("property", "og:description", description);
  }
  const url = `${SITE_URL}${path}`;
  let link = document.head.querySelector('link[rel="canonical"]');
  if (!link) {
    link = document.createElement("link");
    link.setAttribute("rel", "canonical");
    document.head.appendChild(link);
  }
  link.setAttribute("href", url);
  upsertMeta("property", "og:url", url);
}
