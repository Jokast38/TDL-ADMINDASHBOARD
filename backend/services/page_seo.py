"""HTML de départ des pages /blog/* et /formations/* (2026-12-04).

Le site est une appli React : sans ça, le HTML reçu par un navigateur
(Ctrl+U), un robot d'IA ou l'aperçu WhatsApp/LinkedIn était celui de la page
d'accueil (même titre, même description, « Veuillez activer JavaScript »).
frontend/api/page.js demande ici le <head> (titre, description, canonique,
og:image…) et le contenu de la page (titre, texte, liens cliquables,
images, FAQ, bouton « S'inscrire »), et les insère dans index.html avant de
répondre. React remplace ensuite ce contenu par la page interactive.

`page_seo(path)` -> {"status": 200|301|404, "location"?, "head_html"?, "body_html"?}
"""
import html as _html
import json
import re
from typing import Optional

from markdown_it import MarkdownIt

from core.database import db
from services import blog_urls
from services.fiches_formations import fiche

SITE = "https://www.tdl-formation.fr"
LOGO = f"{SITE}/logo-tdl.png"
IMG = f"{SITE}/tdl-image"
HERO = {
    "CACES": f"{IMG}/about-2.jpg",
    "PERMIS": f"{IMG}/banniere-stade-de-recuperation-de-points-Moyenne.jpeg",
    "AUTO_ECOLE": f"{IMG}/about-1.jpg",
    "SSIAP": f"{IMG}/banniere-formation-ssiap-inspection-equipement-incendie-Moyenne.jpeg",
    "VTC_TAXI": f"{IMG}/formation-conduite-taxi-vtc-tdl-Grande.jpeg",
    "ECSR": f"{IMG}/formation-ecsr-cours-code-route-en-sallE-Moyenne.jpeg",
    "VENTE": f"{IMG}/Formation-conseiller-de-vente-en-mobilite-Grande.jpeg",
}
EDITEUR = {"@type": "Organization", "name": "TDL Formation", "legalName": "TOP DRIVE LEARNING",
           "url": f"{SITE}/", "logo": {"@type": "ImageObject", "url": LOGO}}

_md = MarkdownIt("commonmark", {"html": True}).enable(["table", "strikethrough"])

e = _html.escape


def _abs(url: Optional[str]) -> Optional[str]:
    if not url:
        return None
    if re.match(r"^https?://", url, re.I):
        return url
    return f"{SITE}{'' if url.startswith('/') else '/'}{url}"


def markdown_html(texte: str) -> str:
    """Markdown (et HTML collé) -> HTML sûr : liens [texte](url) cliquables,
    images, titres, listes, tableaux. Retire scripts, styles, iframes,
    attributs on*, liens javascript: et images sans adresse réelle
    (ex. « ADRESSE-IMAGE-YOUTUBE » laissé dans deux articles)."""
    out = _md.render(texte or "")
    out = re.sub(r"<(script|style|iframe|object|embed|form)\b.*?</\1\s*>", "", out, flags=re.I | re.S)
    out = re.sub(r"<(script|style|iframe|object|embed|form|input|button)\b[^>]*/?>", "", out, flags=re.I)
    out = re.sub(r"\s+on[a-z]+\s*=\s*(\"[^\"]*\"|'[^']*'|[^\s>]+)", "", out, flags=re.I)
    out = re.sub(r"(href|src)\s*=\s*\"\s*javascript:[^\"]*\"", r'\1="#"', out, flags=re.I)
    out = re.sub(r"<img\b(?![^>]*\bsrc=\"(?:https?:)?/)[^>]*>", "", out, flags=re.I)
    out = re.sub(r"<img\b", '<img loading="lazy"', out, flags=re.I)
    # Liens externes : nouvel onglet ; liens absolus vers notre site : relatifs.
    out = re.sub(r'href="https?://(?:www\.)?tdl-formation\.fr(/[^"]*)?"',
                 lambda m: f'href="{m.group(1) or "/"}"', out, flags=re.I)
    out = re.sub(r'<a href="(https?://[^"]+)"', r'<a href="\1" target="_blank" rel="noopener"', out, flags=re.I)
    return out


def _jsonld(data) -> str:
    txt = json.dumps(data, ensure_ascii=False).replace("<", "\\u003c")
    return f'<script type="application/ld+json" id="article-jsonld">{txt}</script>'


