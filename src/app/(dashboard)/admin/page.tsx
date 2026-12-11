import { redirect } from "next/navigation";
import { AlertTriangle, ShieldAlert } from "lucide-react";
import { AdminScreen } from "@/components/admin/admin-screen";
import { obtenerPanelAdmin } from "@/actions/admin";

export const dynamic = "force-dynamic";

export default async function AdminPage() {
  const res = await obtenerPanelAdmin();

  if (!res.ok) {
    if (res.motivo === "no_autorizado") {
      redirect("/pos");
    }

    return (
      <div className="flex h-full items-center justify-center p-6">
        <div className="panel max-w-lg space-y-4 border-red-500/30 p-6">
          <div className="flex items-center gap-3">
            <div className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-red-500/15 text-red-400">
              {res.motivo === "error_config" ? (
                <ShieldAlert className="size-6" />
              ) : (
                <AlertTriangle className="size-6" />
              )}
            </div>
            <div>
              <h1 className="text-base font-bold text-white">
                {res.motivo === "error_config"
                  ? "Configuración de SuperAdmin incompleta"
                  : "Error al cargar el panel SuperAdmin"}
              </h1>
              <p className="text-xs text-slate-400">
                No se pudieron consultar los datos globales de la plataforma.
              </p>
            </div>
          </div>

          <div className="rounded-xl border border-red-500/20 bg-red-500/10 p-3 text-xs text-red-200">
            {res.error}
          </div>

          {res.motivo === "error_config" && (
            <p className="text-xs text-slate-400">
              Verificá que <code className="text-emerald-300">SUPABASE_SERVICE_ROLE_KEY</code> y{" "}
              <code className="text-emerald-300">NEXT_PUBLIC_SUPABASE_URL</code> estén definidas en
              el entorno del servidor (<code className="text-slate-300">.env.local</code> o variables
              del hosting).
            </p>
          )}
        </div>
      </div>
    );
  }

  return <AdminScreen {...res.data} />;
}
