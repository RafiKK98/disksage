import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import type {
  ExtensionUsage,
  LargestDirectory,
  LargestFile,
  StorageAnalysis,
} from "../../api/scanner";
import {
  CategoryBreakdown,
  ExtensionUsageTable,
  LargestDirectoriesTable,
  LargestFilesTable,
  StorageAnalysisOverview,
} from "./StorageAnalysisView";
import { formatBytes, formatPercentage, sharePercent } from "./format";

const files: LargestFile[] = [
  {
    relativePath: "media/clip.mp4",
    name: "clip.mp4",
    extension: "mp4",
    category: "videos",
    sizeBytes: 4000,
    modifiedAtMs: 1_700_000_000_000,
  },
  {
    relativePath: "images/photo.png",
    name: "photo.png",
    extension: "png",
    category: "images",
    sizeBytes: 3000,
    modifiedAtMs: null,
  },
  {
    relativePath: "docs/report.pdf",
    name: "report.pdf",
    extension: "pdf",
    category: "documents",
    sizeBytes: 2000,
    modifiedAtMs: 1_700_000_000_000,
  },
  {
    relativePath: "README",
    name: "README",
    extension: null,
    category: "other",
    sizeBytes: 1000,
    modifiedAtMs: null,
  },
  {
    relativePath: "tiny/a.txt",
    name: "a.txt",
    extension: "txt",
    category: "documents",
    sizeBytes: 10,
    modifiedAtMs: 1_700_000_000_000,
  },
  {
    relativePath: "tiny/empty.txt",
    name: "empty.txt",
    extension: "txt",
    category: "documents",
    sizeBytes: 0,
    modifiedAtMs: 1_700_000_000_000,
  },
];

const extensions: ExtensionUsage[] = [
  { extension: "mp4", category: "videos", fileCount: 1, totalBytes: 4000 },
  { extension: "png", category: "images", fileCount: 1, totalBytes: 3000 },
  { extension: "pdf", category: "documents", fileCount: 1, totalBytes: 2000 },
  { extension: null, category: "other", fileCount: 1, totalBytes: 1000 },
  { extension: "txt", category: "documents", fileCount: 2, totalBytes: 10 },
  { extension: "bin", category: "other", fileCount: 1, totalBytes: 0 },
];

const directories: LargestDirectory[] = [
  { relativePath: "media", totalBytes: 4000, fileCount: 2 },
  { relativePath: "docs", totalBytes: 2000, fileCount: 1 },
  { relativePath: "tiny", totalBytes: 10, fileCount: 2 },
];

const analysis: StorageAnalysis = {
  totalBytes: 10_010,
  fileCount: files.length,
  directoryCount: 4,
  zeroByteFileCount: 1,
  categories: [
    { category: "videos", fileCount: 1, totalBytes: 4000 },
    { category: "images", fileCount: 1, totalBytes: 3000 },
    { category: "documents", fileCount: 3, totalBytes: 2010 },
    { category: "other", fileCount: 1, totalBytes: 1000 },
  ],
  topExtensions: extensions,
  largestFiles: files,
  largestDirectories: directories,
};

function dataRows(table: HTMLElement): HTMLElement[] {
  return within(table).getAllByRole("row").slice(1);
}

describe("storage analysis formatting", () => {
  it("formats bytes, percentages, and zero totals safely", () => {
    expect(formatBytes(0)).toBe("0 B");
    expect(formatBytes(1023)).toBe("1,023 B");
    expect(formatBytes(1024)).toBe("1.0 KB");
    expect(formatBytes(10_010)).toBe("9.8 KB");
    expect(sharePercent(1, 0)).toBe(0);
    expect(formatPercentage(Number.NaN)).toBe("0.0%");
    expect(formatPercentage(sharePercent(1, 4))).toBe("25.0%");
  });
});

describe("CategoryBreakdown", () => {
  it("shows category totals as accessible percentages", () => {
    render(<CategoryBreakdown categories={analysis.categories} totalBytes={10_010} />);

    expect(screen.getByText("Videos")).toBeInTheDocument();
    expect(screen.getByText("3.9 KB · 1 file · 40.0%")).toBeInTheDocument();
    expect(screen.getByText("Documents")).toBeInTheDocument();
    expect(screen.getByText("2.0 KB · 3 files · 20.1%")).toBeInTheDocument();

    const videosBar = screen.getByRole("progressbar", {
      name: "Videos storage share",
    });
    expect(Number(videosBar.getAttribute("aria-valuenow"))).toBeCloseTo((4000 / 10_010) * 100, 5);
  });

  it("renders zero-byte files without dividing by zero", () => {
    render(
      <CategoryBreakdown
        categories={[{ category: "other", fileCount: 2, totalBytes: 0 }]}
        totalBytes={0}
      />,
    );

    expect(screen.getByText("0 B · 2 files · 0.0%")).toBeInTheDocument();
    expect(screen.queryByText(/NaN/)).not.toBeInTheDocument();
    expect(screen.getByRole("progressbar", { name: "Other storage share" })).toHaveAttribute(
      "aria-valuenow",
      "0",
    );
  });

  it("renders an informative empty state", () => {
    render(<CategoryBreakdown categories={[]} totalBytes={0} />);

    expect(
      screen.getByText("No file category data was captured for this scan."),
    ).toBeInTheDocument();
  });
});

