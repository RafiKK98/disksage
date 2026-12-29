import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { expectNoAccessibilityViolations } from "../../test/accessibility";
import type { CleanupReport } from "../../api/cleanup";
import type { DuplicateGroup, DuplicateReport } from "../../api/duplicates";
import type { ScanReport, ScanStatus } from "../../api/scanner";
import type { CleanupController, CleanupRunState } from "../cleanup/cleanupContext";
import { useCleanup } from "../cleanup/useCleanup";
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

vi.mock("../cleanup/useCleanup", () => ({
  useCleanup: vi.fn(),
}));

const useScannerMock = vi.mocked(useScanner);
const useDuplicatesMock = vi.mocked(useDuplicates);
const useCleanupMock = vi.mocked(useCleanup);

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
    refreshReport: vi.fn(async () => null),
  });
}

function mockDuplicates(
  state: DuplicateRunState,
  cancelDetection: () => Promise<void> = vi.fn(async () => undefined),
) {
  useDuplicatesMock.mockReturnValue({
    state,
    cancelDetection,
    refreshReport: vi.fn(async () => true),
  });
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
        physicalGroup: 0,
      },
      {
        relativePath: "archive/big-c.bin",
        name: "big-c.bin",
        sizeBytes: 8192,
        modifiedAtMs: null,
        hardLink: false,
        physicalGroup: 1,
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
    files: ["small-a.bin", "small-b.bin", "small-c.bin", "small-d.bin"].map((name, index) => ({
      relativePath: `notes/${name}`,
      name,
      sizeBytes: 1024,
      modifiedAtMs: null,
      hardLink: false,
      physicalGroup: index,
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

function pairGroup(): DuplicateGroup {
  return {
    hash: "hash-pair",
    sizeBytes: 2048,
    fileCount: 2,
    physicalFileCount: 2,
    files: [
      {
        relativePath: "pairs/pair-a.bin",
        name: "pair-a.bin",
        sizeBytes: 2048,
        modifiedAtMs: null,
        hardLink: false,
        physicalGroup: 0,
      },
      {
        relativePath: "pairs/pair-b.bin",
        name: "pair-b.bin",
        sizeBytes: 2048,
        modifiedAtMs: null,
        hardLink: false,
        physicalGroup: 1,
      },
    ],
    reclaimableBytes: 2048,
    filesTruncated: false,
  };
}

function pairReport(overrides: Partial<DuplicateReport> = {}): DuplicateReport {
  return emptyReport({
    groups: [pairGroup()],
    totalGroupCount: 1,
    totalReclaimableBytes: 2048,
    candidateFileCount: 2,
    hashedFileCount: 2,
    hashedBytes: 4096,
    ...overrides,
  });
}

function hardLinkGroup(): DuplicateGroup {
  return {
    hash: "hash-links",
    sizeBytes: 4096,
    fileCount: 3,
    physicalFileCount: 2,
    files: [
      {
        relativePath: "links/link-a.bin",
        name: "link-a.bin",
        sizeBytes: 4096,
        modifiedAtMs: null,
        hardLink: true,
        physicalGroup: 0,
      },
      {
        relativePath: "links/link-b.bin",
        name: "link-b.bin",
        sizeBytes: 4096,
        modifiedAtMs: null,
        hardLink: true,
        physicalGroup: 0,
      },
      {
        relativePath: "links/copy-c.bin",
        name: "copy-c.bin",
        sizeBytes: 4096,
        modifiedAtMs: null,
        hardLink: false,
        physicalGroup: 1,
      },
    ],
    reclaimableBytes: 4096,
    filesTruncated: false,
  };
}

function hardLinkReport(): DuplicateReport {
  return emptyReport({
    groups: [hardLinkGroup()],
    totalGroupCount: 1,
    totalReclaimableBytes: 4096,
    candidateFileCount: 3,
    hashedFileCount: 3,
    hashedBytes: 12_288,
  });
}

function cleanupReport(overrides: Partial<CleanupReport> = {}): CleanupReport {
  return {
    cleanupId: "cleanup-1",
    scanId: "scan-1",
    status: "partial",
    startedAtMs: 1_700_000_100_000,
    finishedAtMs: 1_700_000_101_500,
    durationMs: 1500,
    totalTargets: 3,
    trashedCount: 1,
    failedCount: 2,
    cancelledCount: 0,
    selectedBytes: 12_288,
    reclaimableBytes: 4096,
    outcomes: [
      {
        groupHash: "hash-links",
        relativePath: "links/link-a.bin",
        name: "link-a.bin",
        sizeBytes: 4096,
        status: "trashed",
        reason: null,
        message: null,
        spaceReclaimableBytes: 4096,
      },
      {
        groupHash: "hash-links",
        relativePath: "links/link-b.bin",
        name: "link-b.bin",
        sizeBytes: 4096,
        status: "failed",
        reason: "changed",
        message: "The file changed after it was selected.",
        spaceReclaimableBytes: 0,
      },
      {
        groupHash: "hash-links",
        relativePath: "links/copy-c.bin",
        name: "copy-c.bin",
        sizeBytes: 4096,
        status: "failed",
        reason: "keeper_unavailable",
        message: "No unchanged retained copy remains.",
        spaceReclaimableBytes: 0,
      },
    ],
    ...overrides,
  };
}

function groupLabels(): Array<string | null> {
  return screen.getAllByRole("article").map((element) => element.getAttribute("aria-label"));
}

function mockCleanup(
  state: CleanupRunState = { status: "idle" },
  overrides: Partial<CleanupController> = {},
): CleanupController {
  const controller: CleanupController = {
    state,
    startCleanup: vi.fn(async () => true),
    cancelCleanup: vi.fn(async () => undefined),
    clearResult: vi.fn(),
    ...overrides,
  };
  useCleanupMock.mockReturnValue(controller);
  return controller;
}

beforeEach(() => {
  useScannerMock.mockReset();
  useDuplicatesMock.mockReset();
  useCleanupMock.mockReset();
  mockCleanup();
});

describe("DuplicatesPage", () => {
  it("has no detectable accessibility violations with duplicate groups", async () => {
    mockScanner(readyScannerState());
    mockDuplicates({ status: "finished", report: populatedReport() });
    const { container } = render(<DuplicatesPage />);

    expect(
      screen.getByRole("heading", { level: 2, name: "Duplicate summary" }),
    ).toBeInTheDocument();
    await expectNoAccessibilityViolations(container);
  }, 15_000);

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

  it("protects the last copy, previews space, confirms, and starts cleanup", async () => {
    const user = userEvent.setup();
    const startCleanup = vi.fn(async () => true);
    mockCleanup({ status: "idle" }, { startCleanup });
    mockScanner(readyScannerState());
    mockDuplicates({ status: "finished", report: pairReport() });

    render(<DuplicatesPage />);

    const firstCheckbox = screen.getByLabelText("Select pairs/pair-a.bin");
    const secondCheckbox = screen.getByLabelText("Select pairs/pair-b.bin");
    expect(firstCheckbox).toBeEnabled();
    expect(secondCheckbox).toBeEnabled();
    expect(firstCheckbox).not.toBeChecked();

    await user.click(firstCheckbox);

    const group = screen.getByRole("article", { name: "Duplicate group 1" });
    expect(firstCheckbox).toBeChecked();
    expect(secondCheckbox).toBeDisabled();
    expect(within(group).getByText("Selected for trash")).toBeInTheDocument();
    expect(within(group).getByText("Kept copy")).toBeInTheDocument();
    expect(screen.getByText("Selected files").parentElement).toHaveTextContent("1");
    expect(screen.getByText("Selected groups").parentElement).toHaveTextContent("1");
    expect(screen.getByText("Selected size").parentElement).toHaveTextContent("2.0 KB");
    expect(screen.getByText("Estimated space freed").parentElement).toHaveTextContent("2.0 KB");

    await user.click(screen.getByRole("button", { name: "Review cleanup" }));
    const dialog = screen.getByRole("dialog", { name: "Move 1 file to the system trash?" });
    expect(within(dialog).getByText("pairs/pair-a.bin")).toBeInTheDocument();
    expect(within(dialog).getByText("Files to move to trash")).toBeInTheDocument();
    expect(
      within(dialog).getByText(/At least one unchanged copy in every duplicate group/),
    ).toBeInTheDocument();

    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    expect(firstCheckbox).toBeChecked();

    await user.click(screen.getByRole("button", { name: "Review cleanup" }));
    const confirmation = screen.getByRole("dialog", {
      name: "Move 1 file to the system trash?",
    });
    await user.click(within(confirmation).getByRole("button", { name: "Move 1 file to trash" }));

    expect(startCleanup).toHaveBeenCalledTimes(1);
    expect(startCleanup).toHaveBeenCalledWith("scan-1", [
      {
        groupHash: "hash-pair",
        sizeBytes: 2048,
        relativePath: "pairs/pair-a.bin",
      },
    ]);
    await waitFor(
      () => {
        expect(firstCheckbox).not.toBeChecked();
        expect(secondCheckbox).toBeEnabled();
        expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      },
      { timeout: 3_000 },
    );
    expect(screen.getByText("Selected files").parentElement).toHaveTextContent("0");
  });

  it("calculates hard-link-aware reclaimable space while files are selected", async () => {
    const user = userEvent.setup();
    mockScanner(readyScannerState());
    mockDuplicates({ status: "finished", report: hardLinkReport() });

    render(<DuplicatesPage />);

    const linkA = screen.getByLabelText("Select links/link-a.bin");
    const linkB = screen.getByLabelText("Select links/link-b.bin");
    const copyC = screen.getByLabelText("Select links/copy-c.bin");

    expect(screen.getByText("Estimated space freed").parentElement).toHaveTextContent("0 B");

    await user.click(linkA);
    expect(copyC).toBeEnabled();
    expect(screen.getByText("Estimated space freed").parentElement).toHaveTextContent("0 B");

    await user.click(linkB);
    expect(copyC).toBeDisabled();
    expect(screen.getByText("Selected files").parentElement).toHaveTextContent("2");
    expect(screen.getByText("Estimated space freed").parentElement).toHaveTextContent("4.0 KB");
    expect(
      within(screen.getByRole("article", { name: "Duplicate group 1" })).getByText("Kept copy"),
    ).toBeInTheDocument();

    await user.click(linkA);
    expect(copyC).toBeEnabled();
    expect(screen.getByText("Estimated space freed").parentElement).toHaveTextContent("0 B");
  });

  it("disables cleanup when duplicate detection was cancelled", () => {
    mockScanner(readyScannerState());
    mockDuplicates({
      status: "finished",
      report: pairReport({ status: "cancelled" }),
    });

    render(<DuplicatesPage />);

    expect(
      screen.getByText("Cleanup is available only after duplicate detection completes."),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Select pairs/pair-a.bin")).toBeDisabled();
    expect(screen.getByLabelText("Select pairs/pair-b.bin")).toBeDisabled();
    expect(screen.getByRole("button", { name: "Review cleanup" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Clear selection" })).toBeDisabled();
  });

  it("shows cleanup progress and requests cancellation", async () => {
    const user = userEvent.setup();
    const cancelCleanup = vi.fn(async () => undefined);
    mockCleanup(
      {
        status: "running",
        scanId: "scan-1",
        cleanupId: "cleanup-1",
        totalTargets: 2,
        progress: {
          processedTargets: 1,
          totalTargets: 2,
          trashedTargets: 1,
          failedTargets: 0,
          cancelledTargets: 0,
          currentPath: "pairs/pair-a.bin",
          elapsedMs: 1500,
        },
        cancelling: false,
        finishing: false,
        cancelError: null,
      },
      { cancelCleanup },
    );
    mockScanner(readyScannerState());
    mockDuplicates({ status: "finished", report: pairReport() });

    render(<DuplicatesPage />);

    expect(
      screen.getByRole("heading", { level: 2, name: "Moving files to the system trash" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("progressbar", { name: "Cleanup progress" })).toHaveAttribute(
      "aria-valuenow",
      "50",
    );
    expect(screen.getByText("1 of 2")).toBeInTheDocument();
    expect(screen.getByText("Current: pairs/pair-a.bin")).toBeInTheDocument();
    expect(screen.getByText("1.5 s")).toBeInTheDocument();
    expect(screen.getByText("A cleanup is already in progress for this scan.")).toBeInTheDocument();
    expect(screen.getByLabelText("Select pairs/pair-a.bin")).toBeDisabled();

    await user.click(screen.getByRole("button", { name: "Cancel cleanup" }));

    expect(cancelCleanup).toHaveBeenCalledTimes(1);
  });

  it("shows per-file cleanup outcomes, refresh warnings, and dismisses results", async () => {
    const user = userEvent.setup();
    const clearResult = vi.fn();
    const report = cleanupReport();
    mockCleanup(
      {
        status: "finished",
        scanId: "scan-1",
        report,
        refreshWarning: "The refreshed summaries could not be loaded.",
      },
      { clearResult },
    );
    mockScanner(readyScannerState());
    mockDuplicates({ status: "finished", report: hardLinkReport() });

    render(<DuplicatesPage />);

    expect(
      screen.getByRole("heading", { level: 2, name: "Cleanup partially completed" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "1 file moved to the system trash and 2 files failed. Failed files were left in place.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByText("Cleanup targets").parentElement).toHaveTextContent("3");
    expect(screen.getByText("Total selected size").parentElement).toHaveTextContent("12.0 KB");
    expect(screen.getByText("Confirmed reclaimable").parentElement).toHaveTextContent("4.0 KB");
    expect(screen.getByText("The refreshed summaries could not be loaded.")).toBeInTheDocument();

    const outcomes = screen.getByRole("list", { name: "Cleanup file outcomes" });
    expect(within(outcomes).getByText("link-a.bin")).toBeInTheDocument();
    expect(within(outcomes).getByText("Frees 4.0 KB")).toBeInTheDocument();
    expect(
      within(outcomes).getByText("File changed: The file changed after it was selected."),
    ).toBeInTheDocument();
    expect(
      within(outcomes).getByText("Retained copy unavailable: No unchanged retained copy remains."),
    ).toBeInTheDocument();
    expect(within(outcomes).getAllByText("Failed")).toHaveLength(2);
    expect(within(outcomes).getByText("Moved to trash")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Dismiss result" }));
    expect(clearResult).toHaveBeenCalledTimes(1);
  });

  it("shows cleanup errors without claiming files were deleted", () => {
    mockCleanup({
      status: "error",
      scanId: "scan-1",
      error: "The system trash is unavailable.",
    });
    mockScanner(readyScannerState());
    mockDuplicates({ status: "finished", report: pairReport() });

    render(<DuplicatesPage />);

    expect(
      screen.getByRole("heading", { level: 2, name: "Cleanup could not be completed" }),
    ).toBeInTheDocument();
    expect(screen.getByText("The system trash is unavailable.")).toBeInTheDocument();
    expect(screen.getByText(/No file is permanently deleted by DiskSage/)).toBeInTheDocument();
  });
});
