import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import type { UnlistenFn } from "@tauri-apps/api/event";
import {
  cancelScan,
  fetchScanReport,
  listenToScanFinished,
  listenToScanProgress,
  pickScanDirectory,
  startScan,
  type ScanFinishedEvent,
  type ScanProgress,
  type ScanReport,
  type ScanProgressEvent,
} from "../../api/scanner";
import { TauriCommandError } from "../../api/tauri";
import { ScannerContext, type ScannerRunState } from "./scannerContext";

const INITIAL_PROGRESS: ScanProgress = {
  filesScanned: 0,
  directoriesScanned: 0,
  bytesScanned: 0,
  issuesCount: 0,
  currentPath: null,
  elapsedMs: 0,
};

function messageForError(error: unknown, fallback: string): string {
  if (error instanceof TauriCommandError) {
    return error.message;
  }

  if (typeof error === "string" && error.trim().length > 0) {
    return error;
  }

  if (error instanceof Error && error.message.trim().length > 0) {
    return error.message;
  }

  return fallback;
}

function progressFromEvent(event: ScanProgressEvent): ScanProgress {
  return {
    filesScanned: event.filesScanned,
    directoriesScanned: event.directoriesScanned,
    bytesScanned: event.bytesScanned,
    issuesCount: event.issuesCount,
    currentPath: event.currentPath,
    elapsedMs: event.elapsedMs,
  };
}

