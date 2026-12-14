// POST /api/inscriptions sur www.tdl-formation.fr (2026-12-14) : formulaire
// « Réservez votre place » des nouvelles pages formations. Relaie la demande
// au backend (POST /api/inscriptions/demande-page, routers/demandes_pages.py),
// qui en fait une inscription comme celles du formulaire /inscription.

const API = (process.env.SSR_API_URL || process.env.REACT_APP_BACKEND_URL || "https://api.tdl-formation.fr").replace(/\/+$/, "");

module.exports = async (req, res) => {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    res.status(405).json({ ok: false, error: "Méthode non autorisée" });
    return;
  }
  const body = typeof req.body === "string" ? req.body : JSON.stringify(req.body || {});
  try {
    const r = await fetch(`${API}/api/inscriptions/demande-page`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "User-Agent": req.headers["user-agent"] || "",
        "X-Forwarded-For": req.headers["x-forwarded-for"] || "",
      },
      body,
    });
    const text = await r.text();
    res.status(r.status).setHeader("Content-Type", "application/json");
    res.send(text || "{}");
  } catch (e) {
    res.status(502).json({ ok: false, error: "Service d'inscription indisponible" });
  }
};
