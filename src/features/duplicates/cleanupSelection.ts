import type { CleanupTarget } from "../../api/cleanup";
import type { DuplicateGroup, DuplicateReport } from "../../api/duplicates";

export interface SelectedCleanupEntry {
  key: string;
  groupHash: string;
  relativePath: string;
  name: string;
  sizeBytes: number;
  physicalGroup: number;
}

export interface CleanupSelectionSummary {
  targets: CleanupTarget[];
  entries: SelectedCleanupEntry[];
  selectedCount: number;
  selectedGroupCount: number;
  selectedBytes: number;
  reclaimableBytes: number;
  containsTruncatedGroup: boolean;
}

export function fileSelectionKey(
  groupHash: string,
  groupSizeBytes: number,
  relativePath: string,
): string {
  return `${groupHash}\u0000${groupSizeBytes}\u0000${relativePath}`;
}

function selectedFilesByGroup(
  report: DuplicateReport,
  selectedKeys: ReadonlySet<string>,
): Array<{
  group: DuplicateGroup;
  selectedFiles: DuplicateGroup["files"];
  unselectedFiles: DuplicateGroup["files"];
}> {
  const result: Array<{
    group: DuplicateGroup;
    selectedFiles: DuplicateGroup["files"];
    unselectedFiles: DuplicateGroup["files"];
  }> = [];

  for (const group of report.groups) {
    const selectedFiles: DuplicateGroup["files"] = [];
    const unselectedFiles: DuplicateGroup["files"] = [];
    for (const file of group.files) {
      const key = fileSelectionKey(group.hash, group.sizeBytes, file.relativePath);
      if (selectedKeys.has(key)) {
        selectedFiles.push(file);
      } else {
        unselectedFiles.push(file);
      }
    }

    if (selectedFiles.length > 0) {
      result.push({ group, selectedFiles, unselectedFiles });
    }
  }

  return result;
}

export function buildCleanupSelection(
  report: DuplicateReport,
  selectedKeys: ReadonlySet<string>,
): CleanupSelectionSummary {
  const targets: CleanupTarget[] = [];
  const entries: SelectedCleanupEntry[] = [];
  let selectedBytes = 0;
  let reclaimableBytes = 0;
  let containsTruncatedGroup = false;
  const selectedByGroup = selectedFilesByGroup(report, selectedKeys);

  for (const { group, selectedFiles, unselectedFiles } of selectedByGroup) {
    const retainedPhysicalGroups = new Set(unselectedFiles.map((file) => file.physicalGroup));
    const selectedPhysicalGroups = new Set(selectedFiles.map((file) => file.physicalGroup));

    for (const physicalGroup of selectedPhysicalGroups) {
      if (!retainedPhysicalGroups.has(physicalGroup)) {
        reclaimableBytes += group.sizeBytes;
      }
    }

    if (group.filesTruncated) {
      containsTruncatedGroup = true;
    }

    for (const file of selectedFiles) {
      const key = fileSelectionKey(group.hash, group.sizeBytes, file.relativePath);
      selectedBytes += file.sizeBytes;
      targets.push({
        groupHash: group.hash,
        sizeBytes: group.sizeBytes,
        relativePath: file.relativePath,
      });
      entries.push({
        key,
        groupHash: group.hash,
        relativePath: file.relativePath,
        name: file.name,
        sizeBytes: file.sizeBytes,
        physicalGroup: file.physicalGroup,
      });
    }
  }

  return {
    targets,
    entries,
    selectedCount: entries.length,
    selectedGroupCount: selectedByGroup.length,
    selectedBytes,
    reclaimableBytes,
    containsTruncatedGroup,
  };
}
