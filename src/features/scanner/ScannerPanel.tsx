import CheckCircleRoundedIcon from "@mui/icons-material/CheckCircleRounded";
import ErrorOutlineRoundedIcon from "@mui/icons-material/ErrorOutlineRounded";
import FolderOpenRoundedIcon from "@mui/icons-material/FolderOpenRounded";
import PlayArrowRoundedIcon from "@mui/icons-material/PlayArrowRounded";
import StopCircleRoundedIcon from "@mui/icons-material/StopCircleRounded";
import WarningAmberRoundedIcon from "@mui/icons-material/WarningAmberRounded";
import { Alert, Box, Button, Chip, LinearProgress, Paper, Stack, Typography } from "@mui/material";
import type { ScanIssue, ScanIssueKind, ScanReport, ScanStatus } from "../../api/scanner";
import type { ScannerRunState } from "./scannerContext";
import { useScanner } from "./useScanner";

function formatCount(value: number): string {
  return value.toLocaleString("en-US");
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) {
    return `${formatCount(bytes)} B`;
  }

  const units = ["KB", "MB", "GB", "TB", "PB"];
  let value = bytes;
  let unitIndex = -1;

  do {
    value /= 1024;
    unitIndex += 1;
  } while (value >= 1024 && unitIndex < units.length - 1);

  return `${value.toFixed(1)} ${units[unitIndex]}`;
}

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

function issueLabel(kind: ScanIssueKind): string {
  switch (kind) {
    case "permission_denied":
      return "Permission denied";
    case "not_found":
      return "Not found";
    case "io_error":
      return "I/O error";
    case "boundary_violation":
      return "Boundary blocked";
    case "symlink_skipped":
      return "Symlink skipped";
    case "unsupported_entry":
      return "Unsupported entry";
  }
}

