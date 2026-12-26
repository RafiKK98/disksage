import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fetchAppStatus, type AppStatus } from "../../api/appStatus";
import type { ScanReport } from "../../api/scanner";
import { TauriCommandError } from "../../api/tauri";
import { ScannerProvider } from "../scanner/ScannerProvider";
import { ScannerContext, type ScannerController } from "../scanner/scannerContext";
import { DashboardPage } from "./DashboardPage";

vi.mock("../../api/appStatus", () => ({
  fetchAppStatus: vi.fn(),
}));

const fetchAppStatusMock = vi.mocked(fetchAppStatus);

const status: AppStatus = {
  appName: "DiskSage",
  version: "0.1.0",
  environment: "development",
};

beforeEach(() => {
  fetchAppStatusMock.mockReset();
});

function renderDashboard() {
  return render(
    <ScannerProvider>
      <DashboardPage />
    </ScannerProvider>,
  );
}

describe("DashboardPage", () => {
  it("shows loading and success states for the status command", async () => {
    let resolveStatus: (value: AppStatus) => void = () => undefined;
    fetchAppStatusMock.mockReturnValue(
      new Promise((resolve) => {
        resolveStatus = resolve;
      }),
    );

    renderDashboard();

    expect(screen.getByText("Contacting the DiskSage backend...")).toBeInTheDocument();

    resolveStatus(status);

    expect(await screen.findByText("Connected")).toBeInTheDocument();
    expect(screen.getByText("DiskSage")).toBeInTheDocument();
    expect(screen.getByText("0.1.0")).toBeInTheDocument();
    expect(screen.getByText("development")).toBeInTheDocument();
    expect(screen.getByText("get_app_status")).toBeInTheDocument();
    expect(screen.getByText("No storage analysis yet")).toBeInTheDocument();
    expect(screen.queryByText("M3 - Analysis planned")).not.toBeInTheDocument();
  });

  it("shows an error and retries the status command", async () => {
    fetchAppStatusMock
      .mockRejectedValueOnce(new TauriCommandError("internal", "Backend unavailable"))
      .mockResolvedValueOnce(status);

    const user = userEvent.setup();
    renderDashboard();

    expect(await screen.findByText("Backend unavailable")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Retry" }));

    expect(await screen.findByText("Connected")).toBeInTheDocument();
    expect(fetchAppStatusMock).toHaveBeenCalledTimes(2);
  });

  it("renders storage analysis from the completed scan report", async () => {
    fetchAppStatusMock.mockResolvedValue(status);
    const report: ScanReport = {
      scanId: "scan-1",
      summary: {
        root: "C:\\fixtures\\demo",
        status: "completed",
        fileCount: 2,
        directoryCount: 2,
        totalBytes: 5000,
        issueCount: 0,
        errorCount: 0,
        warningCount: 0,
        startedAtMs: 1000,
        finishedAtMs: 1050,
        durationMs: 50,
      },
      analysis: {
        totalBytes: 5000,
        fileCount: 2,
        directoryCount: 2,
        zeroByteFileCount: 0,
        categories: [
          { category: "documents", fileCount: 1, totalBytes: 3000 },
          { category: "images", fileCount: 1, totalBytes: 2000 },
        ],
        topExtensions: [
          { extension: "pdf", category: "documents", fileCount: 1, totalBytes: 3000 },
          { extension: "png", category: "images", fileCount: 1, totalBytes: 2000 },
        ],
        largestFiles: [
          {
            relativePath: "docs/report.pdf",
            name: "report.pdf",
            extension: "pdf",
            category: "documents",
            sizeBytes: 3000,
            modifiedAtMs: 1_700_000_000_000,
          },
          {
            relativePath: "images/photo.png",
            name: "photo.png",
            extension: "png",
            category: "images",
            sizeBytes: 2000,
            modifiedAtMs: 1_700_000_000_000,
          },
        ],
        largestDirectories: [{ relativePath: "docs", totalBytes: 3000, fileCount: 1 }],
      },
      issues: [],
      totalIssueCount: 0,
      failureMessage: null,
    };
    const controller: ScannerController = {
      selectedPath: "C:\\fixtures\\demo",
      state: { status: "completed", result: report },
      chooseFolder: vi.fn(async () => undefined),
      startScan: vi.fn(async () => undefined),
      cancelScan: vi.fn(async () => undefined),
      refreshReport: vi.fn(async () => null),
    };

    render(
      <ScannerContext.Provider value={controller}>
        <DashboardPage />
      </ScannerContext.Provider>,
    );

    expect(await screen.findByText("Connected")).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: "Storage summary" })).toBeInTheDocument();
    expect(screen.getByText("Complete scan")).toBeInTheDocument();
    expect(screen.getAllByText("Total size").length).toBeGreaterThanOrEqual(2);
    expect(screen.getAllByText("4.9 KB").length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText("report.pdf")).toBeInTheDocument();
    expect(screen.getByRole("table", { name: "Largest files" })).toBeInTheDocument();
  });
});
