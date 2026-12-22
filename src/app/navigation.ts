import CategoryRoundedIcon from "@mui/icons-material/CategoryRounded";
import ContentCopyRoundedIcon from "@mui/icons-material/ContentCopyRounded";
import DashboardRoundedIcon from "@mui/icons-material/DashboardRounded";
import FolderOpenRoundedIcon from "@mui/icons-material/FolderOpenRounded";
import HistoryRoundedIcon from "@mui/icons-material/HistoryRounded";
import type { SvgIconProps } from "@mui/material/SvgIcon";
import type { ComponentType } from "react";
import { DashboardPage } from "../features/dashboard/DashboardPage";
import { DuplicatesPage } from "../features/duplicates/DuplicatesPage";
import { FileTypesPage } from "../features/file-types/FileTypesPage";
import { HistoryPage } from "../features/history/HistoryPage";
import { LargeFilesPage } from "../features/large-files/LargeFilesPage";

export type AppSectionId = "overview" | "large-files" | "file-types" | "duplicates" | "history";

export interface AppSection {
  id: AppSectionId;
  label: string;
  description: string;
  icon: ComponentType<SvgIconProps>;
  page: ComponentType;
}

export const APP_SECTIONS: AppSection[] = [
  {
    id: "overview",
    label: "Overview",
    description: "Scan a folder and review application readiness.",
    icon: DashboardRoundedIcon,
    page: DashboardPage,
  },
  {
    id: "large-files",
    label: "Large Files",
    description: "The largest files found in a scanned directory.",
    icon: FolderOpenRoundedIcon,
    page: LargeFilesPage,
  },
  {
    id: "file-types",
    label: "File Types",
    description: "Storage consumption grouped by file extension.",
    icon: CategoryRoundedIcon,
    page: FileTypesPage,
  },
  {
    id: "duplicates",
    label: "Duplicates",
    description: "Content-confirmed duplicate files and reclaimable space.",
    icon: ContentCopyRoundedIcon,
    page: DuplicatesPage,
  },
  {
    id: "history",
    label: "Scan History",
    description: "Previously completed scans and summary comparisons.",
    icon: HistoryRoundedIcon,
    page: HistoryPage,
  },
];

export function getAppSection(id: AppSectionId): AppSection {
  return APP_SECTIONS.find((section) => section.id === id) ?? APP_SECTIONS[0];
}
