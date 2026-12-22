import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fetchAppStatus, type AppStatus } from "../../api/appStatus";
import { TauriCommandError } from "../../api/tauri";
import { DashboardPage } from "./DashboardPage";

vi.mock("../../api/appStatus", () => ({
  fetchAppStatus: vi.fn(),
}));

const fetchAppStatusMock = vi.mocked(fetchAppStatus);

const status: AppStatus = {
  appName: "DiskSage",
  version: "0.1.0",
  environment: "development",
};

beforeEach(() => {
  fetchAppStatusMock.mockReset();
});

describe("DashboardPage", () => {
  it("shows loading and success states for the status command", async () => {
    let resolveStatus: (value: AppStatus) => void = () => undefined;
    fetchAppStatusMock.mockReturnValue(
      new Promise((resolve) => {
        resolveStatus = resolve;
      }),
    );

    render(<DashboardPage />);

    expect(screen.getByText("Contacting the DiskSage backend...")).toBeInTheDocument();

    resolveStatus(status);

    expect(await screen.findByText("Connected")).toBeInTheDocument();
    expect(screen.getByText("DiskSage")).toBeInTheDocument();
    expect(screen.getByText("0.1.0")).toBeInTheDocument();
    expect(screen.getByText("development")).toBeInTheDocument();
    expect(screen.getByText("get_app_status")).toBeInTheDocument();
  });

  it("shows an error and retries the status command", async () => {
    fetchAppStatusMock
      .mockRejectedValueOnce(new TauriCommandError("internal", "Backend unavailable"))
      .mockResolvedValueOnce(status);

    const user = userEvent.setup();
    render(<DashboardPage />);

    expect(await screen.findByText("Backend unavailable")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Retry" }));

    expect(await screen.findByText("Connected")).toBeInTheDocument();
    expect(fetchAppStatusMock).toHaveBeenCalledTimes(2);
  });
});
