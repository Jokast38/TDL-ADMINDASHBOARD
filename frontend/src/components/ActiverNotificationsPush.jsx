import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { BellSimple, BellRinging } from "@phosphor-icons/react";
import { pushSupported, getPushSubscriptionStatus, enablePushNotifications } from "@/lib/push";
import { toast } from "sonner";

// Espace formateur (2026-12-22) : la cloche du dashboard n'existe pas pour les
// formateurs, ils n'avaient donc aucun moyen d'activer les notifications push
// (théorie CACES terminée, émargement rouvert, demandes de réouverture pour
// l'Admin CACES…). Bouton à activer sur chaque appareil (téléphone, PC).
export default function ActiverNotificationsPush() {
  const [statut, setStatut] = useState("checking");

  useEffect(() => {
    if (!pushSupported()) { setStatut("unsupported"); return; }
    getPushSubscriptionStatus().then(setStatut).catch(() => setStatut("unsupported"));
  }, []);

  const activer = async () => {
    try {
      await enablePushNotifications();
      setStatut("subscribed");
      toast.success("Notifications activées sur cet appareil");
    } catch (e) {
      toast.error(e.message || "Impossible d'activer les notifications");
    }
  };

  if (statut === "checking") return null;
  if (statut === "subscribed") {
    return (
      <span className="inline-flex items-center gap-1 text-xs text-[#0B7238] px-2" data-testid="push-actif">
        <BellRinging size={14} /> Notifications activées
      </span>
    );
  }
  if (statut === "unsupported") {
    return (
      <Button variant="outline" size="sm" data-testid="push-indisponible"
        onClick={() => toast.info("Ce navigateur ne gère pas les notifications. Sur iPhone : partagez la page, « Sur l'écran d'accueil », puis ouvrez le dashboard depuis l'icône.")}>
        <BellSimple size={14} className="mr-1" /> Notifications
      </Button>
    );
  }
  if (statut === "denied") {
    return (
      <Button variant="outline" size="sm" data-testid="push-refuse"
        onClick={() => toast.info("Les notifications sont bloquées pour ce site : autorisez-les dans les réglages du navigateur (icône à gauche de l'adresse).")}>
        <BellSimple size={14} className="mr-1" /> Notifications bloquées
      </Button>
    );
  }
  return (
    <Button variant="outline" size="sm" onClick={activer} className="border-amber-400 text-amber-800" data-testid="push-activer">
      <BellSimple size={14} className="mr-1" /> Activer les notifications
    </Button>
  );
}
