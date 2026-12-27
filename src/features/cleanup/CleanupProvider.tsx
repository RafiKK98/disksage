import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import type { UnlistenFn } from "@tauri-apps/api/event";
import {
  cancelCleanup,
  fetchCleanupReport,
  listenToCleanupFinished,
  listenToCleanupProgress,
  startCleanup,
  type CleanupFinishedEvent,
  type CleanupProgress,
  type CleanupProgressEvent,
  type CleanupTarget,
} from "../../api/cleanup";
import { TauriCommandError } from "../../api/tauri";
import { useDuplicates } from "../duplicates/useDuplicates";
import { useScanner } from "../scanner/useScanner";
import { CleanupContext, type CleanupRunState } from "./cleanupContext";

function initialProgress(totalTargets: number): CleanupProgress {
  return {
    processedTargets: 0,
    totalTargets,
    trashedTargets: 0,
    failedTargets: 0,
    cancelledTargets: 0,
    currentPath: null,
    elapsedMs: 0,
  };
}

function progressFromEvent(event: CleanupProgressEvent): CleanupProgress {
  return {
    processedTargets: event.processedTargets,
    totalTargets: event.totalTargets,
    trashedTargets: event.trashedTargets,
    failedTargets: event.failedTargets,
    cancelledTargets: event.cancelledTargets,
    currentPath: event.currentPath,
    elapsedMs: event.elapsedMs,
  };
}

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

