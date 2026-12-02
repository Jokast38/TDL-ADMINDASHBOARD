import { useEffect, useRef, useState } from "react";
import SignatureCanvas from "react-signature-canvas";
import { api } from "@/lib/api";
import { useAuth } from "@/contexts/AuthContext";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { CheckCircle, Eraser, FilePdf, WarningCircle } from "@phosphor-icons/react";
import { formatDateFR } from "@/lib/dateFormat";
import { toast } from "sonner";

// Conventions de prestation de services ANNUELLES des formateurs récup de
// points (2026-12-02, backend services/convention_annuelle.py) : une par
// année où le formateur a des dates, sur le modèle papier du centre.

const erreur = (e, msg) => e.response?.data?.detail || msg;

async function ouvrirPdf(url) {
  try {
    const { data } = await api.get(url, { responseType: "blob" });
    window.open(URL.createObjectURL(data), "_blank");
  } catch (e) {
    let msg = "PDF indisponible";
    try { msg = JSON.parse(await e.response.data.text()).detail || msg; } catch { /* réponse non JSON */ }
    toast.error(msg);
  }
}

function ChampsInfos({ etat, form, setForm }) {
  const champ = (k) => form[k] ?? etat.infos[k] ?? "";
  const set = (k, v) => setForm({ ...form, [k]: v });
  const select = (k, options) => (
    <select value={champ(k)} onChange={(e) => set(k, e.target.value)}
      className="h-9 rounded-md border border-gray-300 bg-white px-2 text-sm">
      <option value="">{etat.champs[k]}…</option>
      {options.map((o) => <option key={o} value={o}>{o}</option>)}
    </select>
  );
  return (
    <div className="grid sm:grid-cols-2 gap-2">
      {select("civilite", ["M.", "Mme"])}
      {select("qualite", ["BAFM", "Psychologue"])}
      {["nom", "prenom", "immatriculation", "adresse", "code_postal", "ville"].map((k) => (
        <Input key={k} placeholder={etat.champs[k]} value={champ(k)} onChange={(e) => set(k, e.target.value)}
          className={k === "adresse" ? "sm:col-span-2" : ""} />
      ))}
    </div>
  );
}

