import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import type { UnlistenFn } from "@tauri-apps/api/event";
import {
  cancelDuplicateDetection,
  fetchDuplicateReport,
  listenToDuplicateFinished,
  listenToDuplicateProgress,
  startDuplicateDetection,
  type DuplicateFinishedEvent,
  type DuplicateProgress,
  type DuplicateProgressEvent,
} from "../../api/duplicates";
import { TauriCommandError } from "../../api/tauri";
import { useScanner } from "../scanner/useScanner";
import { DuplicateDetectionContext, type DuplicateRunState } from "./duplicateContext";

const INITIAL_PROGRESS: DuplicateProgress = {
  candidatesProcessed: 0,
  candidateFileCount: 0,
  filesHashed: 0,
  bytesHashed: 0,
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

function progressFromEvent(event: DuplicateProgressEvent): DuplicateProgress {
  return {
    candidatesProcessed: event.candidatesProcessed,
    candidateFileCount: event.candidateFileCount,
    filesHashed: event.filesHashed,
    bytesHashed: event.bytesHashed,
    currentPath: event.currentPath,
    elapsedMs: event.elapsedMs,
  };
}

export function DuplicateDetectionProvider({ children }: { children: ReactNode }) {
  const { state: scannerState } = useScanner();
  const [state, setState] = useState<DuplicateRunState>({ status: "idle" });

  const mountedRef = useRef(true);
  const activeScanIdRef = useRef<string | null>(null);
  const lastScanIdRef = useRef<string | null>(null);
  const finishingRef = useRef(false);
  const cancellingRef = useRef(false);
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

  const finalizeDetection = useCallback(async (event: DuplicateFinishedEvent) => {
    if (finishingRef.current || activeScanIdRef.current !== event.scanId) {
      return;
    }

    finishingRef.current = true;
    cancellingRef.current = false;
    setState((current) =>
      current.status === "detecting" && current.scanId === event.scanId
        ? { ...current, cancelling: false, cancelError: null }
        : current,
    );

    try {
      const report = await fetchDuplicateReport(event.scanId);
      if (activeScanIdRef.current !== event.scanId) {
        return;
      }
      if (!mountedRef.current) {
        finishingRef.current = false;
        return;
      }

      if (report.scanId !== event.scanId) {
        throw new TauriCommandError(
          "invalid_response",
          "The duplicate result did not match the active scan.",
        );
      }

      activeScanIdRef.current = null;
      finishingRef.current = false;
      setState({
        status: "finished",
        report,
        persistenceWarning: event.persistenceWarning ?? null,
      });
    } catch (error) {
      if (activeScanIdRef.current !== event.scanId) {
        return;
      }
      if (!mountedRef.current) {
        finishingRef.current = false;
        return;
      }

      activeScanIdRef.current = null;
      finishingRef.current = false;
      setState({
        status: "error",
        scanId: event.scanId,
        error: messageForError(error, "The duplicate result could not be loaded."),
      });
    }
  }, []);

  const handleProgressEvent = useCallback((event: DuplicateProgressEvent) => {
    if (!mountedRef.current || activeScanIdRef.current !== event.scanId) {
      return;
    }

    const progress = progressFromEvent(event);
    setState((current) =>
      current.status === "detecting" && current.scanId === event.scanId
        ? { ...current, progress }
        : current,
    );
  }, []);

  const handleFinishedEvent = useCallback(
    (event: DuplicateFinishedEvent) => {
      if (!mountedRef.current) {
        return;
      }

      if (activeScanIdRef.current === event.scanId) {
        void finalizeDetection(event);
      }
    },
    [finalizeDetection],
  );

  const ensureSubscriptions = useCallback(() => {
    if (subscriptionPromiseRef.current) {
      return subscriptionPromiseRef.current;
    }

    const promise = Promise.all([
      listenToDuplicateProgress(handleProgressEvent),
      listenToDuplicateFinished(handleFinishedEvent),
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

  const cancelDetectionAction = useCallback(async () => {
    const scanId = activeScanIdRef.current;
    if (!scanId || finishingRef.current || cancellingRef.current) {
      return;
    }

    cancellingRef.current = true;
    setState((current) =>
      current.status === "detecting" && current.scanId === scanId
        ? { ...current, cancelling: true, cancelError: null }
        : current,
    );

    try {
      const response = await cancelDuplicateDetection(scanId);
      if (!mountedRef.current || activeScanIdRef.current !== scanId) {
        return;
      }

      if (!response.cancellationRequested) {
        cancellingRef.current = false;
        setState((current) =>
          current.status === "detecting" && current.scanId === scanId
            ? {
                ...current,
                cancelling: false,
                cancelError: "Duplicate detection is no longer active.",
              }
            : current,
        );
      }
    } catch (error) {
      if (!mountedRef.current || activeScanIdRef.current !== scanId) {
        return;
      }

      cancellingRef.current = false;
      setState((current) =>
        current.status === "detecting" && current.scanId === scanId
          ? {
              ...current,
              cancelling: false,
              cancelError: messageForError(error, "Duplicate detection could not be cancelled."),
            }
          : current,
      );
    }
  }, []);

  useEffect(() => {
    if (
      scannerState.status === "idle" ||
      scannerState.status === "scanning" ||
      scannerState.status === "failed"
    ) {
      lastScanIdRef.current = null;
      const activeScanId = activeScanIdRef.current;
      activeScanIdRef.current = null;
      finishingRef.current = false;
      cancellingRef.current = false;
      setState((current) => (current.status === "idle" ? current : { status: "idle" }));
      if (activeScanId) {
        void cancelDuplicateDetection(activeScanId).catch(() => undefined);
      }
      return;
    }

    const scanId = scannerState.result.scanId;
    if (lastScanIdRef.current === scanId || activeScanIdRef.current === scanId) {
      return;
    }

    lastScanIdRef.current = scanId;
    activeScanIdRef.current = scanId;
    finishingRef.current = false;
    cancellingRef.current = false;
    setState({
      status: "detecting",
      scanId,
      progress: INITIAL_PROGRESS,
      cancelling: false,
      cancelError: null,
    });

    void (async () => {
      try {
        await ensureSubscriptions();
        if (!mountedRef.current || activeScanIdRef.current !== scanId) {
          return;
        }

        const response = await startDuplicateDetection(scanId);
        if (!mountedRef.current) {
          return;
        }

        if (response.scanId !== scanId) {
          void cancelDuplicateDetection(response.scanId).catch(() => undefined);
          throw new TauriCommandError(
            "invalid_response",
            "The duplicate detection response did not match the active scan.",
          );
        }

        if (activeScanIdRef.current !== scanId) {
          void cancelDuplicateDetection(scanId).catch(() => undefined);
        }
      } catch (error) {
        if (!mountedRef.current || activeScanIdRef.current !== scanId) {
          return;
        }

        activeScanIdRef.current = null;
        finishingRef.current = false;
        setState({
          status: "error",
          scanId,
          error: messageForError(error, "Duplicate detection could not be started."),
        });
      }
    })();
  }, [ensureSubscriptions, scannerState]);

  const refreshReportAction = useCallback(async (scanId: string): Promise<boolean> => {
    if (scanId.trim().length === 0) {
      return false;
    }

    try {
      const report = await fetchDuplicateReport(scanId);
      if (!mountedRef.current || report.scanId !== scanId) {
        return false;
      }

      setState((current) =>
        current.status === "finished" && current.report.scanId === scanId
          ? { ...current, status: "finished", report }
          : current,
      );
      return true;
    } catch {
      return false;
    }
  }, []);

  return (
    <DuplicateDetectionContext.Provider
      value={{ state, cancelDetection: cancelDetectionAction, refreshReport: refreshReportAction }}
    >
      {children}
    </DuplicateDetectionContext.Provider>
  );
}
