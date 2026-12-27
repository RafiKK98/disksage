import CheckCircleRoundedIcon from "@mui/icons-material/CheckCircleRounded";
import ErrorOutlineRoundedIcon from "@mui/icons-material/ErrorOutlineRounded";
import WarningAmberRoundedIcon from "@mui/icons-material/WarningAmberRounded";
import {
  Alert,
  Box,
  Button,
  Chip,
  Divider,
  LinearProgress,
  Paper,
  Stack,
  Typography,
} from "@mui/material";
import type { ReactNode } from "react";
import type { CleanupFailureReason, CleanupOutcome, CleanupReport } from "../../api/cleanup";
import { formatBytes, formatCount } from "../analysis/format";
import type { CleanupRunState } from "./cleanupContext";

const REASON_LABELS: Record<CleanupFailureReason, string> = {
  invalid_path: "Invalid path",
  outside_root: "Outside scan folder",
  missing: "File missing",
  changed: "File changed",
  permission_denied: "Permission denied",
  unsupported_entry: "Unsupported file",
  keeper_unavailable: "Retained copy unavailable",
  trash_unavailable: "System trash unavailable",
  trash_failed: "System trash failed",
  io_error: "File system error",
  cancelled: "Cancelled",
};

function formatDuration(milliseconds: number): string {
  if (milliseconds < 1000) {
    return `${milliseconds} ms`;
  }

  const totalSeconds = milliseconds / 1000;
  if (totalSeconds < 60) {
    return `${totalSeconds.toFixed(1)} s`;
  }

  const minutes = Math.floor(totalSeconds / 60);
  const seconds = Math.round(totalSeconds % 60);
  return `${minutes}m ${seconds}s`;
}

function fileCountLabel(count: number): string {
  return `${formatCount(count)} file${count === 1 ? "" : "s"}`;
}

function outcomeStatusLabel(outcome: CleanupOutcome): string {
  switch (outcome.status) {
    case "trashed":
      return "Moved to trash";
    case "failed":
      return "Failed";
    case "cancelled":
      return "Cancelled";
  }
}

function outcomeDetail(outcome: CleanupOutcome): string {
  if (outcome.status === "trashed") {
    return outcome.message ?? "Moved to the system trash.";
  }

  if (outcome.status === "cancelled" && outcome.reason === "cancelled") {
    return outcome.message ?? "Skipped after cancellation.";
  }

  const reasonLabel = outcome.reason ? REASON_LABELS[outcome.reason] : null;
  if (reasonLabel && outcome.message) {
    return `${reasonLabel}: ${outcome.message}`;
  }

  return (
    outcome.message ??
    reasonLabel ??
    (outcome.status === "cancelled"
      ? "Skipped after cancellation."
      : "Could not be moved to the system trash.")
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <Box
      sx={{
        p: 1.5,
        border: 1,
        borderColor: "divider",
        borderRadius: 2,
        bgcolor: "background.default",
      }}
    >
      <Typography variant="caption" color="text.secondary">
        {label}
      </Typography>
      <Typography variant="body2" sx={{ fontWeight: 600, wordBreak: "break-word" }}>
        {value}
      </Typography>
    </Box>
  );
}

function MetricGrid({ children }: { children: ReactNode }) {
  return (
    <Box
      sx={{
        display: "grid",
        gap: 1.5,
        gridTemplateColumns: {
          xs: "repeat(2, minmax(0, 1fr))",
          md: "repeat(4, minmax(0, 1fr))",
        },
      }}
    >
      {children}
    </Box>
  );
}

function CleanupStarting({ totalTargets }: { totalTargets: number }) {
  return (
    <Paper variant="outlined" aria-busy="true" sx={{ p: { xs: 2, md: 3 } }}>
      <Stack spacing={2}>
        <Typography variant="h6" component="h2">
          Starting cleanup
        </Typography>
        <LinearProgress aria-label="Cleanup starting" sx={{ borderRadius: 1 }} />
        <Typography variant="body2" color="text.secondary">
          Preparing to move {fileCountLabel(totalTargets)} to the system trash. DiskSage validates
          every path and retained copy again before moving any file.
        </Typography>
      </Stack>
    </Paper>
  );
}

