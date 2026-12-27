import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
  CleanupOutcome,
  CleanupReport,
  CleanupStatus,
  CleanupTarget,
} from "../../api/cleanup";
import type { ScanReport } from "../../api/scanner";
import type { DuplicatesController } from "../duplicates/duplicateContext";
import { useDuplicates } from "../duplicates/useDuplicates";
import type { ScannerController } from "../scanner/scannerContext";
import { useScanner } from "../scanner/useScanner";
import { CleanupProvider } from "./CleanupProvider";
import { useCleanup } from "./useCleanup";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(),
}));

vi.mock("../scanner/useScanner", () => ({
  useScanner: vi.fn(),
}));

vi.mock("../duplicates/useDuplicates", () => ({
  useDuplicates: vi.fn(),
}));

const invokeMock = vi.mocked(invoke);
const listenMock = vi.mocked(listen);
const useScannerMock = vi.mocked(useScanner);
const useDuplicatesMock = vi.mocked(useDuplicates);

const TARGETS: CleanupTarget[] = [
  {
    groupHash: "hash-1",
    sizeBytes: 2048,
    relativePath: "pairs/pair-a.bin",
  },
];

const scanReportStub = { scanId: "scan-1" } as ScanReport;
const refreshScanMock = vi.fn(async () => scanReportStub);
const refreshDuplicatesMock = vi.fn(async () => true);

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

function outcome(overrides: Partial<CleanupOutcome> = {}): CleanupOutcome {
  return {
    groupHash: "hash-1",
    relativePath: "pairs/pair-a.bin",
    name: "pair-a.bin",
    sizeBytes: 2048,
    status: "trashed",
    reason: null,
    message: null,
    spaceReclaimableBytes: 2048,
    ...overrides,
  };
}

function reportPayload(
  status: CleanupStatus = "completed",
  outcomes: CleanupOutcome[] = [outcome()],
): CleanupReport {
  return {
    cleanupId: "cleanup-1",
    scanId: "scan-1",
    status,
    startedAtMs: 1_700_000_000_000,
    finishedAtMs: 1_700_000_000_050,
    durationMs: 50,
    totalTargets: outcomes.length,
    trashedCount: outcomes.filter((item) => item.status === "trashed").length,
    failedCount: outcomes.filter((item) => item.status === "failed").length,
    cancelledCount: outcomes.filter((item) => item.status === "cancelled").length,
    selectedBytes: outcomes.reduce((total, item) => total + item.sizeBytes, 0),
    reclaimableBytes: outcomes.reduce((total, item) => total + item.spaceReclaimableBytes, 0),
    outcomes,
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
    currentPath: "pairs/pair-a.bin",
    elapsedMs: 25,
    ...overrides,
  };
}

function Consumer() {
  const { state, startCleanup, cancelCleanup, clearResult } = useCleanup();

  return (
    <div>
      <span data-testid="status">{state.status}</span>
      {state.status === "starting" && (
        <span data-testid="starting">{`${state.scanId}|${state.totalTargets}`}</span>
      )}
      {state.status === "running" && (
        <span data-testid="running">
          {`${state.cleanupId}|${state.progress.processedTargets}/${state.progress.totalTargets}|${state.progress.trashedTargets}|${state.progress.currentPath ?? "none"}|${state.cancelling}|${state.finishing}|${state.cancelError ?? "none"}`}
        </span>
      )}
      {state.status === "finished" && (
        <span data-testid="finished">
          {`${state.report.cleanupId}|${state.report.status}|${state.refreshWarning ?? "none"}|${state.persistenceWarning ?? "none"}`}
        </span>
      )}
      {state.status === "error" && <span data-testid="error">{state.error}</span>}
      <button onClick={() => void startCleanup("scan-1", TARGETS)}>Start cleanup</button>
      <button onClick={() => void cancelCleanup()}>Cancel cleanup</button>
      <button onClick={() => clearResult()}>Clear result</button>
    </div>
  );
}

