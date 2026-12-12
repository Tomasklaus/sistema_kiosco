import { redirect } from "next/navigation";
import { esPlatformAdmin } from "@/actions/admin";
import { obtenerSesion } from "@/actions/sesion";

export default async function SuscripcionVencidaPage() {
  const [esAdmin, sesion] = await Promise.all([
    esPlatformAdmin(),
    obtenerSesion(),
  ]);

  if (!sesion) {
    redirect("/login");
  }

  if (esAdmin || sesion.suscripcion.operativa) {
    redirect("/pos");
  }

  // Cuando la suscripción no está operativa y no es superadmin,
  // DashboardLayout ya renderiza SuscripcionVencidaScreen directamente.
  return null;
}