function CleanupRunning({
  state,
  onCancel,
}: {
  state: Extract<CleanupRunState, { status: "running" }>;
  onCancel: () => void;
}) {
  const { progress } = state;
  const totalTargets = progress.totalTargets || state.totalTargets;
  const hasTargets = totalTargets > 0;
  const percent = hasTargets ? Math.min(100, (progress.processedTargets / totalTargets) * 100) : 0;
  const heading = state.finishing
    ? "Finalizing cleanup"
    : state.cancelling
      ? "Cancelling cleanup"
      : "Moving files to the system trash";
  const canCancel = !state.cancelling && !state.finishing;

  return (
    <Paper variant="outlined" aria-busy={!state.finishing} sx={{ p: { xs: 2, md: 3 } }}>
      <Stack spacing={2}>
        <Stack
          direction="row"
          spacing={1.5}
          sx={{ justifyContent: "space-between", alignItems: "center", flexWrap: "wrap" }}
        >
          <Typography variant="h6" component="h2">
            {heading}
          </Typography>
          <Typography variant="body2" color="text.secondary">
            {formatDuration(progress.elapsedMs)}
          </Typography>
        </Stack>
        <LinearProgress
          variant={hasTargets ? "determinate" : "indeterminate"}
          value={percent}
          aria-label="Cleanup progress"
          sx={{ borderRadius: 1 }}
        />
        <Typography variant="body2" color="text.secondary">
          {state.finishing
            ? "All selected files have been processed. Reloading duplicate groups and storage summaries."
            : state.cancelling
              ? "Cancellation requested. The file currently being moved will finish safely before remaining files are skipped."
              : "Files are moved to the system trash one at a time. The retained copy and selected file identity are verified again before each move."}
        </Typography>
        <MetricGrid>
          <Metric
            label="Processed"
            value={`${formatCount(progress.processedTargets)} of ${formatCount(totalTargets)}`}
          />
          <Metric label="Moved to trash" value={formatCount(progress.trashedTargets)} />
          <Metric label="Failed" value={formatCount(progress.failedTargets)} />
          <Metric label="Skipped" value={formatCount(progress.cancelledTargets)} />
        </MetricGrid>
        {progress.currentPath && !state.finishing && (
          <Typography
            variant="caption"
            color="text.secondary"
            noWrap
            title={progress.currentPath}
            sx={{ display: "block" }}
          >
            Current: {progress.currentPath}
          </Typography>
        )}
        <Box>
          <Button variant="outlined" color="warning" onClick={onCancel} disabled={!canCancel}>
            {state.cancelling ? "Cancelling cleanup..." : "Cancel cleanup"}
          </Button>
        </Box>
        {state.cancelling && (
          <Alert severity="info">
            Cancellation requested. Already processed files stay in the system trash; files not yet
            moved are left untouched.
          </Alert>
        )}
        {state.finishing && (
          <Alert severity="info">
            Cleanup finished. Loading per-file outcomes and refreshed data.
          </Alert>
        )}
        {state.cancelError && <Alert severity="error">{state.cancelError}</Alert>}
      </Stack>
    </Paper>
  );
}

function OutcomeRow({ outcome }: { outcome: CleanupOutcome }) {
  const icon =
    outcome.status === "trashed" ? (
      <CheckCircleRoundedIcon color="success" fontSize="small" />
    ) : outcome.status === "failed" ? (
      <ErrorOutlineRoundedIcon color="error" fontSize="small" />
    ) : (
      <WarningAmberRoundedIcon color="warning" fontSize="small" />
    );
  const chipColor =
    outcome.status === "trashed" ? "success" : outcome.status === "failed" ? "error" : "warning";

  return (
    <Box role="listitem" sx={{ px: { xs: 1.5, sm: 2 }, py: 1.5 }}>
      <Stack direction="row" spacing={1.25} sx={{ alignItems: "flex-start" }}>
        <Box sx={{ pt: 0.25, display: "flex" }}>{icon}</Box>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Stack
            direction="row"
            spacing={1}
            useFlexGap
            sx={{ alignItems: "center", flexWrap: "wrap" }}
          >
            <Typography variant="body2" sx={{ fontWeight: 600, wordBreak: "break-word" }}>
              {outcome.name}
            </Typography>
            <Chip
              size="small"
              variant="outlined"
              color={chipColor}
              label={outcomeStatusLabel(outcome)}
            />
            {outcome.spaceReclaimableBytes > 0 && (
              <Chip
                size="small"
                variant="outlined"
                color="success"
                label={`Frees ${formatBytes(outcome.spaceReclaimableBytes)}`}
              />
            )}
          </Stack>
          <Typography
            variant="caption"
            color="text.secondary"
            sx={{ display: "block", wordBreak: "break-word" }}
          >
            {outcome.relativePath}
          </Typography>
          <Typography
            variant="caption"
            color="text.secondary"
            sx={{ display: "block", mt: 0.5, wordBreak: "break-word" }}
          >
            {outcomeDetail(outcome)}
          </Typography>
        </Box>
        <Typography variant="body2" sx={{ whiteSpace: "nowrap" }}>
          {formatBytes(outcome.sizeBytes)}
        </Typography>
      </Stack>
    </Box>
  );
}

