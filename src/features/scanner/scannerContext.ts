import { createContext } from "react";
import type { ScanProgress, ScanReport } from "../../api/scanner";

export type ScanResultStatus = "completed" | "partial" | "cancelled";

export type ScannerRunState =
  | { status: "idle" }
  | {
      status: "scanning";
      scanId: string | null;
      progress: ScanProgress;
      cancelling: boolean;
      finishing: boolean;
      cancelError: string | null;
    }
  | {
      status: ScanResultStatus;
      result: ScanReport;
      persistenceWarning?: string | null;
    }
  | {
      status: "failed";
      error: string;
      result: ScanReport | null;
      persistenceWarning?: string | null;
    };

export interface ScannerController {
  selectedPath: string | null;
  state: ScannerRunState;
  chooseFolder: () => Promise<void>;
  startScan: () => Promise<void>;
  cancelScan: () => Promise<void>;
  refreshReport: (scanId: string) => Promise<ScanReport | null>;
}

export const ScannerContext = createContext<ScannerController | null>(null);
