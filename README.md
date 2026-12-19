This is a [Next.js](https://nextjs.org) project bootstrapped with [`create-next-app`](https://nextjs.org/docs/app/api-reference/cli/create-next-app).

## Getting Started

First, run the development server:

```bash
npm run dev
# or
yarn dev
# or
pnpm dev
# or
bun dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

You can start editing the page by modifying `app/page.tsx`. The page auto-updates as you edit the file.

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load [Geist](https://vercel.com/font), a new font family for Vercel.

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details.

## Modo Offline y PWA (Service Worker)

La app incluye soporte PWA con Service Worker (`public/sw.js`), manifiesto (`src/app/manifest.ts` → `/manifest.webmanifest`), íconos en `public/icons/` y página de respaldo `/offline` para sobrevivir a recargas (`F5`) sin internet.

### Qué cachea el Service Worker
- **Precaché (`mikioskostock-precache-v1`)**: `/offline`, `/manifest.webmanifest` e íconos PWA.
- **Assets estáticos (`mikioskostock-static-v1`, Cache-First)**: `/_next/static/*`, CSS, JS, fuentes e íconos del mismo origen.
- **Navegación de rutas del panel/POS (`mikioskostock-pages-v1`, Network-First con timeout de 3.5s)**: HTML de `/pos`, `/caja`, `/inventario`, `/clientes`, `/ventas`, `/reportes`, `/equipo`, `/configuracion` (se precalienta automáticamente la ruta actual al entrar online).
- **Nunca cachea**: mutaciones (`POST`/`PATCH`/`DELETE`), Server Actions, `/api/*`, requests cross-origin (Supabase/AFIP/pagos), payloads RSC internos (`RSC`, `?_rsc`) ni pantallas de `/login`, `/register` o `/suscripcion-vencida`.

### Cómo probarlo (local y producción)
1. **En local** (usar build de producción, no solo `dev`):
   ```bash
   npm run build
   npm run start
   ```
   Abrí `http://localhost:3000/pos` con sesión iniciada y turno de caja abierto.
   *(En producción en Vercel, abrí la URL HTTPS de `/pos`.)*
2. En DevTools → **Application → Service Workers**, verificá que `/sw.js` esté **activated and is running** (y en **Cache Storage** aparezcan `mikioskostock-precache-v1`, `mikioskostock-static-v1` y `mikioskostock-pages-v1`).
3. En DevTools → **Network**, cambiá a **Offline**.
4. Presioná **F5 / Reload** en `/pos`: la página debe recargar desde caché (sin pantalla en blanco ni redirect a `/login`) y alimentar el catálogo desde IndexedDB (`mikioskostock_offline_v1`).
5. Agregá productos y confirmá una venta: el indicador superior debe mostrar **Sin conexión (1)** y la venta queda en `offline_sales_queue` con su `idempotency_key` (UUID v4).
6. Volvé a **Online** en DevTools → Network: la cola se sincroniza automáticamente en orden FIFO (o manualmente con **"Sincronizar ahora"**) sin duplicar ventas en Supabase (garantizado por el índice único `(tenant_id, idempotency_key)` de la migración `0017`).

### Actualizaciones en Vercel
El Service Worker **no** ejecuta `skipWaiting()` automáticamente durante `install` para no romper chunks activos tras un nuevo deploy en Vercel. Cuando se detecta una nueva versión, aparece el aviso **"Nueva versión · Actualizar"** en la barra superior (y un toast con botón **Actualizar**). Al confirmarlo, se activa el nuevo SW y se recarga la página conservando las ventas pendientes en IndexedDB.

### Limitaciones si la sesión/cookie expira estando offline
- **Recarga offline con cookie expirada**: el navegador muestra el HTML cacheado de `/pos` porque la petición nunca llega al proxy de auth, pero el token de sesión guardado en cookies no puede renovarse sin conexión con Supabase.
- **Ventas registradas offline**: siguen guardándose normalmente en `offline_sales_queue` (IndexedDB) con su `idempotency_key`.
- **Al volver online con sesión expirada**: el sincronizador recibirá `401 (UNAUTHENTICATED)`, detendrá el envío FIFO **sin borrar las ventas de la cola** y mostrará el error para que el usuario vuelva a iniciar sesión y presione **"Sincronizar ahora"** (las ventas se envían con la misma `idempotency_key`, sin duplicarse).
- **Al cerrar sesión manualmente**: se limpia `mikioskostock-pages-v1` (`CLEAR_PAGES_CACHE`) para no dejar vistas autenticadas cacheadas en el dispositivo.

