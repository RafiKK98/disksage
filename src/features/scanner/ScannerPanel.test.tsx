import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { open } from "@tauri-apps/plugin-dialog";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
  CancelScanResponse,
  ScanReport,
  ScanStartResponse,
  ScanStatus,
  ScanSummary,
} from "../../api/scanner";
import { ScannerPanel } from "./ScannerPanel";
import { ScannerProvider } from "./ScannerProvider";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(),
}));

vi.mock("@tauri-apps/plugin-dialog", () => ({
  open: vi.fn(),
}));

const invokeMock = vi.mocked(invoke);
const listenMock = vi.mocked(listen);
const openMock = vi.mocked(open);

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

function reportFor(
  status: ScanStatus,
  summaryOverrides: Partial<ScanSummary> = {},
  reportOverrides: Partial<ScanReport> = {},
): ScanReport {
  const summary: ScanSummary = {
    root: "C:\\fixtures\\demo",
    status,
    fileCount: 5,
    directoryCount: 4,
    totalBytes: 19,
    issueCount: 0,
    errorCount: 0,
    warningCount: 0,
    startedAtMs: 1_700_000_000_000,
    finishedAtMs: 1_700_000_000_050,
    durationMs: 50,
    ...summaryOverrides,
  };

  return {
    scanId: "scan-1",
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
    ...reportOverrides,
  };
}

function renderPanel() {
  return render(
    <ScannerProvider>
      <ScannerPanel />
    </ScannerProvider>,
  );
}

async function chooseFolder(user: ReturnType<typeof userEvent.setup>, path: string) {
  openMock.mockResolvedValue(path);
  await user.click(screen.getByRole("button", { name: "Choose folder" }));
  expect(await screen.findByText(path)).toBeInTheDocument();
}

beforeEach(() => {
  invokeMock.mockReset();
  openMock.mockReset();
  listenMock.mockReset();
  eventHandlers = {};

  listenMock.mockImplementation(async (eventName, handler) => {
    eventHandlers[String(eventName)] = handler as unknown as EventHandler;
    return () => undefined;
  });
});

