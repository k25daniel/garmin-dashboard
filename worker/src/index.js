const GARMIN_BASE_URL = "https://personal.connectapi.garmin.com";
const GARMIN_TOKEN_URL = `${GARMIN_BASE_URL}/personalapitoken-service/personal-api/personal-api-key/token`;
const FIREBASE_LOOKUP_URL = "https://identitytoolkit.googleapis.com/v1/accounts:lookup";

const KV_TOKEN_KEY = "garmin_bearer_token";
const TOKEN_TTL_SECONDS = 23 * 60 * 60; // 23 horas
const WIDGET_CACHE_TTL_SECONDS = 10 * 60; // 10 minutos para widgets iOS

export default {
  async fetch(request, env) {
    const corsHeaders = buildCorsHeaders(request, env);

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders });
    }

    const url = new URL(request.url);

    if (url.pathname === "/health" && request.method === "GET") {
      return jsonResponse({ ok: true, service: "garmin-proxy" }, 200, corsHeaders);
    }

    if (request.method !== "GET" && request.method !== "POST") {
      return jsonResponse({ error: "Método no permitido" }, 405, corsHeaders);
    }

    try {
      // Endpoint liviano para Widget iOS (Scriptable / Shortcuts) autenticado con WIDGET_TOKEN
      if (url.pathname === "/api/garmin/widget") {
        const authHeader = request.headers.get("Authorization") || "";
        const bearerMatch = authHeader.match(/^Bearer\s+(.+)$/i);
        const providedToken = bearerMatch
          ? bearerMatch[1].trim()
          : (url.searchParams.get("token") || "").trim();

        if (!env.WIDGET_TOKEN) {
          return jsonResponse(
            { error: "Falta configurar el secreto WIDGET_TOKEN en el Worker" },
            500,
            corsHeaders
          );
        }

        if (!providedToken || !timingSafeEqual(providedToken, env.WIDGET_TOKEN)) {
          return jsonResponse({ error: "Token de widget inválido" }, 401, corsHeaders);
        }

        const requestedDate = url.searchParams.get("date");
        const endDate = isValidIsoDate(requestedDate)
          ? requestedDate
          : formatIsoDate(new Date());
        const startDate = shiftIsoDate(endDate, -6);
        const forceFresh = url.searchParams.get("fresh") === "1";
        const cacheKey = `widget_cache_${endDate}`;

        if (!forceFresh && env.GARMIN_KV) {
          const cached = await env.GARMIN_KV.get(cacheKey);
          if (cached) {
            return new Response(cached, {
              status: 200,
              headers: {
                "Content-Type": "application/json; charset=utf-8",
                "Cache-Control": "no-store",
                "X-Widget-Cache": "HIT",
                ...corsHeaders,
              },
            });
          }
        }

        let garminToken = await getGarminBearerToken(env, false);
        let results = await fetchAllGarminMetrics(garminToken, startDate, endDate);
        if (results.hadUnauthorized) {
          garminToken = await getGarminBearerToken(env, true);
          results = await fetchAllGarminMetrics(garminToken, startDate, endDate);
        }

        const full = buildDashboardSnapshot({
          endDate,
          startDate,
          activitiesRaw: results.activities.data,
          sleepRaw: results.sleep.data,
          hrvRaw: results.hrv.data,
          stepsRaw: results.steps.data,
          errors: results.errors,
        });

        const validSleep7d = (full.sleepDaily || []).filter((n) => (n.totalSeconds || 0) > 0);
        const sleepAvg7dSec = validSleep7d.length
          ? Math.round(
              validSleep7d.reduce((acc, n) => acc + n.totalSeconds, 0) / validSleep7d.length
            )
          : null;

        const widgetPayload = {
          date: full.date,
          syncedAt: full.syncedAt,
          hrv: full.hrv,
          sleep: full.sleep,
          sleepAvg7dSec,
          stepsToday: full.stepsToday,
          workouts7d: full.workouts7d,
          errors: full.errors,
        };

        const serialized = JSON.stringify(widgetPayload);
        if (env.GARMIN_KV && !full.errors) {
          await env.GARMIN_KV.put(cacheKey, serialized, {
            expirationTtl: WIDGET_CACHE_TTL_SECONDS,
          });
        }

        return new Response(serialized, {
          status: 200,
          headers: {
            "Content-Type": "application/json; charset=utf-8",
            "Cache-Control": "no-store",
            "X-Widget-Cache": "MISS",
            ...corsHeaders,
          },
        });
      }

      // 1. Validar el Bearer token de Firebase contra identitytoolkit.googleapis.com
      const authHeader = request.headers.get("Authorization") || "";
      const match = authHeader.match(/^Bearer\s+(.+)$/i);
      if (!match) {
        return jsonResponse(
          { error: "Falta el encabezado Authorization: Bearer <firebase_id_token>" },
          401,
          corsHeaders
        );
      }

      const firebaseIdToken = match[1].trim();
      const user = await verifyFirebaseToken(firebaseIdToken, env);

      // 2. Verificar que el correo coincida con ALLOWED_EMAIL
      const allowedEmail = (env.ALLOWED_EMAIL || "k25daniel@gmail.com").trim().toLowerCase();
      const userEmail = (user.email || "").trim().toLowerCase();

      if (!userEmail || userEmail !== allowedEmail) {
        return jsonResponse(
          { error: "Acceso denegado: correo no autorizado" },
          403,
          corsHeaders
        );
      }

      if (user.emailVerified === false) {
        return jsonResponse(
          { error: "Acceso denegado: el correo de Google no está verificado" },
          403,
          corsHeaders
        );
      }

      // 3. Calcular ventana de los últimos 7 días (YYYY-MM-DD)
      const requestedDate = url.searchParams.get("date");
      const endDate = isValidIsoDate(requestedDate)
        ? requestedDate
        : formatIsoDate(new Date());
      const startDate = shiftIsoDate(endDate, -6);

      // 4. Obtener o recuperar desde GARMIN_KV el Bearer token de Garmin (TTL 23h)
      let garminToken = await getGarminBearerToken(env, false);

      // 5. Consultar en paralelo actividades, sueño, HRV y pasos de los últimos 7 días
      let results = await fetchAllGarminMetrics(garminToken, startDate, endDate);

      // Si Garmin devolvió 401 (token revocado o expirado antes de 23h), refrescar una vez
      if (results.hadUnauthorized) {
        garminToken = await getGarminBearerToken(env, true);
        results = await fetchAllGarminMetrics(garminToken, startDate, endDate);
      }

      const payload = buildDashboardSnapshot({
        endDate,
        startDate,
        activitiesRaw: results.activities.data,
        sleepRaw: results.sleep.data,
        hrvRaw: results.hrv.data,
        stepsRaw: results.steps.data,
        errors: results.errors,
      });

      return jsonResponse(payload, 200, corsHeaders);
    } catch (error) {
      const status = error.status || 500;
      return jsonResponse(
        {
          error: error.message || "Error interno en garmin-proxy",
          details: error.details || undefined,
        },
        status,
        corsHeaders
      );
    }
  },
};

