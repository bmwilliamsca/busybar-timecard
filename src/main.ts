import { device } from "@shared/device";
import { loadValues } from "@shared/settings";
import { column, render, row, stack, type Node } from "@busy-app/busy-lib";
import manifest from "./appmeta/manifest.json";

const APP = manifest.id;
const TICK_MS = 1000;
const CELEB_STEP_MS = 300;
const CELEB_FRAMES = 16;
const NUDGE_STEP_SEC = 300;
const CONFIRM_RESET_MS = 3000;
const STORAGE_KEY = "timecard_state_v13";

const WHITE = "#FFFFFFFF";
const SUBTLE_WHITE = "#FFFFFF99";
const TRACK_BORDER = "#FFFFFF45";
const TRACK_BG = "#FFFFFF14";
const COLOR_WORK = "#00E676FF";
const COLOR_BREAK = "#FFB300FF";
const COLOR_DONE = "#00E5FFFF";
const COLOR_WARN = "#FFEA00FF";
const COLOR_LUNCH = "#FF9100FF";
const COLOR_OT = "#FF4081FF";
const COLOR_IDLE = "#FFFFFF55";
const COLOR_MEETING = "#29B6F6FF";

const CONFETTI_COLORS = ["#00E5FFFF", "#FFEA00FF", "#FF4081FF", "#00E676FF", "#FFFFFFFF"];
const CELEB_IDS = ["cf_0", "cf_1", "cf_2", "cf_3", "cf_4", "cf_5", "cf_6", "cf_7"];
const DISPLAY_MODES = ["elapsed", "remaining", "percent", "clockout", "clock"] as const;

type ShiftMode = "idle" | "working" | "paused";
type RightDisplayMode = (typeof DISPLAY_MODES)[number];

interface AppConfig {
  workdayHours: number;
  rightDisplay: RightDisplayMode;
  meetingModeDefault: boolean;
  colorWork: string;
  colorText: string;
  colorMeeting: string;
  colorBreak: string;
  colorOvertime: string;
  colorDone: string;
  celebration: boolean;
  lunchReminderHours: number;
  warnBeforeMin: number;
  trackOvertime: boolean;
}

interface PersistedState {
  mode: ShiftMode;
  workedMs: number;
  breakMs: number;
  segStart: number;
  tookBreak: boolean;
  celebratedGoal: boolean;
  meetingMode: boolean | null;
  displayOverride: RightDisplayMode | null;
  dateKey: string;
}

const DEFAULT_CONFIG: AppConfig = {
  workdayHours: 8,
  rightDisplay: "elapsed",
  meetingModeDefault: false,
  colorWork: COLOR_WORK,
  colorText: WHITE,
  colorMeeting: COLOR_MEETING,
  colorBreak: COLOR_BREAK,
  colorOvertime: COLOR_OT,
  colorDone: COLOR_DONE,
  celebration: true,
  lunchReminderHours: 4,
  warnBeforeMin: 15,
  trackOvertime: true,
};

function pad2(n: number): string {
  const v = Math.floor(n);
  return v < 10 ? "0" + v : "" + v;
}

function getTodayKey(): string {
  const d = new Date();
  if (d.getFullYear() < 2024) return "";
  return d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate());
}

function formatTimeOfDay(d: Date): string {
  const h24 = d.getHours();
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  const suffix = h24 >= 12 ? "p" : "a";
  return h12 + ":" + pad2(d.getMinutes()) + suffix;
}

