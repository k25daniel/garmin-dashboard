# Garmin Pulse — Panel Móvil de Métricas (PWA + Cloudflare Workers + Firebase)

Panel móvil oscuro en formato PWA para consultar tus métricas personales de Garmin (HRV nocturno, último sueño, pasos de hoy, entrenamientos de los últimos 7 días y actividades recientes) y guardar snapshots diarios en Firestore.

## Estructura del proyecto

```text
garmin-dashboard/
├── docs/                 # PWA lista para GitHub Pages (/docs)
│   ├── index.html        # App móvil oscura con Firebase Auth + Firestore
│   ├── manifest.json     # Manifiesto PWA
│   ├── icon.svg          # Ícono vectorial (any / maskable)
│   └── sw.js             # Service Worker ligero (shell offline)
├── worker/               # Backend proxy en Cloudflare Workers
│   ├── src/index.js      # Validación Firebase, caché KV 23h y llamadas Garmin en paralelo
│   ├── wrangler.toml     # Configuración de garmin-proxy, KV y variables
│   └── package.json
├── firestore.rules       # Reglas de seguridad por UID en /users/{userId}/{document=**}
└── README.md
```

## Puesta en marcha

### 1. Configurar Cloudflare Worker (`worker/`)

1. Instala dependencias y crea el namespace KV:
   ```bash
   cd worker
   npm install
   npx wrangler kv namespace create GARMIN_KV
   ```
2. Copia el `id` del KV generado y pégalo en `worker/wrangler.toml`.
3. En `worker/wrangler.toml`, reemplaza `[TU_CORREO@GMAIL.COM]` en `ALLOWED_EMAIL` por tu correo real de Google.
4. Guarda tu Personal API Key de Garmin como secreto en Cloudflare:
   ```bash
   npx wrangler secret put GARMIN_API_KEY
   ```
5. Despliega el Worker:
   ```bash
   npm run deploy
   ```
6. Copia la URL pública generada (por ejemplo, `https://garmin-proxy.<tu-subdominio>.workers.dev`).

### 2. Configurar Firebase (`garmingemini-a9698`)

1. En **Firebase Console → Authentication → Sign-in method**, habilita **Google**.
2. En **Authentication → Settings → Authorized domains**, agrega `k25daniel.github.io`.
3. En **Firestore Database → Rules**, publica el contenido de `firestore.rules` (o despliega con `firebase deploy --only firestore:rules`).

### 3. Configurar y publicar la PWA (`docs/`)

1. En `docs/index.html`, reemplaza `DEFAULT_WORKER_URL` con la URL de tu Cloudflare Worker (también puedes cambiarla desde el botón de ajustes dentro de la app).
2. Sube el repositorio a GitHub y en **Settings → Pages** selecciona:
   - **Source**: Deploy from a branch
   - **Branch**: `main` y carpeta `/docs`.
3. Abre `https://k25daniel.github.io/<nombre-del-repo>/` en tu teléfono e instálala con **Añadir a pantalla de inicio**.
