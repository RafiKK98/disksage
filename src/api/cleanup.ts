import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { TauriCommandError, invokeCommand } from "./tauri";

export const CLEANUP_PROGRESS_EVENT = "cleanup-progress";
export const CLEANUP_FINISHED_EVENT = "cleanup-finished";
export const MAX_CLEANUP_TARGETS = 500;

export interface CleanupTarget {
  groupHash: string;
  sizeBytes: number;
  relativePath: string;
}

export type CleanupStatus = "completed" | "partial" | "cancelled" | "failed";

export type CleanupOutcomeStatus = "trashed" | "failed" | "cancelled";

export type CleanupFailureReason =
  | "invalid_path"
  | "outside_root"
  | "missing"
  | "changed"
  | "permission_denied"
  | "unsupported_entry"
  | "keeper_unavailable"
  | "trash_unavailable"
  | "trash_failed"
  | "io_error"
  | "cancelled";

export interface CleanupOutcome {
  groupHash: string;
  relativePath: string;
  name: string;
  sizeBytes: number;
  status: CleanupOutcomeStatus;
  reason: CleanupFailureReason | null;
  message: string | null;
  spaceReclaimableBytes: number;
}

export interface CleanupReport {
  cleanupId: string;
  scanId: string;
  status: CleanupStatus;
  startedAtMs: number;
  finishedAtMs: number;
  durationMs: number;
  totalTargets: number;
  trashedCount: number;
  failedCount: number;
  cancelledCount: number;
  selectedBytes: number;
  reclaimableBytes: number;
  outcomes: CleanupOutcome[];
}

export interface CleanupProgress {
  processedTargets: number;
  totalTargets: number;
  trashedTargets: number;
  failedTargets: number;
  cancelledTargets: number;
  currentPath: string | null;
  elapsedMs: number;
}

export interface CleanupProgressEvent extends CleanupProgress {
  cleanupId: string;
  scanId: string;
}

export interface CleanupFinishedEvent {
  cleanupId: string;
  scanId: string;
  status: CleanupStatus;
  persistenceWarning?: string;
}

export interface CleanupStartResponse {
  cleanupId: string;
  scanId: string;
  totalTargets: number;
}

export interface CancelCleanupResponse {
  cleanupId: string;
  cancellationRequested: boolean;
}

const CLEANUP_STATUSES: readonly CleanupStatus[] = ["completed", "partial", "cancelled", "failed"];

const CLEANUP_OUTCOME_STATUSES: readonly CleanupOutcomeStatus[] = [
  "trashed",
  "failed",
  "cancelled",
];

const CLEANUP_FAILURE_REASONS: readonly CleanupFailureReason[] = [
  "invalid_path",
  "outside_root",
  "missing",
  "changed",
  "permission_denied",
  "unsupported_entry",
  "keeper_unavailable",
  "trash_unavailable",
  "trash_failed",
  "io_error",
  "cancelled",
];

function invalidResponse(message: string): TauriCommandError {
  return new TauriCommandError("invalid_response", message);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function requireRecord(value: unknown, context: string): Record<string, unknown> {
  if (!isRecord(value)) {
    throw invalidResponse(`The desktop backend returned an unexpected ${context} payload.`);
  }

  return value;
}

function requireString(record: Record<string, unknown>, field: string, context: string): string {
  const value = record[field];
  if (typeof value !== "string") {
    throw invalidResponse(`The desktop backend returned an unexpected ${context} field: ${field}.`);
  }

  return value;
}

function requireNonEmptyString(
  record: Record<string, unknown>,
  field: string,
  context: string,
): string {
  const value = requireString(record, field, context);
  if (value.trim().length === 0) {
    throw invalidResponse(`The desktop backend returned an empty ${context} field: ${field}.`);
  }

  return value;
}

function requireOptionalString(
  record: Record<string, unknown>,
  field: string,
  context: string,
): string | undefined {
  const value = record[field];
  if (value === undefined || value === null) {
    return undefined;
  }
  if (typeof value === "string") {
    return value;
  }

  throw invalidResponse(`The desktop backend returned an unexpected ${context} field: ${field}.`);
}

function requireNullableString(
  record: Record<string, unknown>,
  field: string,
  context: string,
): string | null {
  const value = record[field];
  if (value === null || typeof value === "string") {
    return value;
  }

  throw invalidResponse(`The desktop backend returned an unexpected ${context} field: ${field}.`);
}

function requireNonNegativeInteger(
  record: Record<string, unknown>,
  field: string,
  context: string,
): number {
  const value = record[field];
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    throw invalidResponse(`The desktop backend returned an unexpected ${context} field: ${field}.`);
  }

  return value;
}

