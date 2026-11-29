import io
import base64

import pyotp
import qrcode

# Double authentification (2FA/TOTP) — demandé par la direction le 27/11/2026 avant le
# partenariat Uber. TOTP standard (Google Authenticator, Authy, etc.), pas de SMS (pas
# de dépendance à un fournisseur tiers payant pour un besoin aussi simple).

ISSUER = "TDL Formation"


def generate_secret() -> str:
    return pyotp.random_base32()


def verify_code(secret: str, code: str) -> bool:
    """valid_window=1 : tolère un décalage d'horloge de 30s dans un sens ou l'autre,
    cause fréquente de faux rejets sinon."""
    try:
        return pyotp.TOTP(secret).verify(code, valid_window=1)
    except Exception:
        return False


def qr_code_data_uri(secret: str, email: str) -> str:
    """QR code à scanner avec une app TOTP (Google Authenticator, Authy...) - renvoyé en
    data URI PNG, directement affichable dans une balise <img> côté frontend, sans
    fichier temporaire ni endpoint dédié."""
    uri = pyotp.TOTP(secret).provisioning_uri(name=email, issuer_name=ISSUER)
    img = qrcode.make(uri)
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return f"data:image/png;base64,{base64.b64encode(buf.getvalue()).decode('ascii')}"
