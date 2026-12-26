import { useContext } from "react";
import { CleanupContext, type CleanupController } from "./cleanupContext";

export function useCleanup(): CleanupController {
  const context = useContext(CleanupContext);

  if (!context) {
    throw new Error("useCleanup must be used within a CleanupProvider.");
  }

  return context;
}
