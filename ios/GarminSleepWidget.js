// Variables used by Scriptable.
// These must be at the very top of the file. Do not edit.
// icon-color: deep-purple; icon-glyph: moon;

// ======================================================
// Garmin Sueño — Widget nativo solo de sueño para iPhone (Scriptable)
// Soporta tamaños: Pequeño, Mediano, Grande y Pantalla de Bloqueo
// Parámetro opcional del widget: meta diaria en horas (ej. "8" o "7.5")
// ======================================================

const WORKER_URL = "https://garmin-proxy.k25daniel.workers.dev/api/garmin/widget";
const WIDGET_TOKEN = "PEGA_AQUI_TU_WIDGET_TOKEN";
const APP_SLEEP_URL = "https://k25daniel.github.io/garmin-dashboard/#sueno";

const DEFAULT_GOAL_HOURS = 7.5; // 7h 30m

const COLORS = {
  bgTop: new Color("#141933"),
  bgBottom: new Color("#090d16"),
  card: new Color("#19223b", 0.88),
  cardSoft: new Color("#202c4a", 0.72),
  text: new Color("#f8fafc"),
  muted: new Color("#94a3b8"),
  dim: new Color("#64748b"),
  deep: new Color("#6366f1"),   // Profundo
  rem: new Color("#c084fc"),    // REM
  light: new Color("#38bdf8"),  // Ligero
  awake: new Color("#fbbf24"),  // Despierto
  green: new Color("#34d399"),
  cyan: new Color("#38bdf8"),
  amber: new Color("#fbbf24"),
  rose: new Color("#fb7185"),
  indigo: new Color("#a5b4fc"),
  track: new Color("#334155", 0.45),
};

const fm = FileManager.local();
const cachePath = fm.joinPath(fm.documentsDirectory(), "garmin_sleep_widget_cache.json");

function parseGoalSeconds() {
  const raw = String(args.widgetParameter || "").trim().replace(",", ".");
  const num = Number(raw);
  if (Number.isFinite(num) && num >= 4 && num <= 12) {
    return Math.round(num * 3600);
  }
  return Math.round(DEFAULT_GOAL_HOURS * 3600);
}

const SLEEP_GOAL_SEC = parseGoalSeconds();

