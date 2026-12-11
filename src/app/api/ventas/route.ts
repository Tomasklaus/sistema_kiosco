import { revalidatePath } from "next/cache";
import { NextResponse } from "next/server";
import { registrarVentaConIdempotencia } from "@/lib/ventas-registro";
import type { MetodoPago } from "@/types";

export const dynamic = "force-dynamic";

interface VentaApiBody {
  idempotency_key?: string | null;
  items?: { producto_id?: string | null; combo_id?: string | null; cantidad: number }[];
  metodo_pago?: MetodoPago;
  monto_recibido?: number | null;
  cliente_id?: string | null;
  offline_created_at?: string | null;
  is_offline_sync?: boolean;
}

export async function POST(request: Request) {
  let body: VentaApiBody;
  try {
    body = (await request.json()) as VentaApiBody;
  } catch {
    return NextResponse.json(
      { ok: false, error: "Cuerpo JSON inválido", retryable: false, code: "VALIDATION_ERROR" },
      { status: 400 },
    );
  }

  const res = await registrarVentaConIdempotencia({
    items: body.items ?? [],
    metodo: body.metodo_pago as MetodoPago,
    montoRecibido: body.monto_recibido ?? null,
    clienteId: body.cliente_id ?? null,
    idempotencyKey: body.idempotency_key ?? null,
    offlineCreatedAt: body.offline_created_at ?? null,
    isOfflineSync: Boolean(body.is_offline_sync),
  });

  if (res.ok) {
    revalidatePath("/", "layout");
  }

  return NextResponse.json(
    {
      ok: res.ok,
      data: res.data,
      error: res.error,
      retryable: res.retryable,
      code: res.code,
    },
    { status: res.status },
  );
}
