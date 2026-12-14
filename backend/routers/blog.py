import re
import uuid
import json as _json
from fastapi import APIRouter, Depends, HTTPException, UploadFile, File
from fastapi.responses import Response

from core.database import db
from core.security import require_role
from core.storage import put_object, get_object
from core.utils import now_iso, slugify
from core.config import PUBLIC_IMAGES_API_URL, APP_NAME, ROLES_MAILBOX
from models.blog import BlogPostIn, BlogPostUpdate, BlogGenerateIn
from services.chatbot import call_ollama
from services import blog_urls

router = APIRouter(prefix="/blog", tags=["blog"])

ALLOWED_IMAGE_TYPES = {"image/jpeg", "image/png", "image/webp", "image/gif"}


@router.post("/upload-image")
async def blog_upload_image(file: UploadFile = File(...), user: dict = Depends(require_role(*ROLES_MAILBOX))):
    if file.content_type not in ALLOWED_IMAGE_TYPES:
        raise HTTPException(status_code=400, detail="Format d'image non supporté (jpg, png, webp, gif)")
    data = await file.read()
    if len(data) > 8 * 1024 * 1024:
        raise HTTPException(status_code=400, detail="Image trop volumineuse (max 8MB)")
    ext = (file.filename or "jpg").rsplit(".", 1)[-1].lower()
    filename = f"{uuid.uuid4()}.{ext}"
    # Stockage durable (même mécanisme que les documents entreprise) — le
    # disque local du serveur Render est éphémère et remis à zéro à chaque
    # déploiement, ce qui cassait silencieusement toutes les images
    # précédemment uploadées (le lien restait en base mais pointait vers un
    # fichier disparu).
    await put_object(f"{APP_NAME}/blog/{filename}", data, file.content_type)
    return {"url": f"{PUBLIC_IMAGES_API_URL}/api/blog/images/{filename}"}


@router.get("/images/{filename}")
async def blog_image(filename: str):
    """Public (pas d'authentification) — les images d'articles doivent
    s'afficher dans les balises <img> du site public comme n'importe quelle
    image statique."""
    try:
        data, content_type = await get_object(f"{APP_NAME}/blog/{filename}")
    except Exception:
        raise HTTPException(status_code=404, detail="Image introuvable")
    return Response(
        content=data,
        media_type=content_type or "image/jpeg",
        headers={"Cache-Control": "public, max-age=31536000, immutable"},
    )

SEED_ARTICLES_TOPICS = [
    {"topic": "Le CACES R489 en 2026 : guide complet sur les catégories, prix et durée", "category": "conseils", "keywords": "CACES R489, chariot élévateur, formation CACES, prix CACES"},
    {"topic": "Récupération de points de permis : tout savoir sur le stage agréé de 2 jours", "category": "conseils", "keywords": "récupération points permis, stage permis, 4 points, agréé préfecture"},
    {"topic": "Permis B accéléré : durée, coût, et déroulement chez TDL Formation", "category": "formations", "keywords": "permis B accéléré, permis voiture, auto-école Paris, code"},
    {"topic": "SSIAP 1 : devenir agent de sécurité incendie en 2026", "category": "formations", "keywords": "SSIAP 1, sécurité incendie, formation SSIAP, examen SSIAP"},
    {"topic": "Devenir chauffeur VTC : examen, carte pro et démarches administratives", "category": "formations", "keywords": "VTC, chauffeur VTC, carte professionnelle, examen VTC"},
    {"topic": "CACES R486 nacelle : catégories A, B, C — laquelle choisir ?", "category": "conseils", "keywords": "CACES R486, nacelle élévatrice, catégorie A B C, PEMP"},
    {"topic": "Auto-école à Paris : pourquoi choisir TDL Formation", "category": "seo", "keywords": "auto-école Paris, permis Paris, TDL Formation, code de la route"},
    {"topic": "Scooter électrique vs vélo électrique pour la ville : que choisir ?", "category": "kami", "keywords": "scooter électrique, vélo électrique, mobilité urbaine, KAMI STREET"},
]


def _nettoyer_donnees_structurees(doc: dict) -> None:
    """FAQ sans lignes vides ; JSON-LD libre : balise <script> retirée si
    collée avec, et JSON valide obligatoire (sinon Google l'ignore)."""
    if doc.get("faq") is not None:
        doc["faq"] = [{"question": f["question"].strip(), "reponse": f["reponse"].strip()}
                      for f in doc["faq"] if f.get("question", "").strip() and f.get("reponse", "").strip()]
    if "json_ld" in doc:
        brut = (doc.get("json_ld") or "").strip()
        brut = re.sub(r"^<script[^>]*>|</script>$", "", brut, flags=re.I).strip()
        if brut:
            try:
                _json.loads(brut)
            except ValueError as e:
                raise HTTPException(status_code=400, detail=f"JSON-LD invalide : {e}")
        doc["json_ld"] = brut or None


