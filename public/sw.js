// Service Worker de Mi Kiosko Stock (Next.js App Router + Vercel)
const SW_VERSION = "v1";
const CACHE_PREFIX = "mikioskostock-";
const PRECACHE_NAME = `${CACHE_PREFIX}precache-${SW_VERSION}`;
const STATIC_CACHE = `${CACHE_PREFIX}static-${SW_VERSION}`;
const PAGES_CACHE = `${CACHE_PREFIX}pages-${SW_VERSION}`;
const ACTIVE_CACHES = new Set([PRECACHE_NAME, STATIC_CACHE, PAGES_CACHE]);

const PRECACHE_URLS = [
  "/offline",
  "/manifest.webmanifest",
  "/icons/icon-192.png",
  "/icons/icon-512.png",
  "/icons/apple-touch-icon.png",
];

const DASHBOARD_ROUTES = [
  "/pos",
  "/caja",
  "/inventario",
  "/clientes",
  "/ventas",
  "/reportes",
  "/equipo",
  "/configuracion",
];

const BLOCKED_HTML_PREFIXES = ["/login", "/register", "/suscripcion-vencida"];
const STATIC_EXT_RE = /\.(?:js|mjs|css|woff2?|ttf|otf|png|jpg|jpeg|svg|webp|ico)$/i;
const NAV_TIMEOUT_MS = 3500;

function isDashboardRoute(pathname) {
  return DASHBOARD_ROUTES.some((r) => pathname === r || pathname.startsWith(`${r}/`));
}

function isBlockedRoute(pathname) {
  return BLOCKED_HTML_PREFIXES.some((r) => pathname === r || pathname.startsWith(`${r}/`));
}

function isStaticAsset(url) {
  return (
    url.pathname.startsWith("/_next/static/") ||
    url.pathname.startsWith("/icons/") ||
    url.pathname === "/favicon.ico" ||
    url.pathname === "/manifest.webmanifest" ||
    STATIC_EXT_RE.test(url.pathname)
  );
}

function isRscOrNextInternal(request, url) {
  const accept = request.headers.get("accept") || "";
  return (
    request.headers.has("rsc") ||
    request.headers.has("next-router-state-tree") ||
    request.headers.has("next-action") ||
    url.searchParams.has("_rsc") ||
    url.pathname.startsWith("/_next/webpack-hmr") ||
    url.pathname.startsWith("/__nextjs") ||
    accept.includes("text/event-stream")
  );
}

function isCacheableDocumentResponse(response) {
  if (!response || !response.ok) return false;
  if (response.type !== "basic") return false;
  if (response.redirected) return false;
  try {
    const finalUrl = new URL(response.url);
    if (isBlockedRoute(finalUrl.pathname)) return false;
  } catch {
    return false;
  }
  const ct = response.headers.get("content-type") || "";
  return ct.includes("text/html");
}

function cleanPageKey(urlObj) {
  return `${urlObj.origin}${urlObj.pathname}`;
}