function isErrorIssue(kind: ScanIssueKind): boolean {
  return kind !== "symlink_skipped" && kind !== "unsupported_entry";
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

function StatusChip({ state }: { state: ScannerRunState }) {
  if (state.status === "idle") {
    return <Chip size="small" variant="outlined" label="Ready" />;
  }

  if (state.status === "scanning") {
    const label = state.cancelling
      ? "Cancelling"
      : state.finishing
        ? "Finalizing"
        : state.scanId
          ? "Scanning"
          : "Starting";
    return <Chip size="small" color="primary" variant="outlined" label={label} />;
  }

  if (state.status === "completed") {
    return (
      <Chip
        size="small"
        color="success"
        variant="outlined"
        icon={<CheckCircleRoundedIcon />}
        label="Completed"
      />
    );
  }

  if (state.status === "partial") {
    return (
      <Chip
        size="small"
        color="warning"
        variant="outlined"
        icon={<WarningAmberRoundedIcon />}
        label="Partial scan"
      />
    );
  }

  if (state.status === "cancelled") {
    return <Chip size="small" color="warning" variant="outlined" label="Cancelled" />;
  }

  return (
    <Chip
      size="small"
      color="error"
      variant="outlined"
      icon={<ErrorOutlineRoundedIcon />}
      label="Failed"
    />
  );
}

function ScanningDetails({ state }: { state: Extract<ScannerRunState, { status: "scanning" }> }) {
  const { progress } = state;

  return (
    <Stack spacing={1.5}>
      <Stack direction="row" spacing={1.5} sx={{ justifyContent: "space-between" }}>
        <Typography variant="body2" color="text.secondary">
          {state.finishing
            ? "Loading scan summary..."
            : state.cancelling
              ? "Cancelling scan..."
              : "Scanning files and folders..."}
        </Typography>
        <Typography variant="body2" color="text.secondary">
          {formatDuration(progress.elapsedMs)}
        </Typography>
      </Stack>
      <LinearProgress sx={{ borderRadius: 1 }} />
      <Box
        sx={{
          display: "grid",
          gap: 1.5,
          gridTemplateColumns: { xs: "repeat(2, minmax(0, 1fr))", sm: "repeat(4, minmax(0, 1fr))" },
        }}
      >
        <Metric label="Files" value={formatCount(progress.filesScanned)} />
        <Metric label="Folders" value={formatCount(progress.directoriesScanned)} />
        <Metric label="Size seen" value={formatBytes(progress.bytesScanned)} />
        <Metric label="Issues" value={formatCount(progress.issuesCount)} />
      </Box>
      {progress.currentPath && (
        <Typography variant="caption" color="text.secondary" noWrap title={progress.currentPath}>
          Current: {progress.currentPath}
        </Typography>
      )}
      {state.cancelling && (
        <Alert severity="info">Cancellation requested. Finishing in-progress work...</Alert>
      )}
      {state.cancelError && <Alert severity="error">{state.cancelError}</Alert>}
    </Stack>
  );
}

function IssuesList({ issues, totalIssueCount }: { issues: ScanIssue[]; totalIssueCount: number }) {
  if (issues.length === 0) {
    return null;
  }

  return (
    <Box>
      <Typography variant="subtitle2">
        Issues ({formatCount(issues.length)} shown of {formatCount(totalIssueCount)})
      </Typography>
      <Stack spacing={1} sx={{ mt: 1 }}>
        {issues.map((issue, index) => (
          <Box
            key={`${issue.kind}-${issue.path}-${index}`}
            sx={{
              p: 1.25,
              border: 1,
              borderColor: "divider",
              borderRadius: 1.5,
            }}
          >
            <Stack direction="row" spacing={1} sx={{ alignItems: "center", flexWrap: "wrap" }}>
              <Chip
                size="small"
                variant="outlined"
                color={isErrorIssue(issue.kind) ? "error" : "warning"}
                label={issueLabel(issue.kind)}
              />
              <Typography variant="body2" sx={{ fontWeight: 600, wordBreak: "break-word" }}>
                {issue.path}
              </Typography>
            </Stack>
            <Typography
              variant="caption"
              color="text.secondary"
              sx={{ display: "block", mt: 0.75, wordBreak: "break-word" }}
            >
              {issue.message}
            </Typography>
          </Box>
        ))}
      </Stack>
      {totalIssueCount > issues.length && (
        <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 1 }}>
          Showing the first {formatCount(issues.length)} of {formatCount(totalIssueCount)} issues.
        </Typography>
      )}
    </Box>
  );
}

function resultMessage(
  status: Exclude<ScanStatus, "failed">,
  report: ScanReport,
): { severity: "success" | "warning" | "info"; message: string } {
  const { summary } = report;

  if (status === "completed") {
    if (summary.warningCount > 0) {
      return {
        severity: "warning",
        message: `Scan completed with ${formatCount(summary.warningCount)} warning${
          summary.warningCount === 1 ? "" : "s"
        }.`,
      };
    }

    return { severity: "success", message: "Scan completed successfully." };
  }

  if (status === "partial") {
    return {
      severity: "warning",
      message: `Scan completed with ${formatCount(summary.errorCount)} filesystem error${
        summary.errorCount === 1 ? "" : "s"
      }. Some entries may be missing.`,
    };
  }

  return {
    severity: "info",
    message:
      "Scan cancelled before completion. Counts reflect only items processed before cancellation.",
  };
}

function FinishedDetails({
  state,
}: {
  state: Extract<ScannerRunState, { status: "completed" | "partial" | "cancelled" }>;
}) {
  const report = state.result;
  const { summary } = report;
  const { severity, message } = resultMessage(state.status, report);

  return (
    <Stack spacing={2}>
      <Alert severity={severity}>{message}</Alert>
      <Box
        sx={{
          display: "grid",
          gap: 1.5,
          gridTemplateColumns: {
            xs: "repeat(2, minmax(0, 1fr))",
            sm: "repeat(3, minmax(0, 1fr))",
            lg: "repeat(6, minmax(0, 1fr))",
          },
        }}
      >
        <Metric label="Files" value={formatCount(summary.fileCount)} />
        <Metric label="Folders" value={formatCount(summary.directoryCount)} />
        <Metric label="Total size" value={formatBytes(summary.totalBytes)} />
        <Metric label="Duration" value={formatDuration(summary.durationMs)} />
        <Metric label="Errors" value={formatCount(summary.errorCount)} />
        <Metric label="Warnings" value={formatCount(summary.warningCount)} />
      </Box>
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
          Scanned folder
        </Typography>
        <Typography variant="body2" sx={{ fontWeight: 600, wordBreak: "break-word" }}>
          {summary.root}
        </Typography>
      </Box>
      <IssuesList issues={report.issues} totalIssueCount={report.totalIssueCount} />
    </Stack>
  );
}