export function MesConventions() {
  const [etat, setEtat] = useState(null);
  const [form, setForm] = useState({});
  const [horaires, setHoraires] = useState({});
  const [tarif, setTarif] = useState(null); // null = pas modifié
  const [saving, setSaving] = useState(false);
  const [validant, setValidant] = useState(null);
  const pads = useRef({});

  const charger = () => api.get("/me/conventions").then((r) => setEtat(r.data)).catch(() => setEtat(false));
  useEffect(() => { charger(); }, []);
  if (!etat) return null;

  const modifie = Object.keys(form).length > 0 || Object.keys(horaires).length > 0 || tarif !== null;
  const enregistrer = async () => {
    setSaving(true);
    try {
      const { data } = await api.put("/me/conventions/infos", {
        infos: form, horaires, tarif_ht: tarif === null || tarif === "" ? undefined : Number(tarif),
      });
      setEtat(data); setForm({}); setHoraires({}); setTarif(null);
      toast.success("Informations enregistrées");
      return data;
    } catch (e) {
      toast.error(erreur(e, "Erreur"));
      return null;
    } finally {
      setSaving(false);
    }
  };

  const valider = async (annee) => {
    const pad = pads.current[annee];
    if (!pad || pad.isEmpty()) return toast.error("Signez d'abord dans la zone");
    if (modifie && !(await enregistrer())) return;
    setValidant(annee);
    try {
      const { data } = await api.post(`/me/conventions/${annee}/valider`, { signature_data_url: pad.getCanvas().toDataURL("image/png") });
      setEtat(data);
      toast.success(data.email_envoye ? `Convention ${annee} validée — envoyée sur votre email` : `Convention ${annee} validée`);
    } catch (e) {
      toast.error(erreur(e, "Erreur lors de la validation"));
    } finally {
      setValidant(null);
    }
  };

  const manquantes = etat.manquantes || [];
  return (
    <Card className="p-6 border border-gray-200 rounded-md shadow-none" data-testid="mes-conventions">
      <p className="overline mb-1">Engagement</p>
      <h2 className="font-display text-xl font-bold mb-1">Conventions de prestation de services</h2>
      <p className="text-sm text-gray-500 mb-4">
        Une convention par année, avec en annexe vos dates et lieux de stages de l'année et la tarification.
      </p>

      <div className={`border rounded-md p-4 mb-4 ${manquantes.length ? "border-amber-300 bg-amber-50" : "border-gray-200"}`}>
        <p className="text-sm font-medium mb-1">Ma partie</p>
        {manquantes.length > 0 && (
          <p className="text-xs text-amber-800 mb-2">À compléter pour générer votre convention : {manquantes.join(", ")}.</p>
        )}
        <ChampsInfos etat={etat} form={form} setForm={setForm} />
      </div>

      <div className={`border rounded-md p-4 mb-4 flex flex-wrap items-center justify-between gap-2 ${etat.tarif_ht ? "border-gray-200" : "border-amber-300 bg-amber-50"}`}
        data-testid="convention-tarif">
        <div>
          <p className="text-sm font-medium">Tarif convenu</p>
          <p className="text-xs text-gray-500">La somme convenue au préalable avec Roddy, reprise dans l'annexe tarification. Règlement par virement sous 15 jours sur facture.</p>
        </div>
        <div className="flex items-center gap-2 whitespace-nowrap">
          <Input type="number" min="0" step="10" className="w-28" placeholder="ex : 850"
            value={tarif ?? etat.tarif_ht ?? ""} onChange={(e) => setTarif(e.target.value)} data-testid="convention-tarif-input" />
          <span className="text-sm text-gray-600">€ HT le stage de 2 jours</span>
        </div>
      </div>

      {etat.annees.length === 0 && <p className="text-sm text-gray-500">Aucune date de stage pour le moment : placez-vous d'abord sur vos dates (onglet Planning).</p>}

      <div className="space-y-4">
        {etat.annees.map((a) => (
          <div key={a.annee} className="border border-gray-200 rounded-md p-4" data-testid={`convention-${a.annee}`}>
            <div className="flex items-center justify-between gap-2 mb-2">
              <p className="font-bold">Convention {a.annee} <span className="font-normal text-sm text-gray-500">— {a.nb_dates} date{a.nb_dates > 1 ? "s" : ""}</span></p>
              {a.validee_le
                ? <span className="text-sm flex items-center gap-1 text-[#0B7238]"><CheckCircle size={16} weight="fill" /> Validée le {formatDateFR(a.validee_le)}</span>
                : <span className="text-sm flex items-center gap-1 text-amber-700"><WarningCircle size={16} /> À valider</span>}
            </div>

            {a.lieux.length > 0 && (
              <div className="space-y-2 mb-3">
                <p className="text-xs text-gray-500">Horaires par lieu (modifiables)</p>
                {a.lieux.map((l) => (
                  <div key={l.key} className="grid sm:grid-cols-2 gap-2 items-center text-sm">
                    <span className="text-gray-700">{l.adresse}</span>
                    <Input value={horaires[l.key] ?? l.horaires} disabled={!!a.validee_le}
                      onChange={(e) => setHoraires({ ...horaires, [l.key]: e.target.value })} />
                  </div>
                ))}
              </div>
            )}

            {a.validee_le ? (
              <Button variant="outline" size="sm" onClick={() => ouvrirPdf(`/me/conventions/${a.annee}/pdf`)}>
                <FilePdf size={14} className="mr-1" /> Télécharger ma convention {a.annee}
              </Button>
            ) : a.nb_dates > 0 && (
              <>
                <Button variant="outline" size="sm" className="mb-3" disabled={saving}
                  onClick={async () => { if (!modifie || (await enregistrer())) ouvrirPdf(`/me/conventions/${a.annee}/apercu`); }}>
                  <FilePdf size={14} className="mr-1" /> Lire la convention avant de valider
                </Button>
                <p className="text-xs text-gray-500 mb-1">Ma signature</p>
                <div className="border-2 border-dashed border-gray-300 rounded-md bg-white mb-2">
                  <SignatureCanvas ref={(r) => { pads.current[a.annee] = r; }} penColor="#0a0a0a"
                    canvasProps={{ width: 460, height: 150, className: "w-full rounded-md" }} />
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Button variant="ghost" size="sm" onClick={() => pads.current[a.annee]?.clear()}><Eraser size={12} className="mr-1" /> Effacer</Button>
                  <Button onClick={() => valider(a.annee)} disabled={validant === a.annee || saving}
                    className="bg-[#0a0a0a] hover:bg-[#1a1a1a] text-white ml-auto" data-testid={`valider-convention-${a.annee}`}>
                    {validant === a.annee ? "Validation…" : "Valider et recevoir ma convention"}
                  </Button>
                </div>
              </>
            )}
          </div>
        ))}
      </div>

      {modifie && (
        <Button size="sm" variant="outline" className="mt-4" onClick={enregistrer} disabled={saving}>
          {saving ? "Enregistrement…" : "Enregistrer mes informations"}
        </Button>
      )}
    </Card>
  );
}

export function ConventionsDuFormateur({ uid }) {
  const { user } = useAuth();
  const [etat, setEtat] = useState(null);
  const [tarif, setTarif] = useState("");
  useEffect(() => {
    setEtat(null);
    api.get(`/employees/${uid}/conventions`).then((r) => { setEtat(r.data); setTarif(r.data.tarif_ht ?? ""); })
      .catch(() => setEtat(false));
  }, [uid]);
  if (!etat) return null;

  const saveTarif = async () => {
    try {
      await api.put(`/employees/${uid}/convention-tarif`, { convention_tarif_ht: tarif === "" ? null : Number(tarif) });
      toast.success("Tarif enregistré");
    } catch (e) {
      toast.error(erreur(e, "Erreur"));
    }
  };

  return (
    <div className="mt-3 space-y-1" data-testid="conventions-formateur">
      <p className="text-sm font-medium">Conventions annuelles</p>
      {etat.annees.length === 0 && <p className="text-xs text-gray-500">Aucune date de stage : pas de convention à faire.</p>}
      {etat.annees.map((a) => (
        <div key={a.annee} className="flex items-center justify-between text-sm bg-gray-50 border border-gray-200 rounded-md px-3 py-2">
          <span className="flex items-center gap-2">
            {a.validee_le ? <CheckCircle size={14} className="text-[#0B7238]" weight="fill" /> : <WarningCircle size={14} className="text-amber-600" />}
            Convention {a.annee} — {a.nb_dates} date{a.nb_dates > 1 ? "s" : ""}
            {a.validee_le ? ` · validée le ${formatDateFR(a.validee_le)}` : " · pas encore validée"}
          </span>
          {a.pdf && (
            <button className="text-xs underline" onClick={() => ouvrirPdf(`/employees/${uid}/conventions/${a.annee}/pdf`)}>PDF</button>
          )}
        </div>
      ))}
      {etat.manquantes?.length > 0 && etat.a_valider?.length > 0 && (
        <p className="text-xs text-gray-500">Le formateur doit encore compléter : {etat.manquantes.join(", ")}.</p>
      )}
      {etat.ancienne_convention && (
        <button className="text-xs underline text-gray-500" onClick={() => ouvrirPdf(`/employees/${uid}/convention-ancienne/pdf`)}>
          Ancienne convention (ancien modèle)
        </button>
      )}
      {user?.role === "admin" && (
        <div className="flex items-center gap-2 pt-1">
          <span className="text-xs text-gray-500">Tarif convenu (saisi par le formateur, € HT)</span>
          <Input className="h-8 w-28" type="number" min="0" placeholder="non saisi" value={tarif}
            onChange={(e) => setTarif(e.target.value)} />
          <Button size="sm" variant="outline" className="h-8" onClick={saveTarif}>OK</Button>
        </div>
      )}
    </div>
  );
}
