import { createContext } from "react";
import type { DuplicateProgress, DuplicateReport } from "../../api/duplicates";

export type DuplicateRunState =
  | { status: "idle" }
  | {
      status: "detecting";
      scanId: string;
      progress: DuplicateProgress;
      cancelling: boolean;
      cancelError: string | null;
    }
  | { status: "finished"; report: DuplicateReport }
  | { status: "error"; scanId: string | null; error: string };

export interface DuplicatesController {
  state: DuplicateRunState;
  cancelDetection: () => Promise<void>;
}

export const DuplicateDetectionContext = createContext<DuplicatesController | null>(null);
