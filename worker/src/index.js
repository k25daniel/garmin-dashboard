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

        if (!providedToken || !timingSafeEqual(providedToken, env.WIDGET_TOKEN.trim())) {
          return jsonResponse({ error: "Token de widget inválido" }, 401, corsHeaders);
        }

        const requestedDate = url.searchParams.get("date");
        const endDate = isValidIsoDate(requestedDate)
          ? requestedDate
          : formatIsoDate(new Date());
        const startDate = shiftIsoDate(endDate, -6);
        const mode = (url.searchParams.get("mode") || "all").trim().toLowerCase();
        const isSleepOnly = mode === "sleep" || mode === "sueno";
        const forceFresh = url.searchParams.get("fresh") === "1";
        const cacheKey = isSleepOnly
          ? `widget_sleep_cache_${endDate}`
          : `widget_cache_${endDate}`;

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
        let full;

        if (isSleepOnly) {
          let sleepRes = await fetchSleepGarminMetric(garminToken, endDate);
          if (sleepRes.hadUnauthorized) {
            garminToken = await getGarminBearerToken(env, true);
            sleepRes = await fetchSleepGarminMetric(garminToken, endDate);
          }

          full = buildDashboardSnapshot({
            endDate,
            startDate,
            activitiesRaw: null,
            sleepRaw: sleepRes.sleep.data,
            hrvRaw: null,
            stepsRaw: null,
            errors: sleepRes.errors,
          });
        } else {
          let results = await fetchAllGarminMetrics(garminToken, startDate, endDate);
          if (results.hadUnauthorized) {
            garminToken = await getGarminBearerToken(env, true);
            results = await fetchAllGarminMetrics(garminToken, startDate, endDate);
          }

          full = buildDashboardSnapshot({
            endDate,
            startDate,
            activitiesRaw: results.activities.data,
            sleepRaw: results.sleep.data,
            hrvRaw: results.hrv.data,
            stepsRaw: results.steps.data,
            fitnessAgeRaw: results.fitnessAge?.data ?? null,
            trainingReadinessRaw: results.trainingReadiness?.data ?? null,
            dailyWellnessRaw: results.dailyWellness?.data ?? null,
            errors: results.errors,
          });
        }

        const sleepDailyCompact = (full.sleepDaily || []).slice(-7).map((n) => ({
          date: n.date,
          totalSeconds: n.totalSeconds,
          deepSeconds: n.deepSeconds,
          remSeconds: n.remSeconds,
          lightSeconds: n.lightSeconds,
          awakeSeconds: n.awakeSeconds,
          score: n.score,
          sleepStartLocal: n.sleepStartLocal,
          sleepEndLocal: n.sleepEndLocal,
        }));

        const stepsDailyCompact = (full.stepsDaily || []).slice(-7).map((d) => ({
          date: d.date,
          totalSteps: d.totalSteps,
          stepGoal: d.stepGoal,
        }));

        const recentActivitiesCompact = (full.recentActivities || []).slice(0, 5).map((a) => ({
          id: a.id,
          name: a.name,
          typeKey: a.typeKey,
          date: a.date,
          startTimeLocal: a.startTimeLocal,
          distanceMeters: a.distanceMeters,
          durationSeconds: a.durationSeconds,
          calories: a.calories,
          averageHR: a.averageHR,
        }));

        const validSleep7d = sleepDailyCompact.filter((n) => (n.totalSeconds || 0) > 0);
        const sleepAvg7dSec = validSleep7d.length
          ? Math.round(
              validSleep7d.reduce((acc, n) => acc + n.totalSeconds, 0) / validSleep7d.length
            )
          : null;
        const scoredSleep7d = validSleep7d.filter((n) => n.score != null);
        const sleepAvg7dScore = scoredSleep7d.length
          ? Math.round(
              scoredSleep7d.reduce((acc, n) => acc + n.score, 0) / scoredSleep7d.length
            )
          : null;

        const widgetPayload = isSleepOnly
          ? {
              mode: "sleep",
              date: full.date,
              syncedAt: full.syncedAt,
              sleep: full.sleep,
              sleepDaily: sleepDailyCompact,
              sleepAvg7dSec,
              sleepAvg7dScore,
              errors: full.errors,
            }
          : {
              date: full.date,
              syncedAt: full.syncedAt,
              recovery: full.recovery,
              dailyWellness: full.dailyWellness,
              hrv: full.hrv,
              fitnessAge: full.fitnessAge,
              sleep: full.sleep,
              sleepDaily: sleepDailyCompact,
              sleepAvg7dSec,
              sleepAvg7dScore,
              stepsToday: full.stepsToday,
              stepsDaily: stepsDailyCompact,
              workouts7d: full.workouts7d,
              recentActivities: recentActivitiesCompact,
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
        fitnessAgeRaw: results.fitnessAge?.data ?? null,
        trainingReadinessRaw: results.trainingReadiness?.data ?? null,
        dailyWellnessRaw: results.dailyWellness?.data ?? null,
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

async function fetchSleepGarminMetric(bearerToken, endDate) {
  const sleepStartDate = shiftIsoDate(endDate, -13); // 14 días para asegurar última noche + 7d
  const sleep = await fetchGarminJson(
    `/sleep-service/sleep/dailySleepSummariesByDate?startDate=${sleepStartDate}&endDate=${endDate}`,
    bearerToken
  );
  const errors = {};
  if (!sleep.ok) errors.sleep = sleep.error;
  return { sleep, hadUnauthorized: Boolean(sleep.unauthorized), errors };
}

async function fetchFitnessAgeMetric(bearerToken, endDate) {
  let res = await fetchGarminJson(`/fitnessage-service/fitnessage/${endDate}`, bearerToken);
  if (!res.ok && !res.unauthorized) {
    const v2 = await fetchGarminJson(`/fitnessage-service/fitnessage/v2/${endDate}`, bearerToken);
    if (v2.ok || v2.unauthorized) {
      res = v2;
    }
  }
  return res;
}

async function fetchTrainingReadinessMetric(bearerToken, endDate) {
  return fetchGarminJson(`/metrics-service/metrics/trainingreadiness/${endDate}`, bearerToken);
}

async function fetchDailyWellnessMetric(bearerToken, startDate, endDate) {
  let res = await fetchGarminJson(
    `/usersummary-service/usersummary/daily?calendarDate=${endDate}`,
    bearerToken
  );
  if (!res.ok && !res.unauthorized) {
    const bb = await fetchGarminJson(
      `/wellness-service/wellness/bodyBattery/reports/daily?startDate=${startDate}&endDate=${endDate}`,
      bearerToken
    );
    if (bb.ok || bb.unauthorized) {
      res = bb;
    }
  }
  return res;
}

async function fetchAllGarminMetrics(bearerToken, startDate, endDate) {
  const sleepStartDate = shiftIsoDate(endDate, -27); // 28 días para análisis histórico de sueño
  const activitiesStartDate = shiftIsoDate(endDate, -29); // 30 días para mostrar siempre últimos entrenos
  const endpoints = {
    activities: `/activitylist-service/activities/search/activities?start=0&limit=30&startDate=${activitiesStartDate}&endDate=${endDate}`,
    sleep: `/sleep-service/sleep/dailySleepSummariesByDate?startDate=${sleepStartDate}&endDate=${endDate}`,
    hrv: `/hrv-service/hrv/daily/${startDate}/${endDate}`,
    steps: `/usersummary-service/stats/steps/daily/${startDate}/${endDate}`,
  };

  const [activities, sleep, hrv, steps, fitnessAge, trainingReadiness, dailyWellness] =
    await Promise.all([
      fetchGarminJson(endpoints.activities, bearerToken),
      fetchGarminJson(endpoints.sleep, bearerToken),
      fetchGarminJson(endpoints.hrv, bearerToken),
      fetchGarminJson(endpoints.steps, bearerToken),
      fetchFitnessAgeMetric(bearerToken, endDate),
      fetchTrainingReadinessMetric(bearerToken, endDate),
      fetchDailyWellnessMetric(bearerToken, startDate, endDate),
    ]);

  const hadUnauthorized = [activities, sleep, hrv, steps].some((r) => r.unauthorized);
  const errors = {};

  if (!activities.ok) errors.activities = activities.error;
  if (!sleep.ok) errors.sleep = sleep.error;
  if (!hrv.ok) errors.hrv = hrv.error;
  if (!steps.ok) errors.steps = steps.error;

  return {
    activities,
    sleep,
    hrv,
    steps,
    fitnessAge,
    trainingReadiness,
    dailyWellness,
    hadUnauthorized,
    errors,
  };
}

function normalizeDailyWellness(raw, endDate, latestSleep) {
  let entry = null;
  if (Array.isArray(raw)) {
    entry =
      raw.find((item) => (item.date || item.calendarDate) === endDate) ||
      raw.at(-1) ||
      null;
  } else if (raw && typeof raw === "object") {
    entry = raw;
  }

  const bodyBattery = toNumberOrNull(
    entry?.bodyBatteryMostRecentValue ??
      entry?.bodyBatteryHighestValue ??
      entry?.charged
  );
  const bodyBatteryHigh = toNumberOrNull(entry?.bodyBatteryHighestValue);
  const bodyBatteryLow = toNumberOrNull(entry?.bodyBatteryLowestValue);
  const stressAvg = toNumberOrNull(entry?.averageStressLevel);
  const restingHeartRate = toNumberOrNull(
    entry?.restingHeartRate ?? latestSleep?.restingHeartRate ?? latestSleep?.avgHeartRate
  );
  const avgRespiration = toNumberOrNull(
    entry?.avgWakingRespirationValue ?? latestSleep?.avgRespiration
  );

  if (
    bodyBattery == null &&
    stressAvg == null &&
    restingHeartRate == null &&
    avgRespiration == null
  ) {
    return null;
  }

  return {
    date: entry?.calendarDate || entry?.date || endDate,
    bodyBattery,
    bodyBatteryHigh,
    bodyBatteryLow,
    stressAvg,
    restingHeartRate,
    avgRespiration,
  };
}

function buildRecoverySummary({
  endDate,
  trainingReadinessRaw,
  hrv,
  sleep,
  dailyWellness,
  activities7d,
}) {
  // 1. Intentar leer Training Readiness oficial de Garmin si existe
  const trEntry = Array.isArray(trainingReadinessRaw)
    ? trainingReadinessRaw.find((r) => r && r.score != null) || trainingReadinessRaw[0]
    : trainingReadinessRaw && typeof trainingReadinessRaw === "object"
      ? trainingReadinessRaw
      : null;

  const garminScore = toNumberOrNull(trEntry?.score ?? trEntry?.trainingReadinessScore);
  const recoveryTimeMin = toNumberOrNull(trEntry?.recoveryTime);
  const recoveryTimeHours =
    recoveryTimeMin != null
      ? round1(recoveryTimeMin > 100 ? recoveryTimeMin / 60 : recoveryTimeMin)
      : null;

  // 2. Calcular componentes de Recovery a partir de HRV, Sueño, Bienestar y Carga 48h
  let weightedSum = 0;
  let totalWeight = 0;

  // HRV (38%)
  if (hrv && (hrv.lastNightAvg != null || hrv.status)) {
    const status = String(hrv.status || "").toUpperCase();
    let hrvScore = 72;
    if (status === "HIGH") hrvScore = 92;
    else if (status === "BALANCED") hrvScore = 84;
    else if (status === "UNBALANCED") hrvScore = 54;
    else if (status === "LOW" || status === "POOR") hrvScore = 34;

    if (hrv.lastNightAvg != null && hrv.weeklyAvg != null && hrv.weeklyAvg > 0) {
      const ratio = hrv.lastNightAvg / hrv.weeklyAvg;
      hrvScore += Math.max(-18, Math.min(12, (ratio - 1) * 85));
    }
    hrvScore = Math.max(15, Math.min(100, hrvScore));
    weightedSum += hrvScore * 0.38;
    totalWeight += 0.38;
  }

  // Sueño (38%)
  if (sleep && (sleep.score != null || (sleep.totalSeconds || 0) > 0)) {
    let sleepScore =
      sleep.score != null
        ? sleep.score
        : Math.min(100, Math.max(25, ((sleep.totalSeconds || 0) / (7.5 * 3600)) * 86));
    sleepScore = Math.max(15, Math.min(100, sleepScore));
    weightedSum += sleepScore * 0.38;
    totalWeight += 0.38;
  }

  // Body Battery / Estrés sueño (14%)
  if (dailyWellness?.bodyBattery != null) {
    weightedSum += Math.max(5, Math.min(100, dailyWellness.bodyBattery)) * 0.14;
    totalWeight += 0.14;
  } else if (sleep?.avgSleepStress != null) {
    const stressScore = Math.max(20, Math.min(98, 105 - sleep.avgSleepStress * 1.5));
    weightedSum += stressScore * 0.14;
    totalWeight += 0.14;
  }

  // Carga reciente últimas 48h (10%)
  const cutoff48h = shiftIsoDate(endDate, -1);
  const recent48h = (activities7d || []).filter((a) => a.date && a.date >= cutoff48h);
  const recent48hMin = Math.round(
    recent48h.reduce((acc, a) => acc + (a.durationSeconds || 0), 0) / 60
  );
  const loadScore = Math.max(35, Math.min(96, 94 - recent48hMin * 0.28));
  if (totalWeight > 0) {
    weightedSum += loadScore * 0.1;
    totalWeight += 0.1;
  }

  const computedScore = totalWeight > 0 ? Math.round(weightedSum / totalWeight) : null;
  const finalScore = garminScore != null ? Math.round(garminScore) : computedScore;

  if (finalScore == null) return null;

  let zone = "low";
  let label = "Baja";
  let recommendation =
    "Recuperación baja: prioriza descanso activo, hidratación y dormir temprano hoy.";
  if (finalScore >= 75) {
    zone = "optimal";
    label = "Óptima";
    recommendation =
      "Cuerpo bien recuperado: buen día para entrenar fuerte, series o sesión exigente.";
  } else if (finalScore >= 55) {
    zone = "good";
    label = "Buena";
    recommendation =
      "Buena disponibilidad: ideal para entrenamiento moderado, rodaje o fuerza controlada.";
  } else if (finalScore >= 40) {
    zone = "moderate";
    label = "Moderada";
    recommendation =
      "Recuperación moderada: mantén intensidad suave (zona 2), movilidad o técnica.";
  }

  return {
    score: Math.max(0, Math.min(100, finalScore)),
    source: garminScore != null ? "garmin" : "calculated",
    zone,
    label,
    recoveryTimeHours,
    recent48hSessions: recent48h.length,
    recent48hMinutes: recent48hMin,
    recommendation,
  };
}

function normalizeFitnessAge(raw, fallbackDate) {
  if (!raw || typeof raw !== "object") return null;
  const fitnessAge = toNumberOrNull(raw.fitnessAge ?? raw.currentFitnessAge);
  const chronologicalAge = toNumberOrNull(raw.chronologicalAge);
  const achievableFitnessAge = toNumberOrNull(
    raw.achievableFitnessAge ?? raw.potentialFitnessAge
  );
  const previousFitnessAge = toNumberOrNull(raw.previousFitnessAge);
  const vo2Max = toNumberOrNull(raw.vo2MaxValue ?? raw.vo2Max);
  const rhr = toNumberOrNull(
    raw.components?.rhr?.value ??
      (Array.isArray(raw.factors)
        ? raw.factors.find((f) => String(f.factorType || "").includes("HEART_RATE"))?.value
        : null)
  );

  if (fitnessAge == null && chronologicalAge == null) return null;

  const deltaYears =
    fitnessAge != null && chronologicalAge != null
      ? round1(fitnessAge - chronologicalAge)
      : null;

  return {
    date: raw.calendarDate || raw.lastUpdated?.slice?.(0, 10) || fallbackDate,
    fitnessAge: fitnessAge != null ? round1(fitnessAge) : null,
    chronologicalAge: chronologicalAge != null ? round1(chronologicalAge) : null,
    achievableFitnessAge: achievableFitnessAge != null ? round1(achievableFitnessAge) : null,
    previousFitnessAge: previousFitnessAge != null ? round1(previousFitnessAge) : null,
    deltaYears,
    vo2Max: vo2Max != null ? round1(vo2Max) : null,
    rhr,
  };
}

function buildDashboardSnapshot({
  endDate,
  startDate,
  activitiesRaw,
  sleepRaw,
  hrvRaw,
  stepsRaw,
  fitnessAgeRaw = null,
  trainingReadinessRaw = null,
  dailyWellnessRaw = null,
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

  const fitnessAge = normalizeFitnessAge(fitnessAgeRaw, endDate);
  const dailyWellness = normalizeDailyWellness(dailyWellnessRaw, endDate, latestSleep);
  const recovery = buildRecoverySummary({
    endDate,
    trainingReadinessRaw,
    hrv: latestHrv,
    sleep: latestSleep,
    dailyWellness,
    activities7d,
  });
  const recentActivities =
    activities7d.length > 0 ? activities7d.slice(0, 15) : normalizedActivities.slice(0, 5);

  return {
    date: endDate,
    range: { startDate, endDate },
    syncedAt: new Date().toISOString(),
    recovery,
    dailyWellness,
    hrv: latestHrv,
    hrvDaily,
    fitnessAge,
    sleep: latestSleep,
    sleepDaily,
    sleepHistory,
    stepsToday,
    stepsDaily,
    workouts7d,
    recentActivities,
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
