import { useEffect, useMemo, useState } from "react";
import { useParams } from "react-router-dom";
import { api, API } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { CheckCircle, XCircle, CaretLeft, CaretRight, Timer, UserCircle } from "@phosphor-icons/react";
import { formatDateFR } from "@/lib/dateFormat";
import { toast } from "sonner";

// Épreuve théorique CACES® R.489 en ligne (2026-12-22) : ouverte par le QR
// code du testeur. Le candidat choisit son nom, répond VRAI / FAUX aux
// questions de sa copie et voit son résultat à la soumission. Les réponses
// restent sur l'appareil (localStorage) jusqu'à la soumission : un
// rechargement de page ne perd rien. Backend : routers/caces_theorie_en_ligne.py.

const errorDetail = (e, fallback) => e.response?.data?.detail || fallback;
const cleStockage = (token, copieId) => `caces_theorie_${token}_${copieId}`;
const lire = (k) => { try { return JSON.parse(localStorage.getItem(k) || "null"); } catch { return null; } };
const ecrire = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* stockage plein ou bloqué */ } };

function duree(s) {
  const m = Math.floor(s / 60);
  return m >= 60 ? `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")}` : `${m} min ${String(Math.floor(s % 60)).padStart(2, "0")} s`;
}

function Cadre({ children, session }) {
  return (
    <div className="min-h-screen bg-gray-50">
      <header className="bg-[#0a0a0a] text-white px-4 py-3">
        <p className="text-xs uppercase tracking-widest text-gray-300">TDL Formation · CACES® R.489</p>
        <p className="font-display font-bold">Épreuve théorique{session?.date ? ` du ${formatDateFR(session.date)}` : ""}</p>
      </header>
      <main className="max-w-2xl mx-auto p-4 space-y-4">{children}</main>
    </div>
  );
}

