"""Images du blog / des formations : stockées sur Supabase (core/storage.py),
adresse publique sur api.tdl-formation.fr (2026-12-14) — routers/blog.py."""
import asyncio
import io
import os
import sys

import pytest
from fastapi import HTTPException, UploadFile
from starlette.datastructures import Headers

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from routers import blog  # noqa: E402

ADMIN = {"id": "a", "role": "admin"}


def _fichier(data: bytes, ct: str, nom: str = "photo.jpg") -> UploadFile:
    return UploadFile(file=io.BytesIO(data), filename=nom, headers=Headers({"content-type": ct}))


def test_upload_puis_lecture(monkeypatch):
    store = {}

    async def put(path, data, ct):
        store[path] = (data, ct)
        return {"path": path}

    async def get(path):
        return store[path]
    monkeypatch.setattr(blog, "put_object", put)
    monkeypatch.setattr(blog, "get_object", get)
    out = asyncio.run(blog.blog_upload_image(_fichier(b"\xff\xd8jpeg", "image/jpeg"), ADMIN))
    assert out["url"].startswith("https://api.tdl-formation.fr/api/blog/images/") and out["url"].endswith(".jpg")
    nom = out["url"].rsplit("/", 1)[-1]
    assert list(store) == [f"{blog.APP_NAME}/blog/{nom}"]
    rep = asyncio.run(blog.blog_image(nom))
    assert rep.body == b"\xff\xd8jpeg" and rep.media_type == "image/jpeg"
    assert "immutable" in rep.headers["cache-control"]


def test_upload_refuse_mauvais_type_et_trop_gros():
    with pytest.raises(HTTPException):
        asyncio.run(blog.blog_upload_image(_fichier(b"%PDF", "application/pdf", "a.pdf"), ADMIN))
    with pytest.raises(HTTPException):
        asyncio.run(blog.blog_upload_image(_fichier(b"0" * (8 * 1024 * 1024 + 1), "image/png", "a.png"), ADMIN))