async function fetchWithTimeout(requestOrUrl, init, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(requestOrUrl, { ...(init || {}), signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(PRECACHE_NAME).then((cache) =>
      Promise.allSettled(
        PRECACHE_URLS.map(async (url) => {
          const res = await fetch(url, { credentials: "same-origin", cache: "reload" });
          if (res.ok) await cache.put(url, res);
        }),
      ),
    ),
  );
  // No se llama skipWaiting() aquí para evitar pisar builds de Vercel en medio de una sesión.
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((k) => k.startsWith(CACHE_PREFIX) && !ACTIVE_CACHES.has(k))
          .map((k) => caches.delete(k)),
      );
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("message", (event) => {
  const data = event.data;
  if (!data || typeof data !== "object") return;

  if (data.type === "SKIP_WAITING") {
    self.skipWaiting();
    return;
  }

  if (data.type === "CLEAR_PAGES_CACHE") {
    event.waitUntil(caches.delete(PAGES_CACHE));
    return;
  }

  if (data.type === "WARM_CURRENT_ROUTE") {
    event.waitUntil(warmRoute(data.url, Array.isArray(data.assets) ? data.assets : []));
  }
});

async function warmRoute(rawUrl, assets) {
  try {
    const pageUrl = new URL(rawUrl, self.location.origin);
    if (pageUrl.origin !== self.location.origin) return;

    if (isDashboardRoute(pageUrl.pathname)) {
      const res = await fetch(pageUrl.toString(), {
        credentials: "same-origin",
        cache: "no-store",
      });
      if (isCacheableDocumentResponse(res)) {
        const cache = await caches.open(PAGES_CACHE);
        await cache.put(cleanPageKey(pageUrl), res.clone());
      }
    }

    if (assets.length > 0) {
      const staticCache = await caches.open(STATIC_CACHE);
      await Promise.allSettled(
        assets.map(async (rawAsset) => {
          const assetUrl = new URL(rawAsset, self.location.origin);
          if (
            assetUrl.origin !== self.location.origin ||
            !assetUrl.pathname.startsWith("/_next/static/")
          ) {
            return;
          }
          const existing = await staticCache.match(assetUrl.toString());
          if (existing) return;
          const res = await fetch(assetUrl.toString(), { credentials: "same-origin" });
          if (res.ok && res.type === "basic") {
            await staticCache.put(assetUrl.toString(), res.clone());
          }
        }),
      );
    }
  } catch {
    // Silencioso: si falla el precalentado por corte de red no debe romper nada.
  }
}

async function handleStaticAsset(request) {
  const cache = await caches.open(STATIC_CACHE);
  const cached = await cache.match(request);
  if (cached) return cached;

  const res = await fetch(request);
  if (res.ok && res.type === "basic") {
    await cache.put(request, res.clone());
  }
  return res;
}

async function handleNavigation(request, url) {
  if (url.pathname === "/offline") {
    const precache = await caches.open(PRECACHE_NAME);
    const cachedOffline = await precache.match("/offline");
    if (cachedOffline) return cachedOffline;
    return fetch(request);
  }

  if (isBlockedRoute(url.pathname)) {
    try {
      return await fetch(request);
    } catch {
      const precache = await caches.open(PRECACHE_NAME);
      return (await precache.match("/offline")) || Response.error();
    }
  }

  // Rutas del dashboard / POS / raíz: Network-First con timeout corto y fallback cacheado
  try {
    const res = await fetchWithTimeout(request, undefined, NAV_TIMEOUT_MS);
    if (isCacheableDocumentResponse(res) && isDashboardRoute(url.pathname)) {
      const pagesCache = await caches.open(PAGES_CACHE);
      await pagesCache.put(cleanPageKey(url), res.clone());
    }
    return res;
  } catch {
    const pagesCache = await caches.open(PAGES_CACHE);
    const exact = await pagesCache.match(cleanPageKey(url));
    if (exact) return exact;

    if (url.pathname === "/") {
      const posFallback = await pagesCache.match(`${url.origin}/pos`);
      if (posFallback) return posFallback;
    }

    const precache = await caches.open(PRECACHE_NAME);
    return (await precache.match("/offline")) || Response.error();
  }
}

self.addEventListener("fetch", (event) => {
  const { request } = event;

  // Nunca interceptar mutaciones ni Server Actions
  if (request.method !== "GET") return;

  let url;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }

  // Solo mismo origen (nunca interceptar Supabase, MercadoPago, PayPal, AFIP, etc.)
  if (url.origin !== self.location.origin) return;

  // Nunca cachear APIs ni el propio SW
  if (url.pathname.startsWith("/api/") || url.pathname === "/sw.js") return;

  // Nunca interferir con RSC / HMR / SSE de Next.js App Router
  if (isRscOrNextInternal(request, url)) return;

  if (isStaticAsset(url)) {
    event.respondWith(handleStaticAsset(request));
    return;
  }

  if (request.mode === "navigate") {
    event.respondWith(handleNavigation(request, url));
  }
});
