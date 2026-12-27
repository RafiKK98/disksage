import { createContext } from "react";
import type { CleanupProgress, CleanupReport, CleanupTarget } from "../../api/cleanup";

export type CleanupRunState =
  | { status: "idle" }
  | { status: "starting"; scanId: string; totalTargets: number }
  | {
      status: "running";
      scanId: string;
      cleanupId: string;
      totalTargets: number;
      progress: CleanupProgress;
      cancelling: boolean;
      finishing: boolean;
      cancelError: string | null;
    }
  | {
      status: "finished";
      scanId: string;
      report: CleanupReport;
      refreshWarning: string | null;
      persistenceWarning?: string | null;
    }
  | { status: "error"; scanId: string; error: string };

export interface CleanupController {
  state: CleanupRunState;
  startCleanup: (scanId: string, targets: CleanupTarget[]) => Promise<boolean>;
  cancelCleanup: () => Promise<void>;
  clearResult: () => void;
}

export const CleanupContext = createContext<CleanupController | null>(null);