describe("ExtensionUsageTable", () => {
  it("sorts, searches, and pages through extensions", async () => {
    const user = userEvent.setup();
    render(<ExtensionUsageTable extensions={extensions} totalBytes={10_010} />);
    const table = screen.getByRole("table", { name: "Top file extensions" });

    expect(within(dataRows(table)[0]).getByText(".mp4")).toBeInTheDocument();
    expect(within(table).getByText("No extension")).toBeInTheDocument();
    expect(within(table).queryByText(".bin")).not.toBeInTheDocument();

    await user.click(within(table).getByRole("button", { name: /Files/ }));

    expect(within(dataRows(table)[0]).getByText(".txt")).toBeInTheDocument();
    expect(within(dataRows(table)[0]).getByText("2")).toBeInTheDocument();

    await user.click(within(table).getByRole("button", { name: /Files/ }));

    expect(within(dataRows(table)[0]).getByText(".bin")).toBeInTheDocument();

    const search = screen.getByRole("textbox", { name: "Search extensions" });
    await user.type(search, "no extension");

    expect(dataRows(table)).toHaveLength(1);
    expect(within(table).getByText("No extension")).toBeInTheDocument();

    await user.clear(search);

    expect(dataRows(table)).toHaveLength(5);
    await user.click(screen.getByRole("button", { name: "Go to next page" }));
    expect(dataRows(table)).toHaveLength(1);
    expect(within(table).getByText(".txt")).toBeInTheDocument();
  });

  it("renders empty and no-match states", async () => {
    const user = userEvent.setup();
    const { rerender } = render(<ExtensionUsageTable extensions={[]} totalBytes={0} />);

    expect(screen.getByText("No extension data was captured for this scan.")).toBeInTheDocument();

    rerender(<ExtensionUsageTable extensions={extensions} totalBytes={10_010} />);
    await user.type(screen.getByRole("textbox", { name: "Search extensions" }), "zzz");

    expect(screen.getByText("No extensions match this search.")).toBeInTheDocument();
  });
});

describe("LargestFilesTable", () => {
  it("searches, sorts, and pages large file lists", async () => {
    const user = userEvent.setup();
    render(<LargestFilesTable files={files} initialRowsPerPage={5} />);
    const table = screen.getByRole("table", { name: "Largest files" });

    expect(within(dataRows(table)[0]).getByText("clip.mp4")).toBeInTheDocument();
    expect(within(table).queryByText("empty.txt")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Go to next page" }));

    expect(within(table).getByText("empty.txt")).toBeInTheDocument();

    await user.click(within(table).getByRole("button", { name: /Size/ }));

    expect(within(dataRows(table)[0]).getByText("empty.txt")).toBeInTheDocument();

    const search = screen.getByRole("textbox", { name: "Search largest files" });
    await user.type(search, "report");

    expect(dataRows(table)).toHaveLength(1);
    expect(within(table).getByText("report.pdf")).toBeInTheDocument();
    expect(within(table).getByText("docs/report.pdf")).toBeInTheDocument();
    expect(within(table).getByText(".pdf")).toBeInTheDocument();

    await user.clear(search);
    await user.type(search, "zzz");
    expect(screen.getByText("No files match this search.")).toBeInTheDocument();
  });

  it("shows an empty message when no files were captured", () => {
    render(<LargestFilesTable files={[]} emptyMessage="This scan captured no files." />);

    expect(screen.getByText("This scan captured no files.")).toBeInTheDocument();
  });
});

describe("LargestDirectoriesTable", () => {
  it("filters and sorts directory totals", async () => {
    const user = userEvent.setup();
    render(<LargestDirectoriesTable directories={directories} totalBytes={10_010} />);
    const table = screen.getByRole("table", { name: "Largest directories" });

    expect(within(dataRows(table)[0]).getByText("media")).toBeInTheDocument();
    expect(within(dataRows(table)[0]).getByText("40.0%")).toBeInTheDocument();

    const search = screen.getByRole("textbox", { name: "Search directories" });
    await user.type(search, "docs");

    expect(dataRows(table)).toHaveLength(1);
    expect(within(table).getByText("docs")).toBeInTheDocument();

    await user.clear(search);
    await user.click(within(table).getByRole("button", { name: /Size/ }));

    expect(within(dataRows(table)[0]).getByText("tiny")).toBeInTheDocument();
  });

  it("shows an informative state when no subdirectories are present", () => {
    render(<LargestDirectoriesTable directories={[]} totalBytes={0} />);

    expect(
      screen.getByText("No subdirectories with captured files are available for this scan."),
    ).toBeInTheDocument();
  });
});

describe("StorageAnalysisOverview", () => {
  it("shows summary metrics, breakdowns, and bounded lists", () => {
    render(<StorageAnalysisOverview analysis={analysis} />);

    expect(screen.getByRole("heading", { level: 2, name: "Storage summary" })).toBeInTheDocument();
    expect(screen.getByText("9.8 KB")).toBeInTheDocument();
    expect(screen.getByText("6")).toBeInTheDocument();
    expect(screen.getByText("4")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Storage by file category" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Top extensions" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Largest files" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Largest directories" })).toBeInTheDocument();
  });

  it("shows a useful empty state for scans with no files", () => {
    render(
      <StorageAnalysisOverview
        analysis={{
          totalBytes: 0,
          fileCount: 0,
          directoryCount: 1,
          zeroByteFileCount: 0,
          categories: [],
          topExtensions: [],
          largestFiles: [],
          largestDirectories: [],
        }}
      />,
    );

    expect(
      screen.getByText("This scan captured no files, so there is no storage breakdown to display."),
    ).toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });
});