def meta_description(texte: str, limite: int = 158) -> str:
    """Meta description de 150-160 caractères maximum, jamais coupée en plein
    mot (2026-12-14) : phrases entières si elles tiennent, sinon fin du
    dernier mot entier et « … »."""
    t = " ".join((texte or "").split())
    if len(t) <= limite:
        return t
    phrases, out = re.split(r"(?<=[.!?])\s+", t), ""
    for p in phrases:
        if len(out) + len(p) + (1 if out else 0) > limite:
            break
        out = f"{out} {p}" if out else p
    if len(out) >= 90:
        return out
    coupe = t[:limite - 1].rsplit(" ", 1)[0].rstrip(" ,;:—–-(")
    return coupe + "…"


def _head(*, title: str, description: str, path: str, image: Optional[str], og_type: str, jsonld=None) -> str:
    url = f"{SITE}{path}"
    image = _abs(image) or LOGO
    t, d = e(title), e(description or "")
    tags = [
        f"<title>{t}</title>",
        f'<meta name="description" content="{d}" />',
        f'<link rel="canonical" href="{e(url)}" />',
        f'<meta property="og:type" content="{og_type}" />',
        '<meta property="og:site_name" content="TDL Formation" />',
        '<meta property="og:locale" content="fr_FR" />',
        f'<meta property="og:title" content="{t}" />',
        f'<meta property="og:description" content="{d}" />',
        f'<meta property="og:url" content="{e(url)}" />',
        f'<meta property="og:image" content="{e(image)}" />',
        f'<meta property="og:image:alt" content="{t}" />',
        '<meta name="twitter:card" content="summary_large_image" />',
        f'<meta name="twitter:title" content="{t}" />',
        f'<meta name="twitter:description" content="{d}" />',
        f'<meta name="twitter:image" content="{e(image)}" />',
    ]
    if jsonld:
        tags.append(_jsonld(jsonld))
    return "\n".join(tags)


NAV = (
    '<header style="border-bottom:1px solid #e5e7eb;padding:12px 24px"><nav style="max-width:768px;margin:auto;'
    'display:flex;gap:16px;flex-wrap:wrap;font-family:system-ui,sans-serif">'
    '<a href="/"><strong>TDL Formation</strong></a><a href="/formations">Formations</a><a href="/blog">Blog</a>'
    '<a href="/faq">FAQ</a><a href="/contact">Contact</a><a href="/inscription">Inscription</a></nav></header>'
)
PIED = (
    '<footer style="border-top:1px solid #e5e7eb;padding:16px 24px;font-family:system-ui,sans-serif">'
    '<p>TDL Formation — TOP DRIVE LEARNING, 59 avenue Joffre, 93800 Épinay-sur-Seine · 27 Place Saint-Médard, 60100 Creil</p>'
    '<p><a href="/mentions-legales">Mentions légales</a> · <a href="/politique-de-confidentialite">'
    'Politique de confidentialité</a></p></footer>'
)
MAIN = '<main style="max-width:768px;margin:auto;padding:24px;font-family:system-ui,sans-serif;line-height:1.6">'


def _bouton(href: str, texte: str) -> str:
    return (f'<p><a href="{e(href)}" data-ssr-cta style="display:inline-block;background:#d4af37;color:#000;'
            f'padding:12px 24px;border-radius:6px;font-weight:600;text-decoration:none">{e(texte)}</a></p>')


def _date_fr(iso: Optional[str]) -> str:
    mois = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre",
            "octobre", "novembre", "décembre"]
    m = re.match(r"(\d{4})-(\d{2})-(\d{2})", iso or "")
    return f"{int(m.group(3))} {mois[int(m.group(2)) - 1]} {m.group(1)}" if m else ""


async def formation_liee(formation_id: Optional[str]) -> Optional[dict]:
    if not formation_id:
        return None
    f = await db.formations.find_one({"id": formation_id, "active": True}, {"_id": 0, "id": 1, "slug": 1, "title": 1})
    if not f:
        return None
    return {"id": f["id"], "title": f.get("title"), "url": f"/formations/{f.get('slug') or f['id']}"}