function renderProvider() {
  return render(
    <CleanupProvider>
      <Consumer />
    </CleanupProvider>,
  );
}

beforeEach(() => {
  invokeMock.mockReset();
  listenMock.mockReset();
  useScannerMock.mockReset();
  useDuplicatesMock.mockReset();
  refreshScanMock.mockReset();
  refreshScanMock.mockResolvedValue(scanReportStub);
  refreshDuplicatesMock.mockReset();
  refreshDuplicatesMock.mockResolvedValue(true);
  eventHandlers = {};

  const scannerController: ScannerController = {
    selectedPath: null,
    state: { status: "idle" },
    chooseFolder: vi.fn(async () => undefined),
    startScan: vi.fn(async () => undefined),
    cancelScan: vi.fn(async () => undefined),
    refreshReport: refreshScanMock,
  };
  const duplicatesController: DuplicatesController = {
    state: { status: "idle" },
    cancelDetection: vi.fn(async () => undefined),
    refreshReport: refreshDuplicatesMock,
  };
  useScannerMock.mockReturnValue(scannerController);
  useDuplicatesMock.mockReturnValue(duplicatesController);

  listenMock.mockImplementation(async (eventName, handler) => {
    eventHandlers[String(eventName)] = handler as unknown as EventHandler;
    return () => undefined;
  });
});

