from pydantic import BaseModel, Field, EmailStr


class RegisterIn(BaseModel):
    email: EmailStr
    password: str = Field(min_length=6)
    name: str
    role: str = "etudiant"
    phone: str | None = None


class LoginIn(BaseModel):
    email: EmailStr
    password: str


class ForgotPasswordIn(BaseModel):
    email: EmailStr


class ResetPasswordIn(BaseModel):
    token: str
    new_password: str = Field(min_length=6)


class ChangePasswordIn(BaseModel):
    current_password: str
    new_password: str = Field(min_length=6)


# Double authentification (2FA/TOTP) — demandé par la direction le 27/11/2026 avant le
# partenariat Uber (obligation contractuelle sur la sécurité des accès admin).
class TwoFaVerifyLoginIn(BaseModel):
    pending_token: str
    code: str = Field(min_length=6, max_length=6)


class TwoFaEnableIn(BaseModel):
    code: str = Field(min_length=6, max_length=6)


class TwoFaDisableIn(BaseModel):
    current_password: str
