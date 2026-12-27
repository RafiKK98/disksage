import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { HistoryScanItem, ScanHistoryDetail } from "../../api/history";
import { clearScanHistory, fetchScanHistory, fetchScanHistoryDetail } from "../../api/history";
import { expectNoAccessibilityViolations } from "../../test/accessibility";
import { HistoryPage } from "./HistoryPage";

vi.mock("../../api/history", () => ({
  clearScanHistory: vi.fn(),
  fetchScanHistory: vi.fn(),
  fetchScanHistoryDetail: vi.fn(),
}));

const clearHistoryMock = vi.mocked(clearScanHistory);
const fetchHistoryMock = vi.mocked(fetchScanHistory);
const fetchDetailMock = vi.mocked(fetchScanHistoryDetail);

function summary(scanId: string, root: string) {
  return {
    root,
    status: "completed" as const,
    fileCount: 2,
    directoryCount: 1,
    totalBytes: 8,
    issueCount: 0,
    errorCount: 0,
    warningCount: 0,
    startedAtMs: 1_700_000_000_000 + Number(scanId.replace(/\D/g, "")) * 1_000,
    finishedAtMs: 1_700_000_000_050 + Number(scanId.replace(/\D/g, "")) * 1_000,
    durationMs: 50,
  };
}

function item(scanId: string, root: string): HistoryScanItem {
  return {
    scanId,
    summary: summary(scanId, root),
    duplicateStatus: null,
    cleanupCount: 0,
    persistedAtMs: 1_700_000_000_100,
    updatedAtMs: 1_700_000_000_200,
  };
}

function detail(itemValue: HistoryScanItem, totalCleanupCount = 0): ScanHistoryDetail {
  return {
    scanId: itemValue.scanId,
    summary: itemValue.summary,
    analysis: {
      totalBytes: 8,
      fileCount: 2,
      directoryCount: 1,
      zeroByteFileCount: 0,
      categories: [],
      topExtensions: [],
      largestFiles: [],
      largestDirectories: [],
    },
    issues: [],
    totalIssueCount: 0,
    failureMessage: null,
    duplicateReport: null,
    cleanupReports:
      totalCleanupCount === 0
        ? []
        : [
            {
              cleanupId: "cleanup-1",
              scanId: itemValue.scanId,
              status: "completed",
              startedAtMs: 100,
              finishedAtMs: 150,
              durationMs: 50,
              totalTargets: 0,
              trashedCount: 0,
              failedCount: 0,
              cancelledCount: 0,
              selectedBytes: 0,
              reclaimableBytes: 0,
              outcomes: [],
            },
          ],
    totalCleanupCount,
    persistedAtMs: 1_700_000_000_100,
    updatedAtMs: 1_700_000_000_200,
  };
}

function page(items: HistoryScanItem[]) {
  return { items, totalItems: items.length, page: 1, pageSize: 10 };
}

beforeEach(() => {
  clearHistoryMock.mockReset();
  fetchHistoryMock.mockReset();
  fetchDetailMock.mockReset();
});

describe("HistoryPage", () => {
  it("opens a scan detail from the keyboard and labels truncated cleanup history", async () => {
    const user = userEvent.setup();
    const scan = item("scan-1", "C:\\fixtures\\a");
    fetchHistoryMock.mockResolvedValue(page([scan]));
    fetchDetailMock.mockResolvedValue(detail(scan, 3));
    render(<HistoryPage />);

    const row = await screen.findByRole("row", { name: "View scan of C:\\fixtures\\a" });
    row.focus();
    await user.keyboard("{Enter}");

    expect(await screen.findByRole("heading", { name: "C:\\fixtures\\a" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Cleanup History (1 of 3)" })).toBeInTheDocument();
    expect(screen.getByText(/Moved 0 files to trash/)).toBeInTheDocument();
  });

  it("ignores a stale detail response after navigating to another scan", async () => {
    const user = userEvent.setup();
    const first = item("scan-1", "C:\\fixtures\\first");
    const second = item("scan-2", "C:\\fixtures\\second");
    let resolveFirst!: (value: ScanHistoryDetail) => void;
    fetchHistoryMock.mockResolvedValue(page([first, second]));
    fetchDetailMock.mockImplementation((scanId) => {
      if (scanId === first.scanId) {
        return new Promise<ScanHistoryDetail>((resolve) => {
          resolveFirst = resolve;
        });
      }
      return Promise.resolve(detail(second));
    });
    render(<HistoryPage />);

    await user.click(
      await screen.findByRole("row", { name: `View scan of ${first.summary.root}` }),
    );
    expect(screen.getByText("Loading scan history details...")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Back to history" }));
    await user.click(screen.getByRole("row", { name: `View scan of ${second.summary.root}` }));
    expect(await screen.findByRole("heading", { name: second.summary.root })).toBeInTheDocument();

    resolveFirst(detail(first));
    await waitFor(() => {
      expect(screen.getByRole("heading", { name: second.summary.root })).toBeInTheDocument();
    });
    expect(screen.queryByRole("heading", { name: first.summary.root })).not.toBeInTheDocument();
  });

  it("shows a recoverable error when detail loading fails and retries on request", async () => {
    const user = userEvent.setup();
    const scan = item("scan-1", "C:\\fixtures\\retry");
    fetchHistoryMock.mockResolvedValue(page([scan]));
    fetchDetailMock
      .mockRejectedValueOnce(new Error("History database is busy."))
      .mockResolvedValueOnce(detail(scan));
    render(<HistoryPage />);

    await user.click(await screen.findByRole("row", { name: `View scan of ${scan.summary.root}` }));
    const alert = await screen.findByRole("alert");
    expect(within(alert).getByText("History database is busy.")).toBeInTheDocument();
    await user.click(within(alert).getByRole("button", { name: "Retry" }));

    expect(await screen.findByRole("heading", { name: scan.summary.root })).toBeInTheDocument();
  });

  it("has no detectable accessibility violations in list or detail views", async () => {
    const user = userEvent.setup();
    const scan = item("scan-1", "C:\\fixtures\\accessible");
    fetchHistoryMock.mockResolvedValue(page([scan]));
    fetchDetailMock.mockResolvedValue(detail(scan));
    const { container } = render(<HistoryPage />);

    await screen.findByRole("row", { name: `View scan of ${scan.summary.root}` });
    await expectNoAccessibilityViolations(container);

    await user.click(screen.getByRole("row", { name: `View scan of ${scan.summary.root}` }));
    await screen.findByRole("heading", { name: scan.summary.root });
    await expectNoAccessibilityViolations(container);
  });
});
