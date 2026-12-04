import { listarHistorialVentas } from "@/actions/afip";
import { obtenerSesion } from "@/actions/sesion";
import { HistorialVentasPanel } from "@/components/facturacion/historial-ventas-panel";
import { infoCierreMensual, type PeriodoParams } from "@/lib/fechas";
import { redirect } from "next/navigation";

export default async function VentasPage({
  searchParams,
}: {
  searchParams: Promise<PeriodoParams>;
}) {
  const [sesion, params] = await Promise.all([obtenerSesion(), searchParams]);
  if (!sesion?.activo) {
    redirect("/login");
  }

  const [data, cierreMensual] = await Promise.all([
    listarHistorialVentas(params),
    Promise.resolve(infoCierreMensual()),
  ]);

  return (
    <HistorialVentasPanel
      ventas={data.ventas}
      resumen={data.resumen}
      periodo={data.periodo}
      negocioNombre={data.negocioNombre}
      cierreMensual={cierreMensual}
      afipHabilitado={data.afipHabilitado}
      migrado={data.migrado}
      truncado={data.truncado}
      ultimaVentaAt={data.ultimaVentaAt}
      error={data.error}
    />
  );
}