async def _page_article(slug: str) -> dict:
    ailleurs = await blog_urls.destination(slug)
    if ailleurs:
        return {"status": 301, "location": ailleurs}
    post, canon = await blog_urls.resoudre(slug)
    if not post:
        return {"status": 404}
    if canon != slug:
        return {"status": 301, "location": f"/blog/{canon}"}
    path = f"/blog/{canon}"
    titre = post.get("title") or ""
    description = post.get("seo_description") or post.get("excerpt") or ""
    image = post.get("cover_image") or HERO["VTC_TAXI"]
    faq = [f for f in (post.get("faq") or []) if (f.get("question") or "").strip() and (f.get("reponse") or "").strip()]
    jour = (post.get("published_at") or post.get("created_at") or "")[:10]
    libre = None
    if (post.get("json_ld") or "").strip():
        try:
            libre = json.loads(post["json_ld"])
        except ValueError:
            libre = None
    graph = [{
        "@type": "Article", "headline": post.get("seo_title") or titre, "description": description,
        "datePublished": jour, "dateModified": (post.get("updated_at") or "")[:10] or jour, "inLanguage": "fr-FR",
        "author": {"@type": "Organization", "name": "TDL Formation", "url": f"{SITE}/"}, "publisher": EDITEUR,
        "image": _abs(image), "mainEntityOfPage": f"{SITE}{path}",
    }]
    if faq:
        graph.append({"@type": "FAQPage", "mainEntity": [
            {"@type": "Question", "name": f["question"].strip(),
             "acceptedAnswer": {"@type": "Answer", "text": f["reponse"].strip()}} for f in faq]})
    head = _head(title=f"{post.get('seo_title') or titre} — TDL Formation", description=description, path=path,
                 image=image, og_type="article", jsonld=libre or {"@context": "https://schema.org", "@graph": graph})

    formation = await formation_liee(post.get("formation_id"))
    corps = [NAV, MAIN, '<article>', '<p><a href="/blog">← Tous les articles</a></p>', f"<h1>{e(titre)}</h1>"]
    if post.get("excerpt"):
        corps.append(f"<p><strong>{e(post['excerpt'])}</strong></p>")
    if jour:
        corps.append(f'<p><time datetime="{e(jour)}">Publié le {_date_fr(jour)}</time></p>')
    corps.append(f'<img src="{e(_abs(image))}" alt="{e(titre)}" style="max-width:100%;height:auto" />')
    corps.append(markdown_html(post.get("content") or ""))
    if faq:
        corps.append("<section><h2>Questions fréquentes</h2>")
        for f in faq:
            corps.append(f"<h3>{e(f['question'].strip())}</h3>{markdown_html(f['reponse'].strip())}")
        corps.append("</section>")
    if formation:
        corps.append(f"<section><h2>{e(formation['title'])}</h2>")
        corps.append(_bouton(formation["url"], "S'inscrire"))
        corps.append("</section>")
    else:
        corps.append(_bouton("/formations", "Voir les formations"))
    corps.append("</article>")
    _, canon_tous = await blog_urls.table_adresses()
    autres = sorted((c for s, c in canon_tous.items() if s != canon),
                    key=lambda c: c.get("published_at") or "", reverse=True)[:6]
    if autres:
        corps.append("<aside><h2>À lire aussi</h2><ul>")
        corps += [f'<li><a href="/blog/{e(c["slug_canonique"])}">{e(c.get("title") or "")}</a></li>' for c in autres]
        corps.append("</ul></aside>")
    corps += ["</main>", PIED]
    return {"status": 200, "head_html": head, "body_html": "".join(corps)}


# Formule Silver de la VTC en ligne (10/12/2026) : vendue sur formationvtc.fr,
# donc pas dans formation.formules, mais affichée avec les autres.
SILVER_VTC = {"cle": "silver", "libelle": "Silver", "prix": 199}


def _formules_affichees(f: dict) -> list:
    formules = [x for x in (f.get("formules") or []) if x.get("prix")]
    if f.get("slug") == "formation-vtc-en-ligne":
        formules = [SILVER_VTC] + [x for x in formules if x.get("cle") != "silver"]
    return formules


def _prix(f: dict) -> str:
    formules = _formules_affichees(f)
    if formules:
        return " · ".join(f"{e(x.get('libelle') or '')} : {x['prix']:g} €" for x in formules)
    return f"{f['price']:g} €" if f.get("price") else ""


