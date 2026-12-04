import os
from fastapi import APIRouter
from fastapi.responses import Response

from core.database import db
from core.utils import now_iso

router = APIRouter(tags=["health"])


@router.get("/")
async def root():
    return {"service": "TDL Formation API", "status": "ok"}


@router.get("/public/site-config")
async def public_site_config():
    s = await db.settings.find_one({"id": "global"}, {"_id": 0}) or {}
    return {
        "google_analytics_id": s.get("google_analytics_id", ""),
        "plausible_domain": s.get("plausible_domain", ""),
        "meta_pixel_id": s.get("meta_pixel_id", ""),
    }


@router.get("/sitemap.xml")
async def sitemap():
    s = await db.settings.find_one({"id": "global"}, {"_id": 0}) or {}
    base = (s.get("public_base_url") or os.environ.get("PUBLIC_BASE_URL") or "").rstrip("/")
    if not base:
        base = "https://www.tdl-formation.fr"
    # Toutes les pages publiques réellement indexables (voir les routes
    # publiques déclarées dans frontend/src/App.js) — le sitemap n'en listait
    # auparavant que 3, ce qui limitait la découverte des landings marketing,
    # de la fiche formation dédiée et des pages légales par les moteurs.
    urls = [
        {"loc": f"{base}/", "priority": "1.0", "changefreq": "weekly"},
        {"loc": f"{base}/formations", "priority": "0.9", "changefreq": "weekly"},
        {"loc": f"{base}/inscription", "priority": "0.8", "changefreq": "monthly"},
        {"loc": f"{base}/blog", "priority": "0.8", "changefreq": "weekly"},
        # /stage-recuperation-points (landing de campagne) déclare pour canonical
        # /formations/recuperation-points-de-permis : elle n'a rien à faire dans
        # le sitemap, qui ne doit lister que des URLs canoniques.
        {"loc": f"{base}/offre-fidelite", "priority": "0.6", "changefreq": "monthly"},
        {"loc": f"{base}/formation-ssiap", "priority": "0.7", "changefreq": "monthly"},
        {"loc": f"{base}/formation-taxi", "priority": "0.7", "changefreq": "monthly"},
        {"loc": f"{base}/formation-vtc", "priority": "0.7", "changefreq": "monthly"},
        {"loc": f"{base}/formation-caces", "priority": "0.7", "changefreq": "monthly"},
        {"loc": f"{base}/mobilite-taxi", "priority": "0.6", "changefreq": "monthly"},
        {"loc": f"{base}/passerelle-taxi-banlieue-parisien", "priority": "0.6", "changefreq": "monthly"},
        # /kami-street redirige (301) vers kamistreet.fr : pas une page du site.
        {"loc": f"{base}/faq", "priority": "0.5", "changefreq": "monthly"},
        {"loc": f"{base}/contact", "priority": "0.5", "changefreq": "monthly"},
        {"loc": f"{base}/mentions-legales", "priority": "0.2", "changefreq": "yearly"},
        {"loc": f"{base}/politique-de-confidentialite", "priority": "0.2", "changefreq": "yearly"},
    ]
    # Une adresse par article (2026-12-04) : slug propre, sans les doublons
    # ni les anciennes adresses (qui redirigent en 301), voir blog_urls.
    from services.blog_urls import table_adresses
    _, canon = await table_adresses()
    for slug, p in sorted(canon.items(), key=lambda kv: kv[1].get("published_at") or "", reverse=True):
        lastmod = p.get("updated_at") or p.get("published_at") or now_iso()
        urls.append({
            "loc": f"{base}/blog/{slug}",
            "lastmod": lastmod.split("T")[0] if isinstance(lastmod, str) else str(lastmod),
            "priority": "0.7", "changefreq": "monthly"
        })
    # Fiche formation dédiée (/formations/{slug}, description complète +
    # schema) plutôt que l'URL du tunnel d'inscription — c'est la page de
    # contenu que Google doit indexer, pas le formulaire de conversion. Le
    # slug (mot-clé lisible) est préféré à l'UUID brut, meilleur pour le
    # référencement ; repli sur l'id pour les formations créées avant l'ajout
    # de ce champ et pas encore ré-enregistrées.
    formations = await db.formations.find({"active": True}, {"_id": 0, "id": 1, "slug": 1}).to_list(500)
    for f in formations:
        urls.append({"loc": f"{base}/formations/{f.get('slug') or f['id']}", "priority": "0.6", "changefreq": "monthly"})
    xml = ['<?xml version="1.0" encoding="UTF-8"?>', '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">']
    vues = set()
    for u in urls:
        if u["loc"] in vues:  # jamais deux fois la même adresse
            continue
        vues.add(u["loc"])
        xml.append("  <url>")
        for k, v in u.items():
            xml.append(f"    <{k}>{v}</{k}>")
        xml.append("  </url>")
    xml.append("</urlset>")
    return Response(content="\n".join(xml), media_type="application/xml")


@router.get("/public/page-seo")
async def public_page_seo(path: str):
    """<head> et contenu HTML de départ d'une page /blog/* ou /formations/*,
    insérés par frontend/api/page.js dans index.html (voir page_seo)."""
    from services.page_seo import page_seo
    return await page_seo(path)


@router.get("/robots.txt")
async def robots():
    s = await db.settings.find_one({"id": "global"}, {"_id": 0}) or {}
    base = (s.get("public_base_url") or "https://www.tdl-formation.fr").rstrip("/")
    body = f"""User-agent: *
Allow: /
Disallow: /admin
Disallow: /api
Disallow: /login
Disallow: /espace-eleve

Sitemap: {base}/sitemap.xml
"""
    return Response(content=body, media_type="text/plain")