export function CleanupProvider({ children }: { children: ReactNode }) {
  const { refreshReport: refreshScanReport } = useScanner();
  const { refreshReport: refreshDuplicateReport } = useDuplicates();
  const [state, setState] = useState<CleanupRunState>({ status: "idle" });

  const mountedRef = useRef(true);
  const startingRef = useRef(false);
  const activeCleanupIdRef = useRef<string | null>(null);
  const finishingRef = useRef(false);
  const cancellingRef = useRef(false);
  const earlyProgressRef = useRef<CleanupProgressEvent | null>(null);
  const earlyFinishedRef = useRef<CleanupFinishedEvent | null>(null);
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

  const finalizeCleanup = useCallback(
    async (event: CleanupFinishedEvent) => {
      if (finishingRef.current || activeCleanupIdRef.current !== event.cleanupId) {
        return;
      }

      finishingRef.current = true;
      cancellingRef.current = false;
      setState((current) =>
        current.status === "running" && current.cleanupId === event.cleanupId
          ? { ...current, finishing: true, cancelling: false, cancelError: null }
          : current,
      );

      const { cleanupId, scanId } = event;
      try {
        const report = await fetchCleanupReport(cleanupId);
        if (!mountedRef.current || activeCleanupIdRef.current !== cleanupId) {
          finishingRef.current = false;
          return;
        }

        if (report.cleanupId !== cleanupId || report.scanId !== scanId) {
          throw new TauriCommandError(
            "invalid_response",
            "The cleanup result did not match the active cleanup.",
          );
        }

        const [scanRefreshed, duplicateRefreshed] = await Promise.all([
          refreshScanReport(scanId),
          refreshDuplicateReport(scanId),
        ]);
        if (!mountedRef.current || activeCleanupIdRef.current !== cleanupId) {
          finishingRef.current = false;
          return;
        }

        const refreshWarning =
          scanRefreshed && duplicateRefreshed
            ? null
            : "Cleanup finished, but the updated duplicate and storage summaries could not be reloaded. Run another scan to refresh them.";
        activeCleanupIdRef.current = null;
        finishingRef.current = false;
        setState({
          status: "finished",
          scanId,
          report,
          refreshWarning,
          persistenceWarning: event.persistenceWarning ?? null,
        });
      } catch (error) {
        if (!mountedRef.current || activeCleanupIdRef.current !== cleanupId) {
          finishingRef.current = false;
          return;
        }

        activeCleanupIdRef.current = null;
        finishingRef.current = false;
        setState({
          status: "error",
          scanId,
          error: messageForError(
            error,
            "The cleanup result could not be loaded. Run another scan to refresh the file list.",
          ),
        });
      }
    },
    [refreshDuplicateReport, refreshScanReport],
  );

  const handleProgressEvent = useCallback((event: CleanupProgressEvent) => {
    if (!mountedRef.current) {
      return;
    }

    const activeCleanupId = activeCleanupIdRef.current;
    if (activeCleanupId !== null) {
      if (activeCleanupId === event.cleanupId) {
        const progress = progressFromEvent(event);
        setState((current) =>
          current.status === "running" && current.cleanupId === event.cleanupId
            ? { ...current, progress }
            : current,
        );
      }
      return;
    }

    if (startingRef.current) {
      earlyProgressRef.current = event;
    }
  }, []);

  const handleFinishedEvent = useCallback(
    (event: CleanupFinishedEvent) => {
      if (!mountedRef.current) {
        return;
      }

      const activeCleanupId = activeCleanupIdRef.current;
      if (activeCleanupId !== null) {
        if (activeCleanupId === event.cleanupId) {
          void finalizeCleanup(event);
        }
        return;
      }

      if (startingRef.current) {
        earlyFinishedRef.current = event;
      }
    },
    [finalizeCleanup],
  );

  const ensureSubscriptions = useCallback(() => {
    if (subscriptionPromiseRef.current) {
      return subscriptionPromiseRef.current;
    }

    const promise = Promise.all([
      listenToCleanupProgress(handleProgressEvent),
      listenToCleanupFinished(handleFinishedEvent),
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

  const startCleanupAction = useCallback(
    async (scanId: string, targets: CleanupTarget[]): Promise<boolean> => {
      if (
        startingRef.current ||
        activeCleanupIdRef.current !== null ||
        finishingRef.current ||
        targets.length === 0
      ) {
        return false;
      }

      startingRef.current = true;
      cancellingRef.current = false;
      finishingRef.current = false;
      earlyProgressRef.current = null;
      earlyFinishedRef.current = null;
      setState({ status: "starting", scanId, totalTargets: targets.length });

      try {
        await ensureSubscriptions();
        if (!mountedRef.current) {
          startingRef.current = false;
          return false;
        }

        const response = await startCleanup(scanId, targets);
        if (!mountedRef.current) {
          startingRef.current = false;
          return false;
        }

        if (response.scanId !== scanId || response.totalTargets !== targets.length) {
          void cancelCleanup(response.cleanupId).catch(() => undefined);
          throw new TauriCommandError(
            "invalid_response",
            "The cleanup response did not match the selected files.",
          );
        }

        startingRef.current = false;
        activeCleanupIdRef.current = response.cleanupId;

        const earlyProgress = earlyProgressRef.current as CleanupProgressEvent | null;
        const earlyFinished = earlyFinishedRef.current as CleanupFinishedEvent | null;
        earlyProgressRef.current = null;
        earlyFinishedRef.current = null;

        const progress =
          earlyProgress && earlyProgress.cleanupId === response.cleanupId
            ? progressFromEvent(earlyProgress)
            : initialProgress(response.totalTargets);
        setState({
          status: "running",
          scanId,
          cleanupId: response.cleanupId,
          totalTargets: response.totalTargets,
          progress,
          cancelling: false,
          finishing: false,
          cancelError: null,
        });

        if (earlyFinished && earlyFinished.cleanupId === response.cleanupId) {
          void finalizeCleanup(earlyFinished);
        }
        return true;
      } catch (error) {
        startingRef.current = false;
        if (mountedRef.current) {
          setState({
            status: "error",
            scanId,
            error: messageForError(error, "Cleanup could not be started."),
          });
        }
        return false;
      }
    },
    [ensureSubscriptions, finalizeCleanup],
  );

  const cancelCleanupAction = useCallback(async () => {
    const cleanupId = activeCleanupIdRef.current;
    if (!cleanupId || finishingRef.current || cancellingRef.current) {
      return;
    }

    cancellingRef.current = true;
    setState((current) =>
      current.status === "running" && current.cleanupId === cleanupId
        ? { ...current, cancelling: true, cancelError: null }
        : current,
    );

    try {
      const response = await cancelCleanup(cleanupId);
      if (!mountedRef.current || activeCleanupIdRef.current !== cleanupId) {
        return;
      }

      if (response.cleanupId !== cleanupId) {
        throw new TauriCommandError(
          "invalid_response",
          "The cleanup cancellation response did not match the active cleanup.",
        );
      }

      if (finishingRef.current) {
        cancellingRef.current = false;
        return;
      }

      if (!response.cancellationRequested) {
        cancellingRef.current = false;
        setState((current) =>
          current.status === "running" && current.cleanupId === cleanupId
            ? {
                ...current,
                cancelling: false,
                cancelError: "Cleanup is no longer active. It may already be finishing.",
              }
            : current,
        );
      }
    } catch (error) {
      if (!mountedRef.current || activeCleanupIdRef.current !== cleanupId) {
        return;
      }

      cancellingRef.current = false;
      setState((current) =>
        current.status === "running" && current.cleanupId === cleanupId
          ? {
              ...current,
              cancelling: false,
              cancelError: messageForError(error, "Cleanup could not be cancelled."),
            }
          : current,
      );
    }
  }, []);

  const clearResult = useCallback(() => {
    if (startingRef.current || activeCleanupIdRef.current !== null || finishingRef.current) {
      return;
    }

    setState((current) =>
      current.status === "finished" || current.status === "error" ? { status: "idle" } : current,
    );
  }, []);

  return (
    <CleanupContext.Provider
      value={{
        state,
        startCleanup: startCleanupAction,
        cancelCleanup: cancelCleanupAction,
        clearResult,
      }}
    >
      {children}
    </CleanupContext.Provider>
  );
}
