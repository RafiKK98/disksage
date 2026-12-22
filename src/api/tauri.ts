import { invoke } from "@tauri-apps/api/core";

export type TauriCommandErrorCode = "internal" | "invalid_request" | "invalid_response" | "unknown";

export class TauriCommandError extends Error {
  readonly code: TauriCommandErrorCode;

  constructor(code: string, message: string) {
    super(message);
    this.name = "TauriCommandError";
    this.code = normalizeErrorCode(code);
  }

  static from(error: unknown): TauriCommandError {
    if (error instanceof TauriCommandError) {
      return error;
    }

    if (typeof error === "string") {
      return new TauriCommandError("unknown", error);
    }

    if (typeof error === "object" && error !== null) {
      const record = error as Record<string, unknown>;
      const code = typeof record.code === "string" ? record.code : "unknown";
      const message =
        typeof record.message === "string"
          ? record.message
          : "The desktop backend could not complete the request.";

      return new TauriCommandError(code, message);
    }

    return new TauriCommandError("unknown", "The desktop backend could not complete the request.");
  }
}

function normalizeErrorCode(code: string): TauriCommandErrorCode {
  switch (code) {
    case "internal":
    case "invalid_request":
    case "invalid_response":
      return code;
    default:
      return "unknown";
  }
}

export async function invokeCommand<TResponse>(
  command: string,
  args?: Record<string, unknown>,
): Promise<TResponse> {
  try {
    return await invoke<TResponse>(command, args);
  } catch (error) {
    throw TauriCommandError.from(error);
  }
}
