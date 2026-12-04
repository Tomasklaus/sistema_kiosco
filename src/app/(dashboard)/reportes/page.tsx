import { obtenerReporte } from "@/actions/reportes";
import { obtenerSesion } from "@/actions/sesion";
import { ReportesScreen } from "@/components/reportes/reportes-screen";
import { infoCierreMensual, type PeriodoParams } from "@/lib/fechas";
import { esGestionEquipo } from "@/lib/permisos";
import { redirect } from "next/navigation";

export default async function ReportesPage({
  searchParams,
}: {
  searchParams: Promise<PeriodoParams>;
}) {
  const [sesion, params] = await Promise.all([obtenerSesion(), searchParams]);
  if (!sesion?.activo || !esGestionEquipo(sesion.rol)) {
    redirect("/pos");
  }

  const [data, cierreMensual] = await Promise.all([
    obtenerReporte(params),
    Promise.resolve(infoCierreMensual()),
  ]);

  return <ReportesScreen data={data} cierreMensual={cierreMensual} />;
}
