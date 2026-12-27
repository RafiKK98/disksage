import { TauriCommandError, invokeCommand } from "./tauri";
import {
  parseScanReport,
  parseScanSummary,
  type ScanStatus,
  type ScanReport,
  type ScanSummary,
} from "./scanner";
import { parseDuplicateReport, type DuplicateReport, type DuplicateStatus } from "./duplicates";
import { parseCleanupReport, type CleanupReport } from "./cleanup";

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
  totalCleanupCount: number;
  persistedAtMs: number;
  updatedAtMs: number;
}

export interface ClearHistoryResponse {
  clearedScanCount: number;
}

const DUPLICATE_STATUSES: readonly DuplicateStatus[] = ["completed", "cancelled", "failed"];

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

function requireNonEmptyString(
  record: Record<string, unknown>,
  field: string,
  context: string,
): string {
  const value = record[field];
  if (typeof value !== "string" || value.trim().length === 0) {
    throw invalidResponse(`The desktop backend returned an unexpected ${context} field: ${field}.`);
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

function requireArray(record: Record<string, unknown>, field: string, context: string): unknown[] {
  const value = record[field];
  if (!Array.isArray(value)) {
    throw invalidResponse(`The desktop backend returned an unexpected ${context} field: ${field}.`);
  }

  return value;
}

function requireNullableDuplicateStatus(
  record: Record<string, unknown>,
  field: string,
  context: string,
): DuplicateStatus | null {
  const value = record[field];
  if (value === null) {
    return null;
  }
  if (typeof value === "string" && DUPLICATE_STATUSES.includes(value as DuplicateStatus)) {
    return value as DuplicateStatus;
  }

  throw invalidResponse(`The desktop backend returned an unexpected ${context} field: ${field}.`);
}

function parseHistoryScanItem(payload: unknown): HistoryScanItem {
  const record = requireRecord(payload, "history scan item");
  const context = "history scan item";

  return {
    scanId: requireNonEmptyString(record, "scanId", context),
    summary: parseScanSummary(record.summary),
    duplicateStatus: requireNullableDuplicateStatus(record, "duplicateStatus", context),
    cleanupCount: requireNonNegativeInteger(record, "cleanupCount", context),
    persistedAtMs: requireNonNegativeInteger(record, "persistedAtMs", context),
    updatedAtMs: requireNonNegativeInteger(record, "updatedAtMs", context),
  };
}

export function parseScanHistoryPage(payload: unknown): ScanHistoryPage {
  const record = requireRecord(payload, "scan history page");
  const context = "scan history page";
  const items = requireArray(record, "items", context).map(parseHistoryScanItem);
  const totalItems = requireNonNegativeInteger(record, "totalItems", context);
  const page = requireNonNegativeInteger(record, "page", context);
  const pageSize = requireNonNegativeInteger(record, "pageSize", context);

  if (page < 1 || pageSize < 1 || pageSize > 100 || items.length > totalItems) {
    throw invalidResponse("The desktop backend returned inconsistent scan history pagination.");
  }
  if (new Set(items.map((item) => item.scanId)).size !== items.length) {
    throw invalidResponse("The desktop backend returned duplicate scan history entries.");
  }

  return { items, totalItems, page, pageSize };
}

export function parseScanHistoryDetail(payload: unknown): ScanHistoryDetail {
  const record = requireRecord(payload, "scan history detail");
  const context = "scan history detail";
  const report = parseScanReport(record);
  const rawDuplicate = record.duplicateReport;
  const duplicateReport =
    rawDuplicate === null
      ? null
      : rawDuplicate === undefined
        ? (() => {
            throw invalidResponse(
              "The desktop backend returned an unexpected scan history detail field: duplicateReport.",
            );
          })()
        : parseDuplicateReport(rawDuplicate);

  if (duplicateReport && duplicateReport.scanId !== report.scanId) {
    throw invalidResponse("The desktop backend returned a duplicate report for another scan.");
  }

  const cleanupReports = requireArray(record, "cleanupReports", context).map(parseCleanupReport);
  if (cleanupReports.some((cleanup) => cleanup.scanId !== report.scanId)) {
    throw invalidResponse("The desktop backend returned a cleanup report for another scan.");
  }
  if (new Set(cleanupReports.map((cleanup) => cleanup.cleanupId)).size !== cleanupReports.length) {
    throw invalidResponse("The desktop backend returned duplicate cleanup history entries.");
  }

  const totalCleanupCount = requireNonNegativeInteger(record, "totalCleanupCount", context);
  if (cleanupReports.length > totalCleanupCount) {
    throw invalidResponse("The desktop backend returned inconsistent cleanup history totals.");
  }

  return {
    ...report,
    duplicateReport,
    cleanupReports,
    totalCleanupCount,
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
