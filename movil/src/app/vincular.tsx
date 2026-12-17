/**
 * Destino del QR de Ajustes en el PC (riftlab://vincular?k=…): guarda la llave y abre el control.
 */
import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { ErrorBox, Loading } from "../components/ui";
import { control } from "../lib/control";

export default function Pair() {
  const { k } = useLocalSearchParams<{ k?: string }>();
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void control.pair(String(k ?? "")).then((ok) => {
      if (cancelled) return;
      if (ok) router.replace("/control");
      else setFailed(true);
    });
    return () => {
      cancelled = true;
    };
  }, [k]);

  return failed ? (
    <ErrorBox message="Ese código no es de RiftLab. Vuelve a escanear el QR de Ajustes en el PC." onRetry={() => router.replace("/control")} />
  ) : (
    <Loading label="Vinculando con tu PC…" />
  );
}