async def _page_formation(ident: str) -> dict:
    formations = await db.formations.find({"active": True}, {"_id": 0}).to_list(500)
    f = next((x for x in formations if x.get("slug") == ident), None) \
        or next((x for x in formations if x.get("id") == ident), None)
    if not f:
        return {"status": 404}
    canon = f.get("slug") or f["id"]
    if canon != ident:
        return {"status": 301, "location": f"/formations/{canon}"}
    path = f"/formations/{canon}"
    contenu = fiche(canon)
    if contenu:
        return _page_fiche(f, contenu, path)
    titre = f.get("title") or ""
    desc_txt = re.sub(r"[#*_>\[\]`]|\(https?://[^)]*\)", "", f.get("description") or "")
    description = meta_description(desc_txt) or \
        f"{titre} — formation professionnelle chez TDL Formation, Épinay-sur-Seine (93) et Creil (60)."
    image = f.get("image_url") or HERO.get(f.get("category")) or HERO["VTC_TAXI"]
    cours = {"@context": "https://schema.org", "@type": "Course", "name": titre, "description": description,
             "provider": EDITEUR, "url": f"{SITE}{path}", "inLanguage": "fr-FR", "image": _abs(image)}
    if _formules_affichees(f):
        cours["offers"] = [{"@type": "Offer", "name": x.get("libelle"), "price": x["prix"], "priceCurrency": "EUR",
                            "category": "Paid", "url": f"{SITE}{path}"} for x in _formules_affichees(f)]
    elif f.get("price"):
        cours["offers"] = {"@type": "Offer", "price": f["price"], "priceCurrency": "EUR", "category": "Paid",
                           "url": f"{SITE}{path}"}
    head = _head(title=f"{titre} — TDL Formation", description=description, path=path, image=image,
                 og_type="website", jsonld=cours)
    corps = [NAV, MAIN, '<p><a href="/formations">← Toutes les formations</a></p>', f"<h1>{e(titre)}</h1>",
             f'<img src="{e(_abs(image))}" alt="{e(titre)}" style="max-width:100%;height:auto" />',
             markdown_html(f.get("description") or "")]
    infos = []
    if f.get("duration_hours"):
        infos.append(f"<li>Durée : {int(f['duration_hours'])} heures</li>")
    if _prix(f):
        infos.append(f"<li>Tarif : {_prix(f)}</li>")
    if f.get("cpf_eligible"):
        infos.append("<li>Éligible au CPF</li>")
    if f.get("diplome"):
        infos.append(f"<li>Diplôme : {e(f['diplome'])}</li>")
    infos.append("<li>Lieux : Épinay-sur-Seine (93) et Creil (60)</li>")
    corps.append(f"<ul>{''.join(infos)}</ul>")
    corps.append(_bouton(f"/inscription?formation={f['id']}", "S'inscrire"))
    autres = [x for x in formations if x.get("category") == f.get("category") and x["id"] != f["id"]][:3]
    if autres:
        corps.append("<aside><h2>Formations proches</h2><ul>")
        corps += [f'<li><a href="/formations/{e(x.get("slug") or x["id"])}">{e(x.get("title") or "")}</a></li>'
                  for x in autres]
        corps.append("</ul></aside>")
    corps += ["</main>", PIED]
    return {"status": 200, "head_html": head, "body_html": "".join(corps)}


