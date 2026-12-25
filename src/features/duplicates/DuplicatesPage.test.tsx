import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DuplicateGroup, DuplicateReport } from "../../api/duplicates";
import type { ScanReport, ScanStatus } from "../../api/scanner";
import type { ScannerRunState } from "../scanner/scannerContext";
import { useScanner } from "../scanner/useScanner";
import { DuplicatesPage } from "./DuplicatesPage";
import type { DuplicateRunState } from "./duplicateContext";
import { useDuplicates } from "./useDuplicates";

vi.mock("../scanner/useScanner", () => ({
  useScanner: vi.fn(),
}));

vi.mock("./useDuplicates", () => ({
  useDuplicates: vi.fn(),
}));

const useScannerMock = vi.mocked(useScanner);
const useDuplicatesMock = vi.mocked(useDuplicates);

function scanReport(status: ScanStatus = "completed", warningCount = 0): ScanReport {
  return {
    scanId: "scan-1",
    summary: {
      root: "C:\\fixtures\\demo",
      status,
      fileCount: 8,
      directoryCount: 3,
      totalBytes: 20_480,
      issueCount: status === "partial" ? 1 : 0,
      errorCount: status === "partial" ? 1 : 0,
      warningCount,
      startedAtMs: 1_700_000_000_000,
      finishedAtMs: 1_700_000_000_050,
      durationMs: 50,
    },
    analysis: {
      totalBytes: 20_480,
      fileCount: 8,
      directoryCount: 3,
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

function readyScannerState(
  status: "completed" | "partial" | "cancelled" = "completed",
  report = scanReport(status),
): ScannerRunState {
  return { status, result: report };
}

function mockScanner(state: ScannerRunState) {
  const noop = vi.fn(async () => undefined);
  useScannerMock.mockReturnValue({
    selectedPath: null,
    state,
    chooseFolder: noop,
    startScan: noop,
    cancelScan: noop,
  });
}

function mockDuplicates(
  state: DuplicateRunState,
  cancelDetection: () => Promise<void> = vi.fn(async () => undefined),
) {
  useDuplicatesMock.mockReturnValue({ state, cancelDetection });
  return cancelDetection;
}

function bigGroup(): DuplicateGroup {
  return {
    hash: "hash-big",
    sizeBytes: 8192,
    fileCount: 3,
    physicalFileCount: 2,
    files: [
      {
        relativePath: "media/big-a.bin",
        name: "big-a.bin",
        sizeBytes: 8192,
        modifiedAtMs: 1_700_000_000_000,
        hardLink: true,
      },
      {
        relativePath: "archive/big-c.bin",
        name: "big-c.bin",
        sizeBytes: 8192,
        modifiedAtMs: null,
        hardLink: false,
      },
    ],
    reclaimableBytes: 8192,
    filesTruncated: true,
  };
}

function smallGroup(): DuplicateGroup {
  return {
    hash: "hash-small",
    sizeBytes: 1024,
    fileCount: 4,
    physicalFileCount: 4,
    files: ["small-a.bin", "small-b.bin", "small-c.bin", "small-d.bin"].map((name) => ({
      relativePath: `notes/${name}`,
      name,
      sizeBytes: 1024,
      modifiedAtMs: null,
      hardLink: false,
    })),
    reclaimableBytes: 3072,
    filesTruncated: false,
  };
}

function emptyReport(overrides: Partial<DuplicateReport> = {}): DuplicateReport {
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
    ...overrides,
  };
}

function populatedReport(overrides: Partial<DuplicateReport> = {}): DuplicateReport {
  return emptyReport({
    groups: [bigGroup(), smallGroup()],
    totalGroupCount: 3,
    totalReclaimableBytes: 11_264,
    groupsTruncated: true,
    candidateFileCount: 9,
    hashedFileCount: 6,
    hashedBytes: 20_480,
    issues: [
      {
        kind: "changed",
        path: "volatile.bin",
        message: "Changed while hashing.",
      },
    ],
    totalIssueCount: 4,
    ...overrides,
  });
}

function groupLabels(): Array<string | null> {
  return screen.getAllByRole("article").map((element) => element.getAttribute("aria-label"));
}

beforeEach(() => {
  useScannerMock.mockReset();
  useDuplicatesMock.mockReset();
});

describe("DuplicatesPage", () => {
  it("shows honest empty guidance before a scan starts", () => {
    mockScanner({ status: "idle" });
    mockDuplicates({ status: "idle" });

    render(<DuplicatesPage />);

    expect(
      screen.getByRole("heading", { level: 2, name: "No duplicate groups yet" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "Scan a folder from Overview to find duplicate files by size and BLAKE3 content hash.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText("Planned for M4")).not.toBeInTheDocument();
  });

  it("shows waiting and scanner failure states", () => {
    mockScanner({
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
    });
    mockDuplicates({ status: "idle" });

    const { unmount } = render(<DuplicatesPage />);
    expect(
      screen.getByRole("heading", { level: 2, name: "Waiting for scan to finish" }),
    ).toBeInTheDocument();
    unmount();

    mockScanner({
      status: "failed",
      error: "The selected folder is no longer available.",
      result: null,
    });
    render(<DuplicatesPage />);
    expect(
      screen.getByRole("heading", { level: 2, name: "Duplicate detection unavailable" }),
    ).toBeInTheDocument();
    expect(screen.getByText("The selected folder is no longer available.")).toBeInTheDocument();
  });

  it("shows hashing progress and requests cancellation", async () => {
    const user = userEvent.setup();
    const cancelDetection = vi.fn(async () => undefined);
    mockScanner(readyScannerState());
    mockDuplicates(
      {
        status: "detecting",
        scanId: "scan-1",
        progress: {
          candidatesProcessed: 3,
          candidateFileCount: 10,
          filesHashed: 2,
          bytesHashed: 8192,
          currentPath: "media/clip.bin",
          elapsedMs: 1500,
        },
        cancelling: false,
        cancelError: null,
      },
      cancelDetection,
    );

    render(<DuplicatesPage />);

    expect(
      screen.getByRole("heading", { level: 2, name: "Detecting duplicate files" }),
    ).toBeInTheDocument();
    expect(screen.getByText("3 of 10")).toBeInTheDocument();
    expect(screen.getByText("8.0 KB")).toBeInTheDocument();
    expect(screen.getByText("Current: media/clip.bin")).toBeInTheDocument();
    expect(screen.getByText("1.5 s")).toBeInTheDocument();
    expect(
      screen.getByRole("progressbar", { name: "Duplicate detection progress" }),
    ).toHaveAttribute("aria-valuenow", "30");

    await user.click(screen.getByRole("button", { name: "Cancel detection" }));

    expect(cancelDetection).toHaveBeenCalledTimes(1);
  });

  it("shows cancellation feedback and detection preparation states", () => {
    mockScanner(readyScannerState());
    mockDuplicates({
      status: "detecting",
      scanId: "scan-1",
      progress: {
        candidatesProcessed: 0,
        candidateFileCount: 0,
        filesHashed: 0,
        bytesHashed: 0,
        currentPath: null,
        elapsedMs: 0,
      },
      cancelling: true,
      cancelError: "Could not cancel detection.",
    });

    const { unmount } = render(<DuplicatesPage />);
    expect(screen.getByRole("button", { name: "Cancelling detection..." })).toBeDisabled();
    expect(
      screen.getByText(/Cancellation requested. Finishing in-progress hashing safely/),
    ).toBeInTheDocument();
    expect(screen.getByText("Could not cancel detection.")).toBeInTheDocument();
    unmount();

    mockDuplicates({ status: "idle" });
    render(<DuplicatesPage />);
    expect(
      screen.getByRole("heading", { level: 2, name: "Preparing duplicate detection" }),
    ).toBeInTheDocument();
  });

  it("renders summary totals, issues, hard-link care, and clearly separated groups", () => {
    mockScanner(readyScannerState("partial"));
    mockDuplicates({ status: "finished", report: populatedReport({ scanStatus: "partial" }) });

    render(<DuplicatesPage />);

    expect(screen.getByText("C:\\fixtures\\demo")).toBeInTheDocument();
    expect(screen.getByText("Partial scan")).toBeInTheDocument();
    expect(screen.getByText("Detection complete")).toBeInTheDocument();
    expect(
      screen.getByText(/The source scan was partial. Some files may be missing/),
    ).toBeInTheDocument();

    expect(screen.getByText("Duplicate groups").parentElement).toHaveTextContent("3");
    expect(screen.getByText("Estimated reclaimable").parentElement).toHaveTextContent("11.0 KB");
    expect(screen.getByText("Files hashed").parentElement).toHaveTextContent("6 of 9 candidates");
    expect(screen.getByText("Data hashed").parentElement).toHaveTextContent("20.0 KB");
    expect(
      screen.getByText(/Estimated reclaimable space counts each physical file once/),
    ).toBeInTheDocument();
    expect(screen.getByText(/Showing the first 2 of 3 duplicate groups/)).toBeInTheDocument();

    expect(screen.getByText("Some files could not be hash-checked")).toBeInTheDocument();
    expect(screen.getByText("volatile.bin")).toBeInTheDocument();
    expect(screen.getByText("Changed while hashing.")).toBeInTheDocument();
    expect(screen.getByText("Showing the first 1 of 4 issues.")).toBeInTheDocument();

    expect(groupLabels()).toEqual(["Duplicate group 1", "Duplicate group 2"]);
    const firstGroup = screen.getByRole("article", { name: "Duplicate group 1" });
    expect(within(firstGroup).getByText("BLAKE3: hash-big")).toBeInTheDocument();
    expect(within(firstGroup).getByText("big-a.bin")).toBeInTheDocument();
    expect(within(firstGroup).getByText("Hard link")).toBeInTheDocument();
    expect(within(firstGroup).getByText(/Includes hard-linked entries/)).toBeInTheDocument();
    expect(
      within(firstGroup).getByText("Showing the first 2 of 3 files in this group."),
    ).toBeInTheDocument();
    expect(within(firstGroup).getByText("Reclaimable estimate").parentElement).toHaveTextContent(
      "8.0 KB",
    );

    const secondGroup = screen.getByRole("article", { name: "Duplicate group 2" });
    expect(within(secondGroup).getByText("BLAKE3: hash-small")).toBeInTheDocument();
    expect(within(secondGroup).getByText("small-a.bin")).toBeInTheDocument();
    expect(within(secondGroup).queryByText("Hard link")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Search duplicate files")).toBeInTheDocument();
    expect(screen.getByLabelText("Sort groups")).toBeInTheDocument();
  });

  it("filters groups by file search and can sort in either direction", async () => {
    const user = userEvent.setup();
    mockScanner(readyScannerState());
    mockDuplicates({
      status: "finished",
      report: populatedReport({
        groupsTruncated: false,
        totalGroupCount: 2,
        issues: [],
        totalIssueCount: 0,
      }),
    });

    render(<DuplicatesPage />);

    expect(groupLabels()).toEqual(["Duplicate group 1", "Duplicate group 2"]);
    const firstGroup = screen.getByRole("article", { name: "Duplicate group 1" });
    expect(within(firstGroup).getByText("BLAKE3: hash-big")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Sort ascending" }));
    expect(screen.getByRole("button", { name: "Sort descending" })).toBeInTheDocument();
    const ascendingFirst = screen.getByRole("article", { name: "Duplicate group 1" });
    expect(within(ascendingFirst).getByText("BLAKE3: hash-small")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Sort descending" }));
    const descendingFirst = screen.getByRole("article", { name: "Duplicate group 1" });
    expect(within(descendingFirst).getByText("BLAKE3: hash-big")).toBeInTheDocument();

    await user.type(screen.getByLabelText("Search duplicate files"), "small-a");
    expect(groupLabels()).toEqual(["Duplicate group 1"]);
    expect(screen.getByText("BLAKE3: hash-small")).toBeInTheDocument();
    expect(screen.queryByText("BLAKE3: hash-big")).not.toBeInTheDocument();

    await user.clear(screen.getByLabelText("Search duplicate files"));
    await user.type(screen.getByLabelText("Search duplicate files"), "hash-big");
    expect(screen.getByText("BLAKE3: hash-big")).toBeInTheDocument();
    expect(screen.queryByText("BLAKE3: hash-small")).not.toBeInTheDocument();

    await user.clear(screen.getByLabelText("Search duplicate files"));
    await user.type(screen.getByLabelText("Search duplicate files"), "missing-file");
    expect(screen.getByText("No duplicate groups match this search.")).toBeInTheDocument();
  });

  it("shows empty results for completed and cancelled detection without false claims", () => {
    mockScanner(readyScannerState());
    mockDuplicates({ status: "finished", report: emptyReport() });

    const { unmount } = render(<DuplicatesPage />);
    expect(
      screen.getByRole("heading", { level: 2, name: "No duplicate files found" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText("No content-confirmed duplicate groups were found in the scanned files."),
    ).toBeInTheDocument();
    expect(screen.queryByLabelText("Search duplicate files")).not.toBeInTheDocument();
    unmount();

    mockDuplicates({
      status: "finished",
      report: emptyReport({ status: "cancelled", groups: [], totalGroupCount: 0 }),
    });
    render(<DuplicatesPage />);
    expect(
      screen.getByText(/Duplicate detection was cancelled before all candidates were hashed/),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "No content-confirmed duplicate groups were found before duplicate detection was cancelled.",
      ),
    ).toBeInTheDocument();
  });

  it("keeps confirmed groups visible when detection is cancelled", () => {
    mockScanner(readyScannerState());
    mockDuplicates({
      status: "finished",
      report: populatedReport({
        status: "cancelled",
        groups: [smallGroup()],
        totalGroupCount: 1,
        totalReclaimableBytes: 3072,
        groupsTruncated: false,
        hashedFileCount: 4,
        candidateFileCount: 4,
        hashedBytes: 4096,
      }),
    });

    render(<DuplicatesPage />);

    expect(
      screen.getByText(/Duplicate detection was cancelled before all candidates were hashed/),
    ).toBeInTheDocument();
    expect(screen.getByText("Detection cancelled")).toBeInTheDocument();
    expect(screen.getByRole("article", { name: "Duplicate group 1" })).toHaveTextContent(
      "hash-small",
    );
  });

  it("shows report, loading, and scanner-warning failure states", () => {
    mockScanner(readyScannerState());
    mockDuplicates({
      status: "finished",
      report: emptyReport({
        status: "failed",
        failureMessage: "The duplicate worker stopped unexpectedly.",
      }),
    });

    const { unmount } = render(<DuplicatesPage />);
    expect(
      screen.getByRole("heading", { level: 2, name: "Duplicate detection failed" }),
    ).toBeInTheDocument();
    expect(screen.getByText("The duplicate worker stopped unexpectedly.")).toBeInTheDocument();
    unmount();

    mockDuplicates({
      status: "error",
      scanId: "scan-1",
      error: "Duplicate detection could not be started.",
    });
    const failedState = render(<DuplicatesPage />);
    expect(
      screen.getByRole("heading", { level: 2, name: "Duplicate detection unavailable" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Duplicate detection could not be started.")).toBeInTheDocument();
    failedState.unmount();

    mockScanner(readyScannerState("completed", scanReport("completed", 2)));
    mockDuplicates({ status: "finished", report: emptyReport() });
    render(<DuplicatesPage />);
    expect(
      screen.getByText(
        /The source scan completed with 2 warnings. Some entries may have been skipped./,
      ),
    ).toBeInTheDocument();
  });
});