@router.post("/posts")
async def blog_create(payload: BlogPostIn, user: dict = Depends(require_role(*ROLES_MAILBOX))):
    # Toujours un slug propre (sans espace ni accent) : un slug saisi à la
    # main « formation vtc paris » donnait une adresse avec des espaces.
    base_slug = slugify(payload.slug or payload.title)
    slug = base_slug
    i = 2
    while await db.blog_posts.find_one({"slug": slug}):
        slug = f"{base_slug}-{i}"; i += 1
    doc = payload.model_dump()
    _nettoyer_donnees_structurees(doc)
    doc["id"] = str(uuid.uuid4())
    doc["slug"] = slug
    doc["author_id"] = user["id"]
    doc["author_name"] = user.get("name", "TDL")
    doc["views"] = 0
    doc["created_at"] = now_iso()
    doc["updated_at"] = now_iso()
    doc["published_at"] = now_iso() if payload.status == "published" else None
    await db.blog_posts.insert_one(doc)
    doc.pop("_id", None)
    blog_urls.vider_cache()
    return doc


@router.get("/posts")
async def blog_list_public(category: str = None, tag: str = None, limit: int = 50):
    q = {"status": "published"}
    if category: q["category"] = category
    if tag: q["tags"] = tag
    posts = await db.blog_posts.find(q, {"_id": 0, "content": 0}).sort("published_at", -1).to_list(500)
    # Une seule adresse par article : les doublons (même titre publié
    # plusieurs fois) n'apparaissent pas, et chaque lien pointe vers le
    # slug canonique (propre).
    _, canon = await blog_urls.table_adresses()
    par_id = {c["id"]: s for s, c in canon.items()}
    return [{**p, "slug": par_id[p["id"]]} for p in posts if p.get("id") in par_id][:limit]


@router.get("/posts/{slug}")
async def blog_get_public(slug: str):
    ailleurs = await blog_urls.destination(slug)
    if ailleurs:  # ancien article en double : le site va à la bonne adresse
        return {"redirect_path": ailleurs}
    post, canonique = await blog_urls.resoudre(slug)
    if not post:
        raise HTTPException(status_code=404, detail="Article introuvable")
    await db.blog_posts.update_one({"id": post["id"]}, {"$inc": {"views": 1}})
    post["views"] = post.get("views", 0) + 1
    post["slug"] = canonique
    from services.page_seo import formation_liee
    post["formation"] = await formation_liee(post.get("formation_id"))
    # Ancienne adresse (espaces, doublon, article renommé) : le site
    # remplace l'adresse affichée par la bonne.
    if canonique != slug:
        post["redirect_to"] = canonique
    return post


@router.get("/admin/posts")
async def blog_list_admin(user: dict = Depends(require_role(*ROLES_MAILBOX))):
    return await db.blog_posts.find({}, {"_id": 0, "content": 0}).sort("created_at", -1).to_list(500)


@router.get("/admin/posts/{post_id}")
async def blog_get_admin(post_id: str, user: dict = Depends(require_role(*ROLES_MAILBOX))):
    post = await db.blog_posts.find_one({"id": post_id}, {"_id": 0})
    if not post:
        raise HTTPException(status_code=404, detail="Article introuvable")
    return post


@router.put("/posts/{post_id}")
async def blog_update(post_id: str, payload: BlogPostUpdate, user: dict = Depends(require_role(*ROLES_MAILBOX))):
    existing = await db.blog_posts.find_one({"id": post_id}, {"_id": 0})
    if not existing:
        raise HTTPException(status_code=404, detail="Article introuvable")
    update = payload.model_dump(exclude_unset=True)
    _nettoyer_donnees_structurees(update)
    if update.get("slug"):
        update["slug"] = slugify(update["slug"])
    if "slug" in update and update["slug"] and update["slug"] != existing.get("slug"):
        if await db.blog_posts.find_one({"slug": update["slug"], "id": {"$ne": post_id}}):
            raise HTTPException(status_code=400, detail="Slug déjà utilisé")
        # L'ancienne adresse reste valable et redirige (301) vers la nouvelle.
        if existing.get("slug"):
            update["anciens_slugs"] = sorted({*(existing.get("anciens_slugs") or []), existing["slug"]} - {update["slug"]})
    update["updated_at"] = now_iso()
    if update.get("status") == "published" and not existing.get("published_at"):
        update["published_at"] = now_iso()
    await db.blog_posts.update_one({"id": post_id}, {"$set": update})
    blog_urls.vider_cache()
    return await db.blog_posts.find_one({"id": post_id}, {"_id": 0})


