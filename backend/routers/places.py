import json
import logging

import httpx
from fastapi import APIRouter, Depends, HTTPException

from core.security import get_current_user
from core.config import GOOGLE_PLACES_API_KEY

router = APIRouter(prefix="/places", tags=["places"])

AUTOCOMPLETE_URL = "https://maps.googleapis.com/maps/api/place/autocomplete/json"
DETAILS_URL = "https://maps.googleapis.com/maps/api/place/details/json"
# API Adresse de l'État (Base Adresse Nationale) : gratuite, sans clé, toutes
# les adresses de France. Source principale depuis le 2026-12-04 : Google
# refusait toutes les demandes (« REQUEST_DENIED », facturation non activée
# sur le projet Google Cloud) et le champ Adresse ne proposait plus rien.
BAN_URLS = ["https://data.geopf.fr/geocodage/search", "https://api-adresse.data.gouv.fr/search/"]
BAN_PREFIX = "ban:"
logger = logging.getLogger(__name__)


async def _ban_autocomplete(texte: str) -> list:
    async with httpx.AsyncClient(timeout=6) as client:
        for url in BAN_URLS:
            try:
                resp = await client.get(url, params={"q": texte, "limit": 6, "autocomplete": 1})
                resp.raise_for_status()
                out = []
                for f in resp.json().get("features", []):
                    p = f.get("properties") or {}
                    if not p.get("label"):
                        continue
                    # Tout ce qu'il faut pour /details est dans l'identifiant :
                    # pas de second appel réseau.
                    ident = json.dumps({"a": p["label"], "v": p.get("city") or ""}, ensure_ascii=False)
                    out.append({"place_id": BAN_PREFIX + ident, "description": p["label"]})
                return out
            except Exception as e:  # essaie l'adresse suivante
                logger.warning(f"API Adresse indisponible ({url}) : {e}")
    raise RuntimeError("API Adresse indisponible")


@router.get("/autocomplete")
async def places_autocomplete(input: str, session_token: str = "", user: dict = Depends(get_current_user)):
    """Suggestions d'adresses pour le champ Adresse des formulaires admin :
    API Adresse de l'État d'abord, Google Places en secours (clé côté
    serveur, jamais exposée au navigateur)."""
    if not input or len(input.strip()) < 3:
        return {"predictions": []}
    try:
        return {"predictions": await _ban_autocomplete(input.strip())}
    except RuntimeError:
        pass
    if not GOOGLE_PLACES_API_KEY:
        raise HTTPException(status_code=503, detail="Suggestions d'adresses indisponibles")
    try:
        async with httpx.AsyncClient(timeout=10) as client:
            resp = await client.get(AUTOCOMPLETE_URL, params={
                "input": input,
                "language": "fr",
                "components": "country:fr",
                "sessiontoken": session_token or "no-session",
                "key": GOOGLE_PLACES_API_KEY,
            })
        payload = resp.json()
        if payload.get("status") not in ("OK", "ZERO_RESULTS"):
            raise RuntimeError(payload.get("status") or "unknown_error")
        return {
            "predictions": [
                {"place_id": p["place_id"], "description": p["description"]}
                for p in payload.get("predictions", [])
            ]
        }
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"Erreur Google Places: {e}")


@router.get("/details")
async def places_details(place_id: str, session_token: str = "", user: dict = Depends(get_current_user)):
    """Détails d'une adresse sélectionnée (adresse formatée + ville) — deuxième
    étape de l'autocomplétion, après /places/autocomplete."""
    if place_id.startswith(BAN_PREFIX):
        try:
            d = json.loads(place_id[len(BAN_PREFIX):])
            return {"formatted_address": d.get("a", ""), "ville": d.get("v", "")}
        except ValueError:
            raise HTTPException(status_code=400, detail="Adresse invalide")
    if not GOOGLE_PLACES_API_KEY:
        raise HTTPException(status_code=503, detail="Google Places non configuré (clé API manquante)")
    try:
        async with httpx.AsyncClient(timeout=10) as client:
            resp = await client.get(DETAILS_URL, params={
                "place_id": place_id,
                "fields": "formatted_address,address_component",
                "language": "fr",
                "sessiontoken": session_token or "no-session",
                "key": GOOGLE_PLACES_API_KEY,
            })
        payload = resp.json()
        if payload.get("status") != "OK":
            raise RuntimeError(payload.get("status") or "unknown_error")
        result = payload["result"]
        components = result.get("address_components", [])
        ville = next(
            (c["long_name"] for c in components if "locality" in c.get("types", [])),
            next((c["long_name"] for c in components if "postal_town" in c.get("types", [])), ""),
        )
        return {"formatted_address": result.get("formatted_address", ""), "ville": ville}
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"Erreur Google Places: {e}")
