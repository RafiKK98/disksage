import { ThemeModeProvider } from "../theme/ThemeModeProvider";
import { AppShell } from "./AppShell";

function App() {
  return (
    <ThemeModeProvider>
      <AppShell />
    </ThemeModeProvider>
  );
}

export default App;
