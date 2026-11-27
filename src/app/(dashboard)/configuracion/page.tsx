import { Suspense } from "react";
import { obtenerConfiguracion } from "@/actions/configuracion";
import { obtenerConfigAfipPublica } from "@/actions/afip";
import { ConfiguracionScreen } from "@/components/configuracion/configuracion-screen";
import { redirect } from "next/navigation";

export default async function ConfiguracionPage() {
  const [config, afipConfig] = await Promise.all([
    obtenerConfiguracion(),
    obtenerConfigAfipPublica(),
  ]);
  if (!config) {
    redirect("/login");
  }

  // Los cajeros no pueden cambiar la configuración ni suscripciones
  if (config.usuario.rol === "cajero") {
    redirect("/pos");
  }

  return (
    <Suspense fallback={null}>
      <ConfiguracionScreen
        negocio={config.negocio}
        suscripcion={config.suscripcion}
        usuario={config.usuario}
        afipConfig={afipConfig}
      />
    </Suspense>
  );
}
