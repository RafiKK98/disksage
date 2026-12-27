import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
  CancelDuplicateResponse,
  DuplicateReport,
  DuplicateStartResponse,
} from "../../api/duplicates";
import type { ScanReport, ScanStatus, ScanSummary } from "../../api/scanner";
import type { ScannerRunState } from "../scanner/scannerContext";
import { useScanner } from "../scanner/useScanner";
import { DuplicateDetectionProvider } from "./DuplicateDetectionProvider";
import { useDuplicates } from "./useDuplicates";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(),
}));

vi.mock("../scanner/useScanner", () => ({
  useScanner: vi.fn(),
}));

const invokeMock = vi.mocked(invoke);
const listenMock = vi.mocked(listen);
const useScannerMock = vi.mocked(useScanner);

type EventPayload = { event: string; id: number; payload: unknown };
type EventHandler = (event: EventPayload) => void;

let eventHandlers: Record<string, EventHandler>;

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });

  return { promise, resolve, reject };
}

function emitEvent(name: string, payload: unknown) {
  const handler = eventHandlers[name];
  if (!handler) {
    throw new Error(`No listener registered for ${name}`);
  }

  handler({ event: name, id: 1, payload });
}

function scanReport(scanId: string, status: ScanStatus): ScanReport {
  const summary: ScanSummary = {
    root: "C:\\fixtures\\demo",
    status,
    fileCount: 4,
    directoryCount: 3,
    totalBytes: 4096,
    issueCount: status === "partial" ? 1 : 0,
    errorCount: status === "partial" ? 1 : 0,
    warningCount: 0,
    startedAtMs: 1_700_000_000_000,
    finishedAtMs: 1_700_000_000_050,
    durationMs: 50,
  };

  return {
    scanId,
    summary,
    analysis: {
      totalBytes: summary.totalBytes,
      fileCount: summary.fileCount,
      directoryCount: summary.directoryCount,
      zeroByteFileCount: 0,
      categories: [],
      topExtensions: [],
      largestFiles: [],
      largestDirectories: [],
    },
    issues: [],
    totalIssueCount: 0,
    failureMessage: null,
  };
}

function duplicateReport(scanId: string, status: DuplicateReport["status"]): DuplicateReport {
  return {
    scanId,
    scanStatus: "completed",
    status,
    groups:
      status === "failed"
        ? []
        : [
            {
              hash: "abc123",
              sizeBytes: 2048,
              fileCount: 2,
              physicalFileCount: 2,
              files: [
                {
                  relativePath: "one.bin",
                  name: "one.bin",
                  sizeBytes: 2048,
                  modifiedAtMs: null,
                  hardLink: false,
                  physicalGroup: 0,
                },
                {
                  relativePath: "two.bin",
                  name: "two.bin",
                  sizeBytes: 2048,
                  modifiedAtMs: null,
                  hardLink: false,
                  physicalGroup: 1,
                },
              ],
              reclaimableBytes: 2048,
              filesTruncated: false,
            },
          ],
    totalGroupCount: status === "failed" ? 0 : 1,
    totalReclaimableBytes: status === "failed" ? 0 : 2048,
    groupsTruncated: false,
    candidateFileCount: status === "failed" ? 0 : 2,
    hashedFileCount: status === "failed" ? 0 : 2,
    hashedBytes: status === "failed" ? 0 : 4096,
    issues: [],
    totalIssueCount: 0,
    failureMessage: status === "failed" ? "The worker failed." : null,
  };
}

function mockScanner(state: ScannerRunState) {
  useScannerMock.mockReturnValue({
    selectedPath: null,
    state,
    chooseFolder: vi.fn().mockResolvedValue(undefined),
    startScan: vi.fn().mockResolvedValue(undefined),
    cancelScan: vi.fn().mockResolvedValue(undefined),
    refreshReport: vi.fn().mockResolvedValue(null),
  });
}

function resultState(status: "completed" | "partial" | "cancelled"): ScannerRunState {
  return { status, result: scanReport("scan-1", status) };
}

function Consumer() {
  const { state, cancelDetection } = useDuplicates();

  return (
    <div>
      <span data-testid="status">{state.status}</span>
      {state.status === "detecting" && (
        <>
          <span data-testid="progress">
            {`${state.progress.candidatesProcessed}/${state.progress.candidateFileCount}|${state.progress.filesHashed}|${state.progress.bytesHashed}|${state.progress.currentPath ?? "none"}`}
          </span>
          <span data-testid="cancelling">{String(state.cancelling)}</span>
        </>
      )}
      {state.status === "detecting" && state.cancelError && (
        <span data-testid="cancel-error">{state.cancelError}</span>
      )}
      {state.status === "finished" && (
        <span data-testid="report">
          {`${state.report.scanId}|${state.report.status}|${state.report.totalGroupCount}|${state.report.totalReclaimableBytes}|${state.persistenceWarning ?? "none"}`}
        </span>
      )}
      {state.status === "error" && <span data-testid="error">{state.error}</span>}
      <button onClick={() => void cancelDetection()}>Cancel detection</button>
    </div>
  );
}

