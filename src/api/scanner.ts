import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { open } from "@tauri-apps/plugin-dialog";
import { TauriCommandError, invokeCommand } from "./tauri";

export const SCAN_PROGRESS_EVENT = "scan-progress";
export const SCAN_FINISHED_EVENT = "scan-finished";

export type ScanStatus = "completed" | "partial" | "cancelled" | "failed";

export type ScanIssueKind =
  | "permission_denied"
  | "not_found"
  | "io_error"
  | "boundary_violation"
  | "symlink_skipped"
  | "unsupported_entry";

export interface ScanIssue {
  kind: ScanIssueKind;
  path: string;
  message: string;
}

export interface ScanSummary {
  root: string;
  status: ScanStatus;
  fileCount: number;
  directoryCount: number;
  totalBytes: number;
  issueCount: number;
  errorCount: number;
  warningCount: number;
  startedAtMs: number;
  finishedAtMs: number;
  durationMs: number;
}

export interface ScanProgress {
  filesScanned: number;
  directoriesScanned: number;
  bytesScanned: number;
  issuesCount: number;
  currentPath: string | null;
  elapsedMs: number;
}

export interface ScanProgressEvent extends ScanProgress {
  scanId: string;
}

export interface ScanFinishedEvent {
  scanId: string;
  status: ScanStatus;
  persistenceWarning?: string;
}

export interface ScanStartResponse {
  scanId: string;
}

export interface CancelScanResponse {
  scanId: string;
  cancellationRequested: boolean;
}

export type FileCategory =
  "documents" | "images" | "videos" | "audio" | "archives" | "code" | "applications" | "other";

export interface FileCategoryUsage {
  category: FileCategory;
  fileCount: number;
  totalBytes: number;
}

export interface ExtensionUsage {
  extension: string | null;
  category: FileCategory;
  fileCount: number;
  totalBytes: number;
}

export interface LargestFile {
  relativePath: string;
  name: string;
  extension: string | null;
  category: FileCategory;
  sizeBytes: number;
  modifiedAtMs: number | null;
}

export interface LargestDirectory {
  relativePath: string;
  totalBytes: number;
  fileCount: number;
}

export interface StorageAnalysis {
  totalBytes: number;
  fileCount: number;
  directoryCount: number;
  zeroByteFileCount: number;
  categories: FileCategoryUsage[];
  topExtensions: ExtensionUsage[];
  largestFiles: LargestFile[];
  largestDirectories: LargestDirectory[];
}

export interface ScanReport {
  scanId: string;
  summary: ScanSummary;
  analysis: StorageAnalysis;
  issues: ScanIssue[];
  totalIssueCount: number;
  failureMessage: string | null;
}

const SCAN_STATUSES: readonly ScanStatus[] = ["completed", "partial", "cancelled", "failed"];

const FILE_CATEGORIES: readonly FileCategory[] = [
  "documents",
  "images",
  "videos",
  "audio",
  "archives",
  "code",
  "applications",
  "other",
];