function clampInt(val: unknown, min: number, max: number, fallback: number): number {
  const n = typeof val === "number" ? val : Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

function parseBool(val: unknown, fallback: boolean): boolean {
  if (typeof val === "boolean") return val;
  if (typeof val === "string") {
    const s = val.trim().toLowerCase();
    if (s === "true" || s === "1") return true;
    if (s === "false" || s === "0") return false;
  }
  return fallback;
}

function parseRightDisplay(val: unknown, fallback: RightDisplayMode): RightDisplayMode {
  if (typeof val !== "string") return fallback;
  const cleaned = val.trim().toLowerCase();
  for (let i = 0; i < DISPLAY_MODES.length; i++) {
    if (DISPLAY_MODES[i] === cleaned) return DISPLAY_MODES[i];
  }
  return fallback;
}

function parseColor(val: unknown, fallback: string): string {
  if (typeof val !== "string") return fallback;
  const s = val.trim().toUpperCase();
  return /^#[0-9A-F]{8}$/.test(s) ? s : fallback;
}

function formatClock(totalSec: number): string {
  const s = Math.max(0, Math.floor(totalSec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (h > 0) return h + ":" + pad2(m) + ":" + pad2(sec);
  return pad2(m) + ":" + pad2(sec);
}

function formatShortClock(totalSec: number): string {
  const s = Math.max(0, Math.floor(totalSec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (h > 0) return h + ":" + pad2(m);
  return pad2(m) + ":" + pad2(sec);
}

function positive(v: unknown): number {
  return typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 0;
}

function freshState(): PersistedState {
  return {
    mode: "idle",
    workedMs: 0,
    breakMs: 0,
    segStart: 0,
    tookBreak: false,
    celebratedGoal: false,
    meetingMode: null,
    displayOverride: null,
    dateKey: getTodayKey(),
  };
}

function loadState(): PersistedState {
  const today = getTodayKey();
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return freshState();
    const d = JSON.parse(raw) as Partial<PersistedState>;
    if (today && typeof d.dateKey === "string" && d.dateKey !== "" && d.dateKey !== today) {
      return freshState();
    }
    const mode: ShiftMode = d.mode === "working" || d.mode === "paused" ? d.mode : "idle";
    const segStart = positive(d.segStart);
    return {
      mode: segStart > 0 ? mode : "idle",
      workedMs: positive(d.workedMs),
      breakMs: positive(d.breakMs),
      segStart,
      tookBreak: Boolean(d.tookBreak),
      celebratedGoal: Boolean(d.celebratedGoal),
      meetingMode: typeof d.meetingMode === "boolean" ? d.meetingMode : null,
      displayOverride:
        typeof d.displayOverride === "string" ? parseRightDisplay(d.displayOverride, "elapsed") : null,
      dateKey: typeof d.dateKey === "string" && d.dateKey !== "" ? d.dateKey : today,
    };
  } catch {
    return freshState();
  }
}

function saveState(state: PersistedState): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota errors
  }
}

function liveMs(state: PersistedState, now: number, mode: ShiftMode): number {
  return state.mode === mode && state.segStart > 0 ? Math.max(0, now - state.segStart) : 0;
}

function workSeconds(state: PersistedState, now: number): number {
  return Math.floor((state.workedMs + liveMs(state, now, "working")) / 1000);
}

function breakSeconds(state: PersistedState, now: number): number {
  return Math.floor((state.breakMs + liveMs(state, now, "paused")) / 1000);
}

function settle(state: PersistedState, now: number): void {
  state.workedMs += liveMs(state, now, "working");
  state.breakMs += liveMs(state, now, "paused");
  state.segStart = now;
}

function isMeetingActive(state: PersistedState, cfg: AppConfig): boolean {
  return state.meetingMode !== null ? state.meetingMode : cfg.meetingModeDefault;
}

function activeDisplayMode(state: PersistedState, cfg: AppConfig): RightDisplayMode {
  return state.displayOverride !== null ? state.displayOverride : cfg.rightDisplay;
}

function buildCelebrationElements(frameIdx: number) {
  const elements = [];
  for (let i = 0; i < CELEB_IDS.length; i++) {
    const baseX = ((i * 7 + frameIdx * 3) % 68) + 2;
    const rawY = (frameIdx * 2 + i * 3) % 18;
    if (rawY >= 15) continue;
    const size = i % 3 === 0 ? 2 : 1;
    const color = CONFETTI_COLORS[(i + frameIdx) % CONFETTI_COLORS.length];
    elements.push({
      id: CELEB_IDS[i],
      type: "rectangle" as const,
      x: baseX,
      y: rawY,
      width: size,
      height: size,
      fill: "solid" as const,
      fill_colors: [color],
      border_width: 0,
      z_index: 10,
    });
  }
  return elements;
}

function buildFrame(
  state: PersistedState,
  cfg: AppConfig,
  now: number,
  resetFlash: boolean,
  confirmReset: boolean,
): Node {
  if (resetFlash) {
    return column(
      { width: 72, height: 16, justify: "center", align: "center" },
      [{ type: "text", id: "status_txt", text: "Time Cleared!", font: "small", color: cfg.colorDone }],
    );
  }

  if (confirmReset) {
    return column(
      { width: 72, height: 16, justify: "center", align: "center" },
      [{ type: "text", id: "status_txt", text: "Reset? Click OK", font: "small", color: COLOR_WARN }],
    );
  }

  const goalSec = cfg.workdayHours * 3600;
  const elapsedSec = workSeconds(state, now);
  const workSec = cfg.trackOvertime ? elapsedSec : Math.min(elapsedSec, goalSec);
  const currentBreakSec = breakSeconds(state, now);
  const ratio = goalSec > 0 ? Math.min(1, workSec / goalSec) : 0;
  const pct = Math.min(100, Math.floor(ratio * 100));
  const remSec = Math.max(0, goalSec - workSec);
  const isOvertime = cfg.trackOvertime && workSec > goalSec;
  const isOnLimit = workSec >= goalSec && !isOvertime;
  const isWarn = cfg.warnBeforeMin > 0 && remSec > 0 && remSec <= cfg.warnBeforeMin * 60;
  const needsLunch =
    state.mode === "working" &&
    !state.tookBreak &&
    cfg.lunchReminderHours > 0 &&
    workSec >= cfg.lunchReminderHours * 3600;

  const meetingActive = isMeetingActive(state, cfg);
  const displayMode = activeDisplayMode(state, cfg);

  let leftText = meetingActive ? "In a Meeting" : "Working";
  let leftColor = meetingActive ? cfg.colorMeeting : cfg.colorText;
  let rightText = "";
  let rightColor = meetingActive ? cfg.colorMeeting : SUBTLE_WHITE;

  if (state.mode === "idle") {
    leftText = meetingActive ? "In a Meeting" : "Ready";
    leftColor = meetingActive ? cfg.colorMeeting : SUBTLE_WHITE;
    rightText = cfg.workdayHours + "h";
    rightColor = meetingActive ? cfg.colorMeeting : SUBTLE_WHITE;
  } else if (state.mode === "paused") {
    leftText = "Break";
    leftColor = cfg.colorBreak;
    rightText = formatShortClock(currentBreakSec);
    rightColor = cfg.colorBreak;
  } else if (needsLunch && Math.floor(workSec / 2) % 2 === 0) {
    leftText = "Take a Break!";
    leftColor = COLOR_LUNCH;
  } else if (isOvertime) {
    leftText = "Overtime";
    leftColor = cfg.colorOvertime;
    rightText = "+" + formatShortClock(workSec - goalSec);
    rightColor = cfg.colorOvertime;
  } else if (isOnLimit) {
    leftText = "Shift Done!";
    leftColor = cfg.colorDone;
    rightText = "100%";
    rightColor = cfg.colorDone;
  } else {
    if (meetingActive) {
      leftColor = cfg.colorMeeting;
      rightColor = cfg.colorMeeting;
    } else {
      leftColor = isWarn ? COLOR_WARN : cfg.colorText;
      rightColor = isWarn ? COLOR_WARN : SUBTLE_WHITE;
    }

    if (displayMode === "clock") {
      leftText = formatTimeOfDay(new Date(now));
      rightText = formatClock(workSec);
    } else {
      leftText = meetingActive ? "In a Meeting" : "Working";
      if (displayMode === "remaining") {
        rightText = "-" + formatClock(remSec);
      } else if (displayMode === "percent") {
        rightText = formatShortClock(workSec) + " " + pct + "%";
      } else if (displayMode === "clockout") {
        const end = new Date(now + remSec * 1000);
        rightText = formatTimeOfDay(end);
      } else {
        rightText = formatClock(workSec);
      }
    }
  }

  const BAR_W = 70;
  const BAR_H = 6;
  const MAX_FILL = BAR_W - 2;
  const fillW = workSec > 0 ? Math.max(1, Math.min(MAX_FILL, Math.round(ratio * MAX_FILL))) : 0;

  let fillColor = meetingActive ? cfg.colorMeeting : cfg.colorWork;
  if (state.mode === "paused") fillColor = cfg.colorBreak;
  else if (needsLunch) fillColor = COLOR_LUNCH;
  else if (isOvertime) fillColor = cfg.colorOvertime;
  else if (isOnLimit) fillColor = cfg.colorDone;
  else if (!meetingActive && isWarn) fillColor = COLOR_WARN;
  else if (state.mode === "idle") fillColor = meetingActive ? cfg.colorMeeting : COLOR_IDLE;

  const borderCol = meetingActive ? cfg.colorMeeting : TRACK_BORDER;

  const topChildren: Node[] = [
    { type: "text", id: "status_txt", text: leftText, font: "small", color: leftColor },
  ];
  if (rightText !== "") {
    topChildren.push({ type: "text", id: "goal_txt", text: rightText, font: "small", color: rightColor });
  }

  const barChildren: Node[] = [
    {
      type: "rectangle",
      id: "bar_track",
      width: BAR_W,
      height: BAR_H,
      fill: "solid",
      fill_colors: [TRACK_BG],
      border_width: 1,
      border_color: borderCol,
      z_index: 1,
    },
  ];
  if (fillW > 0) {
    barChildren.push({
      type: "rectangle",
      id: "bar_fill",
      dx: 1,
      width: fillW,
      height: BAR_H - 2,
      fill: "solid",
      fill_colors: [fillColor],
      border_width: 0,
      z_index: 2,
    });
  }

  return column(
    { width: 72, height: 16, justify: "between", align: "center", padding: { top: 1, bottom: 1, left: 1, right: 1 } },
    [
      row({ width: 70, justify: rightText !== "" ? "between" : "center", align: "center" }, topChildren),
      stack({ width: BAR_W, height: BAR_H, justify: "start", align: "center" }, barChildren),
    ],
  );
}

function main(): void {
  const state = loadState();
  const cfg: AppConfig = { ...DEFAULT_CONFIG };
  let stopped = false;
  let drawBusy = false;
  let drawQueued = false;
  let onScreen: string[] = [];
  let celebOnScreen: string[] = [];
  let fileSettingsTried = false;
  let celebTimer: ReturnType<typeof setInterval> | null = null;
  let flashTimer: ReturnType<typeof setTimeout> | null = null;
  let confirmTimer: ReturnType<typeof setTimeout> | null = null;
  let resetFlash = false;
  let confirmReset = false;
  let celebFrame = 0;

  const report = (err: unknown) =>
    console.error(APP + ": " + (err instanceof Error ? err.message : String(err)));

  function cancelConfirmReset(): void {
    confirmReset = false;
    if (confirmTimer !== null) {
      clearTimeout(confirmTimer);
      confirmTimer = null;
    }
  }

  function stopCelebration(): void {
    if (celebTimer !== null) {
      clearInterval(celebTimer);
      celebTimer = null;
    }
    celebFrame = 0;
    if (celebOnScreen.length > 0) {
      const toClear = celebOnScreen;
      celebOnScreen = [];
      void device.DisplayClear({ application_name: APP, element_ids: toClear }).catch(report);
    }
  }

  async function drawCelebrationStep(): Promise<void> {
    if (stopped || celebTimer === null) return;
    if (celebFrame >= CELEB_FRAMES) {
      stopCelebration();
      return;
    }
    const particles = buildCelebrationElements(celebFrame);
    const nextIds = particles.map((p) => p.id);
    const stale = celebOnScreen.filter((id) => !nextIds.includes(id));
    celebFrame += 1;

    try {
      if (stale.length > 0) {
        try {
          await device.DisplayClear({ application_name: APP, element_ids: stale });
        } catch (err) {
          report(err);
        }
      }
      if (particles.length > 0) {
        await device.DisplayDraw({ application_name: APP, priority: 50, elements: particles });
      }
      celebOnScreen = nextIds;
    } catch (err) {
      report(err);
    }
  }

  function startCelebration(): void {
    if (!cfg.celebration || state.celebratedGoal || celebTimer !== null) return;
    state.celebratedGoal = true;
    saveState(state);
    celebFrame = 0;
    void drawCelebrationStep();
    celebTimer = setInterval(() => {
      void drawCelebrationStep();
    }, CELEB_STEP_MS);
  }

  async function drawNow(): Promise<void> {
    if (stopped) return;
    if (drawBusy) {
      drawQueued = true;
      return;
    }
    drawBusy = true;
    try {
      const elements = render(buildFrame(state, cfg, Date.now(), resetFlash, confirmReset));
      const ids = elements
        .map((e) => (e as { id?: string }).id)
        .filter((id): id is string => typeof id === "string");
      const stale = onScreen.filter((id) => !ids.includes(id));

      if (stale.length > 0) {
        try {
          await device.DisplayClear({ application_name: APP, element_ids: stale });
        } catch (err) {
          report(err);
        }
      }
      await device.DisplayDraw({ application_name: APP, priority: 50, elements });
      onScreen = ids;
    } catch (err) {
      report(err);
    } finally {
      drawBusy = false;
      if (drawQueued && !stopped) {
        drawQueued = false;
        void drawNow();
      }
    }
  }

  function triggerDraw(): void {
    void drawNow();
  }

  function resetShift(showFlash: boolean): void {
    cancelConfirmReset();
    stopCelebration();
    state.mode = "idle";
    state.workedMs = 0;
    state.breakMs = 0;
    state.segStart = 0;
    state.tookBreak = false;
    state.celebratedGoal = false;
    state.dateKey = getTodayKey();
    saveState(state);

    if (showFlash) {
      resetFlash = true;
      if (flashTimer !== null) clearTimeout(flashTimer);
      triggerDraw();
      flashTimer = setTimeout(() => {
        flashTimer = null;
        resetFlash = false;
        triggerDraw();
      }, 1500);
    } else {
      triggerDraw();
    }
  }

  async function readSettings(): Promise<Record<string, unknown> | null> {
    try {
      const doc = await device.AppsSettingsGet({ app_id: APP });
      if (doc && doc.values && typeof doc.values === "object") {
        return doc.values as Record<string, unknown>;
      }
    } catch {
      // Fall through to local settings file
    }
    if (fileSettingsTried) return null;
    fileSettingsTried = true;
    try {
      const vals = await loadValues();
      return vals && typeof vals === "object" ? (vals as Record<string, unknown>) : null;
    } catch {
      return null;
    }
  }

  async function initSettings(): Promise<void> {
    const values = await readSettings();
    if (!values || stopped) return;
    cfg.workdayHours = clampInt(values.workday_hours, 1, 16, DEFAULT_CONFIG.workdayHours);
    cfg.rightDisplay = parseRightDisplay(values.right_display, DEFAULT_CONFIG.rightDisplay);
    cfg.meetingModeDefault = parseBool(values.in_a_meeting_default, DEFAULT_CONFIG.meetingModeDefault);
    cfg.colorWork = parseColor(values.color_work, DEFAULT_CONFIG.colorWork);
    cfg.colorText = parseColor(values.color_text, DEFAULT_CONFIG.colorText);
    cfg.colorMeeting = parseColor(values.color_meeting, DEFAULT_CONFIG.colorMeeting);
    cfg.colorBreak = parseColor(values.color_break, DEFAULT_CONFIG.colorBreak);
    cfg.colorOvertime = parseColor(values.color_overtime, DEFAULT_CONFIG.colorOvertime);
    cfg.colorDone = parseColor(values.color_done, DEFAULT_CONFIG.colorDone);
    cfg.celebration = parseBool(values.celebration, DEFAULT_CONFIG.celebration);
    cfg.lunchReminderHours = clampInt(values.lunch_reminder_hours, 0, 8, DEFAULT_CONFIG.lunchReminderHours);
    cfg.warnBeforeMin = clampInt(values.warn_before_min, 0, 60, DEFAULT_CONFIG.warnBeforeMin);
    cfg.trackOvertime = parseBool(values.track_overtime, DEFAULT_CONFIG.trackOvertime);
    triggerDraw();
  }

  triggerDraw();
  void initSettings();

  let tickCount = 0;
  const timer = setInterval(() => {
    if (stopped) return;
    tickCount += 1;
    const now = Date.now();

    if (state.mode !== "idle" && now < state.segStart) {
      state.segStart = now;
    }

    if (state.mode === "working") {
      const goalSec = cfg.workdayHours * 3600;
      if (workSeconds(state, now) >= goalSec && !state.celebratedGoal) {
        startCelebration();
      }
      if (!resetFlash && !confirmReset) triggerDraw();
    } else if (state.mode === "paused") {
      if (!resetFlash && !confirmReset) triggerDraw();
    }

    if (tickCount % 60 === 0) {
      const today = getTodayKey();
      if (today && state.dateKey && state.dateKey !== today && state.mode !== "working") {
        resetShift(false);
      }
    }
  }, TICK_MS);

  const unbind = listen("input", (event) => {
    if (stopped) return;
    const now = Date.now();

    if (event.key === "encoder") {
      const delta = "delta" in event && typeof event.delta === "number" ? event.delta : 0;
      if (delta === 0) return;
      cancelConfirmReset();

      if (state.mode === "paused") {
        state.workedMs = Math.max(0, state.workedMs + delta * NUDGE_STEP_SEC * 1000);
        saveState(state);
        triggerDraw();
      } else {
        const current = activeDisplayMode(state, cfg);
        const idx = DISPLAY_MODES.indexOf(current);
        const nextIdx = (idx + (delta > 0 ? 1 : -1) + DISPLAY_MODES.length) % DISPLAY_MODES.length;
        state.displayOverride = DISPLAY_MODES[nextIdx];
        saveState(state);
        triggerDraw();
      }
      return;
    }

    if (event.key === "back" && event.action === "short") {
      if (confirmReset) {
        cancelConfirmReset();
        triggerDraw();
        return;
      }
      stopped = true;
      stopCelebration();
      if (flashTimer !== null) {
        clearTimeout(flashTimer);
        flashTimer = null;
      }
      clearInterval(timer);
      saveState(state);
      setTimeout(unbind, 0);
      return;
    }

    if (event.key === "back" && event.action === "long") {
      resetShift(true);
      return;
    }

    if (event.key === "ok" && event.action === "short") {
      if (state.mode === "idle" && state.workedMs === 0) return;
      if (confirmReset) {
        resetShift(true);
      } else {
        confirmReset = true;
        if (confirmTimer !== null) clearTimeout(confirmTimer);
        triggerDraw();
        confirmTimer = setTimeout(() => {
          confirmTimer = null;
          confirmReset = false;
          triggerDraw();
        }, CONFIRM_RESET_MS);
      }
      return;
    }

    if (event.key === "start" && event.action === "short") {
      cancelConfirmReset();
      if (state.mode === "idle") {
        state.mode = "working";
        state.workedMs = 0;
        state.breakMs = 0;
        state.segStart = now;
        state.tookBreak = false;
        state.celebratedGoal = false;
        state.dateKey = getTodayKey();
      } else if (state.mode === "working") {
        settle(state, now);
        state.mode = "paused";
        state.tookBreak = true;
      } else {
        settle(state, now);
        state.mode = "working";
      }
      saveState(state);
      triggerDraw();
      return;
    }

    if (event.key === "start" && event.action === "long") {
      cancelConfirmReset();
      const currentMeeting = isMeetingActive(state, cfg);
      state.meetingMode = !currentMeeting;
      saveState(state);
      triggerDraw();
    }
  });
}

main();