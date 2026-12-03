import { ReportesScreen } from "@/components/reportes/reportes-screen";
import { obtenerReporte, type RangoId } from "@/actions/reportes";
import { obtenerSesion } from "@/actions/sesion";
import { esGestionEquipo } from "@/lib/permisos";
import { redirect } from "next/navigation";

const VALIDOS: RangoId[] = ["hoy", "ayer", "7d", "mes"];

export default async function ReportesPage({ searchParams }: { searchParams: Promise<{ r?: string }> }) {
  const [sesion, { r }] = await Promise.all([obtenerSesion(), searchParams]);
  if (!sesion?.activo || !esGestionEquipo(sesion.rol)) {
    redirect("/pos");
  }

  const rango = (VALIDOS.includes(r as RangoId) ? r : "hoy") as RangoId;
  return <ReportesScreen data={await obtenerReporte(rango)} rango={rango} />;
}
