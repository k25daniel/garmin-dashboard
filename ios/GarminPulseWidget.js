// Variables used by Scriptable.
// These must be at the very top of the file. Do not edit.
// icon-color: cyan; icon-glyph: running;

// ======================================================
// Garmin Pulse — Widget de Actividad, Edad Física y Entrenos (Scriptable)
// Optimizado para tamaño Mediano (también soporta Pequeño, Grande y Bloqueo)
// ======================================================

const WORKER_URL = "https://garmin-proxy.k25daniel.workers.dev/api/garmin/widget";
const WIDGET_TOKEN = "PEGA_AQUI_TU_WIDGET_TOKEN";
const APP_URL = "https://k25daniel.github.io/garmin-dashboard/";

const COLORS = {
  bgTop: new Color("#101b2e"),
  bgBottom: new Color("#080d16"),
  card: new Color("#16233a", 0.9),
  cardSoft: new Color("#1d2e4a", 0.72),
  text: new Color("#f8fafc"),
  muted: new Color("#94a3b8"),
  dim: new Color("#64748b"),
  green: new Color("#34d399"),
  cyan: new Color("#38bdf8"),
  indigo: new Color("#818cf8"),
  amber: new Color("#fbbf24"),
  rose: new Color("#fb7185"),
  track: new Color("#334155", 0.48),
};

const fm = FileManager.local();
const cachePath = fm.joinPath(fm.documentsDirectory(), "garmin_pulse_widget_cache.json");

function getLocalIsoDate(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function formatNum(n) {
  return Math.round(n || 0)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ".");
}

function formatAge(n) {
  if (n == null || !Number.isFinite(Number(n))) return "—";
  const rounded = Math.round(Number(n) * 10) / 10;
  return Number.isInteger(rounded) ? `${rounded}` : rounded.toFixed(1);
}

function formatDuration(seconds) {
  if (!seconds || seconds <= 0) return "—";
  const mins = Math.round(seconds / 60);
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (h <= 0) return `${m}m`;
  return m > 0 ? `${h}h ${String(m).padStart(2, "0")}m` : `${h}h`;
}

function formatDistanceKm(meters) {
  if (!meters || meters < 100) return null;
  const km = meters / 1000;
  return km >= 10 ? `${km.toFixed(1)} km` : `${km.toFixed(2).replace(/\.?0+$/, "")} km`;
}

