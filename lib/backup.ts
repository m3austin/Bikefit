/*
 * JSON backup format for export/import (Flow 6). Pure and dependency-free so it
 * is easy to validate and test. Import validates strictly: anything that does
 * not match this schema is rejected and changes nothing on the device.
 */

import type {
  AppSettings,
  LaunchData,
  Profile,
  SavedAnalysis,
  SavedMetric,
  StoredFit,
} from "@/lib/db";

export const BACKUP_APP = "bikefit";
export const BACKUP_SCHEMA_VERSION = 1;

export type BackupSettings = Pick<AppSettings, "units" | "theme">;

export type BackupFile = {
  app: typeof BACKUP_APP;
  schemaVersion: number;
  exportedAt: string;
  settings: BackupSettings;
  profile: Profile | null;
  fits: StoredFit[];
  /** Saved video analyses. Older backups have none. */
  analyses: SavedAnalysis[];
};

export function buildBackup(params: {
  settings: BackupSettings;
  profile: Profile | null;
  fits: StoredFit[];
  analyses?: SavedAnalysis[];
  exportedAt: string;
}): BackupFile {
  return {
    app: BACKUP_APP,
    schemaVersion: BACKUP_SCHEMA_VERSION,
    exportedAt: params.exportedAt,
    settings: params.settings,
    profile: params.profile,
    fits: params.fits,
    analyses: params.analyses ?? [],
  };
}

export type ValidateResult =
  | { ok: true; data: BackupFile }
  | { ok: false; error: string };

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function isValidFit(v: unknown): v is StoredFit {
  if (!isObject(v)) return false;
  return (
    typeof v.id === "string" &&
    typeof v.name === "string" &&
    isObject(v.input) &&
    isObject(v.result)
  );
}

function isValidMetric(v: unknown): v is SavedMetric {
  return (
    isObject(v) &&
    typeof v.key === "string" &&
    typeof v.label === "string" &&
    typeof v.value === "number" &&
    typeof v.score === "number" &&
    typeof v.verdict === "string" &&
    isObject(v.target) &&
    typeof v.target.unit === "string"
  );
}

function isValidAnalysis(v: unknown): v is SavedAnalysis {
  return (
    isObject(v) &&
    typeof v.id === "string" &&
    typeof v.sport === "string" &&
    typeof v.variant === "string" &&
    (v.overall === null || typeof v.overall === "number") &&
    Array.isArray(v.metrics) &&
    v.metrics.every(isValidMetric)
  );
}

const LAUNCH_KEYS: ReadonlyArray<keyof LaunchData> = [
  "clubSpeedMph",
  "ballSpeedMph",
  "carryYd",
  "spinRpm",
  "clubPathDeg",
  "faceAngleDeg",
  "attackDeg",
];

/** Drop wrongly typed optional fields so a hand-edited row cannot break a page. */
function cleanAnalysis(a: SavedAnalysis): SavedAnalysis {
  const raw: Record<string, unknown> = isObject(a.launch) ? a.launch : {};
  const launch: LaunchData = {};
  for (const key of LAUNCH_KEYS) {
    const value = raw[key];
    if (typeof value === "number") launch[key] = value;
  }
  return {
    id: a.id,
    sport: a.sport,
    variant: a.variant,
    overall: a.overall,
    metrics: a.metrics,
    createdAt: typeof a.createdAt === "number" ? a.createdAt : 0,
    rough: a.rough === true,
    club: typeof a.club === "string" ? a.club : undefined,
    note: typeof a.note === "string" ? a.note : undefined,
    launch: Object.keys(launch).length ? launch : undefined,
  };
}

/** Validate a parsed backup object. On any problem, returns a human message. */
export function validateBackup(raw: unknown): ValidateResult {
  if (!isObject(raw)) {
    return { ok: false, error: "That file is not readable as JSON data." };
  }
  if (raw.app !== BACKUP_APP) {
    return { ok: false, error: "That file is not a BikeFit backup." };
  }
  if (raw.schemaVersion !== BACKUP_SCHEMA_VERSION) {
    return {
      ok: false,
      error:
        "That backup was made by a different version of BikeFit and cannot be imported.",
    };
  }
  if (!Array.isArray(raw.fits) || !raw.fits.every(isValidFit)) {
    return { ok: false, error: "That backup is missing or has damaged fits." };
  }

  const analysesRaw = raw.analyses ?? [];
  if (!Array.isArray(analysesRaw) || !analysesRaw.every(isValidAnalysis)) {
    return { ok: false, error: "That backup has damaged video results." };
  }

  const settingsRaw = isObject(raw.settings) ? raw.settings : {};
  const settings: BackupSettings = {};
  if (settingsRaw.units === "cm" || settingsRaw.units === "in") {
    settings.units = settingsRaw.units;
  }
  if (typeof settingsRaw.theme === "string") {
    settings.theme = settingsRaw.theme;
  }

  const profile = isObject(raw.profile) ? (raw.profile as Profile) : null;

  // Normalise fit timestamps so a hand-edited file cannot break sorting.
  const fits = (raw.fits as StoredFit[]).map((f) => ({
    ...f,
    saved: typeof f.saved === "boolean" ? f.saved : true,
    createdAt: typeof f.createdAt === "number" ? f.createdAt : 0,
    updatedAt: typeof f.updatedAt === "number" ? f.updatedAt : 0,
  }));

  return {
    ok: true,
    data: {
      app: BACKUP_APP,
      schemaVersion: BACKUP_SCHEMA_VERSION,
      exportedAt:
        typeof raw.exportedAt === "string" ? raw.exportedAt : "",
      settings,
      profile,
      fits,
      analyses: analysesRaw.map(cleanAnalysis),
    },
  };
}