function renderProvider() {
  return render(
    <DuplicateDetectionProvider>
      <Consumer />
    </DuplicateDetectionProvider>,
  );
}

beforeEach(() => {
  invokeMock.mockReset();
  listenMock.mockReset();
  useScannerMock.mockReset();
  eventHandlers = {};

  listenMock.mockImplementation(async (eventName, handler) => {
    eventHandlers[String(eventName)] = handler as unknown as EventHandler;
    return () => undefined;
  });
});

describe("DuplicateDetectionProvider", () => {
  it("starts detection after a completed scan, forwards progress, and loads the finished report", async () => {
    mockScanner(resultState("completed"));
    invokeMock.mockImplementation((command) => {
      if (command === "start_duplicate_detection") {
        return Promise.resolve({ scanId: "scan-1" });
      }
      if (command === "get_duplicate_report") {
        return Promise.resolve(duplicateReport("scan-1", "completed"));
      }
      return Promise.reject(new Error(`Unexpected command: ${command}`));
    });

    renderProvider();

    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith("start_duplicate_detection", { scanId: "scan-1" });
    });
    expect(screen.getByTestId("status")).toHaveTextContent("detecting");
    expect(eventHandlers["duplicate-progress"]).toBeDefined();
    expect(eventHandlers["duplicate-finished"]).toBeDefined();
    expect(listenMock.mock.invocationCallOrder[0]).toBeLessThan(
      invokeMock.mock.invocationCallOrder[0],
    );

    act(() => {
      emitEvent("duplicate-progress", {
        scanId: "scan-1",
        candidatesProcessed: 1,
        candidateFileCount: 4,
        filesHashed: 1,
        bytesHashed: 2048,
        currentPath: "one.bin",
        elapsedMs: 120,
      });
    });
    expect(screen.getByTestId("progress")).toHaveTextContent("1/4|1|2048|one.bin");

    act(() => {
      emitEvent("duplicate-finished", {
        scanId: "scan-1",
        status: "completed",
        persistenceWarning: "The duplicate report could not be saved to history.",
      });
    });

    await waitFor(() => {
      expect(screen.getByTestId("status")).toHaveTextContent("finished");
    });
    expect(screen.getByTestId("report")).toHaveTextContent(
      "scan-1|completed|1|2048|The duplicate report could not be saved to history.",
    );
    expect(invokeMock).toHaveBeenCalledWith("get_duplicate_report", { scanId: "scan-1" });
  });

  it.each(["partial", "cancelled"] as const)(
    "starts detection automatically after a %s scan",
    async (status) => {
      mockScanner(resultState(status));
      invokeMock.mockImplementation((command) => {
        if (command === "start_duplicate_detection") {
          return Promise.resolve({ scanId: "scan-1" });
        }
        return Promise.reject(new Error(`Unexpected command: ${command}`));
      });

      renderProvider();

      await waitFor(() => {
        expect(invokeMock).toHaveBeenCalledWith("start_duplicate_detection", {
          scanId: "scan-1",
        });
      });
    },
  );

  it("does not start detection for idle, scanning, or failed scans", () => {
    const states: ScannerRunState[] = [
      { status: "idle" },
      {
        status: "scanning",
        scanId: null,
        progress: {
          filesScanned: 0,
          directoriesScanned: 0,
          bytesScanned: 0,
          issuesCount: 0,
          currentPath: null,
          elapsedMs: 0,
        },
        cancelling: false,
        finishing: false,
        cancelError: null,
      },
      { status: "failed", error: "Scan failed", result: null },
    ];

    for (const state of states) {
      mockScanner(state);
      const { unmount } = renderProvider();
      expect(screen.getByTestId("status")).toHaveTextContent("idle");
      expect(listenMock).not.toHaveBeenCalled();
      expect(invokeMock).not.toHaveBeenCalled();
      unmount();
    }
  });

  it("requests cancellation, shows the cancelling state, and displays the cancelled report", async () => {
    const user = userEvent.setup();
    const cancel = deferred<CancelDuplicateResponse>();
    mockScanner(resultState("completed"));
    invokeMock.mockImplementation((command) => {
      if (command === "start_duplicate_detection") {
        return Promise.resolve({ scanId: "scan-1" });
      }
      if (command === "cancel_duplicate_detection") {
        return cancel.promise;
      }
      if (command === "get_duplicate_report") {
        return Promise.resolve(duplicateReport("scan-1", "cancelled"));
      }
      return Promise.reject(new Error(`Unexpected command: ${command}`));
    });

    renderProvider();
    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith("start_duplicate_detection", { scanId: "scan-1" });
    });

    await user.click(screen.getByRole("button", { name: "Cancel detection" }));

    expect(invokeMock).toHaveBeenCalledWith("cancel_duplicate_detection", { scanId: "scan-1" });
    expect(screen.getByTestId("cancelling")).toHaveTextContent("true");

    cancel.resolve({ scanId: "scan-1", cancellationRequested: true });
    act(() => {
      emitEvent("duplicate-finished", { scanId: "scan-1", status: "cancelled" });
    });

    await waitFor(() => {
      expect(screen.getByTestId("status")).toHaveTextContent("finished");
    });
    expect(screen.getByTestId("report")).toHaveTextContent("scan-1|cancelled|1|2048");
  });

  it("shows a cancellation error when no active duplicate job can be cancelled", async () => {
    const user = userEvent.setup();
    mockScanner(resultState("completed"));
    invokeMock.mockImplementation((command) => {
      if (command === "start_duplicate_detection") {
        return Promise.resolve({ scanId: "scan-1" });
      }
      if (command === "cancel_duplicate_detection") {
        return Promise.reject({ code: "internal", message: "Could not cancel detection." });
      }
      return Promise.reject(new Error(`Unexpected command: ${command}`));
    });

    renderProvider();
    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith("start_duplicate_detection", { scanId: "scan-1" });
    });

    await user.click(screen.getByRole("button", { name: "Cancel detection" }));

    expect(await screen.findByTestId("cancel-error")).toHaveTextContent(
      "Could not cancel detection.",
    );
    expect(screen.getByTestId("cancelling")).toHaveTextContent("false");
  });

  it("cancels active work and resets when the scanner leaves the result state", async () => {
    mockScanner(resultState("completed"));
    invokeMock.mockImplementation((command) => {
      if (command === "start_duplicate_detection") {
        return Promise.resolve({ scanId: "scan-1" });
      }
      if (command === "cancel_duplicate_detection") {
        return Promise.resolve({ scanId: "scan-1", cancellationRequested: true });
      }
      return Promise.reject(new Error(`Unexpected command: ${command}`));
    });

    const { rerender } = renderProvider();
    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith("start_duplicate_detection", { scanId: "scan-1" });
    });

    mockScanner({ status: "idle" });
    rerender(
      <DuplicateDetectionProvider>
        <Consumer />
      </DuplicateDetectionProvider>,
    );

    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith("cancel_duplicate_detection", { scanId: "scan-1" });
    });
    expect(screen.getByTestId("status")).toHaveTextContent("idle");

    act(() => {
      emitEvent("duplicate-progress", {
        scanId: "scan-1",
        candidatesProcessed: 4,
        candidateFileCount: 4,
        filesHashed: 4,
        bytesHashed: 4096,
        currentPath: null,
        elapsedMs: 500,
      });
    });
    expect(screen.getByTestId("status")).toHaveTextContent("idle");
  });

  it("cancels a duplicate job that finishes starting after the scanner was reset", async () => {
    const start = deferred<DuplicateStartResponse>();
    mockScanner(resultState("completed"));
    invokeMock.mockImplementation((command) => {
      if (command === "start_duplicate_detection") {
        return start.promise;
      }
      if (command === "cancel_duplicate_detection") {
        return Promise.resolve({ scanId: "scan-1", cancellationRequested: true });
      }
      return Promise.reject(new Error(`Unexpected command: ${command}`));
    });

    const { rerender } = renderProvider();
    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith("start_duplicate_detection", { scanId: "scan-1" });
    });

    mockScanner({ status: "idle" });
    rerender(
      <DuplicateDetectionProvider>
        <Consumer />
      </DuplicateDetectionProvider>,
    );
    expect(screen.getByTestId("status")).toHaveTextContent("idle");

    start.resolve({ scanId: "scan-1" });

    await waitFor(() => {
      const cancelCalls = invokeMock.mock.calls.filter(
        ([command]) => command === "cancel_duplicate_detection",
      );
      expect(cancelCalls).toHaveLength(2);
    });
    expect(screen.getByTestId("status")).toHaveTextContent("idle");
  });

  it("surfaces start and report-loading failures as error states", async () => {
    mockScanner(resultState("completed"));
    invokeMock.mockRejectedValue({ code: "internal", message: "Could not start worker." });

    const { unmount } = renderProvider();
    expect(await screen.findByTestId("error")).toHaveTextContent("Could not start worker.");
    unmount();

    invokeMock.mockReset();
    listenMock.mockReset();
    eventHandlers = {};
    listenMock.mockImplementation(async (eventName, handler) => {
      eventHandlers[String(eventName)] = handler as unknown as EventHandler;
      return () => undefined;
    });
    mockScanner(resultState("completed"));
    invokeMock.mockImplementation((command) => {
      if (command === "start_duplicate_detection") {
        return Promise.resolve({ scanId: "scan-1" });
      }
      if (command === "get_duplicate_report") {
        return Promise.reject({ code: "internal", message: "The result expired." });
      }
      return Promise.reject(new Error(`Unexpected command: ${command}`));
    });

    renderProvider();
    await waitFor(() => {
      expect(eventHandlers["duplicate-finished"]).toBeDefined();
    });

    act(() => {
      emitEvent("duplicate-finished", { scanId: "scan-1", status: "completed" });
    });

    expect(await screen.findByTestId("error")).toHaveTextContent("The result expired.");
  });
});
