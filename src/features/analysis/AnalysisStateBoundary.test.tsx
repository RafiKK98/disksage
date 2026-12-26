import { render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import type { ScanReport, ScanStatus } from "../../api/scanner";
import { FileTypesPage } from "../file-types/FileTypesPage";
import { LargeFilesPage } from "../large-files/LargeFilesPage";
import {
  ScannerContext,
  type ScannerController,
  type ScannerRunState,
} from "../scanner/scannerContext";

function fixtureReport(
  status: Extract<ScanStatus, "completed" | "partial" | "cancelled">,
  warningCount = 0,
): ScanReport {
  return {
    scanId: "scan-1",
    summary: {
      root: "C:\\fixtures\\demo",
      status,
      fileCount: 2,
      directoryCount: 2,
      totalBytes: 4010,
      issueCount: warningCount,
      errorCount: status === "partial" ? 1 : 0,
      warningCount,
      startedAtMs: 1000,
      finishedAtMs: 1040,
      durationMs: 40,
    },
    analysis: {
      totalBytes: 4010,
      fileCount: 2,
      directoryCount: 2,
      zeroByteFileCount: 0,
      categories: [
        { category: "images", fileCount: 1, totalBytes: 4000 },
        { category: "documents", fileCount: 1, totalBytes: 10 },
      ],
      topExtensions: [
        { extension: "png", category: "images", fileCount: 1, totalBytes: 4000 },
        { extension: "txt", category: "documents", fileCount: 1, totalBytes: 10 },
      ],
      largestFiles: [
        {
          relativePath: "media/clip.png",
          name: "clip.png",
          extension: "png",
          category: "images",
          sizeBytes: 4000,
          modifiedAtMs: 1_700_000_000_000,
        },
        {
          relativePath: "notes.txt",
          name: "notes.txt",
          extension: "txt",
          category: "documents",
          sizeBytes: 10,
          modifiedAtMs: null,
        },
      ],
      largestDirectories: [{ relativePath: "media", totalBytes: 4000, fileCount: 1 }],
    },
    issues: [],
    totalIssueCount: 0,
    failureMessage: null,
  };
}

function controllerFor(state: ScannerRunState): ScannerController {
  return {
    selectedPath: "C:\\fixtures\\demo",
    state,
    chooseFolder: vi.fn(async () => undefined),
    startScan: vi.fn(async () => undefined),
    cancelScan: vi.fn(async () => undefined),
    refreshReport: vi.fn(async () => null),
  };
}

function renderWithScanner(state: ScannerRunState, page: ReactNode) {
  return render(
    <ScannerContext.Provider value={controllerFor(state)}>{page}</ScannerContext.Provider>,
  );
}

describe("AnalysisStateBoundary and M3 pages", () => {
  it("shows idle guidance on the Large Files page without a planned milestone", () => {
    renderWithScanner({ status: "idle" }, <LargeFilesPage />);

    expect(
      screen.getByRole("heading", { level: 2, name: "No large files yet" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Scan a folder from Overview to rank its largest files by size."),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Planned for/)).not.toBeInTheDocument();
  });

  it("shows a scanning state without presenting stale analysis", () => {
    renderWithScanner(
      {
        status: "scanning",
        scanId: "scan-1",
        progress: {
          filesScanned: 4,
          directoriesScanned: 2,
          bytesScanned: 1024,
          issuesCount: 0,
          currentPath: "media",
          elapsedMs: 500,
        },
        cancelling: false,
        finishing: false,
        cancelError: null,
      },
      <LargeFilesPage />,
    );

    expect(
      screen.getByRole("heading", { name: "Storage analysis in progress" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("progressbar")).toBeInTheDocument();
    expect(
      screen.getByText(/Storage analysis is calculated from the completed scan report/),
    ).toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });

  it("shows a finishing message while the completed report loads", () => {
    renderWithScanner(
      {
        status: "scanning",
        scanId: "scan-1",
        progress: {
          filesScanned: 4,
          directoriesScanned: 2,
          bytesScanned: 1024,
          issuesCount: 0,
          currentPath: "media",
          elapsedMs: 500,
        },
        cancelling: false,
        finishing: true,
        cancelError: null,
      },
      <FileTypesPage />,
    );

    expect(screen.getByRole("heading", { name: "Preparing storage analysis" })).toBeInTheDocument();
    expect(screen.getByText(/Loading the completed scan report/)).toBeInTheDocument();
  });

  it("shows a recoverable error state when the scan fails", () => {
    renderWithScanner(
      { status: "failed", error: "The scan report could not be loaded.", result: null },
      <LargeFilesPage />,
    );

    expect(
      screen.getByRole("heading", { name: "Storage analysis unavailable" }),
    ).toBeInTheDocument();
    expect(screen.getByText("The scan report could not be loaded.")).toBeInTheDocument();
    expect(
      screen.getByText("Resolve the scan issue and run another scan to generate storage analysis."),
    ).toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });

  it("labels a completed scan and shows largest files", () => {
    renderWithScanner(
      { status: "completed", result: fixtureReport("completed") },
      <LargeFilesPage />,
    );

    expect(screen.getByText("Complete scan")).toBeInTheDocument();
    expect(screen.getByText("2 files · 3.9 KB")).toBeInTheDocument();
    expect(screen.getByText("C:\\fixtures\\demo")).toBeInTheDocument();
    expect(screen.getByRole("table", { name: "Largest files" })).toBeInTheDocument();
    expect(screen.getByText("clip.png")).toBeInTheDocument();
    expect(screen.getByText("media/clip.png")).toBeInTheDocument();
    expect(screen.queryByText(/partial scan/i)).not.toBeInTheDocument();
  });

  it("labels partial scans as incomplete and explains that totals may be missing", () => {
    renderWithScanner({ status: "partial", result: fixtureReport("partial") }, <LargeFilesPage />);

    expect(screen.getByText("Partial scan")).toBeInTheDocument();
    expect(
      screen.getByText(
        "This is a partial scan. Storage analysis includes only entries captured before filesystem errors, so totals may be incomplete.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole("table", { name: "Largest files" })).toBeInTheDocument();
  });

  it("labels cancelled scans and file-type analysis reflects only captured files", () => {
    renderWithScanner(
      { status: "cancelled", result: fixtureReport("cancelled") },
      <FileTypesPage />,
    );

    expect(screen.getByText("Cancelled scan")).toBeInTheDocument();
    expect(
      screen.getByText(
        "This scan was cancelled. Storage analysis includes only files processed before cancellation.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { level: 2, name: "Storage by file category" }),
    ).toBeInTheDocument();
    expect(screen.getAllByText("Images").length).toBeGreaterThan(0);
    expect(screen.getByText("3.9 KB · 1 file · 99.8%")).toBeInTheDocument();
    expect(screen.getByRole("table", { name: "Top file extensions" })).toBeInTheDocument();
    expect(screen.getByText(".png")).toBeInTheDocument();
  });

  it("labels completed scans with warnings without calling them partial", () => {
    renderWithScanner(
      { status: "completed", result: fixtureReport("completed", 2) },
      <FileTypesPage />,
    );

    expect(screen.getByText("Completed with warnings")).toBeInTheDocument();
    expect(
      screen.getByText("This scan completed with 2 warnings. Some entries may have been skipped."),
    ).toBeInTheDocument();
    expect(screen.queryByText("Partial scan")).not.toBeInTheDocument();
  });

  it("shows an informative empty state for a completed scan with no files", () => {
    const report = fixtureReport("completed");
    report.summary.fileCount = 0;
    report.summary.totalBytes = 0;
    report.analysis = {
      totalBytes: 0,
      fileCount: 0,
      directoryCount: 1,
      zeroByteFileCount: 0,
      categories: [],
      topExtensions: [],
      largestFiles: [],
      largestDirectories: [],
    };

    renderWithScanner({ status: "completed", result: report }, <LargeFilesPage />);

    expect(screen.getByText("0 files · 0 B")).toBeInTheDocument();
    expect(screen.getByText("This scan captured no files.")).toBeInTheDocument();
  });
});