describe("CleanupProvider", () => {
  it("subscribes before starting and handles progress and completion events arriving early", async () => {
    const user = userEvent.setup();
    const startResponse = deferred<{
      cleanupId: string;
      scanId: string;
      totalTargets: number;
    }>();

    invokeMock.mockImplementation((command) => {
      if (command === "start_cleanup") {
        return startResponse.promise;
      }
      if (command === "get_cleanup_result") {
        return Promise.resolve(reportPayload());
      }
      return Promise.reject(new Error(`Unexpected command: ${command}`));
    });

    renderProvider();
    await user.click(screen.getByRole("button", { name: "Start cleanup" }));

    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith("start_cleanup", {
        scanId: "scan-1",
        targets: TARGETS,
      });
    });
    expect(screen.getByTestId("status")).toHaveTextContent("starting");
    expect(screen.getByTestId("starting")).toHaveTextContent("scan-1|1");
    expect(eventHandlers["cleanup-progress"]).toBeDefined();
    expect(eventHandlers["cleanup-finished"]).toBeDefined();
    expect(listenMock.mock.invocationCallOrder[0]).toBeLessThan(
      invokeMock.mock.invocationCallOrder[0],
    );

    act(() => {
      emitEvent("cleanup-progress", progressPayload());
      emitEvent("cleanup-finished", {
        cleanupId: "cleanup-1",
        scanId: "scan-1",
        status: "completed",
        persistenceWarning: "The cleanup report could not be saved to history.",
      });
    });
    expect(screen.getByTestId("status")).toHaveTextContent("starting");

    await act(async () => {
      startResponse.resolve({
        cleanupId: "cleanup-1",
        scanId: "scan-1",
        totalTargets: 1,
      });
    });

    await waitFor(() => {
      expect(screen.getByTestId("status")).toHaveTextContent("finished");
    });
    expect(screen.getByTestId("finished")).toHaveTextContent(
      "cleanup-1|completed|none|The cleanup report could not be saved to history.",
    );
    expect(invokeMock).toHaveBeenCalledWith("get_cleanup_result", {
      cleanupId: "cleanup-1",
    });
    expect(refreshScanMock).toHaveBeenCalledWith("scan-1");
    expect(refreshDuplicatesMock).toHaveBeenCalledWith("scan-1");

    await user.click(screen.getByRole("button", { name: "Clear result" }));
    expect(screen.getByTestId("status")).toHaveTextContent("idle");
  });

  it("tracks progress, handles cancellation errors, warns on refresh failure, and clears results", async () => {
    const user = userEvent.setup();
    let cancelAttempts = 0;

    invokeMock.mockImplementation((command) => {
      if (command === "start_cleanup") {
        return Promise.resolve({ cleanupId: "cleanup-1", scanId: "scan-1", totalTargets: 1 });
      }
      if (command === "cancel_cleanup") {
        cancelAttempts += 1;
        if (cancelAttempts === 1) {
          return Promise.reject(new Error("The trash service is busy."));
        }
        return Promise.resolve({ cleanupId: "cleanup-1", cancellationRequested: true });
      }
      if (command === "get_cleanup_result") {
        return Promise.resolve(reportPayload());
      }
      return Promise.reject(new Error(`Unexpected command: ${command}`));
    });

    renderProvider();
    await user.click(screen.getByRole("button", { name: "Start cleanup" }));

    await waitFor(() => {
      expect(screen.getByTestId("status")).toHaveTextContent("running");
    });
    expect(screen.getByTestId("running")).toHaveTextContent(
      "cleanup-1|0/1|0|none|false|false|none",
    );

    act(() => {
      emitEvent("cleanup-progress", progressPayload());
    });
    expect(screen.getByTestId("running")).toHaveTextContent(
      "cleanup-1|1/1|1|pairs/pair-a.bin|false|false|none",
    );

    await user.click(screen.getByRole("button", { name: "Cancel cleanup" }));
    await waitFor(() => {
      expect(screen.getByTestId("running")).toHaveTextContent(
        "false|false|The trash service is busy.",
      );
    });

    await user.click(screen.getByRole("button", { name: "Cancel cleanup" }));
    await waitFor(() => {
      expect(screen.getByTestId("running")).toHaveTextContent("true|false|none");
    });
    expect(invokeMock).toHaveBeenCalledWith("cancel_cleanup", { cleanupId: "cleanup-1" });

    refreshDuplicatesMock.mockResolvedValueOnce(false);
    act(() => {
      emitEvent("cleanup-finished", {
        cleanupId: "cleanup-1",
        scanId: "scan-1",
        status: "completed",
      });
    });

    await waitFor(() => {
      expect(screen.getByTestId("status")).toHaveTextContent("finished");
    });
    expect(screen.getByTestId("finished")).toHaveTextContent(
      "cleanup-1|completed|Cleanup finished, but the updated duplicate and storage summaries could not be reloaded.",
    );
    expect(refreshScanMock).toHaveBeenCalledWith("scan-1");
    expect(refreshDuplicatesMock).toHaveBeenCalledWith("scan-1");

    await user.click(screen.getByRole("button", { name: "Clear result" }));
    expect(screen.getByTestId("status")).toHaveTextContent("idle");
  });

  it("aborts a mismatched start response and exposes an error", async () => {
    const user = userEvent.setup();

    invokeMock.mockImplementation((command) => {
      if (command === "start_cleanup") {
        return Promise.resolve({ cleanupId: "cleanup-1", scanId: "scan-1", totalTargets: 2 });
      }
      if (command === "cancel_cleanup") {
        return Promise.resolve({ cleanupId: "cleanup-1", cancellationRequested: true });
      }
      return Promise.reject(new Error(`Unexpected command: ${command}`));
    });

    renderProvider();
    await user.click(screen.getByRole("button", { name: "Start cleanup" }));

    await waitFor(() => {
      expect(screen.getByTestId("status")).toHaveTextContent("error");
    });
    expect(screen.getByTestId("error")).toHaveTextContent(
      "The cleanup response did not match the selected files.",
    );
    expect(invokeMock).toHaveBeenCalledWith("cancel_cleanup", { cleanupId: "cleanup-1" });
    expect(refreshScanMock).not.toHaveBeenCalled();
    expect(refreshDuplicatesMock).not.toHaveBeenCalled();
  });
});