const ISSUE_KINDS: readonly ScanIssueKind[] = [
  "permission_denied",
  "not_found",
  "io_error",
  "boundary_violation",
  "symlink_skipped",
  "unsupported_entry",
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

function requireArray(record: Record<string, unknown>, field: string, context: string): unknown[] {
  const value = record[field];
  if (!Array.isArray(value)) {
    throw invalidResponse(`The desktop backend returned an unexpected ${context} field: ${field}.`);
  }

  return value;
}

function requireFileCategory(
  record: Record<string, unknown>,
  field: string,
  context: string,
): FileCategory {
  const value = record[field];
  if (typeof value === "string" && FILE_CATEGORIES.includes(value as FileCategory)) {
    return value as FileCategory;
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

function requireScanStatus(
  record: Record<string, unknown>,
  field: string,
  context: string,
): ScanStatus {
  const value = record[field];
  if (typeof value === "string" && SCAN_STATUSES.includes(value as ScanStatus)) {
    return value as ScanStatus;
  }

  throw invalidResponse(`The desktop backend returned an unexpected ${context} field: ${field}.`);
}

function requireIssueKind(
  record: Record<string, unknown>,
  field: string,
  context: string,
): ScanIssueKind {
  const value = record[field];
  if (typeof value === "string" && ISSUE_KINDS.includes(value as ScanIssueKind)) {
    return value as ScanIssueKind;
  }

  throw invalidResponse(`The desktop backend returned an unexpected ${context} field: ${field}.`);
}

export function parseScanProgressEvent(payload: unknown): ScanProgressEvent {
  const record = requireRecord(payload, "scan progress");
  const context = "scan progress";

  return {
    scanId: requireString(record, "scanId", context),
    filesScanned: requireNonNegativeInteger(record, "filesScanned", context),
    directoriesScanned: requireNonNegativeInteger(record, "directoriesScanned", context),
    bytesScanned: requireNonNegativeInteger(record, "bytesScanned", context),
    issuesCount: requireNonNegativeInteger(record, "issuesCount", context),
    currentPath: requireNullableString(record, "currentPath", context),
    elapsedMs: requireNonNegativeInteger(record, "elapsedMs", context),
  };
}

export function parseScanFinishedEvent(payload: unknown): ScanFinishedEvent {
  const record = requireRecord(payload, "scan completion");
  const context = "scan completion";
  const persistenceWarning = requireOptionalString(record, "persistenceWarning", context);

  return {
    scanId: requireString(record, "scanId", context),
    status: requireScanStatus(record, "status", context),
    ...(persistenceWarning === undefined ? {} : { persistenceWarning }),
  };
}

export function parseScanStartResponse(payload: unknown): ScanStartResponse {
  const record = requireRecord(payload, "scan start");
  const scanId = requireString(record, "scanId", "scan start");
  if (scanId.trim().length === 0) {
    throw invalidResponse("The desktop backend returned an empty scan identifier.");
  }

  return { scanId };
}

export function parseCancelScanResponse(payload: unknown): CancelScanResponse {
  const record = requireRecord(payload, "scan cancellation");
  const context = "scan cancellation";

  return {
    scanId: requireString(record, "scanId", context),
    cancellationRequested: requireBoolean(record, "cancellationRequested", context),
  };
}

function parseScanIssue(payload: unknown): ScanIssue {
  const record = requireRecord(payload, "scan issue");
  const context = "scan issue";

  return {
    kind: requireIssueKind(record, "kind", context),
    path: requireString(record, "path", context),
    message: requireString(record, "message", context),
  };
}

export function parseScanSummary(payload: unknown): ScanSummary {
  const record = requireRecord(payload, "scan summary");
  const context = "scan summary";

  return {
    root: requireString(record, "root", context),
    status: requireScanStatus(record, "status", context),
    fileCount: requireNonNegativeInteger(record, "fileCount", context),
    directoryCount: requireNonNegativeInteger(record, "directoryCount", context),
    totalBytes: requireNonNegativeInteger(record, "totalBytes", context),
    issueCount: requireNonNegativeInteger(record, "issueCount", context),
    errorCount: requireNonNegativeInteger(record, "errorCount", context),
    warningCount: requireNonNegativeInteger(record, "warningCount", context),
    startedAtMs: requireNonNegativeInteger(record, "startedAtMs", context),
    finishedAtMs: requireNonNegativeInteger(record, "finishedAtMs", context),
    durationMs: requireNonNegativeInteger(record, "durationMs", context),
  };
}

function parseFileCategoryUsage(payload: unknown): FileCategoryUsage {
  const record = requireRecord(payload, "file category usage");
  const context = "file category usage";

  return {
    category: requireFileCategory(record, "category", context),
    fileCount: requireNonNegativeInteger(record, "fileCount", context),
    totalBytes: requireNonNegativeInteger(record, "totalBytes", context),
  };
}

function parseExtensionUsage(payload: unknown): ExtensionUsage {
  const record = requireRecord(payload, "extension usage");
  const context = "extension usage";

  return {
    extension: requireNullableString(record, "extension", context),
    category: requireFileCategory(record, "category", context),
    fileCount: requireNonNegativeInteger(record, "fileCount", context),
    totalBytes: requireNonNegativeInteger(record, "totalBytes", context),
  };
}

function parseLargestFile(payload: unknown): LargestFile {
  const record = requireRecord(payload, "largest file");
  const context = "largest file";

  return {
    relativePath: requireString(record, "relativePath", context),
    name: requireString(record, "name", context),
    extension: requireNullableString(record, "extension", context),
    category: requireFileCategory(record, "category", context),
    sizeBytes: requireNonNegativeInteger(record, "sizeBytes", context),
    modifiedAtMs: requireNullableInteger(record, "modifiedAtMs", context),
  };
}

function parseLargestDirectory(payload: unknown): LargestDirectory {
  const record = requireRecord(payload, "largest directory");
  const context = "largest directory";

  return {
    relativePath: requireString(record, "relativePath", context),
    totalBytes: requireNonNegativeInteger(record, "totalBytes", context),
    fileCount: requireNonNegativeInteger(record, "fileCount", context),
  };
}

export function parseStorageAnalysis(payload: unknown): StorageAnalysis {
  const record = requireRecord(payload, "storage analysis");
  const context = "storage analysis";

  return {
    totalBytes: requireNonNegativeInteger(record, "totalBytes", context),
    fileCount: requireNonNegativeInteger(record, "fileCount", context),
    directoryCount: requireNonNegativeInteger(record, "directoryCount", context),
    zeroByteFileCount: requireNonNegativeInteger(record, "zeroByteFileCount", context),
    categories: requireArray(record, "categories", context).map(parseFileCategoryUsage),
    topExtensions: requireArray(record, "topExtensions", context).map(parseExtensionUsage),
    largestFiles: requireArray(record, "largestFiles", context).map(parseLargestFile),
    largestDirectories: requireArray(record, "largestDirectories", context).map(
      parseLargestDirectory,
    ),
  };
}

export function parseScanReport(payload: unknown): ScanReport {
  const record = requireRecord(payload, "scan report");
  const context = "scan report";
  const rawIssues = requireArray(record, "issues", context);

  const totalIssueCount = requireNonNegativeInteger(record, "totalIssueCount", context);
  if (rawIssues.length > totalIssueCount) {
    throw invalidResponse("The desktop backend returned an inconsistent scan issue count.");
  }

  return {
    scanId: requireString(record, "scanId", context),
    summary: parseScanSummary(record.summary),
    analysis: parseStorageAnalysis(record.analysis),
    issues: rawIssues.map(parseScanIssue),
    totalIssueCount,
    failureMessage: requireNullableString(record, "failureMessage", context),
  };
}

export async function pickScanDirectory(): Promise<string | null> {
  try {
    const selected = await open({
      directory: true,
      multiple: false,
      title: "Select a folder to scan",
    });

    if (selected === null) {
      return null;
    }

    if (typeof selected === "string") {
      return selected;
    }

    throw invalidResponse("The folder picker returned an unexpected selection.");
  } catch (error) {
    throw TauriCommandError.from(error);
  }
}

export async function startScan(root: string): Promise<ScanStartResponse> {
  const payload = await invokeCommand<unknown>("start_scan", { root });
  return parseScanStartResponse(payload);
}

export async function cancelScan(scanId: string): Promise<CancelScanResponse> {
  const payload = await invokeCommand<unknown>("cancel_scan", { scanId });
  return parseCancelScanResponse(payload);
}

export async function fetchScanReport(scanId: string): Promise<ScanReport> {
  const payload = await invokeCommand<unknown>("get_scan_report", { scanId });
  return parseScanReport(payload);
}

export async function listenToScanProgress(
  handler: (event: ScanProgressEvent) => void,
): Promise<UnlistenFn> {
  return listen<unknown>(SCAN_PROGRESS_EVENT, (event) => {
    try {
      handler(parseScanProgressEvent(event.payload));
    } catch {
      return;
    }
  });
}

export async function listenToScanFinished(
  handler: (event: ScanFinishedEvent) => void,
): Promise<UnlistenFn> {
  return listen<unknown>(SCAN_FINISHED_EVENT, (event) => {
    try {
      handler(parseScanFinishedEvent(event.payload));
    } catch {
      return;
    }
  });
}
