import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { TauriCommandError, invokeCommand } from "./tauri";

export const DUPLICATE_PROGRESS_EVENT = "duplicate-progress";
export const DUPLICATE_FINISHED_EVENT = "duplicate-finished";

export type DuplicateStatus = "completed" | "cancelled" | "failed";

export type DuplicateIssueKind =
  | "permission_denied"
  | "not_found"
  | "changed"
  | "boundary_violation"
  | "symlink_skipped"
  | "io_error";

export interface DuplicateIssue {
  kind: DuplicateIssueKind;
  path: string;
  message: string;
}

export interface DuplicateFile {
  relativePath: string;
  name: string;
  sizeBytes: number;
  modifiedAtMs: number | null;
  hardLink: boolean;
  physicalGroup: number;
}

export interface DuplicateGroup {
  hash: string;
  sizeBytes: number;
  fileCount: number;
  physicalFileCount: number;
  files: DuplicateFile[];
  reclaimableBytes: number;
  filesTruncated: boolean;
}

export interface DuplicateReport {
  scanId: string;
  scanStatus: "completed" | "partial" | "cancelled" | "failed";
  status: DuplicateStatus;
  groups: DuplicateGroup[];
  totalGroupCount: number;
  totalReclaimableBytes: number;
  groupsTruncated: boolean;
  candidateFileCount: number;
  hashedFileCount: number;
  hashedBytes: number;
  issues: DuplicateIssue[];
  totalIssueCount: number;
  failureMessage: string | null;
}

export interface DuplicateProgress {
  candidatesProcessed: number;
  candidateFileCount: number;
  filesHashed: number;
  bytesHashed: number;
  currentPath: string | null;
  elapsedMs: number;
}

export interface DuplicateProgressEvent extends DuplicateProgress {
  scanId: string;
}

export interface DuplicateFinishedEvent {
  scanId: string;
  status: DuplicateStatus;
  persistenceWarning?: string;
}

export interface DuplicateStartResponse {
  scanId: string;
}

export interface CancelDuplicateResponse {
  scanId: string;
  cancellationRequested: boolean;
}

const DUPLICATE_STATUSES: readonly DuplicateStatus[] = ["completed", "cancelled", "failed"];

const DUPLICATE_ISSUE_KINDS: readonly DuplicateIssueKind[] = [
  "permission_denied",
  "not_found",
  "changed",
  "boundary_violation",
  "symlink_skipped",
  "io_error",
];

