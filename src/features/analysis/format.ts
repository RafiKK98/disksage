import type { FileCategory } from "../../api/scanner";

export const FILE_CATEGORY_LABELS: Record<FileCategory, string> = {
  documents: "Documents",
  images: "Images",
  videos: "Videos",
  audio: "Audio",
  archives: "Archives",
  code: "Code",
  applications: "Applications",
  other: "Other",
};

export function categoryLabel(category: FileCategory): string {
  return FILE_CATEGORY_LABELS[category];
}

export function extensionLabel(extension: string | null): string {
  return extension ? `.${extension}` : "No extension";
}

export function formatCount(value: number): string {
  return value.toLocaleString("en-US");
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) {
    return `${formatCount(bytes)} B`;
  }

  const units = ["KB", "MB", "GB", "TB", "PB"];
  let value = bytes;
  let unitIndex = -1;

  do {
    value /= 1024;
    unitIndex += 1;
  } while (value >= 1024 && unitIndex < units.length - 1);

  return `${value.toFixed(1)} ${units[unitIndex]}`;
}

export function sharePercent(part: number, total: number): number {
  if (total <= 0) {
    return 0;
  }

  return (part / total) * 100;
}

export function formatPercentage(value: number): string {
  if (!Number.isFinite(value) || value <= 0) {
    return "0.0%";
  }

  return `${value.toFixed(1)}%`;
}

export function formatModifiedTime(milliseconds: number | null): string {
  if (milliseconds === null) {
    return "Unknown";
  }

  const date = new Date(milliseconds);
  if (Number.isNaN(date.getTime())) {
    return "Unknown";
  }

  return date.toLocaleString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}