def _page_fiche(f: dict, c: dict, path: str) -> dict:
    """Fiche rédigée (services/fiches_formations.py) : mêmes titre,
    description, textes, programme, examen, prix et FAQ que la page React,
    avec les données structurées Course + fil d'Ariane + FAQ des maquettes."""
    seo = c.get("seo") or {}
    titre_page = seo.get("title") or f"{c.get('h1') or f.get('title')} — TDL Formation"
    description = seo.get("description") or meta_description(c.get("lead") or "")
    image = f.get("image_url") or HERO.get(f.get("category")) or HERO["VTC_TAXI"]
    h1 = " ".join(x for x in (c.get("h1"), c.get("h1Suffix")) if x)
    cours = {"@type": "Course", "name": c.get("h1") or f.get("title"), "description": description,
             "provider": EDITEUR, "url": f"{SITE}{path}", "inLanguage": "fr-FR", "image": _abs(image)}
    if _formules_affichees(f):
        cours["offers"] = [{"@type": "Offer", "name": x.get("libelle"), "price": x["prix"], "priceCurrency": "EUR",
                            "category": "Paid", "url": f"{SITE}{path}"} for x in _formules_affichees(f)]
    elif f.get("price"):
        cours["offers"] = {"@type": "Offer", "price": f["price"], "priceCurrency": "EUR", "category": "Paid",
                           "url": f"{SITE}{path}"}
    cours["hasCourseInstance"] = [{"@type": "CourseInstance", "courseMode": "Onsite", "location": {
        "@type": "Place", "name": "TDL Formation Épinay-sur-Seine",
        "address": "59 Avenue Joffre, 93800 Épinay-sur-Seine"}}]
    # Creil seulement pour les fiches qui l'annoncent (pas la VTC en ligne) ;
    # champ « centres » prioritaire (CACES = Épinay seul, Ayoub 22/12).
    if ("creil" in c["centres"]) if c.get("centres") else ("creil" in f"{c.get('h1Suffix') or ''} {seo.get('title') or ''}".lower()):
        cours["hasCourseInstance"].append({"@type": "CourseInstance", "courseMode": "Onsite", "location": {
            "@type": "Place", "name": "TDL Formation Creil", "address": "27 Place Saint-Médard, 60100 Creil"}})
    ariane = c.get("breadcrumb") or []
    faq = [q for q in (c.get("faq") or []) if q.get("q") and q.get("a")]
    graph = [cours, {"@type": "BreadcrumbList", "itemListElement": [
        {"@type": "ListItem", "position": i + 1, "name": b.get("label"),
         "item": f"{SITE}{b['href']}" if b.get("href") else f"{SITE}{path}"} for i, b in enumerate(ariane)]}]
    if faq:
        graph.append({"@type": "FAQPage", "mainEntity": [
            {"@type": "Question", "name": q["q"], "acceptedAnswer": {"@type": "Answer", "text": q["a"]}} for q in faq]})
    head = _head(title=titre_page, description=description, path=path, image=image, og_type="website",
                 jsonld={"@context": "https://schema.org", "@graph": graph})

    corps = [NAV, MAIN]
    if ariane:
        corps.append("<nav aria-label=\"Fil d'Ariane\"><p>" + " › ".join(
            f'<a href="{e(b["href"])}">{e(b["label"])}</a>' if b.get("href") else e(b.get("label") or "")
            for b in ariane) + "</p></nav>")
    corps.append(f"<h1>{e(h1)}</h1>")
    if c.get("lead"):
        corps.append(f"<p><strong>{e(c['lead'])}</strong></p>")
    faits = [x for x in (c.get("facts") or []) if x.get("label") and x.get("value")]
    if f.get("price") and not f.get("formules"):
        # Le prix suit la base, même si la fiche rédigée n'a pas été mise à jour.
        tarif = f"{f['price']:,.0f} € TTC".replace(",", "\u202f")
        faits = [{**x, "value": tarif} if x["label"] == "Tarif" else x for x in faits]
    if f.get("diplome") and not any(x["label"] == "Diplôme" for x in faits):
        faits.append({"label": "Diplôme", "value": f["diplome"]})
    if faits:
        corps.append("<ul>" + "".join(f"<li>{e(x['label'])} : {e(x['value'])}</li>" for x in faits) + "</ul>")
    corps.append(_bouton(f"/inscription?formation={f['id']}", "Je m'inscris"))
    corps.append(f"<h2>{e(c.get('presentationTitle') or 'Présentation de la formation')}</h2>")
    corps += [f"<p>{e(p)}</p>" for p in c.get("presentation") or []]
    if c.get("steps"):
        corps.append(f"<h2>{e(c.get('stepsTitle') or 'Votre parcours, de l’inscription à la carte pro')}</h2><ol>")
        corps += [f"<li><strong>{e(s.get('title') or '')}</strong> — {e(s.get('detail') or '')}</li>"
                  for s in c["steps"]]
        corps.append("</ol>")
    req = c.get("requirements") or {}
    if req.get("access") or req.get("documents"):
        corps.append("<h2>Conditions d'accès et dossier d'inscription</h2>")
        if req.get("access"):
            corps.append("<h3>Conditions d'accès</h3><ul>" + "".join(f"<li>{e(x)}</li>" for x in req["access"]) + "</ul>")
        if req.get("documents"):
            corps.append("<h3>Pièces à fournir</h3><ul>" + "".join(f"<li>{e(x)}</li>" for x in req["documents"]) + "</ul>")
    if c.get("modules"):
        corps.append(f"<h2>{e(c.get('modulesTitle') or 'Programme de la formation')}</h2>")
        for m in c["modules"]:
            corps.append(f"<h3>{e(m.get('title') or '')}{' (' + e(m['hours']) + ')' if m.get('hours') else ''}</h3>")
            corps.append("<ul>" + "".join(f"<li>{e(p)}</li>" for p in m.get("points") or []) + "</ul>")
    exam = c.get("exam")
    if exam and exam.get("rows"):
        entetes = exam.get("headers") or ["Épreuve", "Matière", "Durée", "Coef."]
        corps.append(f"<h2>{e(c.get('examTitle') or 'Les épreuves de l’examen')}</h2><table><thead><tr>"
                     + "".join(f"<th>{e(h)}</th>" for h in entetes) + "</tr></thead><tbody>")
        corps += [f"<tr><td>{e(r.get('code') or '')}</td><td>{e(r.get('subject') or '')}</td>"
                  f"<td>{e(r.get('duration') or '')}</td><td>{e(r.get('coef') or '')}</td></tr>" for r in exam["rows"]]
        corps.append("</tbody></table>")
        corps += [f"<p>{e(n)}</p>" for n in exam.get("notes") or []]
        if exam.get("source"):
            corps.append(f"<p><small>{e(exam['source'])}</small></p>")
    prix = c.get("pricing")
    if prix and prix.get("rows"):
        corps.append(f"<h2>{e(c.get('h1') or '')} : les prix</h2>")
        corps += [f"<p>{e(p)}</p>" for p in prix.get("intro") or []]
        corps.append("<ul>")
        for r in prix["rows"]:
            nom = f"{e(r.get('name') or '')} ({e(r.get('sub') or '')})" if r.get("sub") else e(r.get("name") or "")
            lien = r.get("href") or ""
            if lien.startswith("/"):
                nom = f'<a href="{e(lien)}">{nom}</a>'
            corps.append(f"<li>{nom} : {e(r.get('price') or '')}</li>")
        corps.append("</ul>")
        if prix.get("note"):
            corps.append(f"<p>{e(prix['note'])}</p>")
    if c.get("financing"):
        corps.append(f"<h2>{e(c.get('financingTitle') or 'Financer votre formation')}</h2><ul>")
        corps += [f"<li><strong>{e(x.get('title') or '')}</strong> : {e(x.get('text') or '')}</li>" for x in c["financing"]]
        corps.append("</ul>")
    hand = c.get("handicap") or {}
    if hand.get("text"):
        corps.append(f"<h2>Accessibilité</h2><p>{e(hand['text'])}</p>")
        if hand.get("contact"):
            corps.append(f"<p>{e(hand['contact'])}</p>")
    if faq:
        corps.append(f"<section><h2>{e(c.get('faqTitle') or 'Questions fréquentes')}</h2>")
        corps += [f"<h3>{e(q['q'])}</h3><p>{e(q['a'])}</p>" for q in faq]
        corps.append("</section>")
    if c.get("related"):
        corps.append("<aside><h2>Voir aussi</h2><ul>")
        corps += [f'<li><a href="{e(r["href"])}">{e(r.get("label") or "")}</a></li>' for r in c["related"] if r.get("href")]
        corps.append("</ul></aside>")
    corps += ["</main>", PIED]
    return {"status": 200, "head_html": head, "body_html": "".join(corps)}


async def page_seo(path: str) -> dict:
    from urllib.parse import unquote
    chemin = unquote((path or "").split("?")[0].split("#")[0]).rstrip("/")
    m = re.fullmatch(r"/blog/(.+)", chemin)
    if m:
        return await _page_article(m.group(1))
    m = re.fullmatch(r"/formations/([^/]+)", chemin)
    if m:
        return await _page_formation(m.group(1))
    return {"status": 404}
