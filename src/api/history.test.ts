import { invoke } from "@tauri-apps/api/core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  clearScanHistory,
  fetchScanHistory,
  fetchScanHistoryDetail,
  parseClearHistoryResponse,
  parseScanHistoryDetail,
  parseScanHistoryPage,
} from "./history";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
}));

const invokeMock = vi.mocked(invoke);

function summaryPayload() {
  return {
    root: "C:\\fixtures\\demo",
    status: "completed",
    fileCount: 2,
    directoryCount: 1,
    totalBytes: 8,
    issueCount: 0,
    errorCount: 0,
    warningCount: 0,
    startedAtMs: 1_700_000_000_000,
    finishedAtMs: 1_700_000_000_050,
    durationMs: 50,
  };
}

function analysisPayload() {
  return {
    totalBytes: 8,
    fileCount: 2,
    directoryCount: 1,
    zeroByteFileCount: 0,
    categories: [{ category: "documents", fileCount: 2, totalBytes: 8 }],
    topExtensions: [{ extension: "txt", category: "documents", fileCount: 2, totalBytes: 8 }],
    largestFiles: [],
    largestDirectories: [{ relativePath: "docs", totalBytes: 8, fileCount: 2 }],
  };
}

function duplicatePayload() {
  return {
    scanId: "scan-1",
    scanStatus: "completed",
    status: "completed",
    groups: [],
    totalGroupCount: 0,
    totalReclaimableBytes: 0,
    groupsTruncated: false,
    candidateFileCount: 0,
    hashedFileCount: 0,
    hashedBytes: 0,
    issues: [],
    totalIssueCount: 0,
    failureMessage: null,
  };
}

function cleanupPayload() {
  return {
    cleanupId: "cleanup-1",
    scanId: "scan-1",
    status: "completed",
    startedAtMs: 1_700_000_001_000,
    finishedAtMs: 1_700_000_001_050,
    durationMs: 50,
    totalTargets: 0,
    trashedCount: 0,
    failedCount: 0,
    cancelledCount: 0,
    selectedBytes: 0,
    reclaimableBytes: 0,
    outcomes: [],
  };
}

function pagePayload() {
  return {
    items: [
      {
        scanId: "scan-1",
        summary: summaryPayload(),
        duplicateStatus: "completed",
        cleanupCount: 3,
        persistedAtMs: 1_700_000_000_100,
        updatedAtMs: 1_700_000_000_200,
      },
    ],
    totalItems: 1,
    page: 1,
    pageSize: 10,
  };
}

function detailPayload() {
  return {
    scanId: "scan-1",
    summary: summaryPayload(),
    analysis: analysisPayload(),
    issues: [],
    totalIssueCount: 0,
    failureMessage: null,
    duplicateReport: duplicatePayload(),
    cleanupReports: [cleanupPayload()],
    totalCleanupCount: 3,
    persistedAtMs: 1_700_000_000_100,
    updatedAtMs: 1_700_000_001_200,
  };
}

beforeEach(() => {
  invokeMock.mockReset();
});

