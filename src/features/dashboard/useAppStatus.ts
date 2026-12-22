import { useCallback, useEffect, useState } from "react";
import { fetchAppStatus, type AppStatus } from "../../api/appStatus";
import { TauriCommandError } from "../../api/tauri";

export type AppStatusState =
  | { status: "loading" }
  | { status: "success"; data: AppStatus }
  | { status: "error"; error: string };

export function useAppStatus() {
  const [state, setState] = useState<AppStatusState>({ status: "loading" });
  const [requestId, setRequestId] = useState(0);

  const reload = useCallback(() => {
    setState({ status: "loading" });
    setRequestId((current) => current + 1);
  }, []);

  useEffect(() => {
    let active = true;

    fetchAppStatus()
      .then((data) => {
        if (active) {
          setState({ status: "success", data });
        }
      })
      .catch((error: unknown) => {
        if (active) {
          setState({
            status: "error",
            error:
              error instanceof TauriCommandError
                ? error.message
                : "The desktop backend could not be reached.",
          });
        }
      });

    return () => {
      active = false;
    };
  }, [requestId]);

  return { state, reload };
}