function FinishedStateDetails({
  state,
}: {
  state: Exclude<ScannerRunState, { status: "idle" | "scanning" }>;
}) {
  if (state.status === "failed") {
    return <Alert severity="error">{state.error}</Alert>;
  }

  return <FinishedDetails state={state} />;
}

export function ScannerPanel() {
  const { selectedPath, state, chooseFolder, startScan, cancelScan } = useScanner();
  const scanning = state.status === "scanning";
  const canStart = Boolean(selectedPath) && !scanning;

  return (
    <Paper variant="outlined" aria-labelledby="scanner-panel-title" sx={{ p: { xs: 2, md: 3 } }}>
      <Stack spacing={2.5}>
        <Stack
          direction={{ xs: "column", sm: "row" }}
          spacing={2}
          sx={{ justifyContent: "space-between", alignItems: { xs: "flex-start", sm: "center" } }}
        >
          <Stack direction="row" spacing={1.5} sx={{ alignItems: "center" }}>
            <Box
              sx={{
                width: 44,
                height: 44,
                borderRadius: 2,
                display: "grid",
                placeItems: "center",
                bgcolor: "action.hover",
                color: "primary.main",
              }}
            >
              <FolderOpenRoundedIcon />
            </Box>
            <Box>
              <Typography variant="h6" component="h2" id="scanner-panel-title">
                Scan a folder
              </Typography>
              <Typography variant="body2" color="text.secondary">
                Select a local directory and scan its contents without modifying any files.
              </Typography>
            </Box>
          </Stack>
          <StatusChip state={state} />
        </Stack>

        <Stack
          direction={{ xs: "column", md: "row" }}
          spacing={1.5}
          sx={{ alignItems: { xs: "stretch", md: "center" } }}
        >
          <Box
            sx={{
              flex: 1,
              minWidth: 0,
              p: 1.5,
              border: 1,
              borderColor: "divider",
              borderRadius: 2,
              bgcolor: "background.default",
            }}
          >
            <Typography variant="caption" color="text.secondary">
              Selected folder
            </Typography>
            <Typography variant="body2" sx={{ fontWeight: 600, wordBreak: "break-word" }}>
              {selectedPath ?? "No folder selected"}
            </Typography>
          </Box>
          <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: "wrap" }}>
            <Button
              variant="outlined"
              startIcon={<FolderOpenRoundedIcon />}
              onClick={() => void chooseFolder()}
              disabled={scanning}
            >
              Choose folder
            </Button>
            <Button
              variant="contained"
              startIcon={<PlayArrowRoundedIcon />}
              onClick={() => void startScan()}
              disabled={!canStart}
            >
              Start scan
            </Button>
            {scanning && (
              <Button
                variant="outlined"
                color="warning"
                startIcon={<StopCircleRoundedIcon />}
                onClick={() => void cancelScan()}
                disabled={!state.scanId || state.cancelling || state.finishing}
              >
                Cancel scan
              </Button>
            )}
          </Stack>
        </Stack>

        {state.status === "idle" && (
          <Typography variant="body2" color="text.secondary">
            {selectedPath
              ? "Ready to scan the selected folder."
              : "Choose a folder to begin a read-only filesystem scan."}
          </Typography>
        )}

        {state.status === "scanning" && <ScanningDetails state={state} />}

        {state.status !== "idle" && state.status !== "scanning" && (
          <FinishedStateDetails state={state} />
        )}
      </Stack>
    </Paper>
  );
}
