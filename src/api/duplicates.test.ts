import { invoke } from "@tauri-apps/api/core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  cancelDuplicateDetection,
  fetchDuplicateReport,
  parseCancelDuplicateResponse,
  parseDuplicateFinishedEvent,
  parseDuplicateProgressEvent,
  parseDuplicateReport,
  parseDuplicateStartResponse,
  startDuplicateDetection,
} from "./duplicates";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
}));

const invokeMock = vi.mocked(invoke);

function reportPayload() {
  return {
    scanId: "scan-1",
    scanStatus: "partial",
    status: "completed",
    groups: [
      {
        hash: "abc123",
        sizeBytes: 4096,
        fileCount: 3,
        physicalFileCount: 2,
        files: [
          {
            relativePath: "docs/report.pdf",
            name: "report.pdf",
            sizeBytes: 4096,
            modifiedAtMs: 1_700_000_000_000,
            hardLink: true,
            physicalGroup: 0,
          },
          {
            relativePath: "archive/report-copy.pdf",
            name: "report-copy.pdf",
            sizeBytes: 4096,
            modifiedAtMs: null,
            hardLink: false,
            physicalGroup: 1,
          },
        ],
        reclaimableBytes: 4096,
        filesTruncated: true,
      },
    ],
    totalGroupCount: 3,
    totalReclaimableBytes: 12_288,
    groupsTruncated: true,
    candidateFileCount: 5,
    hashedFileCount: 4,
    hashedBytes: 16_384,
    issues: [
      {
        kind: "changed",
        path: "notes.txt",
        message: "Changed while hashing.",
      },
    ],
    totalIssueCount: 2,
    failureMessage: null,
  };
}

beforeEach(() => {
  invokeMock.mockReset();
});

describe("duplicates api", () => {
  it("starts, cancels, and fetches duplicate detection with typed payloads", async () => {
    invokeMock
      .mockResolvedValueOnce({ scanId: "scan-9" })
      .mockResolvedValueOnce({ scanId: "scan-9", cancellationRequested: true })
      .mockResolvedValueOnce(reportPayload());

    await expect(startDuplicateDetection("scan-9")).resolves.toEqual({ scanId: "scan-9" });
    await expect(cancelDuplicateDetection("scan-9")).resolves.toEqual({
      scanId: "scan-9",
      cancellationRequested: true,
    });
    const report = await fetchDuplicateReport("scan-9");

    expect(invokeMock).toHaveBeenNthCalledWith(1, "start_duplicate_detection", {
      scanId: "scan-9",
    });
    expect(invokeMock).toHaveBeenNthCalledWith(2, "cancel_duplicate_detection", {
      scanId: "scan-9",
    });
    expect(invokeMock).toHaveBeenNthCalledWith(3, "get_duplicate_report", {
      scanId: "scan-9",
    });
    expect(report.scanId).toBe("scan-1");
    expect(report.scanStatus).toBe("partial");
    expect(report.groups[0].physicalFileCount).toBe(2);
    expect(report.groups[0].files[0].hardLink).toBe(true);
    expect(report.groups[0].files[0].physicalGroup).toBe(0);
    expect(report.groups[0].filesTruncated).toBe(true);
    expect(report.groupsTruncated).toBe(true);
    expect(report.totalIssueCount).toBe(2);
    expect(report.issues[0].kind).toBe("changed");
    expect(report.failureMessage).toBeNull();
  });

  it("parses duplicate progress and completion events", () => {
    expect(
      parseDuplicateProgressEvent({
        scanId: "scan-1",
        candidatesProcessed: 2,
        candidateFileCount: 5,
        filesHashed: 1,
        bytesHashed: 8192,
        currentPath: "media/clip.bin",
        elapsedMs: 250,
      }),
    ).toEqual({
      scanId: "scan-1",
      candidatesProcessed: 2,
      candidateFileCount: 5,
      filesHashed: 1,
      bytesHashed: 8192,
      currentPath: "media/clip.bin",
      elapsedMs: 250,
    });
    expect(parseDuplicateFinishedEvent({ scanId: "scan-1", status: "cancelled" })).toEqual({
      scanId: "scan-1",
      status: "cancelled",
    });
  });

  it("rejects malformed responses and event payloads", () => {
    expect(() => parseDuplicateStartResponse({ scanId: " " })).toThrow(/empty scan identifier/);
    expect(() =>
      parseCancelDuplicateResponse({ scanId: "scan-1", cancellationRequested: 1 }),
    ).toThrow(/cancellationRequested/);
    expect(() =>
      parseDuplicateProgressEvent({
        scanId: "scan-1",
        candidatesProcessed: -1,
        candidateFileCount: 5,
        filesHashed: 0,
        bytesHashed: 0,
        currentPath: null,
        elapsedMs: 0,
      }),
    ).toThrow(/candidatesProcessed/);
    expect(() => parseDuplicateFinishedEvent({ scanId: "scan-1", status: "pending" })).toThrow(
      /status/,
    );
    expect(() => parseDuplicateReport({ ...reportPayload(), status: "unknown" })).toThrow(/status/);
    expect(
      parseDuplicateFinishedEvent({
        scanId: "scan-1",
        status: "completed",
        persistenceWarning: "History is full.",
      }),
    ).toEqual({
      scanId: "scan-1",
      status: "completed",
      persistenceWarning: "History is full.",
    });
    expect(() =>
      parseDuplicateFinishedEvent({
        scanId: "scan-1",
        status: "completed",
        persistenceWarning: false,
      }),
    ).toThrow(/persistenceWarning/);
  });

  it("rejects inconsistent duplicate counts and invalid issue kinds", () => {
    const inconsistentGroups = reportPayload();
    inconsistentGroups.groups[0].fileCount = 1;
    expect(() => parseDuplicateReport(inconsistentGroups)).toThrow(/inconsistent duplicate group/);

    const inconsistentTotals = {
      ...reportPayload(),
      totalGroupCount: 0,
      groupsTruncated: false,
    };
    expect(() => parseDuplicateReport(inconsistentTotals)).toThrow(/inconsistent duplicate report/);

    const invalidIssue = reportPayload();
    invalidIssue.issues[0].kind = "unknown";
    expect(() => parseDuplicateReport(invalidIssue)).toThrow(/kind/);
  });
});
