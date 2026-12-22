import { invokeCommand, TauriCommandError } from "./tauri";

export interface AppStatus {
  appName: string;
  version: string;
  environment: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

export function parseAppStatus(payload: unknown): AppStatus {
  if (
    !isRecord(payload) ||
    typeof payload.appName !== "string" ||
    typeof payload.version !== "string" ||
    typeof payload.environment !== "string"
  ) {
    throw new TauriCommandError(
      "invalid_response",
      "The desktop backend returned an unexpected application status payload.",
    );
  }

  return {
    appName: payload.appName,
    version: payload.version,
    environment: payload.environment,
  };
}

export async function fetchAppStatus(): Promise<AppStatus> {
  const payload = await invokeCommand<unknown>("get_app_status");
  return parseAppStatus(payload);
}
