import { ScannerProvider } from "../features/scanner/ScannerProvider";
import { ThemeModeProvider } from "../theme/ThemeModeProvider";
import { AppShell } from "./AppShell";

function App() {
  return (
    <ThemeModeProvider>
      <ScannerProvider>
        <AppShell />
      </ScannerProvider>
    </ThemeModeProvider>
  );
}

export default App;