const SCAN_STATUSES: readonly DuplicateReport["scanStatus"][] = [
  "completed",
  "partial",
  "cancelled",
  "failed",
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

function requireNullableInteger(
  record: Record<string, unknown>,
  field: string,
  context: string,
): number | null {
  const value = record[field];
  if (value === null || (typeof value === "number" && Number.isSafeInteger(value))) {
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

function requireDuplicateStatus(
  record: Record<string, unknown>,
  field: string,
  context: string,
): DuplicateStatus {
  const value = record[field];
  if (typeof value === "string" && DUPLICATE_STATUSES.includes(value as DuplicateStatus)) {
    return value as DuplicateStatus;
  }

  throw invalidResponse(`The desktop backend returned an unexpected ${context} field: ${field}.`);
}

function requireScanStatus(
  record: Record<string, unknown>,
  field: string,
  context: string,
): DuplicateReport["scanStatus"] {
  const value = record[field];
  if (typeof value === "string" && SCAN_STATUSES.includes(value as DuplicateReport["scanStatus"])) {
    return value as DuplicateReport["scanStatus"];
  }

  throw invalidResponse(`The desktop backend returned an unexpected ${context} field: ${field}.`);
}

function requireIssueKind(
  record: Record<string, unknown>,
  field: string,
  context: string,
): DuplicateIssueKind {
  const value = record[field];
  if (typeof value === "string" && DUPLICATE_ISSUE_KINDS.includes(value as DuplicateIssueKind)) {
    return value as DuplicateIssueKind;
  }

  throw invalidResponse(`The desktop backend returned an unexpected ${context} field: ${field}.`);
}

export function parseDuplicateProgressEvent(payload: unknown): DuplicateProgressEvent {
  const record = requireRecord(payload, "duplicate progress");
  const context = "duplicate progress";

  return {
    scanId: requireString(record, "scanId", context),
    candidatesProcessed: requireNonNegativeInteger(record, "candidatesProcessed", context),
    candidateFileCount: requireNonNegativeInteger(record, "candidateFileCount", context),
    filesHashed: requireNonNegativeInteger(record, "filesHashed", context),
    bytesHashed: requireNonNegativeInteger(record, "bytesHashed", context),
    currentPath: requireNullableString(record, "currentPath", context),
    elapsedMs: requireNonNegativeInteger(record, "elapsedMs", context),
  };
}

export function parseDuplicateFinishedEvent(payload: unknown): DuplicateFinishedEvent {
  const record = requireRecord(payload, "duplicate completion");
  const context = "duplicate completion";
  const persistenceWarning = requireOptionalString(record, "persistenceWarning", context);

  return {
    scanId: requireString(record, "scanId", context),
    status: requireDuplicateStatus(record, "status", context),
    ...(persistenceWarning === undefined ? {} : { persistenceWarning }),
  };
}

export function parseDuplicateStartResponse(payload: unknown): DuplicateStartResponse {
  const record = requireRecord(payload, "duplicate start");
  const scanId = requireString(record, "scanId", "duplicate start");
  if (scanId.trim().length === 0) {
    throw invalidResponse("The desktop backend returned an empty scan identifier.");
  }

  return { scanId };
}

export function parseCancelDuplicateResponse(payload: unknown): CancelDuplicateResponse {
  const record = requireRecord(payload, "duplicate cancellation");
  const context = "duplicate cancellation";

  return {
    scanId: requireString(record, "scanId", context),
    cancellationRequested: requireBoolean(record, "cancellationRequested", context),
  };
}

function parseDuplicateIssue(payload: unknown): DuplicateIssue {
  const record = requireRecord(payload, "duplicate issue");
  const context = "duplicate issue";

  return {
    kind: requireIssueKind(record, "kind", context),
    path: requireString(record, "path", context),
    message: requireString(record, "message", context),
  };
}

function parseDuplicateFile(payload: unknown): DuplicateFile {
  const record = requireRecord(payload, "duplicate file");
  const context = "duplicate file";

  return {
    relativePath: requireString(record, "relativePath", context),
    name: requireString(record, "name", context),
    sizeBytes: requireNonNegativeInteger(record, "sizeBytes", context),
    modifiedAtMs: requireNullableInteger(record, "modifiedAtMs", context),
    hardLink: requireBoolean(record, "hardLink", context),
    physicalGroup: requireNonNegativeInteger(record, "physicalGroup", context),
  };
}

function parseDuplicateGroup(payload: unknown): DuplicateGroup {
  const record = requireRecord(payload, "duplicate group");
  const context = "duplicate group";
  const files = requireArray(record, "files", context).map(parseDuplicateFile);
  const fileCount = requireNonNegativeInteger(record, "fileCount", context);
  const physicalFileCount = requireNonNegativeInteger(record, "physicalFileCount", context);

  if (
    fileCount < files.length ||
    physicalFileCount > fileCount ||
    files.some((file) => file.physicalGroup >= physicalFileCount)
  ) {
    throw invalidResponse("The desktop backend returned inconsistent duplicate group counts.");
  }

  return {
    hash: requireString(record, "hash", context),
    sizeBytes: requireNonNegativeInteger(record, "sizeBytes", context),
    fileCount,
    physicalFileCount,
    files,
    reclaimableBytes: requireNonNegativeInteger(record, "reclaimableBytes", context),
    filesTruncated: requireBoolean(record, "filesTruncated", context),
  };
}

export function parseDuplicateReport(payload: unknown): DuplicateReport {
  const record = requireRecord(payload, "duplicate report");
  const context = "duplicate report";
  const groups = requireArray(record, "groups", context).map(parseDuplicateGroup);
  const totalGroupCount = requireNonNegativeInteger(record, "totalGroupCount", context);
  const issues = requireArray(record, "issues", context).map(parseDuplicateIssue);
  const totalIssueCount = requireNonNegativeInteger(record, "totalIssueCount", context);

  if (groups.length > totalGroupCount || issues.length > totalIssueCount) {
    throw invalidResponse("The desktop backend returned inconsistent duplicate report totals.");
  }

  return {
    scanId: requireString(record, "scanId", context),
    scanStatus: requireScanStatus(record, "scanStatus", context),
    status: requireDuplicateStatus(record, "status", context),
    groups,
    totalGroupCount,
    totalReclaimableBytes: requireNonNegativeInteger(record, "totalReclaimableBytes", context),
    groupsTruncated: requireBoolean(record, "groupsTruncated", context),
    candidateFileCount: requireNonNegativeInteger(record, "candidateFileCount", context),
    hashedFileCount: requireNonNegativeInteger(record, "hashedFileCount", context),
    hashedBytes: requireNonNegativeInteger(record, "hashedBytes", context),
    issues,
    totalIssueCount,
    failureMessage: requireNullableString(record, "failureMessage", context),
  };
}

export async function startDuplicateDetection(scanId: string): Promise<DuplicateStartResponse> {
  const payload = await invokeCommand<unknown>("start_duplicate_detection", { scanId });
  return parseDuplicateStartResponse(payload);
}

export async function cancelDuplicateDetection(scanId: string): Promise<CancelDuplicateResponse> {
  const payload = await invokeCommand<unknown>("cancel_duplicate_detection", { scanId });
  return parseCancelDuplicateResponse(payload);
}

export async function fetchDuplicateReport(scanId: string): Promise<DuplicateReport> {
  const payload = await invokeCommand<unknown>("get_duplicate_report", { scanId });
  return parseDuplicateReport(payload);
}

export async function listenToDuplicateProgress(
  handler: (event: DuplicateProgressEvent) => void,
): Promise<UnlistenFn> {
  return listen<unknown>(DUPLICATE_PROGRESS_EVENT, (event) => {
    try {
      handler(parseDuplicateProgressEvent(event.payload));
    } catch {
      return;
    }
  });
}

export async function listenToDuplicateFinished(
  handler: (event: DuplicateFinishedEvent) => void,
): Promise<UnlistenFn> {
  return listen<unknown>(DUPLICATE_FINISHED_EVENT, (event) => {
    try {
      handler(parseDuplicateFinishedEvent(event.payload));
    } catch {
      return;
    }
  });
}