function requireBoolean(record: Record<string, unknown>, field: string, context: string): boolean {
  const value = record[field];
  if (typeof value !== "boolean") {
    throw invalidResponse(`The desktop backend returned an unexpected ${context} field: ${field}.`);
  }

  return value;
}

function requireArray(record: Record<string, unknown>, field: string, context: string): unknown[] {
  const value = record[field];
  if (!Array.isArray(value)) {
    throw invalidResponse(`The desktop backend returned an unexpected ${context} field: ${field}.`);
  }

  return value;
}

function requireEnum<T extends string>(
  record: Record<string, unknown>,
  field: string,
  context: string,
  values: readonly T[],
): T {
  const value = record[field];
  if (typeof value === "string" && values.includes(value as T)) {
    return value as T;
  }

  throw invalidResponse(`The desktop backend returned an unexpected ${context} field: ${field}.`);
}

function requireNullableEnum<T extends string>(
  record: Record<string, unknown>,
  field: string,
  context: string,
  values: readonly T[],
): T | null {
  const value = record[field];
  if (value === null) {
    return null;
  }
  if (typeof value === "string" && values.includes(value as T)) {
    return value as T;
  }

  throw invalidResponse(`The desktop backend returned an unexpected ${context} field: ${field}.`);
}

function parseCleanupOutcome(payload: unknown): CleanupOutcome {
  const record = requireRecord(payload, "cleanup outcome");
  const context = "cleanup outcome";

  return {
    groupHash: requireString(record, "groupHash", context),
    relativePath: requireString(record, "relativePath", context),
    name: requireString(record, "name", context),
    sizeBytes: requireNonNegativeInteger(record, "sizeBytes", context),
    status: requireEnum(record, "status", context, CLEANUP_OUTCOME_STATUSES),
    reason: requireNullableEnum(record, "reason", context, CLEANUP_FAILURE_REASONS),
    message: requireNullableString(record, "message", context),
    spaceReclaimableBytes: requireNonNegativeInteger(record, "spaceReclaimableBytes", context),
  };
}

function parseCleanupCounts(record: Record<string, unknown>, context: string) {
  const processed = requireNonNegativeInteger(record, "processedTargets", context);
  const total = requireNonNegativeInteger(record, "totalTargets", context);
  const trashed = requireNonNegativeInteger(record, "trashedTargets", context);
  const failed = requireNonNegativeInteger(record, "failedTargets", context);
  const cancelled = requireNonNegativeInteger(record, "cancelledTargets", context);

  if (processed > total || trashed + failed + cancelled !== processed) {
    throw invalidResponse(`The desktop backend returned inconsistent ${context} counts.`);
  }

  return { processed, total, trashed, failed, cancelled };
}

export function parseCleanupProgressEvent(payload: unknown): CleanupProgressEvent {
  const record = requireRecord(payload, "cleanup progress");
  const context = "cleanup progress";
  const counts = parseCleanupCounts(record, context);

  return {
    cleanupId: requireNonEmptyString(record, "cleanupId", context),
    scanId: requireNonEmptyString(record, "scanId", context),
    processedTargets: counts.processed,
    totalTargets: counts.total,
    trashedTargets: counts.trashed,
    failedTargets: counts.failed,
    cancelledTargets: counts.cancelled,
    currentPath: requireNullableString(record, "currentPath", context),
    elapsedMs: requireNonNegativeInteger(record, "elapsedMs", context),
  };
}

export function parseCleanupFinishedEvent(payload: unknown): CleanupFinishedEvent {
  const record = requireRecord(payload, "cleanup completion");
  const context = "cleanup completion";
  const persistenceWarning = requireOptionalString(record, "persistenceWarning", context);

  return {
    cleanupId: requireNonEmptyString(record, "cleanupId", context),
    scanId: requireNonEmptyString(record, "scanId", context),
    status: requireEnum(record, "status", context, CLEANUP_STATUSES),
    ...(persistenceWarning === undefined ? {} : { persistenceWarning }),
  };
}

