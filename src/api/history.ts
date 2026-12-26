import { TauriCommandError, invokeCommand } from "./tauri";
import type { ScanStatus, ScanReport, ScanSummary, StorageAnalysis, ScanIssue } from "./scanner";
import type { DuplicateReport, DuplicateStatus } from "./duplicates";
import type { CleanupReport } from "./cleanup";

export type HistorySort = "started_desc" | "started_asc" | "total_bytes_desc" | "file_count_desc";

export interface HistoryListQuery {
  page: number;
  pageSize: number;
  search: string | null;
  status: ScanStatus | null;
  sort: HistorySort;
}

export interface HistoryScanItem {
  scanId: string;
  summary: ScanSummary;
  duplicateStatus: DuplicateStatus | null;
  cleanupCount: number;
  persistedAtMs: number;
  updatedAtMs: number;
}

export interface ScanHistoryPage {
  items: HistoryScanItem[];
  totalItems: number;
  page: number;
  pageSize: number;
}

export interface ScanHistoryDetail extends ScanReport {
  duplicateReport: DuplicateReport | null;
  cleanupReports: CleanupReport[];
  persistedAtMs: number;
  updatedAtMs: number;
}

export interface ClearHistoryResponse {
  clearedScanCount: number;
}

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

function parseHistoryScanItem(payload: unknown): HistoryScanItem {
  const record = requireRecord(payload, "history scan item");
  const context = "history scan item";

  // Re-use scanner parsers or parse directly. We can import parseScanSummary or parse inline / import from scanner.
  // Actually parseScanSummary is internal in scanner.ts, but we can parse summary fields or use parseScanReport helpers.
  // To keep clean, parse scan summary fields directly or import parsers from scanner.ts.
  return {
    scanId: typeof record.scanId === "string" ? record.scanId : "",
    summary: record.summary as ScanSummary,
    duplicateStatus: (record.duplicateStatus as DuplicateStatus | null) ?? null,
    cleanupCount: requireNonNegativeInteger(record, "cleanupCount", context),
    persistedAtMs: requireNonNegativeInteger(record, "persistedAtMs", context),
    updatedAtMs: requireNonNegativeInteger(record, "updatedAtMs", context),
  };
}

export function parseScanHistoryPage(payload: unknown): ScanHistoryPage {
  const record = requireRecord(payload, "scan history page");
  const context = "scan history page";
  const items = Array.isArray(record.items) ? record.items.map(parseHistoryScanItem) : [];

  return {
    items,
    totalItems: requireNonNegativeInteger(record, "totalItems", context),
    page: requireNonNegativeInteger(record, "page", context),
    pageSize: requireNonNegativeInteger(record, "pageSize", context),
  };
}

export function parseScanHistoryDetail(payload: unknown): ScanHistoryDetail {
  const record = requireRecord(payload, "scan history detail");
  const context = "scan history detail";

  return {
    scanId: typeof record.scanId === "string" ? record.scanId : "",
    summary: record.summary as ScanSummary,
    analysis: record.analysis as StorageAnalysis,
    issues: Array.isArray(record.issues) ? (record.issues as ScanIssue[]) : [],
    totalIssueCount: requireNonNegativeInteger(record, "totalIssueCount", context),
    failureMessage: (record.failureMessage as string | null) ?? null,
    duplicateReport: (record.duplicateReport as DuplicateReport | null) ?? null,
    cleanupReports: Array.isArray(record.cleanupReports)
      ? (record.cleanupReports as CleanupReport[])
      : [],
    persistedAtMs: requireNonNegativeInteger(record, "persistedAtMs", context),
    updatedAtMs: requireNonNegativeInteger(record, "updatedAtMs", context),
  };
}

export function parseClearHistoryResponse(payload: unknown): ClearHistoryResponse {
  const record = requireRecord(payload, "clear history response");
  const context = "clear history response";

  return {
    clearedScanCount: requireNonNegativeInteger(record, "clearedScanCount", context),
  };
}

export async function fetchScanHistory(query: HistoryListQuery): Promise<ScanHistoryPage> {
  const payload = await invokeCommand<unknown>("list_scan_history", { query });
  return parseScanHistoryPage(payload);
}

export async function fetchScanHistoryDetail(scanId: string): Promise<ScanHistoryDetail> {
  const payload = await invokeCommand<unknown>("get_scan_history_detail", { scanId });
  return parseScanHistoryDetail(payload);
}

export async function clearScanHistory(): Promise<ClearHistoryResponse> {
  const payload = await invokeCommand<unknown>("clear_scan_history");
  return parseClearHistoryResponse(payload);
}
