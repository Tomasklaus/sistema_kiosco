import { PosScreen } from "@/components/pos/pos-screen";
import { listarCombosPos } from "@/actions/combos";
import { listarCategorias, listarProductosPos } from "@/actions/productos";
import { obtenerCaja } from "@/actions/caja";
import { listarClientesBasico } from "@/actions/clientes";
import { obtenerSesion } from "@/actions/sesion";
import { obtenerMetodosPagoActivos, type MetodosPagoNegocio } from "@/actions/configuracion";
import { obtenerConfigAfipPublica } from "@/actions/afip";
import { puedeVerCostos } from "@/lib/permisos";

const METODOS_DEFAULT: MetodosPagoNegocio = {
  efectivo: true,
  mercadopago: true,
  tarjeta: true,
  cuenta_corriente: true,
};

async function safe<T>(fn: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await fn();
  } catch {
    return fallback;
  }
}

export default async function PosPage() {
  const [productosRes, combosRes, categorias, caja, clientes, sesion, metodosActivos, afipConfig] =
    await Promise.all([
      listarProductosPos(),
      listarCombosPos(),
      safe(listarCategorias, []),
      safe(obtenerCaja, null),
      safe(listarClientesBasico, []),
      safe(obtenerSesion, null),
      safe(obtenerMetodosPagoActivos, METODOS_DEFAULT),
      safe(obtenerConfigAfipPublica, null),
    ]);

  // El cajero no debe recibir los costos en el navegador
  const puedeEditar = sesion ? puedeVerCostos(sesion.rol) : false;
  const productosFiltrados = puedeEditar
    ? productosRes.data
    : productosRes.data.map((p) => ({ ...p, precio_costo: 0 }));

  const combosFiltrados = puedeEditar
    ? combosRes.data
    : combosRes.data.map((c) => ({
        ...c,
        costo_referencia: 0,
        items: c.items.map((it) => ({
          ...it,
          producto: it.producto ? { ...it.producto, precio_costo: 0 } : null,
        })),
      }));

  return (
    <PosScreen
      productos={productosFiltrados}
      combos={combosFiltrados}
      categorias={categorias}
      turnoAbierto={!!caja}
      clientes={clientes}
      puedeEditar={puedeEditar}
      metodosActivos={metodosActivos}
      afipConfig={afipConfig}
      nombreNegocio={sesion?.negocio}
      tenantId={sesion?.tenantId ?? ""}
      usuarioId={sesion?.id ?? ""}
      catalogoOnlineOk={productosRes.ok && combosRes.ok}
    />
  );
}