export function parseCleanupStartResponse(payload: unknown): CleanupStartResponse {
  const record = requireRecord(payload, "cleanup start");
  const context = "cleanup start";
  const totalTargets = requireNonNegativeInteger(record, "totalTargets", context);
  if (totalTargets === 0) {
    throw invalidResponse("The desktop backend started a cleanup with no targets.");
  }

  return {
    cleanupId: requireNonEmptyString(record, "cleanupId", context),
    scanId: requireNonEmptyString(record, "scanId", context),
    totalTargets,
  };
}

export function parseCancelCleanupResponse(payload: unknown): CancelCleanupResponse {
  const record = requireRecord(payload, "cleanup cancellation");
  const context = "cleanup cancellation";

  return {
    cleanupId: requireNonEmptyString(record, "cleanupId", context),
    cancellationRequested: requireBoolean(record, "cancellationRequested", context),
  };
}

export function parseCleanupReport(payload: unknown): CleanupReport {
  const record = requireRecord(payload, "cleanup report");
  const context = "cleanup report";
  const outcomes = requireArray(record, "outcomes", context).map(parseCleanupOutcome);
  const totalTargets = requireNonNegativeInteger(record, "totalTargets", context);
  const trashedCount = requireNonNegativeInteger(record, "trashedCount", context);
  const failedCount = requireNonNegativeInteger(record, "failedCount", context);
  const cancelledCount = requireNonNegativeInteger(record, "cancelledCount", context);

  if (
    outcomes.length !== totalTargets ||
    trashedCount + failedCount + cancelledCount !== totalTargets ||
    outcomes.filter((outcome) => outcome.status === "trashed").length !== trashedCount ||
    outcomes.filter((outcome) => outcome.status === "failed").length !== failedCount ||
    outcomes.filter((outcome) => outcome.status === "cancelled").length !== cancelledCount
  ) {
    throw invalidResponse("The desktop backend returned inconsistent cleanup report totals.");
  }

  return {
    cleanupId: requireNonEmptyString(record, "cleanupId", context),
    scanId: requireNonEmptyString(record, "scanId", context),
    status: requireEnum(record, "status", context, CLEANUP_STATUSES),
    startedAtMs: requireNonNegativeInteger(record, "startedAtMs", context),
    finishedAtMs: requireNonNegativeInteger(record, "finishedAtMs", context),
    durationMs: requireNonNegativeInteger(record, "durationMs", context),
    totalTargets,
    trashedCount,
    failedCount,
    cancelledCount,
    selectedBytes: requireNonNegativeInteger(record, "selectedBytes", context),
    reclaimableBytes: requireNonNegativeInteger(record, "reclaimableBytes", context),
    outcomes,
  };
}

export async function startCleanup(
  scanId: string,
  targets: CleanupTarget[],
): Promise<CleanupStartResponse> {
  const payload = await invokeCommand<unknown>("start_cleanup", { scanId, targets });
  return parseCleanupStartResponse(payload);
}

export async function cancelCleanup(cleanupId: string): Promise<CancelCleanupResponse> {
  const payload = await invokeCommand<unknown>("cancel_cleanup", { cleanupId });
  return parseCancelCleanupResponse(payload);
}

export async function fetchCleanupReport(cleanupId: string): Promise<CleanupReport> {
  const payload = await invokeCommand<unknown>("get_cleanup_result", { cleanupId });
  return parseCleanupReport(payload);
}

export async function listenToCleanupProgress(
  handler: (event: CleanupProgressEvent) => void,
): Promise<UnlistenFn> {
  return listen<unknown>(CLEANUP_PROGRESS_EVENT, (event) => {
    try {
      handler(parseCleanupProgressEvent(event.payload));
    } catch {
      return;
    }
  });
}

export async function listenToCleanupFinished(
  handler: (event: CleanupFinishedEvent) => void,
): Promise<UnlistenFn> {
  return listen<unknown>(CLEANUP_FINISHED_EVENT, (event) => {
    try {
      handler(parseCleanupFinishedEvent(event.payload));
    } catch {
      return;
    }
  });
}
