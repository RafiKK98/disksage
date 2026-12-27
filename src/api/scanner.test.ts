import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  cancelScan,
  fetchScanReport,
  parseScanFinishedEvent,
  parseScanProgressEvent,
  parseScanReport,
  pickScanDirectory,
  startScan,
} from "./scanner";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
}));

vi.mock("@tauri-apps/plugin-dialog", () => ({
  open: vi.fn(),
}));

const invokeMock = vi.mocked(invoke);
const openMock = vi.mocked(open);

function reportPayload() {
  return {
    scanId: "scan-1",
    summary: {
      root: "C:\\fixtures\\demo",
      status: "partial",
      fileCount: 5,
      directoryCount: 4,
      totalBytes: 19,
      issueCount: 1,
      errorCount: 1,
      warningCount: 0,
      startedAtMs: 1000,
      finishedAtMs: 1050,
      durationMs: 50,
    },
    analysis: {
      totalBytes: 19,
      fileCount: 5,
      directoryCount: 4,
      zeroByteFileCount: 1,
      categories: [
        { category: "images", fileCount: 1, totalBytes: 10 },
        { category: "documents", fileCount: 2, totalBytes: 8 },
        { category: "other", fileCount: 2, totalBytes: 1 },
      ],
      topExtensions: [
        { extension: "png", category: "images", fileCount: 1, totalBytes: 10 },
        { extension: "pdf", category: "documents", fileCount: 1, totalBytes: 8 },
        { extension: null, category: "other", fileCount: 1, totalBytes: 1 },
        { extension: "txt", category: "documents", fileCount: 1, totalBytes: 0 },
      ],
      largestFiles: [
        {
          relativePath: "media/photo.png",
          name: "photo.png",
          extension: "png",
          category: "images",
          sizeBytes: 10,
          modifiedAtMs: 1_700_000_000_000,
        },
        {
          relativePath: "README",
          name: "README",
          extension: null,
          category: "other",
          sizeBytes: 1,
          modifiedAtMs: null,
        },
      ],
      largestDirectories: [{ relativePath: "media", totalBytes: 10, fileCount: 1 }],
    },
    issues: [
      {
        kind: "permission_denied",
        path: "private",
        message: "Permission denied while reading this entry.",
      },
    ],
    totalIssueCount: 1,
    failureMessage: null,
  };
}

beforeEach(() => {
  invokeMock.mockReset();
  openMock.mockReset();
});