export default function CacesTheorieEnLigne() {
  const { token } = useParams();
  const [session, setSession] = useState(null);
  const [erreur, setErreur] = useState(null);
  const [q, setQ] = useState("");
  const [choix, setChoix] = useState(null);
  const [examen, setExamen] = useState(null);
  const [reponses, setReponses] = useState({});
  const [index, setIndex] = useState(0);
  const [resultat, setResultat] = useState(null);
  const [busy, setBusy] = useState(false);
  const [, setTick] = useState(0);

  const charger = () => api.get(`/caces/theorie-en-ligne/${token}`)
    .then((r) => setSession(r.data))
    .catch((e) => setErreur(errorDetail(e, "Lien d'examen inconnu")));
  useEffect(() => { charger(); }, [token]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!examen || resultat) return undefined;
    const t = setInterval(() => setTick((x) => x + 1), 1000);
    return () => clearInterval(t);
  }, [examen, resultat]);

  const commencer = async (candidat) => {
    setBusy(true);
    try {
      const local = lire(cleStockage(token, candidat.copie_id));
      const { data } = await api.post(`/caces/theorie-en-ligne/${token}/commencer`, { copie_id: candidat.copie_id, cle: local?.cle || null });
      const saved = local?.cle === data.cle ? local.reponses || {} : {};
      ecrire(cleStockage(token, candidat.copie_id), { cle: data.cle, reponses: saved });
      setReponses(saved);
      setExamen(data);
      setIndex(Math.max(0, data.questions.findIndex((x) => saved[x.key] === undefined)));
      window.scrollTo(0, 0);
    } catch (e) {
      toast.error(errorDetail(e, "Impossible de commencer"));
      charger();
    } finally {
      setBusy(false);
      setChoix(null);
    }
  };

  const repondre = (key, valeur) => {
    const next = { ...reponses, [key]: valeur };
    setReponses(next);
    ecrire(cleStockage(token, examen.copie_id), { cle: examen.cle, reponses: next });
    if (index < examen.questions.length - 1) setTimeout(() => setIndex((i) => Math.min(i + 1, examen.questions.length - 1)), 250);
  };

  const soumettre = async () => {
    const manquantes = examen.questions.filter((x) => reponses[x.key] === undefined).length;
    const msg = manquantes
      ? `Il reste ${manquantes} question(s) sans réponse : elles compteront comme fausses. Soumettre quand même ? Vous ne pourrez plus modifier vos réponses.`
      : "Soumettre votre copie ? Vous ne pourrez plus modifier vos réponses.";
    if (!window.confirm(msg)) return;
    setBusy(true);
    try {
      const { data } = await api.post(`/caces/theorie-en-ligne/${token}/soumettre`, { copie_id: examen.copie_id, cle: examen.cle, reponses });
      try { localStorage.removeItem(cleStockage(token, examen.copie_id)); } catch { /* rien */ }
      setResultat(data);
      window.scrollTo(0, 0);
    } catch (e) {
      toast.error(errorDetail(e, "Copie non envoyée — vérifiez la connexion et réessayez"));
    } finally {
      setBusy(false);
    }
  };

  const filtres = useMemo(() => (session?.candidats || []).filter((c) => !q || c.nom.toLowerCase().includes(q.toLowerCase())), [session, q]);

  if (erreur) return <Cadre><p className="text-center text-gray-600 py-16">{erreur}</p></Cadre>;
  if (!session) return <Cadre><p className="text-center text-gray-400 py-16">Chargement…</p></Cadre>;

  if (resultat) {
    return (
      <Cadre session={session}>
        <div className={`rounded-lg p-6 text-center ${resultat.passed ? "bg-green-50 text-green-800" : "bg-red-50 text-red-800"}`} data-testid="theorie-resultat">
          {resultat.passed ? <CheckCircle size={56} className="mx-auto" weight="fill" /> : <XCircle size={56} className="mx-auto" weight="fill" />}
          <p className="text-sm mt-2">{resultat.nom}</p>
          <p className="font-display text-3xl font-bold mt-1">{resultat.passed ? "Épreuve réussie" : "Épreuve non réussie"}</p>
          <p className="text-5xl font-bold mt-3">{resultat.pct} %</p>
          <p className="text-sm mt-1">{resultat.bonnes} bonne(s) réponse(s) sur {resultat.total}{resultat.duree_secondes != null ? ` · en ${duree(resultat.duree_secondes)}` : ""}</p>
        </div>
        <div className="bg-white rounded-lg border border-gray-200 p-4 space-y-2">
          <p className="font-medium text-sm">Détail par thème (50 % minimum dans chaque thème, 70 % au total)</p>
          {resultat.par_theme.map((t) => (
            <div key={t.label} className="flex justify-between text-sm">
              <span>{t.label}</span>
              <span className={t.pct >= 50 ? "text-green-700" : "text-red-600"}>{t.bonnes}/{t.total} ({t.pct} %)</span>
            </div>
          ))}
        </div>
        <p className="text-xs text-gray-500 text-center">Résultat enregistré. Le testeur peut encore le revoir. Vous pouvez rendre l'appareil.</p>
      </Cadre>
    );
  }

  if (examen) {
    const qs = examen.questions;
    const cur = qs[index];
    const nbRep = qs.filter((x) => reponses[x.key] !== undefined).length;
    const ecoule = (Date.now() - new Date(examen.debut_le).getTime()) / 1000;
    return (
      <Cadre session={session}>
        <div className="sticky top-0 z-10 bg-gray-50 pt-1 pb-2 space-y-2">
          <div className="flex items-center justify-between text-sm">
            <span className="font-medium truncate">{examen.nom}</span>
            <span className="flex items-center gap-1 text-gray-600"><Timer size={14} /> {duree(Math.max(0, ecoule))}</span>
          </div>
          <div className="h-2 bg-gray-200 rounded"><div className="h-2 bg-[#0B7238] rounded" style={{ width: `${(100 * nbRep) / qs.length}%` }} /></div>
          <p className="text-xs text-gray-500">{nbRep}/{qs.length} réponse(s)</p>
        </div>
        <div className="bg-white rounded-lg border border-gray-200 p-4 space-y-4" data-testid="theorie-question">
          <p className="text-xs text-gray-500">Question {cur.numero}/{qs.length} · {cur.theme}{cur.rubrique ? ` — ${cur.rubrique}` : ""}</p>
          {cur.illustration && <img src={`${API}${cur.illustration}`} alt="" className="max-h-72 mx-auto object-contain" />}
          <p className="text-lg leading-snug">{cur.enonce}</p>
          <div className="grid grid-cols-2 gap-3">
            {[[true, "VRAI"], [false, "FAUX"]].map(([v, label]) => (
              <button key={label} type="button" onClick={() => repondre(cur.key, v)} data-testid={`theorie-${label.toLowerCase()}`}
                className={`py-4 rounded-lg border-2 text-lg font-bold transition-colors ${reponses[cur.key] === v ? "bg-[#0a0a0a] text-white border-[#0a0a0a]" : "bg-white border-gray-300 hover:border-gray-500"}`}>
                {label}
              </button>
            ))}
          </div>
          <div className="flex justify-between">
            <Button variant="outline" disabled={index === 0} onClick={() => setIndex(index - 1)}><CaretLeft size={14} className="mr-1" /> Précédente</Button>
            <Button variant="outline" disabled={index === qs.length - 1} onClick={() => setIndex(index + 1)}>Suivante <CaretRight size={14} className="ml-1" /></Button>
          </div>
        </div>
        <div className="bg-white rounded-lg border border-gray-200 p-3">
          <p className="text-xs text-gray-500 mb-2">Aller à une question (en gris : sans réponse)</p>
          <div className="grid grid-cols-10 gap-1">
            {qs.map((x, i) => (
              <button key={x.key} type="button" onClick={() => setIndex(i)}
                className={`text-xs py-1 rounded ${i === index ? "ring-2 ring-[#0B7238]" : ""} ${reponses[x.key] !== undefined ? "bg-[#0B7238] text-white" : "bg-gray-100 text-gray-600"}`}>
                {x.numero}
              </button>
            ))}
          </div>
        </div>
        <Button disabled={busy} onClick={soumettre} className="w-full py-6 text-base bg-[#0a0a0a] hover:bg-[#1a1a1a] text-white" data-testid="theorie-soumettre">
          Terminer et voir mon résultat
        </Button>
      </Cadre>
    );
  }

  return (
    <Cadre session={session}>
      <div>
        <h1 className="font-display text-2xl font-bold">{session.formation_titre}</h1>
        <p className="text-sm text-gray-500">{session.lieu_ville ? `${session.lieu_ville} · ` : ""}100 questions VRAI / FAUX. Réussite : 70 % au total et 50 % dans chaque thème.</p>
      </div>
      {!session.active && (
        <p className="rounded-md bg-amber-50 text-amber-800 text-sm p-3">L'épreuve n'est pas encore ouverte : attendez le signal du testeur, puis rechargez la page.</p>
      )}
      <p className="font-medium">Choisissez votre nom</p>
      {session.candidats.length > 8 && <Input placeholder="Rechercher votre nom…" value={q} onChange={(e) => setQ(e.target.value)} />}
      <div className="space-y-2" data-testid="theorie-candidats">
        {filtres.map((c) => {
          const termine = c.statut === "termine";
          return (
            <button key={c.copie_id} type="button" disabled={termine || busy} onClick={() => setChoix(c)}
              className={`w-full flex items-center justify-between gap-2 p-4 rounded-lg border text-left ${termine ? "bg-gray-100 text-gray-400 border-gray-200" : "bg-white border-gray-300 hover:border-[#0B7238]"}`}>
              <span className="flex items-center gap-2"><UserCircle size={20} /> {c.nom}</span>
              <span className="text-xs">{termine ? "Déjà passée" : c.statut === "en_cours" ? "Reprendre" : ""}</span>
            </button>
          );
        })}
      </div>
      {choix && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-end sm:items-center justify-center p-4" onClick={() => setChoix(null)}>
          <div className="bg-white rounded-lg p-5 w-full max-w-sm space-y-4" onClick={(e) => e.stopPropagation()}>
            <p className="text-lg">Vous êtes bien <b>{choix.nom}</b> ?</p>
            <p className="text-xs text-gray-500">Votre copie sera liée à cet appareil. Le temps commence dès maintenant.</p>
            <div className="flex gap-2">
              <Button variant="outline" className="flex-1" onClick={() => setChoix(null)}>Non</Button>
              <Button className="flex-1 bg-[#0B7238] hover:bg-[#095c2d] text-white" disabled={busy} onClick={() => commencer(choix)} data-testid="theorie-confirmer">
                Oui, commencer
              </Button>
            </div>
          </div>
        </div>
      )}
    </Cadre>
  );
}
