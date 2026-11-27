import { listarHistorialVentas, type RangoVentasId } from "@/actions/afip";
import { obtenerSesion } from "@/actions/sesion";
import { HistorialVentasPanel } from "@/components/facturacion/historial-ventas-panel";
import { redirect } from "next/navigation";

const VALIDOS: RangoVentasId[] = ["hoy", "ayer", "7d", "mes"];

export default async function VentasPage({
  searchParams,
}: {
  searchParams: Promise<{ r?: string }>;
}) {
  const sesion = await obtenerSesion();
  if (!sesion?.activo) {
    redirect("/login");
  }

  const { r } = await searchParams;
  const rango = (VALIDOS.includes(r as RangoVentasId) ? r : "hoy") as RangoVentasId;
  const data = await listarHistorialVentas(rango);

  return (
    <HistorialVentasPanel
      ventas={data.ventas}
      rango={rango}
      afipHabilitado={data.afipHabilitado}
      migrado={data.migrado}
      error={data.error}
    />
  );
}
