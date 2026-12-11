import { AccesoBloqueado } from "@/components/acceso-bloqueado";
import { AppShell } from "@/components/app-shell";
import { esPlatformAdmin } from "@/actions/admin";
import { obtenerSesion } from "@/actions/sesion";
import { redirect } from "next/navigation";

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const [esAdmin, sesion] = await Promise.all([
    esPlatformAdmin(),
    obtenerSesion(),
  ]);

  if (!sesion) {
    redirect("/login");
  }

  if (!sesion.activo || (!sesion.tenantActivo && !esAdmin)) {
    return (
      <AccesoBloqueado
        nombre={sesion.nombre ?? sesion.email}
        motivo={!sesion.tenantActivo ? "comercio_suspendido" : "usuario_pausado"}
      />
    );
  }

  return (
    <AppShell
      esAdmin={esAdmin}
      tenantId={sesion.tenantId}
      usuarioId={sesion.id}
      rolUsuario={sesion.rol}
      nombreUsuario={sesion.nombre ?? sesion.email}
      nombreNegocio={sesion.negocio}
      suscripcion={sesion.suscripcion}
    >
      {children}
    </AppShell>
  );
}