describe("scanner api", () => {
  it("opens a native directory picker and returns the selected folder", async () => {
    openMock.mockResolvedValue("C:\\fixtures\\demo");

    await expect(pickScanDirectory()).resolves.toBe("C:\\fixtures\\demo");
    expect(openMock).toHaveBeenCalledWith({
      directory: true,
      multiple: false,
      title: "Select a folder to scan",
    });
  });

  it("returns null when the picker is cancelled and rejects unexpected results", async () => {
    openMock.mockResolvedValueOnce(null);
    await expect(pickScanDirectory()).resolves.toBeNull();

    openMock.mockResolvedValueOnce(["one", "two"]);
    await expect(pickScanDirectory()).rejects.toMatchObject({ code: "invalid_response" });
  });

  it("starts and cancels scans with typed payloads", async () => {
    invokeMock
      .mockResolvedValueOnce({ scanId: "scan-9" })
      .mockResolvedValueOnce({ scanId: "scan-9", cancellationRequested: true });

    await expect(startScan("C:\\fixtures\\demo")).resolves.toEqual({ scanId: "scan-9" });
    await expect(cancelScan("scan-9")).resolves.toEqual({
      scanId: "scan-9",
      cancellationRequested: true,
    });
    expect(invokeMock).toHaveBeenNthCalledWith(1, "start_scan", { root: "C:\\fixtures\\demo" });
    expect(invokeMock).toHaveBeenNthCalledWith(2, "cancel_scan", { scanId: "scan-9" });
  });

  it("fetches and validates a scan report", async () => {
    invokeMock.mockResolvedValue(reportPayload());

    const report = await fetchScanReport("scan-1");

    expect(report.scanId).toBe("scan-1");
    expect(report.summary.status).toBe("partial");
    expect(report.summary.fileCount).toBe(5);
    expect(report.analysis.totalBytes).toBe(19);
    expect(report.analysis.categories[0]).toEqual({
      category: "images",
      fileCount: 1,
      totalBytes: 10,
    });
    expect(report.analysis.topExtensions[2].extension).toBeNull();
    expect(report.analysis.largestFiles[1].modifiedAtMs).toBeNull();
    expect(report.issues[0].kind).toBe("permission_denied");
    expect(report.failureMessage).toBeNull();
    expect(invokeMock).toHaveBeenCalledWith("get_scan_report", { scanId: "scan-1" });
  });

  it("parses a zeroed analysis for an empty scan", () => {
    const payload = reportPayload();
    const report = parseScanReport({
      ...payload,
      summary: { ...payload.summary, fileCount: 0, totalBytes: 0 },
      analysis: {
        totalBytes: 0,
        fileCount: 0,
        directoryCount: 1,
        zeroByteFileCount: 0,
        categories: [],
        topExtensions: [],
        largestFiles: [],
        largestDirectories: [],
      },
    });

    expect(report.analysis).toEqual({
      totalBytes: 0,
      fileCount: 0,
      directoryCount: 1,
      zeroByteFileCount: 0,
      categories: [],
      topExtensions: [],
      largestFiles: [],
      largestDirectories: [],
    });
  });

  it("rejects malformed scan report payloads", async () => {
    invokeMock.mockResolvedValue({
      ...reportPayload(),
      issues: "not-an-array",
    });

    await expect(fetchScanReport("scan-1")).rejects.toMatchObject({
      code: "invalid_response",
    });

    invokeMock.mockResolvedValue({
      ...reportPayload(),
      totalIssueCount: 0,
    });

    await expect(fetchScanReport("scan-1")).rejects.toMatchObject({
      code: "invalid_response",
    });
  });

  it.each([
    ["missing analysis", { analysis: null }],
    [
      "invalid category",
      {
        analysis: {
          ...reportPayload().analysis,
          categories: [{ category: "spreadsheets", fileCount: 1, totalBytes: 10 }],
        },
      },
    ],
    ["negative total", { analysis: { ...reportPayload().analysis, totalBytes: -1 } }],
    [
      "non-array largest files",
      { analysis: { ...reportPayload().analysis, largestFiles: "not-an-array" } },
    ],
    [
      "invalid extension type",
      {
        analysis: {
          ...reportPayload().analysis,
          topExtensions: [{ extension: 42, category: "images", fileCount: 1, totalBytes: 10 }],
        },
      },
    ],
    [
      "invalid modification time",
      {
        analysis: {
          ...reportPayload().analysis,
          largestFiles: [
            {
              relativePath: "media/photo.png",
              name: "photo.png",
              extension: "png",
              category: "images",
              sizeBytes: 10,
              modifiedAtMs: "yesterday",
            },
          ],
        },
      },
    ],
  ])("rejects storage analysis with %s", async (_label, override) => {
    invokeMock.mockResolvedValue({ ...reportPayload(), ...override });

    await expect(fetchScanReport("scan-1")).rejects.toMatchObject({
      code: "invalid_response",
    });
  });

  it("parses progress and completion events", () => {
    expect(
      parseScanProgressEvent({
        scanId: "scan-1",
        filesScanned: 2,
        directoriesScanned: 3,
        bytesScanned: 4096,
        issuesCount: 1,
        currentPath: "nested",
        elapsedMs: 250,
      }),
    ).toEqual({
      scanId: "scan-1",
      filesScanned: 2,
      directoriesScanned: 3,
      bytesScanned: 4096,
      issuesCount: 1,
      currentPath: "nested",
      elapsedMs: 250,
    });

    expect(parseScanFinishedEvent({ scanId: "scan-1", status: "cancelled" })).toEqual({
      scanId: "scan-1",
      status: "cancelled",
    });

    expect(() => parseScanFinishedEvent({ scanId: "scan-1", status: "unknown" })).toThrow(
      expect.objectContaining({ code: "invalid_response" }),
    );
    expect(
      parseScanFinishedEvent({
        scanId: "scan-1",
        status: "completed",
        persistenceWarning: "History is read-only.",
      }),
    ).toEqual({
      scanId: "scan-1",
      status: "completed",
      persistenceWarning: "History is read-only.",
    });
    expect(() =>
      parseScanFinishedEvent({ scanId: "scan-1", status: "completed", persistenceWarning: 1 }),
    ).toThrow(/persistenceWarning/);
  });
});
