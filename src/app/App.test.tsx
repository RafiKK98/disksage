import { invoke } from "@tauri-apps/api/core";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { expectNoAccessibilityViolations } from "../test/accessibility";
import App from "./App";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
}));

const invokeMock = vi.mocked(invoke);

beforeEach(() => {
  window.localStorage.clear();
  invokeMock.mockReset();
  invokeMock.mockResolvedValue({
    appName: "DiskSage",
    version: "0.1.0",
    environment: "development",
  });
});

describe("App", () => {
  it("renders the desktop shell, navigation, and backend status", async () => {
    render(<App />);

    expect(screen.getByRole("heading", { level: 1, name: "Overview" })).toBeInTheDocument();

    const navigation = screen.getByRole("navigation", { name: "Primary navigation" });
    for (const label of ["Overview", "Large Files", "File Types", "Duplicates", "Scan History"]) {
      expect(within(navigation).getByRole("button", { name: label })).toBeInTheDocument();
    }

    expect(await screen.findByText("Connected")).toBeInTheDocument();
    expect(screen.getByText("0.1.0")).toBeInTheDocument();
    expect(screen.getByText("development")).toBeInTheDocument();
  });

  it("navigates between sections and shows honest empty states", async () => {
    const user = userEvent.setup();
    render(<App />);

    await user.click(screen.getByRole("button", { name: "Large Files" }));

    expect(screen.getByRole("heading", { level: 1, name: "Large Files" })).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { level: 2, name: "No large files yet" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Scan a folder from Overview to rank its largest files by size."),
    ).toBeInTheDocument();
    expect(screen.queryByText("Planned for M3")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "File Types" }));

    expect(screen.getByRole("heading", { level: 1, name: "File Types" })).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { level: 2, name: "No file type breakdown yet" }),
    ).toBeInTheDocument();
    expect(screen.queryByText("Planned for M3")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Duplicates" }));

    expect(screen.getByRole("heading", { level: 1, name: "Duplicates" })).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { level: 2, name: "No duplicate groups yet" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "Scan a folder from Overview to find duplicate files by size and BLAKE3 content hash.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText("Planned for M4")).not.toBeInTheDocument();
  });

  it("supports keyboard navigation with accessible landmarks", async () => {
    const user = userEvent.setup();
    const { container } = render(<App />);

    expect(await screen.findByRole("banner")).toBeInTheDocument();
    expect(screen.getByRole("main")).toBeInTheDocument();
    await expectNoAccessibilityViolations(container);

    const navigation = screen.getByRole("navigation", { name: "Primary navigation" });
    const largeFiles = within(navigation).getByRole("button", { name: "Large Files" });
    largeFiles.focus();
    await user.keyboard("{Enter}");

    expect(screen.getByRole("heading", { level: 1, name: "Large Files" })).toBeInTheDocument();
    expect(largeFiles).toHaveAttribute("aria-current", "page");

    const themeButton = screen.getByRole("button", { name: "Switch to dark theme" });
    themeButton.focus();
    await user.keyboard(" ");
    expect(screen.getByRole("button", { name: "Switch to light theme" })).toBeInTheDocument();
  });

  it("toggles and persists the theme preference", async () => {
    const user = userEvent.setup();
    render(<App />);

    await user.click(screen.getByRole("button", { name: "Switch to dark theme" }));

    expect(screen.getByRole("button", { name: "Switch to light theme" })).toBeInTheDocument();
    expect(window.localStorage.getItem("disksage.theme-mode")).toBe("dark");

    await user.click(screen.getByRole("button", { name: "Switch to light theme" }));

    await waitFor(() => {
      expect(window.localStorage.getItem("disksage.theme-mode")).toBe("light");
    });
  });
});
