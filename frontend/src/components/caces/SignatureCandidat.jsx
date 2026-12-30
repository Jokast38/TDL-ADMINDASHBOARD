import { forwardRef, useImperativeHandle, useRef } from "react";
import SignatureCanvas from "react-signature-canvas";
import { Button } from "@/components/ui/button";
import { Eraser } from "@phosphor-icons/react";

// Signature manuscrite du candidat à la fin de la théorie CACES (demande de
// Wilfrid du 2026-12-29) : dessinée au doigt ou au stylet, elle va dans la
// case « Signature du candidat » de la copie corrigée. `ref.current.dataUrl()`
// renvoie le PNG (data URL) ou null si le cadre est vide.
const SignatureCandidat = forwardRef(function SignatureCandidat({ label = "Signature du candidat", testid = "caces-signature-pad" }, ref) {
  const pad = useRef(null);
  useImperativeHandle(ref, () => ({
    dataUrl: () => (pad.current && !pad.current.isEmpty() ? pad.current.getCanvas().toDataURL("image/png") : null),
    clear: () => pad.current?.clear(),
  }));
  return (
    <div>
      <p className="text-sm font-medium mb-1">{label}</p>
      <div className="border-2 border-dashed border-gray-300 rounded-md bg-white">
        <SignatureCanvas ref={pad} penColor="#0a0a0a"
          canvasProps={{ width: 460, height: 170, className: "w-full rounded-md touch-none", "data-testid": testid }} />
      </div>
      <Button type="button" variant="ghost" size="sm" onClick={() => pad.current?.clear()} className="mt-1">
        <Eraser size={12} className="mr-1" /> Effacer
      </Button>
    </div>
  );
});

export default SignatureCandidat;
