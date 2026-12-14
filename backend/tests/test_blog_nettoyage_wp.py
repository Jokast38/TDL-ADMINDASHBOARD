"""Nettoyage des articles importés de WordPress — services/blog_nettoyage_wp.py."""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from services import blog_nettoyage_wp as nw  # noqa: E402

H = "sandybrown-badger-274857.hostingersite.com"


def test_liens_images_et_blog_en_boucle():
    img = "/wp-content/uploads/2026/06/licence-–-ads-2.jpg"
    images = {img: "https://api.tdl-formation.fr/api/blog/images/wp-2026-06-licence-ads-2.jpg"}
    texte = (
        f"Voir [le contact](https://blog.blog.blog.{H}/contact/) et [en ligne](https://tdl-formation.fr/formation-vtc-en-ligne/). "
        f"[la licence](https://blog.{H}/licence-ads-taxi/) ![photo](https://tdl-formation.fr{img}) "
        f"[VTC](https://www.{H}/formations/formation-vtc) [ok](https://www.tdl-formation.fr/formations/formation-vtc) "
        f"[guide](https://{H}/devenir-vtc-guide-complet-6-etapes/)"
    )
    stats = {}
    out = nw.nettoyer(texte, images, stats)
    assert "[le contact](/contact)" in out
    assert "[en ligne](/formations/formation-vtc-en-ligne)" in out
    assert " la licence " in out and "licence-ads-taxi" not in out
    assert f"![photo]({images[img]})" in out
    assert "[VTC](/formations/formation-vtc)" in out
    assert "[ok](https://www.tdl-formation.fr/formations/formation-vtc)" in out  # page qui existe : inchangé
    assert "[guide](/blog/comment-devenir-chauffeur-vtc-en-france-le-guide-complet)" in out
    assert "blog." not in out.replace("/blog/", "") and H not in out
    assert stats["liens_retires"] == 1 and stats["images"] == 1
    # Relancer ne change plus rien (aucun « blog. » ajouté en boucle).
    assert nw.nettoyer(out, images) == out


def test_href_html_et_nom_image():
    out = nw.nettoyer(f'<a href="https://blog.blog.{H}/renouvellement-carte-taxi/">x</a>', {})
    assert out == '<a href="/formations/formation-continue-taxi">x</a>'
    assert nw.nom_image("/wp-content/uploads/2026/06/Passerelle-Taxi – Grande.jpeg") == "wp-2026-06-Passerelle-Taxi-Grande.jpeg"
