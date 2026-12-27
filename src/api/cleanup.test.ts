import { invoke } from "@tauri-apps/api/core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  cancelCleanup,
  fetchCleanupReport,
  parseCancelCleanupResponse,
  parseCleanupFinishedEvent,
  parseCleanupProgressEvent,
  parseCleanupReport,
  parseCleanupStartResponse,
  startCleanup,
  type CleanupOutcome,
  type CleanupTarget,
} from "./cleanup";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
}));

const invokeMock = vi.mocked(invoke);

const TARGETS: CleanupTarget[] = [
  {
    groupHash: "hash-1",
    sizeBytes: 4096,
    relativePath: "copies/report.pdf",
  },
];

function outcomePayload(overrides: Partial<CleanupOutcome> = {}): CleanupOutcome {
  return {
    groupHash: "hash-1",
    relativePath: "copies/report.pdf",
    name: "report.pdf",
    sizeBytes: 4096,
    status: "trashed",
    reason: null,
    message: null,
    spaceReclaimableBytes: 4096,
    ...overrides,
  };
}

function reportPayload(overrides: Record<string, unknown> = {}) {
  return {
    cleanupId: "cleanup-1",
    scanId: "scan-1",
    status: "completed",
    startedAtMs: 1_700_000_000_000,
    finishedAtMs: 1_700_000_000_050,
    durationMs: 50,
    totalTargets: 1,
    trashedCount: 1,
    failedCount: 0,
    cancelledCount: 0,
    selectedBytes: 4096,
    reclaimableBytes: 4096,
    outcomes: [outcomePayload()],
    ...overrides,
  };
}

function progressPayload(overrides: Record<string, unknown> = {}) {
  return {
    cleanupId: "cleanup-1",
    scanId: "scan-1",
    processedTargets: 1,
    totalTargets: 1,
    trashedTargets: 1,
    failedTargets: 0,
    cancelledTargets: 0,
    currentPath: "copies/report.pdf",
    elapsedMs: 10,
    ...overrides,
  };
}

beforeEach(() => {
  invokeMock.mockReset();
});

describe("cleanup api", () => {
  it("starts, cancels, and fetches cleanup operations with typed payloads", async () => {
    invokeMock
      .mockResolvedValueOnce({ cleanupId: "cleanup-1", scanId: "scan-1", totalTargets: 1 })
      .mockResolvedValueOnce({ cleanupId: "cleanup-1", cancellationRequested: true })
      .mockResolvedValueOnce(reportPayload());

    await expect(startCleanup("scan-1", TARGETS)).resolves.toEqual({
      cleanupId: "cleanup-1",
      scanId: "scan-1",
      totalTargets: 1,
    });
    await expect(cancelCleanup("cleanup-1")).resolves.toEqual({
      cleanupId: "cleanup-1",
      cancellationRequested: true,
    });
    const report = await fetchCleanupReport("cleanup-1");

    expect(invokeMock).toHaveBeenNthCalledWith(1, "start_cleanup", {
      scanId: "scan-1",
      targets: TARGETS,
    });
    expect(invokeMock).toHaveBeenNthCalledWith(2, "cancel_cleanup", {
      cleanupId: "cleanup-1",
    });
    expect(invokeMock).toHaveBeenNthCalledWith(3, "get_cleanup_result", {
      cleanupId: "cleanup-1",
    });
    expect(report.cleanupId).toBe("cleanup-1");
    expect(report.outcomes[0].status).toBe("trashed");
    expect(report.outcomes[0].spaceReclaimableBytes).toBe(4096);
  });

  it("parses cleanup progress and completion events", () => {
    expect(parseCleanupProgressEvent(progressPayload())).toEqual(progressPayload());
    expect(
      parseCleanupFinishedEvent({
        cleanupId: "cleanup-1",
        scanId: "scan-1",
        status: "partial",
      }),
    ).toEqual({
      cleanupId: "cleanup-1",
      scanId: "scan-1",
      status: "partial",
    });
  });

  it("rejects malformed start, cancellation, progress, and report payloads", () => {
    expect(() =>
      parseCleanupStartResponse({ cleanupId: "cleanup-1", scanId: "scan-1", totalTargets: 0 }),
    ).toThrow(/no targets/);
    expect(() =>
      parseCancelCleanupResponse({ cleanupId: "cleanup-1", cancellationRequested: 1 }),
    ).toThrow(/cancellationRequested/);
    expect(() => parseCleanupProgressEvent(progressPayload({ processedTargets: 2 }))).toThrow(
      /inconsistent cleanup progress counts/,
    );
    expect(() => parseCleanupProgressEvent(progressPayload({ cleanupId: " " }))).toThrow(
      /empty cleanup progress field: cleanupId/,
    );
    expect(() => parseCleanupFinishedEvent({ cleanupId: "cleanup-1", scanId: "scan-1" })).toThrow(
      /status/,
    );
    expect(
      parseCleanupFinishedEvent({
        cleanupId: "cleanup-1",
        scanId: "scan-1",
        status: "failed",
        persistenceWarning: "History is read-only.",
      }),
    ).toEqual({
      cleanupId: "cleanup-1",
      scanId: "scan-1",
      status: "failed",
      persistenceWarning: "History is read-only.",
    });
    expect(() =>
      parseCleanupFinishedEvent({
        cleanupId: "cleanup-1",
        scanId: "scan-1",
        status: "failed",
        persistenceWarning: {},
      }),
    ).toThrow(/persistenceWarning/);
  });

  it("rejects inconsistent cleanup report totals and invalid outcome values", () => {
    expect(() => parseCleanupReport(reportPayload({ trashedCount: 0 }))).toThrow(
      /inconsistent cleanup report totals/,
    );
    expect(() =>
      parseCleanupReport({
        ...reportPayload(),
        outcomes: [{ ...outcomePayload(), status: "deleted" }],
      }),
    ).toThrow(/status/);
    expect(() =>
      parseCleanupReport({
        ...reportPayload(),
        outcomes: [{ ...outcomePayload(), reason: "disk_full" }],
      }),
    ).toThrow(/reason/);
  });
});