@router.delete("/posts/{post_id}")
async def blog_delete(post_id: str, user: dict = Depends(require_role("admin"))):
    await db.blog_posts.delete_one({"id": post_id})
    blog_urls.vider_cache()
    return {"ok": True}


@router.post("/generate")
async def blog_generate(payload: BlogGenerateIn, user: dict = Depends(require_role(*ROLES_MAILBOX))):
    system = (
        "Tu es un rédacteur SEO senior pour TDL Formation (organisme de formation français : CACES, permis, "
        "auto-école, SSIAP, VTC/Taxi) et KAMI STREET (mobilité électrique). Tu écris des articles de blog "
        f"structurés (H2/H3, listes), optimisés SEO, en français, ton {payload.tone}. "
        "Tu réponds STRICTEMENT en JSON valide avec ce format exact, sans aucun texte avant ou après :\n"
        '{"title": "...", "excerpt": "résumé 1-2 phrases", "seo_title": "...max 60 chars", '
        '"seo_description": "...max 160 chars", "tags": ["...","..."], "content": "markdown complet 600-900 mots avec H2/H3, liste, FAQ courte à la fin"}'
    )
    prompt = (
        f"Sujet : {payload.topic}\nCatégorie : {payload.category}\n"
        f"Mots-clés à intégrer : {payload.keywords or 'aucun en particulier'}\n"
        "Génère l'article en JSON strict (aucun texte hors JSON)."
    )
    try:
        text = await call_ollama([
            {"role": "system", "content": system},
            {"role": "user", "content": prompt},
        ])
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Erreur IA Ollama: {e}")
    start = text.find("{"); end = text.rfind("}")
    parsed = {}
    if start != -1 and end != -1:
        try:
            parsed = _json.loads(text[start:end + 1])
        except Exception:
            parsed = {}
    return {
        "title": parsed.get("title") or payload.topic,
        "excerpt": parsed.get("excerpt", ""),
        "content": parsed.get("content", text),
        "tags": parsed.get("tags", []),
        "seo_title": parsed.get("seo_title", parsed.get("title", payload.topic))[:60],
        "seo_description": parsed.get("seo_description", "")[:160],
        "category": payload.category,
        "status": "draft",
    }


@router.post("/seed")
async def blog_seed(user: dict = Depends(require_role("admin"))):
    results = []
    system = (
        "Tu es un rédacteur SEO senior pour TDL Formation (CACES, permis, auto-école, SSIAP, VTC) "
        "et KAMI STREET (mobilité électrique). Tu écris en français, ton professionnel et accessible. "
        "Tu réponds STRICTEMENT en JSON valide avec ce format exact, sans aucun texte avant ou après :\n"
        '{"title": "...", "excerpt": "résumé 1-2 phrases", "seo_title": "...max 60 chars", '
        '"seo_description": "...max 160 chars", "tags": ["...","..."], "content": "markdown 700-1000 mots avec H2/H3, listes, FAQ courte"}'
    )
    for t in SEED_ARTICLES_TOPICS:
        slug_guess = slugify(t["topic"])[:60]
        exists = await db.blog_posts.find_one({"slug": {"$regex": f"^{slug_guess[:30]}"}})
        if exists:
            results.append({"topic": t["topic"], "status": "skipped", "slug": exists.get("slug")})
            continue
        try:
            prompt = f"Sujet : {t['topic']}\nCatégorie : {t['category']}\nMots-clés : {t['keywords']}\nGénère l'article en JSON strict."
            text = await call_ollama([
                {"role": "system", "content": system},
                {"role": "user", "content": prompt},
            ])
            start = text.find("{"); end = text.rfind("}")
            parsed = _json.loads(text[start:end + 1]) if start != -1 and end != -1 else {}
            title = parsed.get("title") or t["topic"]
            base_slug = slugify(title)
            slug = base_slug
            i = 2
            while await db.blog_posts.find_one({"slug": slug}):
                slug = f"{base_slug}-{i}"; i += 1
            doc = {
                "id": str(uuid.uuid4()), "title": title, "slug": slug,
                "excerpt": parsed.get("excerpt", "")[:300],
                "content": parsed.get("content", text),
                "category": t["category"], "tags": parsed.get("tags", []),
                "seo_title": parsed.get("seo_title", title)[:60],
                "seo_description": parsed.get("seo_description", "")[:160],
                "status": "published", "author_id": user["id"], "author_name": user.get("name", "TDL"),
                "views": 0, "cover_image": None,
                "created_at": now_iso(), "updated_at": now_iso(), "published_at": now_iso(),
            }
            await db.blog_posts.insert_one(doc)
            results.append({"topic": t["topic"], "status": "created", "slug": slug})
        except Exception as e:
            results.append({"topic": t["topic"], "status": "error", "error": str(e)[:200]})
    return {"total": len(SEED_ARTICLES_TOPICS), "results": results}
