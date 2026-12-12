import { Suspense } from "react";
import { AccesoBloqueado } from "@/components/acceso-bloqueado";
import { AppShell } from "@/components/app-shell";
import { SuscripcionVencidaScreen } from "@/components/suscripcion-vencida-screen";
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

  if (!sesion.activo) {
    return (
      <AccesoBloqueado
        nombre={sesion.nombre ?? sesion.email}
        motivo="usuario_pausado"
      />
    );
  }

  if (!esAdmin && !sesion.suscripcion.operativa) {
    const pagosOnline = {
      mercadopago: Boolean(
        process.env.MP_ACCESS_TOKEN || process.env.NEXT_PUBLIC_MP_SUBSCRIPTION_URL,
      ),
      paypal: Boolean(
        (process.env.PAYPAL_CLIENT_ID && process.env.PAYPAL_CLIENT_SECRET) ||
          process.env.NEXT_PUBLIC_PAYPAL_SUBSCRIPTION_URL,
      ),
    };

    return (
      <Suspense fallback={null}>
        <SuscripcionVencidaScreen
          nombreNegocio={sesion.negocio}
          nombreUsuario={sesion.nombre ?? sesion.email}
          emailUsuario={sesion.email}
          rolUsuario={sesion.rol}
          suscripcion={sesion.suscripcion}
          pagosOnline={pagosOnline}
        />
      </Suspense>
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
