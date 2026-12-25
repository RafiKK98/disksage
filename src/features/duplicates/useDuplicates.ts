import { useContext } from "react";
import { DuplicateDetectionContext, type DuplicatesController } from "./duplicateContext";

export function useDuplicates(): DuplicatesController {
  const context = useContext(DuplicateDetectionContext);

  if (!context) {
    throw new Error("useDuplicates must be used within a DuplicateDetectionProvider.");
  }

  return context;
}
