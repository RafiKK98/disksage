import { CleanupProvider } from "../features/cleanup/CleanupProvider";
import { DuplicateDetectionProvider } from "../features/duplicates/DuplicateDetectionProvider";
import { ScannerProvider } from "../features/scanner/ScannerProvider";
import { ThemeModeProvider } from "../theme/ThemeModeProvider";
import { AppShell } from "./AppShell";

function App() {
  return (
    <ThemeModeProvider>
      <ScannerProvider>
        <DuplicateDetectionProvider>
          <CleanupProvider>
            <AppShell />
          </CleanupProvider>
        </DuplicateDetectionProvider>
      </ScannerProvider>
    </ThemeModeProvider>
  );
}

export default App;
