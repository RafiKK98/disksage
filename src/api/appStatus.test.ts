import { invoke } from "@tauri-apps/api/core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fetchAppStatus } from "./appStatus";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
}));

const invokeMock = vi.mocked(invoke);

beforeEach(() => {
  invokeMock.mockReset();
});

describe("fetchAppStatus", () => {
  it("returns a validated application status", async () => {
    invokeMock.mockResolvedValue({
      appName: "DiskSage",
      version: "0.1.0",
      environment: "development",
    });

    await expect(fetchAppStatus()).resolves.toEqual({
      appName: "DiskSage",
      version: "0.1.0",
      environment: "development",
    });
    expect(invokeMock).toHaveBeenCalledWith("get_app_status", undefined);
  });

  it("rejects an unexpected response payload", async () => {
    invokeMock.mockResolvedValue({ appName: "DiskSage" });

    await expect(fetchAppStatus()).rejects.toMatchObject({
      code: "invalid_response",
      message: "The desktop backend returned an unexpected application status payload.",
    });
  });

  it("normalizes structured command errors", async () => {
    invokeMock.mockRejectedValue({
      code: "internal",
      message: "Backend unavailable",
    });

    await expect(fetchAppStatus()).rejects.toMatchObject({
      code: "internal",
      message: "Backend unavailable",
    });
  });
});