function formatRelativeDay(isoDate) {
  if (!isoDate || !/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return "";
  const today = getLocalIsoDate();
  if (isoDate === today) return "Hoy";
  const yest = new Date();
  yest.setDate(yest.getDate() - 1);
  if (isoDate === getLocalIsoDate(yest)) return "Ayer";
  const [y, m, d] = isoDate.split("-").map(Number);
  const dt = new Date(y, m - 1, d);
  const days = ["Dom", "Lun", "Mar", "Mié", "Jue", "Vie", "Sáb"];
  return `${days[dt.getDay()]} ${d}`;
}

function getDayLetter(isoDate) {
  if (!isoDate || !/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return "";
  const [y, m, d] = isoDate.split("-").map(Number);
  const dt = new Date(y, m - 1, d);
  return ["D", "L", "M", "X", "J", "V", "S"][dt.getDay()];
}

function workoutEmoji(typeKey) {
  const k = String(typeKey || "").toLowerCase();
  if (k.includes("run") || k.includes("treadmill") || k.includes("track")) return "🏃";
  if (k.includes("cycl") || k.includes("bik") || k.includes("spin")) return "🚴";
  if (k.includes("strength") || k.includes("weight") || k.includes("gym") || k.includes("fitness")) return "🏋️";
  if (k.includes("swim")) return "🏊";
  if (k.includes("walk")) return "🚶";
  if (k.includes("hik")) return "🥾";
  if (k.includes("yoga") || k.includes("pilates") || k.includes("stretch")) return "🧘";
  if (k.includes("soccer") || k.includes("football")) return "⚽";
  if (k.includes("tennis") || k.includes("padel")) return "🎾";
  if (k.includes("hiit") || k.includes("cardio")) return "🔥";
  return "⚡";
}

function hrvStatusInfo(status) {
  const s = String(status || "").toUpperCase();
  if (s === "BALANCED") return { label: "Equilibrado", color: COLORS.green };
  if (s === "UNBALANCED") return { label: "Desequil.", color: COLORS.amber };
  if (s === "LOW" || s === "POOR") return { label: "Bajo", color: COLORS.rose };
  if (s === "HIGH") return { label: "Alto", color: COLORS.cyan };
  return { label: "—", color: COLORS.muted };
}

function fitnessAgeInfo(fa) {
  if (!fa || fa.fitnessAge == null) return null;
  const ageStr = `${formatAge(fa.fitnessAge)} años`;
  let sub = "Edad física hoy";
  let color = COLORS.cyan;

  if (fa.deltaYears != null) {
    if (fa.deltaYears <= -0.5) {
      sub = `${formatAge(fa.deltaYears)} años vs real`;
      color = COLORS.green;
    } else if (fa.deltaYears >= 0.5) {
      sub = `+${formatAge(fa.deltaYears)} años vs real`;
      color = COLORS.amber;
    } else {
      sub = `Igual a tu edad (${formatAge(fa.chronologicalAge)})`;
      color = COLORS.cyan;
    }
  } else if (fa.achievableFitnessAge != null) {
    sub = `Alcanzable: ${formatAge(fa.achievableFitnessAge)} años`;
    color = COLORS.green;
  } else if (fa.vo2Max != null) {
    sub = `VO₂ máx ${fa.vo2Max}`;
    color = COLORS.cyan;
  }

  return { ageStr, sub, color };
}

async function fetchMetrics() {
  const token = String(WIDGET_TOKEN || "").trim();
  if (!token || token === "PEGA_AQUI_TU_WIDGET_TOKEN") {
    return { error: "Falta pegar tu WIDGET_TOKEN en la línea 11 del script." };
  }

  try {
    const req = new Request(`${WORKER_URL}?date=${getLocalIsoDate()}`);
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

function applyDarkGradient(widget) {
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

function createProgressBarImage(pct, width, height, fillColor) {
  const dc = new DrawContext();
  dc.size = new Size(width, height);
  dc.opaque = false;
  dc.respectScreenScale = true;

  drawRoundedRect(dc, 0, 0, width, height, height / 2, COLORS.track);
  const clamped = Math.max(0, Math.min(100, pct));
  if (clamped > 0) {
    const fillW = Math.max(height, (clamped / 100) * width);
    drawRoundedRect(dc, 0, 0, Math.min(fillW, width), height, height / 2, fillColor);
  }
  return dc.getImage();
}

function createSteps7dChartImage(stepsDaily, defaultGoal, width, height) {
  const dc = new DrawContext();
  dc.size = new Size(width, height);
  dc.opaque = false;
  dc.respectScreenScale = true;

  const days = (Array.isArray(stepsDaily) ? stepsDaily : []).slice(-7);
  if (!days.length) return dc.getImage();

  const topPad = 12;
  const bottomPad = 14;
  const chartH = Math.max(20, height - topPad - bottomPad);
  const goal = defaultGoal || 10000;
  const maxSteps = Math.max(goal * 1.15, ...days.map((d) => d.totalSteps || 0));

  // Línea punteada de meta diaria
  const goalY = topPad + chartH - (goal / maxSteps) * chartH;
  dc.setFillColor(new Color("#94a3b8", 0.35));
  for (let gx = 0; gx < width; gx += 7) {
    dc.fillRect(new Rect(gx, goalY, Math.min(4, width - gx), 1));
  }

  const slotW = width / days.length;
  const barW = Math.min(20, Math.max(10, slotW * 0.54));

  for (let i = 0; i < days.length; i++) {
    const d = days[i];
    const cx = i * slotW + slotW / 2;
    const x = cx - barW / 2;
    const steps = d.totalSteps || 0;
    const isLast = i === days.length - 1;
    const dayGoal = d.stepGoal || goal;

    drawRoundedRect(dc, x, topPad, barW, chartH, 3, new Color("#334155", 0.22));

    if (steps > 0) {
      const barH = Math.max(4, (steps / maxSteps) * chartH);
      const barY = topPad + chartH - barH;
      const barColor = steps >= dayGoal ? COLORS.green : isLast ? COLORS.cyan : new Color("#38bdf8", 0.65);
      drawRoundedRect(dc, x, barY, barW, barH, 3, barColor);

      const kLabel = steps >= 1000 ? `${(steps / 1000).toFixed(1).replace(".0", "")}k` : `${steps}`;
      dc.setFont(Font.semiboldSystemFont(7.5));
      dc.setTextColor(isLast ? COLORS.text : COLORS.muted);
      dc.setTextAlignedCenter();
      dc.drawTextInRect(kLabel, new Rect(i * slotW, Math.max(0, barY - 11), slotW, 10));
    }

    dc.setFont(isLast ? Font.boldSystemFont(9) : Font.mediumSystemFont(9));
    dc.setTextColor(isLast ? COLORS.cyan : COLORS.dim);
    dc.setTextAlignedCenter();
    dc.drawTextInRect(getDayLetter(d.date), new Rect(i * slotW, height - bottomPad + 2, slotW, 12));
  }

  return dc.getImage();
}

function addStepsCard(parent, stepsToday, barWidth = 116) {
  const steps = stepsToday?.totalSteps || 0;
  const goal = stepsToday?.stepGoal || 10000;
  const pct = Math.min(100, Math.round((steps / Math.max(1, goal)) * 100));
  const barColor = steps >= goal ? COLORS.green : COLORS.cyan;

  const box = parent.addStack();
  box.layoutVertically();
  box.backgroundColor = COLORS.card;
  box.cornerRadius = 12;
  box.setPadding(8, 10, 8, 10);

  const head = box.addStack();
  head.centerAlignContent();
  const lbl = head.addText("👟 PASOS HOY");
  lbl.font = Font.semiboldSystemFont(8.5);
  lbl.textColor = COLORS.muted;
  lbl.lineLimit = 1;
  head.addSpacer();
  const pctTxt = head.addText(`${pct}%`);
  pctTxt.font = Font.boldSystemFont(9.5);
  pctTxt.textColor = barColor;

  box.addSpacer(3);

  const val = box.addText(formatNum(steps));
  val.font = Font.boldRoundedSystemFont(19);
  val.textColor = COLORS.text;
  val.minimumScaleFactor = 0.75;
  val.lineLimit = 1;

  box.addSpacer(4);

  const barImg = box.addImage(createProgressBarImage(pct, barWidth, 5, barColor));
  barImg.imageSize = new Size(barWidth, 5);
  barImg.cornerRadius = 2.5;

  box.addSpacer(3);

  const subText =
    steps >= goal
      ? `¡Meta ${formatNum(goal)} lograda!`
      : `Meta ${formatNum(goal)}`;
  const sub = box.addText(subText);
  sub.font = Font.mediumSystemFont(9);
  sub.textColor = steps >= goal ? COLORS.green : COLORS.dim;
  sub.lineLimit = 1;

  return box;
}

function addFitnessAgeCard(parent, data, showExtra = false) {
  const faInfo = fitnessAgeInfo(data.fitnessAge);

  const box = parent.addStack();
  box.layoutVertically();
  box.backgroundColor = COLORS.card;
  box.cornerRadius = 12;
  box.setPadding(8, 10, 8, 10);

  const head = box.addStack();
  head.centerAlignContent();
  const lbl = head.addText(faInfo ? "🧬 EDAD FÍSICA" : "💚 HRV NOCTURNO");
  lbl.font = Font.semiboldSystemFont(8.5);
  lbl.textColor = COLORS.muted;
  lbl.lineLimit = 1;
  head.addSpacer();

  if (faInfo && data.fitnessAge?.vo2Max != null) {
    const vo2 = head.addText(`VO₂ ${Math.round(data.fitnessAge.vo2Max)}`);
    vo2.font = Font.semiboldSystemFont(8.5);
    vo2.textColor = COLORS.indigo;
  }

  box.addSpacer(3);

  if (faInfo) {
    const val = box.addText(faInfo.ageStr);
    val.font = Font.boldRoundedSystemFont(19);
    val.textColor = COLORS.text;
    val.minimumScaleFactor = 0.75;
    val.lineLimit = 1;

    box.addSpacer(3);

    const sub = box.addText(faInfo.sub);
    sub.font = Font.semiboldSystemFont(9.5);
    sub.textColor = faInfo.color;
    sub.lineLimit = 1;

    if (showExtra) {
      box.addSpacer(2);
      const extraParts = [];
      if (data.fitnessAge?.achievableFitnessAge != null) {
        extraParts.push(`Obj. ${formatAge(data.fitnessAge.achievableFitnessAge)} años`);
      }
      if (data.hrv?.lastNightAvg != null) {
        extraParts.push(`HRV ${Math.round(data.hrv.lastNightAvg)}ms`);
      }
      if (extraParts.length) {
        const ex = box.addText(extraParts.join(" · "));
        ex.font = Font.mediumSystemFont(8.5);
        ex.textColor = COLORS.dim;
        ex.lineLimit = 1;
      }
    }
  } else {
    // Fallback automático a HRV si Garmin aún no devuelve Edad Física
    const hrvVal = data.hrv?.lastNightAvg != null ? `${Math.round(data.hrv.lastNightAvg)} ms` : "—";
    const hrvInfo = hrvStatusInfo(data.hrv?.status);
    const val = box.addText(hrvVal);
    val.font = Font.boldRoundedSystemFont(19);
    val.textColor = COLORS.text;
    val.minimumScaleFactor = 0.75;
    val.lineLimit = 1;

    box.addSpacer(3);

    const sub = box.addText(hrvInfo.label);
    sub.font = Font.semiboldSystemFont(9.5);
    sub.textColor = hrvInfo.color;
    sub.lineLimit = 1;
  }

  return box;
}

function addWorkoutRow(parent, act, compact = true) {
  const row = parent.addStack();
  row.centerAlignContent();
  row.spacing = 6;

  const ico = row.addText(workoutEmoji(act.typeKey));
  ico.font = Font.systemFont(compact ? 11 : 13);

  const name = row.addText(act.name || "Entrenamiento");
  name.font = Font.semiboldSystemFont(compact ? 10.5 : 11.5);
  name.textColor = COLORS.text;
  name.lineLimit = 1;

  row.addSpacer();

  const stats = [];
  const dist = formatDistanceKm(act.distanceMeters);
  if (dist) stats.push(dist);
  const dur = formatDuration(act.durationSeconds);
  if (dur !== "—") stats.push(dur);
  const day = formatRelativeDay(act.date);
  if (day) stats.push(day);

  const meta = row.addText(stats.join(" · "));
  meta.font = Font.mediumSystemFont(compact ? 9.5 : 10);
  meta.textColor = COLORS.amber;
  meta.lineLimit = 1;
}

// ======================================================
// Pantalla de bloqueo: Circular
// ======================================================
function buildAccessoryCircular(data) {
  const w = new ListWidget();
  const steps = data.stepsToday?.totalSteps || 0;
  const goal = data.stepsToday?.stepGoal || 10000;
  const pct = Math.min(100, Math.round((steps / Math.max(1, goal)) * 100));

  const stack = w.addStack();
  stack.layoutVertically();
  stack.centerAlignContent();

  const ico = stack.addText("👟");
  ico.font = Font.systemFont(10);
  ico.centerAlignText();

  const main = stack.addText(`${pct}%`);
  main.font = Font.boldRoundedSystemFont(16);
  main.centerAlignText();

  const kSteps = steps >= 1000 ? `${(steps / 1000).toFixed(1)}k` : `${steps}`;
  const sub = stack.addText(kSteps);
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
  const steps = data.stepsToday?.totalSteps || 0;
  const goal = data.stepsToday?.stepGoal || 10000;
  const pct = Math.min(100, Math.round((steps / Math.max(1, goal)) * 100));
  const faInfo = fitnessAgeInfo(data.fitnessAge);
  const latestAct = Array.isArray(data.recentActivities) ? data.recentActivities[0] : null;

  const t1 = w.addText(
    faInfo ? `⚡ PULSE · 🧬 ${faInfo.ageStr}` : "⚡ GARMIN PULSE"
  );
  t1.font = Font.boldSystemFont(10);
  t1.textOpacity = 0.78;
  t1.lineLimit = 1;

  const t2 = w.addText(`👟 ${formatNum(steps)} pasos (${pct}%)`);
  t2.font = Font.semiboldSystemFont(13);
  t2.lineLimit = 1;

  const actText = latestAct
    ? `${workoutEmoji(latestAct.typeKey)} ${latestAct.name} · ${formatDuration(latestAct.durationSeconds)}`
    : `🔥 ${data.workouts7d?.count ?? 0} ent. (7d) · ${data.workouts7d?.totalDistanceKm ?? 0} km`;
  const t3 = w.addText(actText);
  t3.font = Font.mediumSystemFont(11);
  t3.textOpacity = 0.9;
  t3.lineLimit = 1;

  return w;
}

// ======================================================
// Widget Pequeño (Small)
// ======================================================
function buildSmallWidget(data, fromCache) {
  const w = new ListWidget();
  applyDarkGradient(w);
  w.setPadding(12, 12, 11, 12);

  const steps = data.stepsToday?.totalSteps || 0;
  const goal = data.stepsToday?.stepGoal || 10000;
  const pct = Math.min(100, Math.round((steps / Math.max(1, goal)) * 100));
  const barColor = steps >= goal ? COLORS.green : COLORS.cyan;
  const faInfo = fitnessAgeInfo(data.fitnessAge);
  const latestAct = Array.isArray(data.recentActivities) ? data.recentActivities[0] : null;

  const header = w.addStack();
  header.centerAlignContent();
  const title = header.addText("⚡ Pulse");
  title.font = Font.boldSystemFont(12);
  title.textColor = COLORS.cyan;
  header.addSpacer();
  const pctBadge = header.addText(`${pct}%`);
  pctBadge.font = Font.boldSystemFont(10.5);
  pctBadge.textColor = barColor;
  if (fromCache) {
    header.addSpacer(3);
    const off = header.addText("•");
    off.font = Font.boldSystemFont(11);
    off.textColor = COLORS.amber;
  }

  w.addSpacer(6);

  const sLbl = w.addText("PASOS HOY");
  sLbl.font = Font.semiboldSystemFont(8.5);
  sLbl.textColor = COLORS.muted;

  const sVal = w.addText(formatNum(steps));
  sVal.font = Font.boldRoundedSystemFont(23);
  sVal.textColor = COLORS.text;
  sVal.minimumScaleFactor = 0.75;
  sVal.lineLimit = 1;

  w.addSpacer(4);

  const barImg = w.addImage(createProgressBarImage(pct, 120, 6, barColor));
  barImg.imageSize = new Size(120, 6);
  barImg.cornerRadius = 3;

  w.addSpacer(8);

  if (faInfo) {
    const faRow = w.addStack();
    faRow.centerAlignContent();
    const faTxt = faRow.addText(`🧬 ${faInfo.ageStr}`);
    faTxt.font = Font.semiboldSystemFont(10.5);
    faTxt.textColor = faInfo.color;
    faTxt.lineLimit = 1;
  } else if (data.hrv?.lastNightAvg != null) {
    const hrvTxt = w.addText(`💚 HRV ${Math.round(data.hrv.lastNightAvg)} ms`);
    hrvTxt.font = Font.semiboldSystemFont(10.5);
    hrvTxt.textColor = hrvStatusInfo(data.hrv?.status).color;
  }

  w.addSpacer(3);

  const bottomText = latestAct
    ? `${workoutEmoji(latestAct.typeKey)} ${latestAct.name}`
    : `🔥 ${data.workouts7d?.count ?? 0} ent. · ${data.workouts7d?.totalDistanceKm ?? 0} km`;
  const bTxt = w.addText(bottomText);
  bTxt.font = Font.mediumSystemFont(9.5);
  bTxt.textColor = COLORS.muted;
  bTxt.lineLimit = 1;

  return w;
}

// ======================================================
// Widget Mediano (Medium — diseño principal)
// Pasos diarios + Edad física hoy + Últimos entrenos
// ======================================================
function buildMediumWidget(data, fromCache) {
  const w = new ListWidget();
  applyDarkGradient(w);
  w.setPadding(11, 13, 10, 13);

  const workouts7d = data.workouts7d || {};
  const activities = Array.isArray(data.recentActivities) ? data.recentActivities : [];

  // Cabecera
  const header = w.addStack();
  header.centerAlignContent();
  const title = header.addText("⚡ Garmin Pulse");
  title.font = Font.boldSystemFont(12.5);
  title.textColor = COLORS.text;
  header.addSpacer();

  const wBadge = header.addText(
    `🔥 ${workouts7d.count ?? 0} ent. · ${workouts7d.totalDistanceKm ?? 0} km`
  );
  wBadge.font = Font.semiboldSystemFont(9.5);
  wBadge.textColor = COLORS.amber;
  header.addSpacer(6);

  const syncTime = data.syncedAt
    ? new Date(data.syncedAt).toLocaleTimeString("es-ES", { hour: "2-digit", minute: "2-digit" })
    : "";
  const meta = header.addText(fromCache ? `Caché ${syncTime}` : syncTime);
  meta.font = Font.mediumSystemFont(9);
  meta.textColor = COLORS.dim;

  w.addSpacer(7);

  // Fila superior: 2 tarjetas (Pasos hoy + Edad física)
  const topRow = w.addStack();
  topRow.spacing = 8;
  addStepsCard(topRow, data.stepsToday, 114);
  addFitnessAgeCard(topRow, data, false);

  w.addSpacer(7);

  // Bloque inferior: Últimos entrenos
  const actBox = w.addStack();
  actBox.layoutVertically();
  actBox.backgroundColor = COLORS.cardSoft;
  actBox.cornerRadius = 10;
  actBox.setPadding(6, 10, 6, 10);

  const actHead = actBox.addStack();
  const aLbl = actHead.addText("ÚLTIMOS ENTRENOS");
  aLbl.font = Font.semiboldSystemFont(8);
  aLbl.textColor = COLORS.muted;
  actHead.addSpacer();

  actBox.addSpacer(3);

  if (activities.length > 0) {
    const shown = activities.slice(0, 2);
    for (let i = 0; i < shown.length; i++) {
      if (i > 0) actBox.addSpacer(3);
      addWorkoutRow(actBox, shown[i], true);
    }
  } else {
    const empty = actBox.addText("Sin entrenamientos recientes registrados");
    empty.font = Font.mediumSystemFont(10);
    empty.textColor = COLORS.dim;
  }

  return w;
}

// ======================================================
// Widget Grande (Large)
// ======================================================
function buildLargeWidget(data, fromCache) {
  const w = new ListWidget();
  applyDarkGradient(w);
  w.setPadding(15, 16, 14, 16);

  const workouts7d = data.workouts7d || {};
  const activities = Array.isArray(data.recentActivities) ? data.recentActivities : [];
  const hasSteps7d = Array.isArray(data.stepsDaily) && data.stepsDaily.length > 0;

  // Cabecera
  const header = w.addStack();
  header.centerAlignContent();
  const title = header.addText("⚡ Garmin Pulse");
  title.font = Font.boldSystemFont(15);
  title.textColor = COLORS.text;
  header.addSpacer();
  const syncTime = data.syncedAt
    ? new Date(data.syncedAt).toLocaleTimeString("es-ES", { hour: "2-digit", minute: "2-digit" })
    : "";
  const meta = header.addText(fromCache ? `Caché ${syncTime}` : `Act. ${syncTime}`);
  meta.font = Font.mediumSystemFont(10.5);
  meta.textColor = COLORS.dim;

  w.addSpacer(10);

  // Fila superior: Pasos hoy + Edad física
  const topRow = w.addStack();
  topRow.spacing = 10;
  addStepsCard(topRow, data.stepsToday, 118);
  addFitnessAgeCard(topRow, data, true);

  w.addSpacer(10);

  // Gráfico de pasos de los últimos 7 días
  const chartCard = w.addStack();
  chartCard.layoutVertically();
  chartCard.backgroundColor = COLORS.card;
  chartCard.cornerRadius = 13;
  chartCard.setPadding(9, 12, 7, 12);

  const chartHead = chartCard.addStack();
  chartHead.centerAlignContent();
  const cTitle = chartHead.addText("PASOS ÚLTIMOS 7 DÍAS");
  cTitle.font = Font.semiboldSystemFont(8.5);
  cTitle.textColor = COLORS.muted;
  chartHead.addSpacer();
  if (hasSteps7d) {
    const avg7 = Math.round(
      data.stepsDaily.reduce((acc, d) => acc + (d.totalSteps || 0), 0) / data.stepsDaily.length
    );
    const avgLbl = chartHead.addText(`Prom ${formatNum(avg7)}`);
    avgLbl.font = Font.mediumSystemFont(9);
    avgLbl.textColor = COLORS.cyan;
  }

  chartCard.addSpacer(5);

  if (hasSteps7d) {
    const chartImg = chartCard.addImage(
      createSteps7dChartImage(data.stepsDaily, data.stepsToday?.stepGoal || 10000, 264, 78)
    );
    chartImg.imageSize = new Size(264, 78);
  } else {
    const empty = chartCard.addText("Despliega el Worker para ver el historial de 7 días.");
    empty.font = Font.mediumSystemFont(10);
    empty.textColor = COLORS.dim;
  }

  w.addSpacer(10);

  // Bloque inferior: Últimos entrenos (hasta 3)
  const actCard = w.addStack();
  actCard.layoutVertically();
  actCard.backgroundColor = COLORS.card;
  actCard.cornerRadius = 13;
  actCard.setPadding(10, 12, 10, 12);

  const actHead = actCard.addStack();
  actHead.centerAlignContent();
  const aTitle = actHead.addText("ÚLTIMOS ENTRENOS");
  aTitle.font = Font.semiboldSystemFont(8.5);
  aTitle.textColor = COLORS.muted;
  actHead.addSpacer();
  const wSum = actHead.addText(
    `7d: ${workouts7d.count ?? 0} ses. · ${workouts7d.totalDistanceKm ?? 0} km`
  );
  wSum.font = Font.semiboldSystemFont(9);
  wSum.textColor = COLORS.amber;

  actCard.addSpacer(6);

  if (activities.length > 0) {
    const shown = activities.slice(0, 3);
    for (let i = 0; i < shown.length; i++) {
      if (i > 0) actCard.addSpacer(5);
      addWorkoutRow(actCard, shown[i], false);
    }
  } else {
    const empty = actCard.addText("Sin entrenamientos recientes registrados");
    empty.font = Font.mediumSystemFont(10.5);
    empty.textColor = COLORS.dim;
  }

  return w;
}

function buildErrorWidget(message) {
  const w = new ListWidget();
  applyDarkGradient(w);
  w.setPadding(14, 14, 14, 14);
  const t = w.addText("⚡ Garmin Pulse");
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
const result = await fetchMetrics();
let widget;

if (result.error) {
  widget = buildErrorWidget(result.error);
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

widget.url = APP_URL;
widget.refreshAfterDate = new Date(Date.now() + 20 * 60 * 1000);

if (config.runsInWidget) {
  Script.setWidget(widget);
} else {
  await widget.presentMedium();
}
Script.complete();
