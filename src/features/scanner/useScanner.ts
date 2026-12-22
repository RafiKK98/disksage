import { useContext } from "react";
import { ScannerContext, type ScannerController } from "./scannerContext";

export function useScanner(): ScannerController {
  const context = useContext(ScannerContext);

  if (!context) {
    throw new Error("useScanner must be used within a ScannerProvider.");
  }

  return context;
}