describe("ScannerPanel", () => {
  it("selects a folder with the native picker and enables scanning", async () => {
    const user = userEvent.setup();
    openMock.mockResolvedValue("C:\\fixtures\\demo");
    renderPanel();

    expect(screen.getByText("No folder selected")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Start scan" })).toBeDisabled();

    await user.click(screen.getByRole("button", { name: "Choose folder" }));

    expect(openMock).toHaveBeenCalledWith({
      directory: true,
      multiple: false,
      title: "Select a folder to scan",
    });
    expect(await screen.findByText("C:\\fixtures\\demo")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Start scan" })).toBeEnabled();
    expect(screen.getByText("Ready to scan the selected folder.")).toBeInTheDocument();
  });

  it("keeps the idle state when the folder picker is cancelled", async () => {
    const user = userEvent.setup();
    openMock.mockResolvedValue(null);
    renderPanel();

    await user.click(screen.getByRole("button", { name: "Choose folder" }));

    await waitFor(() => expect(openMock).toHaveBeenCalledTimes(1));
    expect(screen.getByText("No folder selected")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Start scan" })).toBeDisabled();
    expect(listenMock).not.toHaveBeenCalled();
  });

  it("starts a scan once, prevents duplicate requests, and shows progress updates", async () => {
    const user = userEvent.setup();
    const start = deferred<ScanStartResponse>();
    invokeMock.mockImplementation((command) => {
      if (command === "start_scan") {
        return start.promise;
      }
      return Promise.reject(new Error(`Unexpected command: ${command}`));
    });

    renderPanel();
    await chooseFolder(user, "C:\\fixtures\\demo");

    const startButton = screen.getByRole("button", { name: "Start scan" });
    await user.click(startButton);

    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith("start_scan", { root: "C:\\fixtures\\demo" });
    });
    expect(screen.getByText("Starting")).toBeInTheDocument();
    expect(startButton).toBeDisabled();
    expect(screen.getByRole("button", { name: "Choose folder" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Cancel scan" })).toBeDisabled();

    fireEvent.click(startButton);
    const startCalls = invokeMock.mock.calls.filter(([command]) => command === "start_scan");
    expect(startCalls).toHaveLength(1);

    start.resolve({ scanId: "scan-1" });
    expect(await screen.findByText("Scanning")).toBeInTheDocument();
    await waitFor(() => expect(eventHandlers["scan-progress"]).toBeDefined());

    act(() => {
      emitEvent("scan-progress", {
        scanId: "scan-1",
        filesScanned: 3,
        directoriesScanned: 2,
        bytesScanned: 2048,
        issuesCount: 1,
        currentPath: "nested",
        elapsedMs: 1500,
      });
    });

    expect(screen.getByText("2.0 KB")).toBeInTheDocument();
    expect(screen.getByText("1.5 s")).toBeInTheDocument();
    expect(screen.getByText("Current: nested")).toBeInTheDocument();
    expect(screen.getByText("3")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Cancel scan" })).toBeEnabled();
  });

  it("requests cancellation and displays the cancelled scan summary", async () => {
    const user = userEvent.setup();
    const start = deferred<ScanStartResponse>();
    const cancel = deferred<CancelScanResponse>();
    const report = deferred<ScanReport>();
    invokeMock.mockImplementation((command) => {
      if (command === "start_scan") {
        return start.promise;
      }
      if (command === "cancel_scan") {
        return cancel.promise;
      }
      if (command === "get_scan_report") {
        return report.promise;
      }
      return Promise.reject(new Error(`Unexpected command: ${command}`));
    });

    renderPanel();
    await chooseFolder(user, "C:\\fixtures\\demo");
    await user.click(screen.getByRole("button", { name: "Start scan" }));
    await waitFor(() =>
      expect(invokeMock).toHaveBeenCalledWith("start_scan", { root: "C:\\fixtures\\demo" }),
    );
    start.resolve({ scanId: "scan-1" });
    expect(await screen.findByText("Scanning")).toBeInTheDocument();
    await waitFor(() => expect(eventHandlers["scan-finished"]).toBeDefined());

    await user.click(screen.getByRole("button", { name: "Cancel scan" }));

    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith("cancel_scan", { scanId: "scan-1" });
    });
    expect(screen.getByText("Cancelling")).toBeInTheDocument();
    expect(
      screen.getByText("Cancellation requested. Finishing in-progress work..."),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Cancel scan" })).toBeDisabled();

    cancel.resolve({ scanId: "scan-1", cancellationRequested: true });
    act(() => {
      emitEvent("scan-finished", { scanId: "scan-1", status: "cancelled" });
    });

    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith("get_scan_report", { scanId: "scan-1" });
    });
    expect(await screen.findByText("Finalizing")).toBeInTheDocument();

    report.resolve(
      reportFor("cancelled", {
        fileCount: 3,
        directoryCount: 2,
        totalBytes: 1024,
        durationMs: 1500,
      }),
    );

    expect(await screen.findByText("Cancelled")).toBeInTheDocument();
    expect(
      screen.getByText(
        "Scan cancelled before completion. Counts reflect only items processed before cancellation.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByText("1.0 KB")).toBeInTheDocument();
    expect(screen.getByText("1.5 s")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Cancel scan" })).not.toBeInTheDocument();
  });

  it("handles a completion event that arrives before the start command resolves", async () => {
    const user = userEvent.setup();
    const start = deferred<ScanStartResponse>();
    invokeMock.mockImplementation((command) => {
      if (command === "start_scan") {
        return start.promise;
      }
      if (command === "get_scan_report") {
        return Promise.resolve(
          reportFor("completed", {
            fileCount: 5,
            directoryCount: 4,
            totalBytes: 2048,
            durationMs: 50,
          }),
        );
      }
      return Promise.reject(new Error(`Unexpected command: ${command}`));
    });

    renderPanel();
    await chooseFolder(user, "C:\\fixtures\\demo");
    await user.click(screen.getByRole("button", { name: "Start scan" }));
    await waitFor(() =>
      expect(invokeMock).toHaveBeenCalledWith("start_scan", { root: "C:\\fixtures\\demo" }),
    );
    await waitFor(() => expect(eventHandlers["scan-finished"]).toBeDefined());

    act(() => {
      emitEvent("scan-finished", { scanId: "scan-1", status: "completed" });
    });
    start.resolve({ scanId: "scan-1" });

    expect(await screen.findByText("Completed")).toBeInTheDocument();
    expect(screen.getByText("Scan completed successfully.")).toBeInTheDocument();
    expect(screen.getByText("2.0 KB")).toBeInTheDocument();
    expect(screen.getByText("50 ms")).toBeInTheDocument();
    expect(screen.getAllByText("C:\\fixtures\\demo")).toHaveLength(2);
    expect(screen.getByRole("button", { name: "Start scan" })).toBeEnabled();
  });

  it("keeps the scan result visible and shows a warning when history persistence fails", async () => {
    const user = userEvent.setup();
    invokeMock.mockImplementation((command) => {
      if (command === "start_scan") {
        return Promise.resolve({ scanId: "scan-1" });
      }
      if (command === "get_scan_report") {
        return Promise.resolve(reportFor("completed", { totalBytes: 2048, durationMs: 50 }));
      }
      return Promise.reject(new Error(`Unexpected command: ${command}`));
    });

    renderPanel();
    await chooseFolder(user, "C:\\fixtures\\demo");
    await user.click(screen.getByRole("button", { name: "Start scan" }));
    await waitFor(() => expect(eventHandlers["scan-finished"]).toBeDefined());
    act(() => {
      emitEvent("scan-finished", {
        scanId: "scan-1",
        status: "completed",
        persistenceWarning: "The scan result could not be saved to scan history.",
      });
    });

    expect(await screen.findByText("Completed")).toBeInTheDocument();
    expect(screen.getByText("2.0 KB")).toBeInTheDocument();
    expect(
      screen.getByText("The scan result could not be saved to scan history."),
    ).toBeInTheDocument();
  });

  it("displays partial scan warnings and filesystem issue details", async () => {
    const user = userEvent.setup();
    invokeMock.mockImplementation((command) => {
      if (command === "start_scan") {
        return Promise.resolve({ scanId: "scan-1" });
      }
      if (command === "get_scan_report") {
        return Promise.resolve(
          reportFor(
            "partial",
            {
              fileCount: 5,
              directoryCount: 4,
              totalBytes: 19,
              issueCount: 2,
              errorCount: 1,
              warningCount: 1,
              durationMs: 75,
            },
            {
              issues: [
                {
                  kind: "permission_denied",
                  path: "private",
                  message: "Permission denied while reading this entry.",
                },
                {
                  kind: "symlink_skipped",
                  path: "link",
                  message: "Symbolic link or reparse point was skipped.",
                },
              ],
              totalIssueCount: 2,
            },
          ),
        );
      }
      return Promise.reject(new Error(`Unexpected command: ${command}`));
    });

    renderPanel();
    await chooseFolder(user, "C:\\fixtures\\demo");
    await user.click(screen.getByRole("button", { name: "Start scan" }));
    expect(await screen.findByText("Scanning")).toBeInTheDocument();
    await waitFor(() => expect(eventHandlers["scan-finished"]).toBeDefined());

    act(() => {
      emitEvent("scan-finished", { scanId: "scan-1", status: "partial" });
    });

    expect(await screen.findByText("Partial scan")).toBeInTheDocument();
    expect(
      screen.getByText("Scan completed with 1 filesystem error. Some entries may be missing."),
    ).toBeInTheDocument();
    expect(screen.getByText("Issues (2 shown of 2)")).toBeInTheDocument();
    expect(screen.getByText("Permission denied")).toBeInTheDocument();
    expect(screen.getByText("Permission denied while reading this entry.")).toBeInTheDocument();
    expect(screen.getByText("private")).toBeInTheDocument();
    expect(screen.getByText("Symlink skipped")).toBeInTheDocument();
    expect(screen.getByText("Symbolic link or reparse point was skipped.")).toBeInTheDocument();
    expect(screen.getByText("link")).toBeInTheDocument();
    expect(screen.getByText("19 B")).toBeInTheDocument();
    expect(screen.getByText("75 ms")).toBeInTheDocument();
  });

  it("shows a failed state when the scan cannot be started", async () => {
    const user = userEvent.setup();
    invokeMock.mockRejectedValue({
      code: "invalid_request",
      message: "The selected folder no longer exists: C:\\fixtures\\demo",
    });

    renderPanel();
    await chooseFolder(user, "C:\\fixtures\\demo");
    await user.click(screen.getByRole("button", { name: "Start scan" }));

    expect(
      await screen.findByText("The selected folder no longer exists: C:\\fixtures\\demo"),
    ).toBeInTheDocument();
    expect(screen.getByText("Failed")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Start scan" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Choose folder" })).toBeEnabled();
  });

  it("shows a failed state when the completed scan report cannot be loaded", async () => {
    const user = userEvent.setup();
    invokeMock.mockImplementation((command) => {
      if (command === "start_scan") {
        return Promise.resolve({ scanId: "scan-1" });
      }
      if (command === "get_scan_report") {
        return Promise.reject({
          code: "internal",
          message: "The scan report could not be loaded.",
        });
      }
      return Promise.reject(new Error(`Unexpected command: ${command}`));
    });

    renderPanel();
    await chooseFolder(user, "C:\\fixtures\\demo");
    await user.click(screen.getByRole("button", { name: "Start scan" }));
    expect(await screen.findByText("Scanning")).toBeInTheDocument();
    await waitFor(() => expect(eventHandlers["scan-finished"]).toBeDefined());

    act(() => {
      emitEvent("scan-finished", { scanId: "scan-1", status: "completed" });
    });

    expect(await screen.findByText("The scan report could not be loaded.")).toBeInTheDocument();
    expect(screen.getByText("Failed")).toBeInTheDocument();
  });
});