describe("history API", () => {
  it("strictly parses paginated scan history items", () => {
    expect(parseScanHistoryPage(pagePayload())).toEqual(pagePayload());
    expect(
      parseScanHistoryPage({
        ...pagePayload(),
        items: [{ ...pagePayload().items[0], duplicateStatus: null }],
      }).items[0].duplicateStatus,
    ).toBeNull();
  });

  it("rejects malformed and inconsistent history pages", () => {
    expect(() => parseScanHistoryPage({ ...pagePayload(), page: 0 })).toThrow(
      /inconsistent scan history pagination/,
    );
    expect(() => parseScanHistoryPage({ ...pagePayload(), pageSize: 101 })).toThrow(
      /inconsistent scan history pagination/,
    );
    expect(() => parseScanHistoryPage({ ...pagePayload(), totalItems: 0 })).toThrow(
      /inconsistent scan history pagination/,
    );
    expect(() =>
      parseScanHistoryPage({
        ...pagePayload(),
        items: [pagePayload().items[0], pagePayload().items[0]],
        totalItems: 2,
      }),
    ).toThrow(/duplicate scan history entries/);
    expect(() =>
      parseScanHistoryPage({
        ...pagePayload(),
        items: [{ ...pagePayload().items[0], summary: { root: "C:\\demo" } }],
      }),
    ).toThrow(/scan summary/);
    expect(() =>
      parseScanHistoryPage({
        ...pagePayload(),
        items: [{ ...pagePayload().items[0], duplicateStatus: "unknown" }],
      }),
    ).toThrow(/duplicateStatus/);
    expect(() =>
      parseScanHistoryPage({
        ...pagePayload(),
        items: [{ ...pagePayload().items[0], cleanupCount: "3" }],
      }),
    ).toThrow(/cleanupCount/);
    expect(() => parseScanHistoryPage({ ...pagePayload(), items: "none" })).toThrow(/items/);
  });

  it("strictly parses nested duplicate and cleanup history detail", () => {
    expect(parseScanHistoryDetail(detailPayload())).toEqual(detailPayload());
    expect(
      parseScanHistoryDetail({
        ...detailPayload(),
        duplicateReport: null,
        cleanupReports: [],
        totalCleanupCount: 0,
      }).duplicateReport,
    ).toBeNull();
  });

  it("rejects unsafe or cross-scan history detail payloads", () => {
    expect(() => parseScanHistoryDetail({ ...detailPayload(), scanId: 1 })).toThrow(/scanId/);
    expect(() => parseScanHistoryDetail({ ...detailPayload(), failureMessage: 42 })).toThrow(
      /failureMessage/,
    );
    expect(() =>
      parseScanHistoryDetail({
        ...detailPayload(),
        duplicateReport: { ...duplicatePayload(), scanId: "scan-2" },
      }),
    ).toThrow(/duplicate report for another scan/);
    expect(() =>
      parseScanHistoryDetail({
        ...detailPayload(),
        cleanupReports: [{ ...cleanupPayload(), scanId: "scan-2" }],
        totalCleanupCount: 1,
      }),
    ).toThrow(/cleanup report for another scan/);
    expect(() =>
      parseScanHistoryDetail({
        ...detailPayload(),
        cleanupReports: [cleanupPayload(), cleanupPayload()],
        totalCleanupCount: 2,
      }),
    ).toThrow(/duplicate cleanup history entries/);
    expect(() => parseScanHistoryDetail({ ...detailPayload(), totalCleanupCount: 0 })).toThrow(
      /inconsistent cleanup history totals/,
    );
    expect(() => parseScanHistoryDetail({ ...detailPayload(), cleanupReports: null })).toThrow(
      /cleanupReports/,
    );
  });

  it("parses clear responses and forwards typed commands", async () => {
    expect(parseClearHistoryResponse({ clearedScanCount: 3 })).toEqual({ clearedScanCount: 3 });
    expect(() => parseClearHistoryResponse({ clearedScanCount: -1 })).toThrow(/clearedScanCount/);

    invokeMock.mockResolvedValueOnce(pagePayload());
    const query = {
      page: 1,
      pageSize: 10,
      search: "demo",
      status: "completed" as const,
      sort: "started_desc" as const,
    };
    await expect(fetchScanHistory(query)).resolves.toEqual(pagePayload());
    expect(invokeMock).toHaveBeenCalledWith("list_scan_history", { query });

    invokeMock.mockResolvedValueOnce(detailPayload());
    await expect(fetchScanHistoryDetail("scan-1")).resolves.toEqual(detailPayload());
    expect(invokeMock).toHaveBeenCalledWith("get_scan_history_detail", { scanId: "scan-1" });

    invokeMock.mockResolvedValueOnce({ clearedScanCount: 1 });
    await expect(clearScanHistory()).resolves.toEqual({ clearedScanCount: 1 });
    expect(invokeMock).toHaveBeenCalledWith("clear_scan_history", undefined);
  });
});