function cleanupResultCopy(report: CleanupReport): {
  severity: "success" | "warning" | "error";
  title: string;
  description: string;
} {
  switch (report.status) {
    case "completed":
      return {
        severity: "success",
        title: "Cleanup completed",
        description: `${fileCountLabel(report.trashedCount)} moved to the system trash.`,
      };
    case "partial":
      return {
        severity: "warning",
        title: "Cleanup partially completed",
        description: `${fileCountLabel(report.trashedCount)} moved to the system trash and ${fileCountLabel(report.failedCount)} failed. Failed files were left in place.`,
      };
    case "cancelled":
      return {
        severity: "warning",
        title: "Cleanup cancelled",
        description: `${fileCountLabel(report.trashedCount)} moved to the system trash before cancellation, ${fileCountLabel(report.cancelledCount)} were skipped, and ${fileCountLabel(report.failedCount)} failed. Unprocessed files were left in place.`,
      };
    case "failed":
      return {
        severity: "error",
        title: "Cleanup failed",
        description: `${fileCountLabel(report.failedCount)} could not be moved to the system trash. No file was permanently deleted by DiskSage.`,
      };
  }
}

function CleanupFinished({
  state,
  onDismiss,
}: {
  state: Extract<CleanupRunState, { status: "finished" }>;
  onDismiss: () => void;
}) {
  const { report } = state;
  const copy = cleanupResultCopy(report);

  return (
    <Paper variant="outlined" sx={{ p: { xs: 2, md: 3 } }}>
      <Stack spacing={2}>
        <Stack
          direction="row"
          spacing={1.5}
          sx={{ justifyContent: "space-between", alignItems: "center", flexWrap: "wrap" }}
        >
          <Typography variant="h6" component="h2">
            {copy.title}
          </Typography>
          <Typography variant="body2" color="text.secondary">
            {formatDuration(report.durationMs)}
          </Typography>
        </Stack>
        <Alert severity={copy.severity}>
          <Typography variant="body2">{copy.description}</Typography>
        </Alert>
        <MetricGrid>
          <Metric label="Cleanup targets" value={formatCount(report.totalTargets)} />
          <Metric label="Moved to trash" value={formatCount(report.trashedCount)} />
          <Metric label="Failed" value={formatCount(report.failedCount)} />
          <Metric label="Cancelled" value={formatCount(report.cancelledCount)} />
          <Metric label="Total selected size" value={formatBytes(report.selectedBytes)} />
          <Metric label="Confirmed reclaimable" value={formatBytes(report.reclaimableBytes)} />
        </MetricGrid>
        <Typography variant="caption" color="text.secondary">
          Confirmed reclaimable space counts a physical file only when all observed hard links were
          moved to the system trash.
        </Typography>
        {state.refreshWarning && <Alert severity="warning">{state.refreshWarning}</Alert>}
        {state.persistenceWarning && <Alert severity="warning">{state.persistenceWarning}</Alert>}
        <Box>
          <Typography variant="subtitle2" component="h3" sx={{ mb: 1 }}>
            File outcomes
          </Typography>
          <Box
            role="list"
            aria-label="Cleanup file outcomes"
            sx={{
              border: 1,
              borderColor: "divider",
              borderRadius: 1.5,
              maxHeight: 420,
              overflow: "auto",
            }}
          >
            <Stack divider={<Divider flexItem />}>
              {report.outcomes.map((outcome, index) => (
                <OutcomeRow
                  key={`${outcome.groupHash}-${outcome.relativePath}-${index}`}
                  outcome={outcome}
                />
              ))}
            </Stack>
          </Box>
        </Box>
        <Box>
          <Button variant="outlined" onClick={onDismiss}>
            Dismiss result
          </Button>
        </Box>
      </Stack>
    </Paper>
  );
}

function CleanupError({ message, onDismiss }: { message: string; onDismiss: () => void }) {
  return (
    <Paper variant="outlined" sx={{ p: { xs: 2, md: 3 } }}>
      <Stack spacing={2}>
        <Typography variant="h6" component="h2">
          Cleanup could not be completed
        </Typography>
        <Alert severity="error">{message}</Alert>
        <Typography variant="body2" color="text.secondary">
          No file is permanently deleted by DiskSage. Run another scan if the duplicate list needs
          to be refreshed.
        </Typography>
        <Box>
          <Button variant="outlined" onClick={onDismiss}>
            Dismiss result
          </Button>
        </Box>
      </Stack>
    </Paper>
  );
}

export function CleanupStatusPanel({
  state,
  scanId,
  onCancel,
  onDismiss,
}: {
  state: CleanupRunState;
  scanId: string;
  onCancel: () => void;
  onDismiss: () => void;
}) {
  if (state.status === "idle" || state.scanId !== scanId) {
    return null;
  }

  if (state.status === "starting") {
    return <CleanupStarting totalTargets={state.totalTargets} />;
  }

  if (state.status === "running") {
    return <CleanupRunning state={state} onCancel={onCancel} />;
  }

  if (state.status === "finished") {
    return <CleanupFinished state={state} onDismiss={onDismiss} />;
  }

  return <CleanupError message={state.error} onDismiss={onDismiss} />;
}
