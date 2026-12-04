"use client";

import { useState } from "react";
import { FileDown, FileSpreadsheet, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import type { MetodoPago } from "@/types";

export async function descargarArchivoExportacion({
  formato,
  queryString,
  origen,
  metodoFiltro,
}: {
  formato: "xlsx" | "pdf";
  queryString: string;
  origen: "ventas" | "reportes";
  metodoFiltro?: MetodoPago | "todos";
}): Promise<void> {
  const sp = new URLSearchParams(queryString);
  sp.set("formato", formato);
  sp.set("origen", origen);
  if (metodoFiltro && metodoFiltro !== "todos") {
    sp.set("metodo", metodoFiltro);
  }

  const res = await fetch(`/api/reportes/export?${sp.toString()}`, {
    method: "GET",
    cache: "no-store",
  });

  if (!res.ok) {
    let msg = `Error al generar el archivo ${formato.toUpperCase()}`;
    try {
      const json = (await res.json()) as { error?: string };
      if (json?.error) msg = json.error;
    } catch {
      // respuesta no JSON
    }
    throw new Error(msg);
  }

  const blob = await res.blob();
  const cd = res.headers.get("Content-Disposition") ?? "";
  const match = /filename="([^"]+)"/i.exec(cd);
  const filename =
    match?.[1] ?? `mikioskostock-reporte.${formato === "pdf" ? "pdf" : "xlsx"}`;

  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function ExportToolbar({
  queryString,
  origen,
  metodoFiltro,
  disabled,
  compacto,
}: {
  queryString: string;
  origen: "ventas" | "reportes";
  metodoFiltro?: MetodoPago | "todos";
  disabled?: boolean;
  compacto?: boolean;
}) {
  const [descargando, setDescargando] = useState<"xlsx" | "pdf" | null>(null);

  const exportar = async (formato: "xlsx" | "pdf") => {
    if (descargando || disabled) return;
    setDescargando(formato);
    try {
      await descargarArchivoExportacion({
        formato,
        queryString,
        origen,
        metodoFiltro,
      });
      toast.success(
        formato === "xlsx"
          ? "Reporte Excel (.xlsx) descargado"
          : "Reporte PDF descargado",
      );
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "No se pudo descargar el reporte",
      );
    } finally {
      setDescargando(null);
    }
  };

  return (
    <div className="flex flex-wrap items-center gap-2">
      <button
        type="button"
        onClick={() => void exportar("xlsx")}
        disabled={disabled || descargando !== null}
        className={cn(
          "inline-flex items-center justify-center gap-1.5 rounded-xl border border-emerald-500/35 bg-emerald-500/15 font-semibold text-emerald-200 transition hover:bg-emerald-500/25 disabled:opacity-50",
          compacto ? "min-h-[36px] px-3 py-1.5 text-xs" : "min-h-[40px] px-3.5 py-2 text-xs sm:text-sm",
        )}
      >
        {descargando === "xlsx" ? (
          <Loader2 className="size-4 animate-spin" />
        ) : (
          <FileSpreadsheet className="size-4 text-emerald-300" />
        )}
        <span>{descargando === "xlsx" ? "Generando..." : "Excel (.xlsx)"}</span>
      </button>

      <button
        type="button"
        onClick={() => void exportar("pdf")}
        disabled={disabled || descargando !== null}
        className={cn(
          "inline-flex items-center justify-center gap-1.5 rounded-xl border border-sky-400/35 bg-sky-400/15 font-semibold text-sky-200 transition hover:bg-sky-400/25 disabled:opacity-50",
          compacto ? "min-h-[36px] px-3 py-1.5 text-xs" : "min-h-[40px] px-3.5 py-2 text-xs sm:text-sm",
        )}
      >
        {descargando === "pdf" ? (
          <Loader2 className="size-4 animate-spin" />
        ) : (
          <FileDown className="size-4 text-sky-300" />
        )}
        <span>{descargando === "pdf" ? "Generando..." : "PDF"}</span>
      </button>
    </div>
  );
}