function buildCorsHeaders(request, env) {
  const configuredOrigin = (env.ALLOWED_ORIGIN || "https://k25daniel.github.io").trim();
  const allowedOrigins = configuredOrigin
    .split(",")
    .map((o) => o.trim())
    .filter(Boolean);

  const requestOrigin = request.headers.get("Origin");
  const allowOrigin =
    requestOrigin && allowedOrigins.includes(requestOrigin)
      ? requestOrigin
      : allowedOrigins[0] || "https://k25daniel.github.io";

  return {
    "Access-Control-Allow-Origin": allowOrigin,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Authorization, Content-Type",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };
}

function jsonResponse(body, status, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...extraHeaders,
    },
  });
}

async function verifyFirebaseToken(idToken, env) {
  const apiKey = env.FIREBASE_API_KEY;
  if (!apiKey) {
    throw createHttpError(500, "Falta configurar FIREBASE_API_KEY en el Worker");
  }

  const response = await fetch(
    `${FIREBASE_LOOKUP_URL}?key=${encodeURIComponent(apiKey)}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ idToken }),
    }
  );

  if (!response.ok) {
    const errText = await response.text().catch(() => "");
    throw createHttpError(401, "Token de Firebase inválido o expirado", errText);
  }

  const data = await response.json();
  const user = data?.users?.[0];
  if (!user) {
    throw createHttpError(401, "No se pudo verificar el usuario de Firebase");
  }

  return user;
}

async function getGarminBearerToken(env, forceRefresh = false) {
  if (!env.GARMIN_API_KEY) {
    throw createHttpError(500, "Falta el secreto GARMIN_API_KEY en el Worker");
  }

  if (!forceRefresh && env.GARMIN_KV) {
    const cachedToken = await env.GARMIN_KV.get(KV_TOKEN_KEY);
    if (cachedToken) {
      return cachedToken;
    }
  }

  const response = await fetch(GARMIN_TOKEN_URL, {
    method: "POST",
    headers: {
      Authorization: `ApiKey ${env.GARMIN_API_KEY}`,
      Accept: "application/json, text/plain, */*",
    },
  });

  if (!response.ok) {
    const errBody = await response.text().catch(() => "");
    throw createHttpError(
      502,
      `Error al obtener el Bearer token de Garmin (${response.status})`,
      errBody.slice(0, 300)
    );
  }

  const rawBody = (await response.text()).trim();
  const token = extractGarminToken(rawBody);

  if (!token) {
    throw createHttpError(502, "Respuesta inesperada del servicio de tokens de Garmin");
  }

  if (env.GARMIN_KV) {
    await env.GARMIN_KV.put(KV_TOKEN_KEY, token, {
      expirationTtl: TOKEN_TTL_SECONDS,
    });
  }

  return token;
}

function extractGarminToken(rawBody) {
  if (!rawBody) return "";

  if (rawBody.startsWith("{")) {
    try {
      const parsed = JSON.parse(rawBody);
      return (
        parsed.access_token ||
        parsed.accessToken ||
        parsed.token ||
        parsed.jwt ||
        ""
      ).trim();
    } catch {
      return "";
    }
  }

  // Respuesta texto plano o string JSON entre comillas
  return rawBody.replace(/^"|"$/g, "").trim();
}

async function fetchGarminJson(path, bearerToken) {
  const response = await fetch(`${GARMIN_BASE_URL}${path}`, {
    method: "GET",
    headers: {
      Authorization: `Bearer ${bearerToken}`,
      Accept: "application/json",
    },
  });

  if (response.status === 401) {
    return { ok: false, unauthorized: true, status: 401, error: "Token de Garmin expirado" };
  }

  if (response.status === 204) {
    return { ok: true, status: 204, data: null };
  }

  if (!response.ok) {
    const text = await response.text().catch(() => "");
    return {
      ok: false,
      status: response.status,
      error: `Garmin HTTP ${response.status}${text ? `: ${text.slice(0, 180)}` : ""}`,
    };
  }

  const text = await response.text();
  if (!text) {
    return { ok: true, status: response.status, data: null };
  }

  try {
    return { ok: true, status: response.status, data: JSON.parse(text) };
  } catch {
    return { ok: false, status: 502, error: "JSON inválido devuelto por Garmin" };
  }
}

async function fetchAllGarminMetrics(bearerToken, startDate, endDate) {
  const sleepStartDate = shiftIsoDate(endDate, -27); // 28 días para análisis histórico de sueño
  const endpoints = {
    activities: `/activitylist-service/activities/search/activities?start=0&limit=30&startDate=${startDate}&endDate=${endDate}`,
    sleep: `/sleep-service/sleep/dailySleepSummariesByDate?startDate=${sleepStartDate}&endDate=${endDate}`,
    hrv: `/hrv-service/hrv/daily/${startDate}/${endDate}`,
    steps: `/usersummary-service/stats/steps/daily/${startDate}/${endDate}`,
  };

  const [activities, sleep, hrv, steps] = await Promise.all([
    fetchGarminJson(endpoints.activities, bearerToken),
    fetchGarminJson(endpoints.sleep, bearerToken),
    fetchGarminJson(endpoints.hrv, bearerToken),
    fetchGarminJson(endpoints.steps, bearerToken),
  ]);

  const hadUnauthorized = [activities, sleep, hrv, steps].some((r) => r.unauthorized);
  const errors = {};

  if (!activities.ok) errors.activities = activities.error;
  if (!sleep.ok) errors.sleep = sleep.error;
  if (!hrv.ok) errors.hrv = hrv.error;
  if (!steps.ok) errors.steps = steps.error;

  return { activities, sleep, hrv, steps, hadUnauthorized, errors };
}

function buildDashboardSnapshot({
  endDate,
  startDate,
  activitiesRaw,
  sleepRaw,
  hrvRaw,
  stepsRaw,
  errors,
}) {
  // Normalizar HRV (soporta array directo o { hrvSummaries: [...] })
  const hrvList = Array.isArray(hrvRaw)
    ? hrvRaw
    : Array.isArray(hrvRaw?.hrvSummaries)
      ? hrvRaw.hrvSummaries
      : [];

  const hrvDaily = hrvList
    .map((item) => ({
      date: item.calendarDate || item.date || null,
      lastNightAvg: toNumberOrNull(item.lastNightAvg ?? item.hrvValue),
      lastNight5MinHigh: toNumberOrNull(item.lastNight5MinHigh),
      weeklyAvg: toNumberOrNull(item.weeklyAvg),
      status: item.status || null,
      baselineLow: toNumberOrNull(item.baseline?.lowUpper ?? item.baseline?.balancedLow),
      baselineHigh: toNumberOrNull(item.baseline?.balancedUpper),
    }))
    .filter((d) => d.date)
    .sort((a, b) => a.date.localeCompare(b.date));

  const latestHrv = [...hrvDaily].reverse().find((d) => d.lastNightAvg != null) || hrvDaily.at(-1) || null;

  // Normalizar Sueño (hasta 28 días)
  const sleepList = Array.isArray(sleepRaw)
    ? sleepRaw
    : Array.isArray(sleepRaw?.dailySleepSummaries)
      ? sleepRaw.dailySleepSummaries
      : [];

  const sleepHistory = sleepList
    .map((entry) => {
      const dto = entry.dailySleepDTO || entry;
      const scoresObj = entry.sleepScores || dto.sleepScores || {};
      const totalSeconds =
        toNumberOrNull(entry.sleepTimeSeconds) ??
        toNumberOrNull(dto.sleepTimeSeconds) ??
        sumPresent(dto.deepSleepSeconds, dto.lightSleepSeconds, dto.remSleepSeconds);

      const score =
        toNumberOrNull(scoresObj?.overall?.value) ??
        toNumberOrNull(entry.overallSleepScore);

      const qualifier = scoresObj?.overall?.qualifierKey || null;

      return {
        date: entry.calendarDate || dto.calendarDate || null,
        totalSeconds,
        deepSeconds: toNumberOrNull(entry.deepSleepSeconds ?? dto.deepSleepSeconds) ?? 0,
        lightSeconds: toNumberOrNull(entry.lightSleepSeconds ?? dto.lightSleepSeconds) ?? 0,
        remSeconds: toNumberOrNull(entry.remSleepSeconds ?? dto.remSleepSeconds) ?? 0,
        awakeSeconds: toNumberOrNull(entry.awakeSleepSeconds ?? dto.awakeSleepSeconds) ?? 0,
        napSeconds: toNumberOrNull(entry.napTimeSeconds ?? dto.napTimeSeconds) ?? 0,
        score,
        qualifier,
        sleepStartLocal: toNumberOrNull(
          entry.sleepStartTimestampLocal ?? dto.sleepStartTimestampLocal
        ),
        sleepEndLocal: toNumberOrNull(
          entry.sleepEndTimestampLocal ?? dto.sleepEndTimestampLocal
        ),
        avgHeartRate: toNumberOrNull(entry.avgHeartRate ?? dto.avgHeartRate),
        restingHeartRate: toNumberOrNull(entry.restingHeartRate ?? dto.restingHeartRate),
        avgRespiration: toNumberOrNull(
          entry.averageRespirationValue ?? dto.averageRespirationValue
        ),
        avgSpO2: toNumberOrNull(entry.averageSpO2Value ?? dto.averageSpO2Value),
        avgSleepStress: toNumberOrNull(entry.avgSleepStress ?? dto.avgSleepStress),
        subScores: {
          deep: toNumberOrNull(scoresObj?.deep?.value),
          rem: toNumberOrNull(scoresObj?.rem?.value),
          light: toNumberOrNull(scoresObj?.light?.value),
          awake: toNumberOrNull(scoresObj?.awake?.value),
          duration: toNumberOrNull(scoresObj?.duration?.value),
          restlessness: toNumberOrNull(scoresObj?.restlessness?.value),
        },
      };
    })
    .filter((d) => d.date)
    .sort((a, b) => a.date.localeCompare(b.date));

  const sleepDaily = sleepHistory.filter((d) => d.date >= startDate);

  const latestSleep =
    [...sleepHistory].reverse().find((d) => (d.totalSeconds || 0) > 0) ||
    sleepHistory.at(-1) ||
    null;

  // Normalizar Pasos
  const stepsList = Array.isArray(stepsRaw)
    ? stepsRaw
    : Array.isArray(stepsRaw?.data)
      ? stepsRaw.data
      : [];

  const stepsDaily = stepsList
    .map((entry) => ({
      date: entry.calendarDate || entry.date || null,
      totalSteps: toNumberOrNull(entry.totalSteps ?? entry.steps ?? entry.movement?.steps) ?? 0,
      stepGoal: toNumberOrNull(entry.stepGoal ?? entry.dailyStepGoal ?? entry.movement?.stepGoal) ?? 10000,
      totalDistanceMeters: toNumberOrNull(entry.totalDistance ?? entry.movement?.totalDistance) ?? 0,
    }))
    .filter((d) => d.date)
    .sort((a, b) => a.date.localeCompare(b.date));

  const stepsToday =
    stepsDaily.find((d) => d.date === endDate) ||
    stepsDaily.at(-1) || {
      date: endDate,
      totalSteps: 0,
      stepGoal: 10000,
      totalDistanceMeters: 0,
    };

  // Normalizar Actividades
  const activitiesList = Array.isArray(activitiesRaw)
    ? activitiesRaw
    : Array.isArray(activitiesRaw?.activities)
      ? activitiesRaw.activities
      : [];

  const normalizedActivities = activitiesList
    .map((act) => {
      const startLocal = act.startTimeLocal || act.startTimeGMT || "";
      const activityDate = startLocal ? String(startLocal).slice(0, 10) : null;
      return {
        id: act.activityId ?? null,
        name: act.activityName || "Entrenamiento",
        typeKey: act.activityType?.typeKey || "other",
        startTimeLocal: startLocal || null,
        date: activityDate,
        distanceMeters: toNumberOrNull(act.distance) ?? 0,
        durationSeconds: toNumberOrNull(act.duration) ?? 0,
        calories: toNumberOrNull(act.calories) ?? 0,
        averageHR: toNumberOrNull(act.averageHR),
        maxHR: toNumberOrNull(act.maxHR),
        elevationGain: toNumberOrNull(act.elevationGain) ?? 0,
        trainingLoad: toNumberOrNull(act.activityTrainingLoad),
      };
    })
    .sort((a, b) => String(b.startTimeLocal || "").localeCompare(String(a.startTimeLocal || "")));

  const activities7d = normalizedActivities.filter(
    (act) => !act.date || (act.date >= startDate && act.date <= endDate)
  );

  const workouts7d = {
    count: activities7d.length,
    totalDistanceKm: round1(
      activities7d.reduce((acc, a) => acc + (a.distanceMeters || 0), 0) / 1000
    ),
    totalDurationSeconds: Math.round(
      activities7d.reduce((acc, a) => acc + (a.durationSeconds || 0), 0)
    ),
    totalCalories: Math.round(
      activities7d.reduce((acc, a) => acc + (a.calories || 0), 0)
    ),
  };

  return {
    date: endDate,
    range: { startDate, endDate },
    syncedAt: new Date().toISOString(),
    hrv: latestHrv,
    hrvDaily,
    sleep: latestSleep,
    sleepDaily,
    sleepHistory,
    stepsToday,
    stepsDaily,
    workouts7d,
    recentActivities: activities7d.slice(0, 15),
    errors: Object.keys(errors).length > 0 ? errors : null,
  };
}

function isValidIsoDate(value) {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value);
}

function formatIsoDate(date) {
  return date.toISOString().slice(0, 10);
}

function shiftIsoDate(isoDate, deltaDays) {
  const [y, m, d] = isoDate.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return dt.toISOString().slice(0, 10);
}

function toNumberOrNull(value) {
  if (value === null || value === undefined || value === "") return null;
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}

function sumPresent(...values) {
  const valid = values.map(toNumberOrNull).filter((v) => v !== null);
  return valid.length > 0 ? valid.reduce((a, b) => a + b, 0) : null;
}

function round1(value) {
  return Math.round(value * 10) / 10;
}

function createHttpError(status, message, details) {
  const err = new Error(message);
  err.status = status;
  if (details) err.details = details;
  return err;
}

function timingSafeEqual(a, b) {
  const enc = new TextEncoder();
  const bufA = enc.encode(String(a || ""));
  const bufB = enc.encode(String(b || ""));
  if (bufA.length !== bufB.length) return false;
  let diff = 0;
  for (let i = 0; i < bufA.length; i++) {
    diff |= bufA[i] ^ bufB[i];
  }
  return diff === 0;
}
