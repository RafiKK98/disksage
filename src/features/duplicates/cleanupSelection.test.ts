import { describe, expect, it } from "vitest";
import type { DuplicateGroup, DuplicateReport } from "../../api/duplicates";
import { buildCleanupSelection, fileSelectionKey } from "./cleanupSelection";

function group(
  hash: string,
  sizeBytes: number,
  files: Array<{ path: string; physicalGroup: number; hardLink?: boolean }>,
  filesTruncated = false,
): DuplicateGroup {
  return {
    hash,
    sizeBytes,
    fileCount: files.length,
    physicalFileCount: new Set(files.map((file) => file.physicalGroup)).size,
    files: files.map((file) => {
      const segments = file.path.split("/");
      return {
        relativePath: file.path,
        name: segments[segments.length - 1] ?? file.path,
        sizeBytes,
        modifiedAtMs: null,
        hardLink: file.hardLink ?? false,
        physicalGroup: file.physicalGroup,
      };
    }),
    reclaimableBytes: 0,
    filesTruncated,
  };
}

function report(groups: DuplicateGroup[]): DuplicateReport {
  return {
    scanId: "scan-1",
    scanStatus: "completed",
    status: "completed",
    groups,
    totalGroupCount: groups.length,
    totalReclaimableBytes: 0,
    groupsTruncated: false,
    candidateFileCount: 0,
    hashedFileCount: 0,
    hashedBytes: 0,
    issues: [],
    totalIssueCount: 0,
    failureMessage: null,
  };
}

describe("cleanup selection", () => {
  it("builds targets and counts hard-linked physical copies only once", () => {
    const linkGroup = group("hash-links", 4096, [
      { path: "links/a.bin", physicalGroup: 0, hardLink: true },
      { path: "links/b.bin", physicalGroup: 0, hardLink: true },
      { path: "links/c.bin", physicalGroup: 1 },
      { path: "links/d.bin", physicalGroup: 1 },
    ]);
    const truncatedGroup = group(
      "hash-small",
      1024,
      [
        { path: "small/e.bin", physicalGroup: 0 },
        { path: "small/f.bin", physicalGroup: 1 },
        { path: "small/g.bin", physicalGroup: 2 },
      ],
      true,
    );
    const reportValue = report([linkGroup, truncatedGroup]);
    const selectedKeys = new Set([
      fileSelectionKey("hash-links", 4096, "links/a.bin"),
      fileSelectionKey("hash-links", 4096, "links/b.bin"),
      fileSelectionKey("hash-links", 4096, "links/c.bin"),
      fileSelectionKey("hash-small", 1024, "small/e.bin"),
      fileSelectionKey("hash-small", 1024, "small/f.bin"),
      fileSelectionKey("hash-small", 1024, "small/stale.bin"),
    ]);

    const summary = buildCleanupSelection(reportValue, selectedKeys);

    expect(summary.selectedCount).toBe(5);
    expect(summary.selectedGroupCount).toBe(2);
    expect(summary.selectedBytes).toBe(14_336);
    expect(summary.reclaimableBytes).toBe(6144);
    expect(summary.containsTruncatedGroup).toBe(true);
    expect(summary.entries.map((entry) => entry.relativePath)).toEqual([
      "links/a.bin",
      "links/b.bin",
      "links/c.bin",
      "small/e.bin",
      "small/f.bin",
    ]);
    expect(summary.targets).toEqual([
      { groupHash: "hash-links", sizeBytes: 4096, relativePath: "links/a.bin" },
      { groupHash: "hash-links", sizeBytes: 4096, relativePath: "links/b.bin" },
      { groupHash: "hash-links", sizeBytes: 4096, relativePath: "links/c.bin" },
      { groupHash: "hash-small", sizeBytes: 1024, relativePath: "small/e.bin" },
      { groupHash: "hash-small", sizeBytes: 1024, relativePath: "small/f.bin" },
    ]);
  });

  it("does not count a physical copy as reclaimable when a hard link is retained", () => {
    const linkGroup = group("hash-links", 4096, [
      { path: "links/a.bin", physicalGroup: 0, hardLink: true },
      { path: "links/b.bin", physicalGroup: 0, hardLink: true },
      { path: "links/c.bin", physicalGroup: 1 },
    ]);
    const reportValue = report([linkGroup]);

    const linkedRemoved = buildCleanupSelection(
      reportValue,
      new Set([fileSelectionKey("hash-links", 4096, "links/a.bin")]),
    );
    expect(linkedRemoved.reclaimableBytes).toBe(0);
    expect(linkedRemoved.selectedBytes).toBe(4096);

    const bothLinksRemoved = buildCleanupSelection(
      reportValue,
      new Set([
        fileSelectionKey("hash-links", 4096, "links/a.bin"),
        fileSelectionKey("hash-links", 4096, "links/b.bin"),
      ]),
    );
    expect(bothLinksRemoved.reclaimableBytes).toBe(4096);
    expect(bothLinksRemoved.selectedBytes).toBe(8192);
  });

  it("ignores stale keys and returns an empty summary when nothing matches", () => {
    const reportValue = report([group("hash-a", 128, [{ path: "a.bin", physicalGroup: 0 }])]);
    const summary = buildCleanupSelection(reportValue, new Set(["stale-key"]));

    expect(summary).toEqual({
      targets: [],
      entries: [],
      selectedCount: 0,
      selectedGroupCount: 0,
      selectedBytes: 0,
      reclaimableBytes: 0,
      containsTruncatedGroup: false,
    });
  });
});
