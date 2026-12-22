import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  cancelScan,
  fetchScanReport,
  parseScanFinishedEvent,
  parseScanProgressEvent,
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
    expect(report.issues[0].kind).toBe("permission_denied");
    expect(report.failureMessage).toBeNull();
    expect(invokeMock).toHaveBeenCalledWith("get_scan_report", { scanId: "scan-1" });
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
  });
});