export function ScannerProvider({ children }: { children: ReactNode }) {
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [state, setState] = useState<ScannerRunState>({ status: "idle" });

  const selectedPathRef = useRef<string | null>(null);
  const mountedRef = useRef(true);
  const choosingRef = useRef(false);
  const startingRef = useRef(false);
  const activeScanIdRef = useRef<string | null>(null);
  const finishingRef = useRef(false);
  const cancellingRef = useRef(false);
  const earlyProgressRef = useRef<ScanProgressEvent | null>(null);
  const earlyFinishedRef = useRef<ScanFinishedEvent | null>(null);
  const subscriptionRef = useRef<{ progress?: UnlistenFn; finished?: UnlistenFn }>({});
  const subscriptionPromiseRef = useRef<Promise<void> | null>(null);

  useEffect(() => {
    mountedRef.current = true;

    return () => {
      mountedRef.current = false;
      const subscriptions = subscriptionRef.current;
      subscriptionRef.current = {};
      subscriptionPromiseRef.current = null;
      subscriptions.progress?.();
      subscriptions.finished?.();
    };
  }, []);

  const finalizeScan = useCallback(async (event: ScanFinishedEvent) => {
    if (finishingRef.current || activeScanIdRef.current !== event.scanId) {
      return;
    }

    finishingRef.current = true;
    cancellingRef.current = false;
    setState((current) =>
      current.status === "scanning"
        ? { ...current, finishing: true, cancelling: false, cancelError: null }
        : current,
    );

    try {
      const report = await fetchScanReport(event.scanId);
      if (!mountedRef.current || activeScanIdRef.current !== event.scanId) {
        finishingRef.current = false;
        return;
      }

      if (report.scanId !== event.scanId) {
        throw new TauriCommandError(
          "invalid_response",
          "The scan result did not match the active scan.",
        );
      }

      activeScanIdRef.current = null;
      finishingRef.current = false;

      if (report.summary.status === "failed") {
        setState({
          status: "failed",
          error: report.failureMessage ?? "The scan failed.",
          result: report,
          persistenceWarning: event.persistenceWarning ?? null,
        });
      } else {
        setState({
          status: report.summary.status,
          result: report,
          persistenceWarning: event.persistenceWarning ?? null,
        });
      }
    } catch (error) {
      if (!mountedRef.current || activeScanIdRef.current !== event.scanId) {
        finishingRef.current = false;
        return;
      }

      activeScanIdRef.current = null;
      finishingRef.current = false;
      setState({
        status: "failed",
        error: messageForError(error, "The scan result could not be loaded."),
        result: null,
      });
    }
  }, []);

  const handleProgressEvent = useCallback((event: ScanProgressEvent) => {
    if (!mountedRef.current) {
      return;
    }

    if (activeScanIdRef.current === event.scanId) {
      const progress = progressFromEvent(event);
      setState((current) => (current.status === "scanning" ? { ...current, progress } : current));
      return;
    }

    if (startingRef.current) {
      earlyProgressRef.current = event;
    }
  }, []);

  const handleFinishedEvent = useCallback(
    (event: ScanFinishedEvent) => {
      if (!mountedRef.current) {
        return;
      }

      if (activeScanIdRef.current === event.scanId) {
        void finalizeScan(event);
        return;
      }

      if (startingRef.current) {
        earlyFinishedRef.current = event;
      }
    },
    [finalizeScan],
  );

  const ensureSubscriptions = useCallback(() => {
    if (subscriptionPromiseRef.current) {
      return subscriptionPromiseRef.current;
    }

    const promise = Promise.all([
      listenToScanProgress(handleProgressEvent),
      listenToScanFinished(handleFinishedEvent),
    ])
      .then(([progress, finished]) => {
        if (!mountedRef.current) {
          progress();
          finished();
          return;
        }

        subscriptionRef.current = { progress, finished };
      })
      .catch((error: unknown) => {
        subscriptionPromiseRef.current = null;
        throw error;
      });

    subscriptionPromiseRef.current = promise;
    return promise;
  }, [handleFinishedEvent, handleProgressEvent]);

  const chooseFolder = useCallback(async () => {
    if (
      choosingRef.current ||
      startingRef.current ||
      activeScanIdRef.current !== null ||
      finishingRef.current
    ) {
      return;
    }

    choosingRef.current = true;

    try {
      const path = await pickScanDirectory();
      if (!mountedRef.current || path === null) {
        return;
      }

      selectedPathRef.current = path;
      setSelectedPath(path);
      setState({ status: "idle" });
      earlyProgressRef.current = null;
      earlyFinishedRef.current = null;
    } catch (error) {
      if (mountedRef.current) {
        setState({
          status: "failed",
          error: messageForError(error, "The folder picker could not be opened."),
          result: null,
        });
      }
    } finally {
      choosingRef.current = false;
    }
  }, []);

  const startScanAction = useCallback(async () => {
    if (
      startingRef.current ||
      activeScanIdRef.current !== null ||
      finishingRef.current ||
      choosingRef.current
    ) {
      return;
    }

    const root = selectedPathRef.current;
    if (!root) {
      setState({
        status: "failed",
        error: "Choose a folder before starting a scan.",
        result: null,
      });
      return;
    }

    startingRef.current = true;
    cancellingRef.current = false;
    finishingRef.current = false;
    activeScanIdRef.current = null;
    earlyProgressRef.current = null;
    earlyFinishedRef.current = null;
    setState({
      status: "scanning",
      scanId: null,
      progress: INITIAL_PROGRESS,
      cancelling: false,
      finishing: false,
      cancelError: null,
    });

    try {
      await ensureSubscriptions();
      if (!mountedRef.current) {
        startingRef.current = false;
        return;
      }

      const response = await startScan(root);
      if (!mountedRef.current) {
        startingRef.current = false;
        return;
      }

      startingRef.current = false;
      activeScanIdRef.current = response.scanId;
      setState((current) =>
        current.status === "scanning" ? { ...current, scanId: response.scanId } : current,
      );

      const earlyProgress = earlyProgressRef.current as ScanProgressEvent | null;
      if (earlyProgress && earlyProgress.scanId === response.scanId) {
        const progress = progressFromEvent(earlyProgress);
        setState((current) => (current.status === "scanning" ? { ...current, progress } : current));
      }

      const earlyFinished = earlyFinishedRef.current as ScanFinishedEvent | null;
      earlyProgressRef.current = null;
      earlyFinishedRef.current = null;
      if (earlyFinished && earlyFinished.scanId === response.scanId) {
        await finalizeScan(earlyFinished);
      }
    } catch (error) {
      startingRef.current = false;
      activeScanIdRef.current = null;
      if (mountedRef.current) {
        setState({
          status: "failed",
          error: messageForError(error, "The scan could not be started."),
          result: null,
        });
      }
    }
  }, [ensureSubscriptions, finalizeScan]);

  const cancelScanAction = useCallback(async () => {
    const scanId = activeScanIdRef.current;
    if (!scanId || finishingRef.current || cancellingRef.current) {
      return;
    }

    cancellingRef.current = true;
    setState((current) =>
      current.status === "scanning" ? { ...current, cancelling: true, cancelError: null } : current,
    );

    try {
      const response = await cancelScan(scanId);
      if (!mountedRef.current || activeScanIdRef.current !== scanId) {
        return;
      }

      if (!response.cancellationRequested) {
        cancellingRef.current = false;
        setState((current) =>
          current.status === "scanning"
            ? { ...current, cancelling: false, cancelError: "The scan is no longer active." }
            : current,
        );
      }
    } catch (error) {
      if (!mountedRef.current || activeScanIdRef.current !== scanId) {
        return;
      }

      cancellingRef.current = false;
      setState((current) =>
        current.status === "scanning"
          ? {
              ...current,
              cancelling: false,
              cancelError: messageForError(error, "The scan could not be cancelled."),
            }
          : current,
      );
    }
  }, []);

  const refreshReportAction = useCallback(async (scanId: string): Promise<ScanReport | null> => {
    if (scanId.trim().length === 0) {
      return null;
    }

    try {
      const report = await fetchScanReport(scanId);
      if (!mountedRef.current || report.scanId !== scanId) {
        return null;
      }
      const reportStatus = report.summary.status;
      if (reportStatus === "failed") {
        return null;
      }
      const resultStatus: "completed" | "partial" | "cancelled" = reportStatus;

      setState((current) => {
        if (
          (current.status === "completed" ||
            current.status === "partial" ||
            current.status === "cancelled") &&
          current.result.scanId === scanId
        ) {
          return {
            status: resultStatus,
            result: report,
            persistenceWarning: current.persistenceWarning ?? null,
          };
        }
        return current;
      });
      return report;
    } catch {
      return null;
    }
  }, []);

  return (
    <ScannerContext.Provider
      value={{
        selectedPath,
        state,
        chooseFolder,
        startScan: startScanAction,
        cancelScan: cancelScanAction,
        refreshReport: refreshReportAction,
      }}
    >
      {children}
    </ScannerContext.Provider>
  );
}
