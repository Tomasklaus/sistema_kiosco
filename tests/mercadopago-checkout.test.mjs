import assert from "node:assert/strict";
import test from "node:test";
import {
  MP_EXTERNAL_REF_MAX_LENGTH,
  MP_ITEM_DESCRIPTION_MAX_LENGTH,
  MP_ITEM_TITLE_MAX_LENGTH,
  MP_REASON_MAX_LENGTH,
  construirPayloadPreapprovalMP,
  construirPayloadPreferenciaLlaveMP,
  construirReasonSuscripcionMP,
  normalizarEmailPayerMP,
  parseExternalRefMP,
} from "../src/lib/mercadopago-checkout.ts";

const TENANT_ID = "11111111-2222-3333-4444-555555555555";
const USER_ID = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";

test("tenant con nombre de 80+ caracteres genera reason corto <= 60 y mueve datos a external_reference", () => {
  const nombreLargo =
    "  Kiosco   24 Horas:   Supermercado   Familiar   y   Almacén   Barrio   Central\n   Sucursal   Norte   ";
  assert.ok(nombreLargo.length >= 80, "El nombre de prueba debe tener al menos 80 caracteres");

  const payload = construirPayloadPreapprovalMP({
    tenantId: TENANT_ID,
    userId: USER_ID,
    email: "owner@example.com",
    negocioNombre: nombreLargo,
    baseUrl: "https://app.mikioskostock.com",
    precio: 20000,
    motivo: "renovacion",
  });

  assert.equal(payload.reason, "MiKioskoStock - Plan Pioneros");
  assert.ok(payload.reason.length <= MP_REASON_MAX_LENGTH);
  assert.ok(!/\s{2,}/.test(payload.reason), "reason no debe tener espacios dobles");

  assert.ok(payload.external_reference.length <= MP_EXTERNAL_REF_MAX_LENGTH);
  assert.ok(
    payload.external_reference.startsWith(`${TENANT_ID}:${USER_ID}:renovacion:`),
    `external_reference inesperado: ${payload.external_reference}`,
  );
  const partes = payload.external_reference.split(":");
  assert.equal(partes.length, 4, "los ':' del nombre deben sanitizarse para no romper el split");
  assert.equal(partes[0], TENANT_ID);
  assert.equal(partes[1], USER_ID);
  assert.equal(partes[2], "renovacion");
  assert.ok(partes[3].includes("Kiosco 24 Horas- Supermercado Familiar"));
  assert.ok(!/\s{2,}|\n/.test(partes[3]));
});

test("plan personalizado de 100+ caracteres se normaliza y trunca a <= 60", () => {
  const planLargo = `  Plan   Pioneros   Anual   ${"Edición   Especial   ".repeat(5)}`;
  assert.ok(planLargo.length >= 100);

  const reason = construirReasonSuscripcionMP(planLargo);
  assert.ok(reason.length <= MP_REASON_MAX_LENGTH);
  assert.ok(reason.startsWith("MiKioskoStock - Plan Pioneros Anual"));
  assert.ok(!/\s{2,}/.test(reason));
  assert.equal(reason, reason.trimEnd());
});

test("tenant con nombre de 300+ caracteres mantiene external_reference <= 255 sin truncar tenantId ni userId", () => {
  const nombreGigante = `Autoservicio ${"Muy Largo ".repeat(35)}`;
  assert.ok(nombreGigante.length >= 300);

  const payload = construirPayloadPreapprovalMP({
    tenantId: TENANT_ID,
    userId: USER_ID,
    email: "owner@example.com",
    negocioNombre: nombreGigante,
    baseUrl: "https://app.mikioskostock.com",
    precio: 20000,
    motivo: "renovacion",
  });

  assert.ok(payload.external_reference.length <= MP_EXTERNAL_REF_MAX_LENGTH);
  const partes = payload.external_reference.split(":");
  assert.equal(partes[0], TENANT_ID);
  assert.equal(partes[1], USER_ID);
  assert.equal(partes[2], "renovacion");
  assert.ok(partes[3].length > 0);
});

test("preferencia Llave en Mano con tenant de 80+ caracteres mantiene título corto y guarda metadata", () => {
  const nombreLargo =
    "Maxikiosco   El   Trébol   de   la   Esquina   Abierto   Todo   el   Día   y   Noche   Especial";
  assert.ok(nombreLargo.length >= 80);

  const payload = construirPayloadPreferenciaLlaveMP({
    tenantId: TENANT_ID,
    userId: USER_ID,
    email: "owner@example.com",
    negocioNombre: nombreLargo,
    baseUrl: "https://app.mikioskostock.com",
    precio: 40000,
  });

  assert.equal(payload.items[0].title, "MiKioskoStock - Llave en Mano");
  assert.ok(payload.items[0].title.length <= MP_ITEM_TITLE_MAX_LENGTH);
  assert.ok(payload.items[0].description.length <= MP_ITEM_DESCRIPTION_MAX_LENGTH);
  assert.equal(payload.external_reference, `llave_en_mano:${TENANT_ID}:${USER_ID}`);
  assert.equal(payload.metadata.tenant_id, TENANT_ID);
  assert.equal(payload.metadata.usuario_id, USER_ID);
  assert.equal(payload.metadata.motivo, "llave_en_mano");
  assert.ok(!/\s{2,}/.test(payload.metadata.negocio_nombre));
  assert.ok(payload.metadata.negocio_nombre.length <= 200);
});

test("normalizarEmailPayerMP normaliza correos válidos y rechaza inválidos", () => {
  assert.equal(normalizarEmailPayerMP("  Test.User@Gmail.COM  "), "test.user@gmail.com");
  assert.equal(normalizarEmailPayerMP(""), null);
  assert.equal(normalizarEmailPayerMP("   "), null);
  assert.equal(normalizarEmailPayerMP("sin-arroba.com"), null);
  assert.equal(normalizarEmailPayerMP("user@sin-dominio"), null);
  assert.equal(normalizarEmailPayerMP(null), null);
});

test("parseExternalRefMP soporta formatos nuevo, legacy y llave en mano", () => {
  assert.deepEqual(parseExternalRefMP(`${TENANT_ID}:${USER_ID}:renovacion:Kiosco Central`), {
    esLlaveEnMano: false,
    tenantId: TENANT_ID,
    usuarioId: USER_ID,
  });
  assert.deepEqual(parseExternalRefMP(`llave_en_mano:${TENANT_ID}:${USER_ID}`), {
    esLlaveEnMano: true,
    tenantId: TENANT_ID,
    usuarioId: USER_ID,
  });
  assert.deepEqual(parseExternalRefMP(`${TENANT_ID}:${USER_ID}`), {
    esLlaveEnMano: false,
    tenantId: TENANT_ID,
    usuarioId: USER_ID,
  });
  assert.deepEqual(parseExternalRefMP(""), {
    esLlaveEnMano: false,
    tenantId: null,
    usuarioId: null,
  });
});