function getLocalIsoDate(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function formatHm(seconds) {
  if (seconds == null || seconds <= 0) return "—";
  const mins = Math.round(seconds / 60);
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return h > 0 ? `${h}h ${String(m).padStart(2, "0")}m` : `${m}m`;
}

function formatCompactHm(seconds) {
  if (seconds == null || seconds <= 0) return "—";
  const mins = Math.round(seconds / 60);
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (h <= 0) return `${m}m`;
  return m > 0 ? `${h}h${String(m).padStart(2, "0")}` : `${h}h`;
}

function formatClockFromGarminLocal(timestampMs) {
  if (!timestampMs || !Number.isFinite(Number(timestampMs))) return null;
  const dt = new Date(Number(timestampMs));
  if (Number.isNaN(dt.getTime())) return null;
  const h = String(dt.getUTCHours()).padStart(2, "0");
  const m = String(dt.getUTCMinutes()).padStart(2, "0");
  return `${h}:${m}`;
}

function formatSleepSchedule(sleep) {
  const start = formatClockFromGarminLocal(sleep?.sleepStartLocal);
  const end = formatClockFromGarminLocal(sleep?.sleepEndLocal);
  if (start && end) return `${start} → ${end}`;
  return null;
}

function formatShortDate(isoDate) {
  if (!isoDate || !/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return "";
  const [y, m, d] = isoDate.split("-").map(Number);
  const dt = new Date(y, m - 1, d);
  const days = ["Dom", "Lun", "Mar", "Mié", "Jue", "Vie", "Sáb"];
  const months = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
  return `${days[dt.getDay()]} ${d} ${months[m - 1]}`;
}

function getDayLetter(isoDate) {
  if (!isoDate || !/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return "";
  const [y, m, d] = isoDate.split("-").map(Number);
  const dt = new Date(y, m - 1, d);
  const letters = ["D", "L", "M", "X", "J", "V", "S"];
  return letters[dt.getDay()];
}

function classifyScore(score) {
  if (score == null) return { label: "Sin score", color: COLORS.muted, bg: new Color("#334155", 0.45) };
  if (score >= 85) return { label: "Excelente", color: COLORS.green, bg: new Color("#34d399", 0.18) };
  if (score >= 75) return { label: "Bueno", color: COLORS.cyan, bg: new Color("#38bdf8", 0.18) };
  if (score >= 60) return { label: "Regular", color: COLORS.amber, bg: new Color("#fbbf24", 0.18) };
  return { label: "Bajo", color: COLORS.rose, bg: new Color("#fb7185", 0.18) };
}

function formatGoalDiff(totalSeconds) {
  if (!totalSeconds || totalSeconds <= 0) return { text: "Sin registro", color: COLORS.muted };
  const diffMin = Math.round((totalSeconds - SLEEP_GOAL_SEC) / 60);
  if (diffMin >= 10) {
    return { text: `+${formatHm(diffMin * 60)} vs meta`, color: COLORS.green };
  }
  if (diffMin <= -10) {
    return {
      text: `-${formatHm(Math.abs(diffMin) * 60)} vs meta`,
      color: diffMin <= -60 ? COLORS.rose : COLORS.amber,
    };
  }
  return { text: "En meta", color: COLORS.green };
}

function computeBalance7d(sleepDaily) {
  const valid = (Array.isArray(sleepDaily) ? sleepDaily : []).filter((n) => (n.totalSeconds || 0) > 0);
  if (!valid.length) return null;
  const debtSec = valid.reduce((acc, n) => acc + (SLEEP_GOAL_SEC - n.totalSeconds), 0);
  if (debtSec > 1800) {
    return {
      text: `Déficit -${formatHm(debtSec)}`,
      shortText: `-${formatCompactHm(debtSec)} (${valid.length}d)`,
      color: debtSec >= 4 * 3600 ? COLORS.rose : COLORS.amber,
    };
  }
  if (debtSec < -1800) {
    return {
      text: `Superávit +${formatHm(Math.abs(debtSec))}`,
      shortText: `+${formatCompactHm(Math.abs(debtSec))} (${valid.length}d)`,
      color: COLORS.green,
    };
  }
  return {
    text: `Balance estable (${valid.length}d)`,
    shortText: `Equilibrado (${valid.length}d)`,
    color: COLORS.green,
  };
}

function formatBiometry(sleep) {
  const parts = [];
  const hr = sleep?.avgHeartRate ?? sleep?.restingHeartRate;
  if (hr != null) parts.push(`♥ ${Math.round(hr)} bpm`);
  if (sleep?.avgRespiration != null) parts.push(`${Number(sleep.avgRespiration).toFixed(1)} rpm`);
  if (sleep?.avgSpO2 != null && parts.length < 2) parts.push(`SpO₂ ${Math.round(sleep.avgSpO2)}%`);
  if (sleep?.avgSleepStress != null && parts.length < 2) parts.push(`Estrés ${Math.round(sleep.avgSleepStress)}`);
  return parts.length ? parts.join(" · ") : null;
}

async function fetchSleepMetrics() {
  const token = String(WIDGET_TOKEN || "").trim();
  if (!token || token === "PEGA_AQUI_TU_WIDGET_TOKEN") {
    return { error: "Falta pegar tu WIDGET_TOKEN en la línea 12 del script." };
  }

  try {
    const url = `${WORKER_URL}?mode=sleep&date=${getLocalIsoDate()}`;
    const req = new Request(url);
    req.headers = {
      Authorization: `Bearer ${token}`,
      Accept: "application/json",
    };
    req.timeoutInterval = 15;
    const data = await req.loadJSON();
    if (data && !data.error) {
      fm.writeString(cachePath, JSON.stringify(data));
      return { data, fromCache: false };
    }
    throw new Error(data?.error || "Error al consultar Garmin");
  } catch (err) {
    if (fm.fileExists(cachePath)) {
      const cached = JSON.parse(fm.readString(cachePath));
      return { data: cached, fromCache: true };
    }
    return { error: err.message || "Sin conexión" };
  }
}

function applyNightGradient(widget) {
  const g = new LinearGradient();
  g.colors = [COLORS.bgTop, COLORS.bgBottom];
  g.locations = [0, 1];
  widget.backgroundGradient = g;
}

function drawRoundedRect(dc, x, y, w, h, radius, color) {
  if (w <= 0 || h <= 0) return;
  const r = Math.max(0, Math.min(radius, w / 2, h / 2));
  const path = new Path();
  path.addRoundedRect(new Rect(x, y, w, h), r, r);
  dc.addPath(path);
  dc.setFillColor(color);
  dc.fillPath();
}

// Dibuja la barra horizontal proporcional de fases del sueño (Profundo / REM / Ligero / Despierto)
function createStagesBarImage(sleep, width, height) {
  const dc = new DrawContext();
  dc.size = new Size(width, height);
  dc.opaque = false;
  dc.respectScreenScale = true;

  drawRoundedRect(dc, 0, 0, width, height, height / 2, COLORS.track);

  const rawSegments = [
    { value: sleep?.deepSeconds || 0, color: COLORS.deep },
    { value: sleep?.remSeconds || 0, color: COLORS.rem },
    { value: sleep?.lightSeconds || 0, color: COLORS.light },
    { value: sleep?.awakeSeconds || 0, color: COLORS.awake },
  ].filter((s) => s.value > 0);

  const total = rawSegments.reduce((acc, s) => acc + s.value, 0);
  if (total > 0) {
    const gap = rawSegments.length > 1 ? 2 : 0;
    const usableW = Math.max(1, width - gap * (rawSegments.length - 1));
    let x = 0;

    for (let i = 0; i < rawSegments.length; i++) {
      const seg = rawSegments[i];
      const isLast = i === rawSegments.length - 1;
      const segW = isLast ? Math.max(2, width - x) : Math.max(3, (seg.value / total) * usableW);
      drawRoundedRect(dc, x, 0, Math.min(segW, width - x), height, Math.min(height / 2, 3), seg.color);
      x += segW + gap;
    }
  }

  return dc.getImage();
}

// Dibuja gráfico apilado de las últimas 7 noches con línea punteada de meta
function create7DayChartImage(sleepDaily, width, height, showHourLabels) {
  const dc = new DrawContext();
  dc.size = new Size(width, height);
  dc.opaque = false;
  dc.respectScreenScale = true;

  const nights = (Array.isArray(sleepDaily) ? sleepDaily : []).slice(-7);
  if (!nights.length) return dc.getImage();

  const topPad = showHourLabels ? 14 : 4;
  const bottomPad = 14;
  const chartH = Math.max(20, height - topPad - bottomPad);

  const maxSec = Math.max(
    SLEEP_GOAL_SEC * 1.18,
    9.5 * 3600,
    ...nights.map((n) => n.totalSeconds || 0)
  );

  // Línea punteada de meta (7h 30m por defecto)
  const goalY = topPad + chartH - (SLEEP_GOAL_SEC / maxSec) * chartH;
  dc.setFillColor(new Color("#94a3b8", 0.35));
  for (let gx = 0; gx < width; gx += 7) {
    dc.fillRect(new Rect(gx, goalY, Math.min(4, width - gx), 1));
  }

  const slotW = width / nights.length;
  const barW = Math.min(20, Math.max(10, slotW * 0.56));

  for (let i = 0; i < nights.length; i++) {
    const n = nights[i];
    const cx = i * slotW + slotW / 2;
    const x = cx - barW / 2;
    const totalSec = n.totalSeconds || 0;
    const isLast = i === nights.length - 1;

    // Fondo sutil de columna
    drawRoundedRect(dc, x, topPad, barW, chartH, 3, new Color("#334155", 0.22));

    if (totalSec > 0) {
      const totalH = Math.max(4, (totalSec / maxSec) * chartH);
      const deep = n.deepSeconds || 0;
      const rem = n.remSeconds || 0;
      const light = n.lightSeconds || 0;
      const stageSum = deep + rem + light;

      if (stageSum > 0) {
        const deepH = (deep / stageSum) * totalH;
        const remH = (rem / stageSum) * totalH;
        const lightH = Math.max(1, totalH - deepH - remH);

        let curY = topPad + chartH;
        // Profundo (base)
        if (deepH >= 1) {
          curY -= deepH;
          drawRoundedRect(dc, x, curY, barW, deepH, 2, COLORS.deep);
        }
        // REM (medio)
        if (remH >= 1) {
          curY -= remH;
          drawRoundedRect(dc, x, curY, barW, remH, 2, COLORS.rem);
        }
        // Ligero (arriba)
        if (lightH >= 1) {
          curY -= lightH;
          drawRoundedRect(dc, x, curY, barW, lightH, 2, COLORS.light);
        }
      } else {
        const barY = topPad + chartH - totalH;
        drawRoundedRect(dc, x, barY, barW, totalH, 3, COLORS.indigo);
      }

      if (showHourLabels) {
        const hrs = (totalSec / 3600).toFixed(1).replace(".0", "");
        dc.setFont(Font.semiboldSystemFont(8));
        dc.setTextColor(isLast ? COLORS.text : COLORS.muted);
        dc.setTextAlignedCenter();
        dc.drawTextInRect(`${hrs}h`, new Rect(i * slotW, Math.max(0, topPad + chartH - totalH - 12), slotW, 11));
      }
    }

    // Etiqueta del día (L, M, X, J, V, S, D)
    dc.setFont(isLast ? Font.boldSystemFont(9) : Font.mediumSystemFont(9));
    dc.setTextColor(isLast ? COLORS.indigo : COLORS.dim);
    dc.setTextAlignedCenter();
    dc.drawTextInRect(getDayLetter(n.date), new Rect(i * slotW, height - bottomPad + 2, slotW, 12));
  }

  return dc.getImage();
}

function addScorePill(parent, score, compact = false) {
  const info = classifyScore(score);
  const pill = parent.addStack();
  pill.backgroundColor = info.bg;
  pill.cornerRadius = 8;
  pill.setPadding(2, 6, 2, 6);
  pill.centerAlignContent();

  const text =
    score != null
      ? compact
        ? `${Math.round(score)}`
        : `Score ${Math.round(score)} · ${info.label}`
      : "Sin score";
  const lbl = pill.addText(text);
  lbl.font = Font.boldSystemFont(compact ? 10 : 9.5);
  lbl.textColor = info.color;
  lbl.lineLimit = 1;
  return pill;
}

// ======================================================
// Pantalla de bloqueo: Circular
// ======================================================
function buildAccessoryCircular(data) {
  const w = new ListWidget();
  const sleep = data.sleep;
  const hasScore = sleep?.score != null;

  const stack = w.addStack();
  stack.layoutVertically();
  stack.centerAlignContent();

  const icon = stack.addText("🌙");
  icon.font = Font.systemFont(11);
  icon.centerAlignText();

  const main = stack.addText(
    hasScore ? `${Math.round(sleep.score)}` : formatCompactHm(sleep?.totalSeconds)
  );
  main.font = Font.boldRoundedSystemFont(hasScore ? 18 : 13);
  main.minimumScaleFactor = 0.7;
  main.centerAlignText();

  const sub = stack.addText(hasScore ? formatCompactHm(sleep?.totalSeconds) : "SUEÑO");
  sub.font = Font.mediumSystemFont(9);
  sub.textOpacity = 0.8;
  sub.centerAlignText();

  return w;
}

// ======================================================
// Pantalla de bloqueo: Rectangular
// ======================================================
function buildAccessoryRectangular(data) {
  const w = new ListWidget();
  const sleep = data.sleep;
  const totalStr = formatHm(sleep?.totalSeconds);
  const scoreStr = sleep?.score != null ? `· Score ${Math.round(sleep.score)}` : "";
  const sched = formatSleepSchedule(sleep);

  const l1 = w.addText(sched ? `🌙 SUEÑO  ${sched}` : "🌙 ÚLTIMO SUEÑO");
  l1.font = Font.boldSystemFont(10);
  l1.textOpacity = 0.75;
  l1.lineLimit = 1;

  const l2 = w.addText(`${totalStr} ${scoreStr}`.trim());
  l2.font = Font.boldRoundedSystemFont(14);
  l2.lineLimit = 1;

  const l3 = w.addText(
    `Prof ${formatCompactHm(sleep?.deepSeconds)} · REM ${formatCompactHm(sleep?.remSeconds)}`
  );
  l3.font = Font.mediumSystemFont(11);
  l3.textOpacity = 0.9;
  l3.lineLimit = 1;

  return w;
}

// ======================================================
// Widget Pequeño (Small)
// ======================================================
function buildSmallWidget(data, fromCache) {
  const w = new ListWidget();
  applyNightGradient(w);
  w.setPadding(12, 12, 11, 12);

  const sleep = data.sleep;
  const sched = formatSleepSchedule(sleep);

  const header = w.addStack();
  header.centerAlignContent();
  const title = header.addText("🌙 Sueño");
  title.font = Font.boldSystemFont(12);
  title.textColor = COLORS.indigo;
  header.addSpacer();
  if (sleep?.score != null) {
    addScorePill(header, sleep.score, true);
  } else if (fromCache) {
    const dot = header.addText("•");
    dot.font = Font.boldSystemFont(12);
    dot.textColor = COLORS.amber;
  }

  w.addSpacer(8);

  const val = w.addText(formatHm(sleep?.totalSeconds));
  val.font = Font.boldRoundedSystemFont(25);
  val.textColor = COLORS.text;
  val.minimumScaleFactor = 0.75;
  val.lineLimit = 1;

  const subLine = sched || formatShortDate(sleep?.date) || "Última noche";
  const sub = w.addText(subLine);
  sub.font = Font.mediumSystemFont(10);
  sub.textColor = COLORS.muted;
  sub.lineLimit = 1;

  w.addSpacer(8);

  // Barra visual de fases del sueño
  const barImg = w.addImage(createStagesBarImage(sleep, 120, 7));
  barImg.imageSize = new Size(120, 7);
  barImg.cornerRadius = 3.5;

  w.addSpacer(8);

  // Fases clave (Profundo + REM)
  const phases = w.addStack();
  phases.centerAlignContent();
  const pDeep = phases.addText(`● ${formatCompactHm(sleep?.deepSeconds)}`);
  pDeep.font = Font.semiboldSystemFont(10);
  pDeep.textColor = COLORS.deep;
  phases.addSpacer(8);
  const pRem = phases.addText(`● ${formatCompactHm(sleep?.remSeconds)}`);
  pRem.font = Font.semiboldSystemFont(10);
  pRem.textColor = COLORS.rem;

  w.addSpacer(3);

  const avgTxt = w.addText(
    data.sleepAvg7dSec ? `Prom 7d: ${formatHm(data.sleepAvg7dSec)}` : formatGoalDiff(sleep?.totalSeconds).text
  );
  avgTxt.font = Font.mediumSystemFont(9.5);
  avgTxt.textColor = COLORS.dim;
  avgTxt.lineLimit = 1;

  return w;
}

// ======================================================
// Widget Mediano (Medium)
// ======================================================
function buildMediumWidget(data, fromCache) {
  const w = new ListWidget();
  applyNightGradient(w);
  w.setPadding(12, 14, 11, 14);

  const sleep = data.sleep;
  const sched = formatSleepSchedule(sleep);
  const goalDiff = formatGoalDiff(sleep?.totalSeconds);
  const has7d = Array.isArray(data.sleepDaily) && data.sleepDaily.length > 0;

  // Cabecera
  const header = w.addStack();
  header.centerAlignContent();
  const title = header.addText("🌙 Sueño");
  title.font = Font.boldSystemFont(13);
  title.textColor = COLORS.text;
  header.addSpacer(8);
  addScorePill(header, sleep?.score, false);
  header.addSpacer();

  const syncTime = data.syncedAt
    ? new Date(data.syncedAt).toLocaleTimeString("es-ES", { hour: "2-digit", minute: "2-digit" })
    : "";
  const meta = header.addText(fromCache ? `Caché ${syncTime}` : syncTime);
  meta.font = Font.mediumSystemFont(9.5);
  meta.textColor = COLORS.dim;

  w.addSpacer(8);

  // Cuerpo de 2 columnas
  const body = w.addStack();
  body.centerAlignContent();
  body.spacing = 12;

  // Columna izquierda: resumen última noche
  const left = body.addStack();
  left.layoutVertically();

  const dur = left.addText(formatHm(sleep?.totalSeconds));
  dur.font = Font.boldRoundedSystemFont(26);
  dur.textColor = COLORS.text;
  dur.minimumScaleFactor = 0.75;
  dur.lineLimit = 1;

  if (sched) {
    const schedTxt = left.addText(sched);
    schedTxt.font = Font.mediumSystemFont(10.5);
    schedTxt.textColor = COLORS.muted;
    schedTxt.lineLimit = 1;
  }

  left.addSpacer(3);

  const diffTxt = left.addText(goalDiff.text);
  diffTxt.font = Font.semiboldSystemFont(10);
  diffTxt.textColor = goalDiff.color;
  diffTxt.lineLimit = 1;

  left.addSpacer(2);

  const avgLine = data.sleepAvg7dSec
    ? `7d: ${formatHm(data.sleepAvg7dSec)}${data.sleepAvg7dScore != null ? ` · S${data.sleepAvg7dScore}` : ""}`
    : formatBiometry(sleep) || "";
  if (avgLine) {
    const avgTxt = left.addText(avgLine);
    avgTxt.font = Font.mediumSystemFont(9.5);
    avgTxt.textColor = COLORS.dim;
    avgTxt.lineLimit = 1;
  }

  body.addSpacer();

  // Columna derecha: mini gráfico de 7 noches o tarjetas de fases (fallback si aún no se redespliega Worker)
  const right = body.addStack();
  right.layoutVertically();
  right.backgroundColor = COLORS.card;
  right.cornerRadius = 11;
  right.setPadding(7, 8, 5, 8);

  if (has7d) {
    const chartTitle = right.addText("ÚLTIMAS 7 NOCHES");
    chartTitle.font = Font.semiboldSystemFont(8);
    chartTitle.textColor = COLORS.muted;
    right.addSpacer(3);
    const chartImg = right.addImage(create7DayChartImage(data.sleepDaily, 126, 54, false));
    chartImg.imageSize = new Size(126, 54);
  } else {
    const pTitle = right.addText("FASES");
    pTitle.font = Font.semiboldSystemFont(8);
    pTitle.textColor = COLORS.muted;
    right.addSpacer(4);

    const r1 = right.addStack();
    r1.spacing = 10;
    const d1 = r1.addText(`Prof ${formatCompactHm(sleep?.deepSeconds)}`);
    d1.font = Font.semiboldSystemFont(10);
    d1.textColor = COLORS.deep;
    const d2 = r1.addText(`REM ${formatCompactHm(sleep?.remSeconds)}`);
    d2.font = Font.semiboldSystemFont(10);
    d2.textColor = COLORS.rem;

    right.addSpacer(4);

    const r2 = right.addStack();
    r2.spacing = 10;
    const d3 = r2.addText(`Lig ${formatCompactHm(sleep?.lightSeconds)}`);
    d3.font = Font.semiboldSystemFont(10);
    d3.textColor = COLORS.light;
    const d4 = r2.addText(`Desp ${formatCompactHm(sleep?.awakeSeconds)}`);
    d4.font = Font.semiboldSystemFont(10);
    d4.textColor = COLORS.awake;
  }

  w.addSpacer(8);

  // Barra de fases inferior + leyenda compacta
  const barImg = w.addImage(createStagesBarImage(sleep, 272, 7));
  barImg.imageSize = new Size(272, 7);
  barImg.cornerRadius = 3.5;

  w.addSpacer(4);

  const legend = w.addStack();
  legend.centerAlignContent();
  addLegendDot(legend, COLORS.deep, `Prof ${formatCompactHm(sleep?.deepSeconds)}`);
  legend.addSpacer();
  addLegendDot(legend, COLORS.rem, `REM ${formatCompactHm(sleep?.remSeconds)}`);
  legend.addSpacer();
  addLegendDot(legend, COLORS.light, `Lig ${formatCompactHm(sleep?.lightSeconds)}`);
  legend.addSpacer();
  addLegendDot(legend, COLORS.awake, `Desp ${formatCompactHm(sleep?.awakeSeconds)}`);

  return w;
}

function addLegendDot(parent, color, text) {
  const item = parent.addStack();
  item.centerAlignContent();
  item.spacing = 3;
  const dot = item.addText("●");
  dot.font = Font.systemFont(7);
  dot.textColor = color;
  const lbl = item.addText(text);
  lbl.font = Font.mediumSystemFont(9.5);
  lbl.textColor = COLORS.muted;
  lbl.lineLimit = 1;
}

// ======================================================
// Widget Grande (Large)
// ======================================================
function buildLargeWidget(data, fromCache) {
  const w = new ListWidget();
  applyNightGradient(w);
  w.setPadding(15, 16, 14, 16);

  const sleep = data.sleep;
  const sched = formatSleepSchedule(sleep);
  const goalDiff = formatGoalDiff(sleep?.totalSeconds);
  const scoreInfo = classifyScore(sleep?.score);
  const balance7d = computeBalance7d(data.sleepDaily);
  const has7d = Array.isArray(data.sleepDaily) && data.sleepDaily.length > 0;

  // Cabecera
  const header = w.addStack();
  header.centerAlignContent();
  const title = header.addText("🌙 Garmin Sueño");
  title.font = Font.boldSystemFont(15);
  title.textColor = COLORS.text;
  header.addSpacer();

  const dateTag = formatShortDate(sleep?.date);
  const syncTime = data.syncedAt
    ? new Date(data.syncedAt).toLocaleTimeString("es-ES", { hour: "2-digit", minute: "2-digit" })
    : "";
  const metaText = [dateTag, fromCache ? `Caché ${syncTime}` : syncTime].filter(Boolean).join(" · ");
  const meta = header.addText(metaText);
  meta.font = Font.mediumSystemFont(10.5);
  meta.textColor = COLORS.dim;

  w.addSpacer(10);

  // Tarjeta 1: Última noche + barra de fases + 4 columnas de fases
  const heroCard = w.addStack();
  heroCard.layoutVertically();
  heroCard.backgroundColor = COLORS.card;
  heroCard.cornerRadius = 14;
  heroCard.setPadding(12, 13, 11, 13);

  const heroTop = heroCard.addStack();
  heroTop.centerAlignContent();

  const heroLeft = heroTop.addStack();
  heroLeft.layoutVertically();
  const dur = heroLeft.addText(formatHm(sleep?.totalSeconds));
  dur.font = Font.boldRoundedSystemFont(28);
  dur.textColor = COLORS.text;
  dur.lineLimit = 1;

  const schedLine = [sched, goalDiff.text].filter(Boolean).join("  ·  ");
  const sub = heroLeft.addText(schedLine);
  sub.font = Font.mediumSystemFont(10.5);
  sub.textColor = COLORS.muted;
  sub.lineLimit = 1;

  heroTop.addSpacer();

  // Score destacado a la derecha
  const scoreBox = heroTop.addStack();
  scoreBox.layoutVertically();
  scoreBox.centerAlignContent();
  scoreBox.backgroundColor = scoreInfo.bg;
  scoreBox.cornerRadius = 12;
  scoreBox.setPadding(6, 12, 6, 12);

  const scoreVal = scoreBox.addText(sleep?.score != null ? `${Math.round(sleep.score)}` : "—");
  scoreVal.font = Font.boldRoundedSystemFont(22);
  scoreVal.textColor = scoreInfo.color;
  scoreVal.centerAlignText();

  const scoreLbl = scoreBox.addText(scoreInfo.label);
  scoreLbl.font = Font.semiboldSystemFont(9);
  scoreLbl.textColor = scoreInfo.color;
  scoreLbl.centerAlignText();

  heroCard.addSpacer(10);

  const barImg = heroCard.addImage(createStagesBarImage(sleep, 264, 9));
  barImg.imageSize = new Size(264, 9);
  barImg.cornerRadius = 4.5;

  heroCard.addSpacer(8);

  const stageTotal = Math.max(
    1,
    (sleep?.deepSeconds || 0) + (sleep?.remSeconds || 0) + (sleep?.lightSeconds || 0)
  );
  const phasesRow = heroCard.addStack();
  phasesRow.spacing = 6;
  addStageColumn(phasesRow, "Profundo", sleep?.deepSeconds, COLORS.deep, Math.round(((sleep?.deepSeconds || 0) / stageTotal) * 100));
  phasesRow.addSpacer();
  addStageColumn(phasesRow, "REM", sleep?.remSeconds, COLORS.rem, Math.round(((sleep?.remSeconds || 0) / stageTotal) * 100));
  phasesRow.addSpacer();
  addStageColumn(phasesRow, "Ligero", sleep?.lightSeconds, COLORS.light, Math.round(((sleep?.lightSeconds || 0) / stageTotal) * 100));
  phasesRow.addSpacer();
  addStageColumn(phasesRow, "Despierto", sleep?.awakeSeconds, COLORS.awake, null);

  w.addSpacer(10);

  // Tarjeta 2: Gráfico de las últimas 7 noches
  const chartCard = w.addStack();
  chartCard.layoutVertically();
  chartCard.backgroundColor = COLORS.card;
  chartCard.cornerRadius = 14;
  chartCard.setPadding(10, 13, 8, 13);

  const chartHead = chartCard.addStack();
  chartHead.centerAlignContent();
  const cTitle = chartHead.addText("HISTORIAL 7 NOCHES");
  cTitle.font = Font.semiboldSystemFont(9);
  cTitle.textColor = COLORS.muted;
  chartHead.addSpacer();
  const goalTag = chartHead.addText(`Meta ${formatHm(SLEEP_GOAL_SEC)}`);
  goalTag.font = Font.mediumSystemFont(9);
  goalTag.textColor = COLORS.dim;

  chartCard.addSpacer(6);

  if (has7d) {
    const chartImg = chartCard.addImage(create7DayChartImage(data.sleepDaily, 264, 86, true));
    chartImg.imageSize = new Size(264, 86);
  } else {
    const empty = chartCard.addText(
      "Despliega el Worker actualizado para ver el gráfico de 7 noches."
    );
    empty.font = Font.mediumSystemFont(11);
    empty.textColor = COLORS.dim;
  }

  w.addSpacer(10);

  // Fila inferior: 2 KPIs de sueño (Promedio 7d + Biometría nocturna)
  const kpiRow = w.addStack();
  kpiRow.spacing = 10;

  addSleepKpiCard(kpiRow, {
    label: "PROMEDIO 7D",
    value: formatHm(data.sleepAvg7dSec),
    sub: balance7d
      ? balance7d.text
      : data.sleepAvg7dScore != null
        ? `Score medio ${data.sleepAvg7dScore}`
        : "Sin historial 7d",
    subColor: balance7d ? balance7d.color : COLORS.indigo,
  });

  const hr = sleep?.avgHeartRate ?? sleep?.restingHeartRate;
  const bioValue =
    hr != null
      ? `${Math.round(hr)} bpm`
      : sleep?.avgRespiration != null
        ? `${Number(sleep.avgRespiration).toFixed(1)} rpm`
        : "—";
  const bioParts = [];
  if (hr != null && sleep?.avgRespiration != null) {
    bioParts.push(`Resp ${Number(sleep.avgRespiration).toFixed(1)} rpm`);
  }
  if (sleep?.avgSpO2 != null) bioParts.push(`SpO₂ ${Math.round(sleep.avgSpO2)}%`);
  if (sleep?.avgSleepStress != null) bioParts.push(`Estrés ${Math.round(sleep.avgSleepStress)}`);

  addSleepKpiCard(kpiRow, {
    label: "BIOMETRÍA NOCTURNA",
    value: bioValue,
    sub: bioParts.length ? bioParts.join(" · ") : "FC y respiración",
    subColor: COLORS.cyan,
  });

  return w;
}

function addStageColumn(parent, label, seconds, color, pct) {
  const col = parent.addStack();
  col.layoutVertically();

  const top = col.addStack();
  top.centerAlignContent();
  top.spacing = 3;
  const dot = top.addText("●");
  dot.font = Font.systemFont(7);
  dot.textColor = color;
  const lbl = top.addText(label);
  lbl.font = Font.mediumSystemFont(9);
  lbl.textColor = COLORS.muted;

  const val = col.addText(formatCompactHm(seconds));
  val.font = Font.boldSystemFont(11.5);
  val.textColor = COLORS.text;
  val.lineLimit = 1;

  if (pct != null && seconds > 0) {
    const p = col.addText(`${pct}%`);
    p.font = Font.mediumSystemFont(8.5);
    p.textColor = COLORS.dim;
  }
}

function addSleepKpiCard(parent, { label, value, sub, subColor }) {
  const box = parent.addStack();
  box.layoutVertically();
  box.backgroundColor = COLORS.card;
  box.cornerRadius = 12;
  box.setPadding(9, 11, 9, 11);

  const head = box.addStack();
  const lbl = head.addText(label);
  lbl.font = Font.semiboldSystemFont(8.5);
  lbl.textColor = COLORS.muted;
  lbl.lineLimit = 1;
  head.addSpacer();

  box.addSpacer(3);

  const val = box.addText(value);
  val.font = Font.boldRoundedSystemFont(17);
  val.textColor = COLORS.text;
  val.minimumScaleFactor = 0.75;
  val.lineLimit = 1;

  box.addSpacer(2);

  const s = box.addText(sub);
  s.font = Font.mediumSystemFont(9.5);
  s.textColor = subColor || COLORS.muted;
  s.lineLimit = 1;
}

function buildErrorWidget(message) {
  const w = new ListWidget();
  applyNightGradient(w);
  w.setPadding(14, 14, 14, 14);
  const t = w.addText("🌙 Garmin Sueño");
  t.font = Font.boldSystemFont(13);
  t.textColor = COLORS.rose;
  w.addSpacer(6);
  const msg = w.addText(message);
  msg.font = Font.mediumSystemFont(11);
  msg.textColor = COLORS.muted;
  return w;
}

// ======================================================
// Ejecución principal
// ======================================================
const result = await fetchSleepMetrics();
let widget;

if (result.error) {
  widget = buildErrorWidget(result.error);
} else if (!result.data?.sleep) {
  widget = buildErrorWidget("No hay datos de sueño registrados todavía.");
} else {
  const family = config.widgetFamily || "medium";
  if (family === "accessoryCircular") {
    widget = buildAccessoryCircular(result.data);
  } else if (family === "accessoryRectangular") {
    widget = buildAccessoryRectangular(result.data);
  } else if (family === "small") {
    widget = buildSmallWidget(result.data, result.fromCache);
  } else if (family === "large") {
    widget = buildLargeWidget(result.data, result.fromCache);
  } else {
    widget = buildMediumWidget(result.data, result.fromCache);
  }
}

widget.url = APP_SLEEP_URL;
widget.refreshAfterDate = new Date(Date.now() + 20 * 60 * 1000);

if (config.runsInWidget) {
  Script.setWidget(widget);
} else {
  await widget.presentMedium();
}
Script.complete();
