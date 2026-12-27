import ArrowDownwardRoundedIcon from "@mui/icons-material/ArrowDownwardRounded";
import ArrowUpwardRoundedIcon from "@mui/icons-material/ArrowUpwardRounded";
import CheckCircleRoundedIcon from "@mui/icons-material/CheckCircleRounded";
import ContentCopyRoundedIcon from "@mui/icons-material/ContentCopyRounded";
import ErrorOutlineRoundedIcon from "@mui/icons-material/ErrorOutlineRounded";
import WarningAmberRoundedIcon from "@mui/icons-material/WarningAmberRounded";
import {
  Alert,
  AlertTitle,
  Box,
  Button,
  Checkbox,
  Chip,
  Divider,
  FormControl,
  IconButton,
  InputLabel,
  LinearProgress,
  MenuItem,
  Paper,
  Select,
  Stack,
  TextField,
  Tooltip,
  Typography,
} from "@mui/material";
import { useId, useMemo, useState } from "react";
import { MAX_CLEANUP_TARGETS, type CleanupTarget } from "../../api/cleanup";
import type {
  DuplicateGroup,
  DuplicateIssue,
  DuplicateIssueKind,
  DuplicateReport,
  DuplicateStatus,
} from "../../api/duplicates";
import type { ScanReport, ScanStatus } from "../../api/scanner";
import { FeatureEmptyState } from "../../components/FeatureEmptyState";
import { formatBytes, formatCount, formatModifiedTime } from "../analysis/format";
import { CleanupSelectionPanel } from "../cleanup/CleanupSelectionPanel";
import { CleanupStatusPanel } from "../cleanup/CleanupStatusPanel";
import { useCleanup } from "../cleanup/useCleanup";
import { useScanner } from "../scanner/useScanner";
import { buildCleanupSelection, fileSelectionKey } from "./cleanupSelection";
import type { DuplicateRunState } from "./duplicateContext";
import { useDuplicates } from "./useDuplicates";

type DuplicateSortKey = "reclaimable" | "size" | "fileCount" | "hash";
type SortDirection = "asc" | "desc";

interface SortState {
  key: DuplicateSortKey;
  direction: SortDirection;
}

const DEFAULT_SORT_DIRECTIONS: Record<DuplicateSortKey, SortDirection> = {
  reclaimable: "desc",
  size: "desc",
  fileCount: "desc",
  hash: "asc",
};

const GROUP_ACCENTS = [
  "primary.main",
  "secondary.main",
  "info.main",
  "success.main",
  "warning.main",
] as const;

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

function issueLabel(kind: DuplicateIssueKind): string {
  switch (kind) {
    case "permission_denied":
      return "Permission denied";
    case "not_found":
      return "File missing";
    case "changed":
      return "File changed";
    case "boundary_violation":
      return "Outside root skipped";
    case "symlink_skipped":
      return "Symlink skipped";
    case "io_error":
      return "I/O error";
  }
}

function scanStatusLabel(status: ScanStatus): string {
  switch (status) {
    case "completed":
      return "Complete scan";
    case "partial":
      return "Partial scan";
    case "cancelled":
      return "Cancelled scan";
    case "failed":
      return "Failed scan";
  }
}

function detectionStatusLabel(status: DuplicateStatus): string {
  switch (status) {
    case "completed":
      return "Detection complete";
    case "cancelled":
      return "Detection cancelled";
    case "failed":
      return "Detection failed";
  }
}

function detectionStatusColor(status: DuplicateStatus): "success" | "warning" | "error" {
  switch (status) {
    case "completed":
      return "success";
    case "cancelled":
      return "warning";
    case "failed":
      return "error";
  }
}

function sortValue(group: DuplicateGroup, key: DuplicateSortKey): number | string {
  switch (key) {
    case "reclaimable":
      return group.reclaimableBytes;
    case "size":
      return group.sizeBytes;
    case "fileCount":
      return group.fileCount;
    case "hash":
      return group.hash;
  }
}

function compareGroups(left: DuplicateGroup, right: DuplicateGroup, key: DuplicateSortKey): number {
  const leftValue = sortValue(left, key);
  const rightValue = sortValue(right, key);

  if (typeof leftValue === "number" && typeof rightValue === "number") {
    return leftValue - rightValue;
  }

  return String(leftValue).localeCompare(String(rightValue), "en", {
    numeric: true,
    sensitivity: "base",
  });
}

function groupMatchesSearch(group: DuplicateGroup, query: string): boolean {
  const normalized = query.trim().toLowerCase();
  if (normalized.length === 0) {
    return true;
  }

  if (group.hash.toLowerCase().includes(normalized)) {
    return true;
  }

  return group.files.some(
    (file) =>
      file.name.toLowerCase().includes(normalized) ||
      file.relativePath.toLowerCase().includes(normalized),
  );
}

function SummaryMetric({ label, value }: { label: string; value: string }) {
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

function WaitingForScan() {
  return (
    <Paper variant="outlined" aria-busy="true" sx={{ p: { xs: 2, md: 3 } }}>
      <Stack spacing={2}>
        <Typography variant="h6" component="h2">
          Waiting for scan to finish
        </Typography>
        <LinearProgress sx={{ borderRadius: 1 }} />
        <Typography variant="body2" color="text.secondary">
          Duplicate detection starts automatically after the scan captures file sizes. Files are
          grouped by size first, then confirmed with streaming BLAKE3 hashes.
        </Typography>
      </Stack>
    </Paper>
  );
}

function ScannerFailure({ message }: { message: string }) {
  return (
    <Paper variant="outlined" sx={{ p: { xs: 2, md: 3 } }}>
      <Stack spacing={2}>
        <Typography variant="h6" component="h2">
          Duplicate detection unavailable
        </Typography>
        <Alert severity="error">{message}</Alert>
        <Typography variant="body2" color="text.secondary">
          Resolve the scan issue and run another scan to check for duplicate files.
        </Typography>
      </Stack>
    </Paper>
  );
}

function DetectionPreparing() {
  return (
    <Paper variant="outlined" aria-busy="true" sx={{ p: { xs: 2, md: 3 } }}>
      <Stack spacing={2}>
        <Typography variant="h6" component="h2">
          Preparing duplicate detection
        </Typography>
        <LinearProgress sx={{ borderRadius: 1 }} />
        <Typography variant="body2" color="text.secondary">
          Loading captured files and preparing size-based candidate groups for hashing.
        </Typography>
      </Stack>
    </Paper>
  );
}

function DetectionInProgress({
  state,
  onCancel,
}: {
  state: Extract<DuplicateRunState, { status: "detecting" }>;
  onCancel: () => void;
}) {
  const { progress } = state;
  const hasCandidates = progress.candidateFileCount > 0;
  const percent = hasCandidates
    ? Math.min(100, (progress.candidatesProcessed / progress.candidateFileCount) * 100)
    : 0;
  const remaining = Math.max(0, progress.candidateFileCount - progress.candidatesProcessed);

  return (
    <Paper variant="outlined" aria-busy="true" sx={{ p: { xs: 2, md: 3 } }}>
      <Stack spacing={2}>
        <Stack
          direction="row"
          spacing={1.5}
          sx={{ justifyContent: "space-between", alignItems: "center", flexWrap: "wrap" }}
        >
          <Typography variant="h6" component="h2">
            Detecting duplicate files
          </Typography>
          <Typography variant="body2" color="text.secondary">
            {formatDuration(progress.elapsedMs)}
          </Typography>
        </Stack>
        <LinearProgress
          variant={hasCandidates ? "determinate" : "indeterminate"}
          value={percent}
          aria-label="Duplicate detection progress"
          sx={{ borderRadius: 1 }}
        />
        <Typography variant="body2" color="text.secondary">
          {hasCandidates
            ? "Hashing candidate files in bounded chunks. Files that cannot be read or change during hashing are skipped safely."
            : "Comparing captured file sizes before selecting candidates to hash."}
        </Typography>
        <Box
          sx={{
            display: "grid",
            gap: 1.5,
            gridTemplateColumns: {
              xs: "repeat(2, minmax(0, 1fr))",
              sm: "repeat(4, minmax(0, 1fr))",
            },
          }}
        >
          <SummaryMetric
            label="Candidates processed"
            value={`${formatCount(progress.candidatesProcessed)} of ${formatCount(progress.candidateFileCount)}`}
          />
          <SummaryMetric label="Files hashed" value={formatCount(progress.filesHashed)} />
          <SummaryMetric label="Data hashed" value={formatBytes(progress.bytesHashed)} />
          <SummaryMetric label="Candidates remaining" value={formatCount(remaining)} />
        </Box>
        {progress.currentPath && (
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
          <Button variant="outlined" color="warning" onClick={onCancel} disabled={state.cancelling}>
            {state.cancelling ? "Cancelling detection..." : "Cancel detection"}
          </Button>
        </Box>
        {state.cancelling && (
          <Alert severity="info">
            Cancellation requested. Finishing in-progress hashing safely before returning confirmed
            groups.
          </Alert>
        )}
        {state.cancelError && <Alert severity="error">{state.cancelError}</Alert>}
      </Stack>
    </Paper>
  );
}

function SourceNotices({
  report,
  scanReport,
}: {
  report: DuplicateReport;
  scanReport: ScanReport;
}) {
  if (report.scanStatus === "partial") {
    return (
      <Alert severity="warning">
        The source scan was partial. Some files may be missing, so duplicate results may be
        incomplete.
      </Alert>
    );
  }

  if (report.scanStatus === "cancelled") {
    return (
      <Alert severity="info">
        The source scan was cancelled. Duplicate detection only considered files captured before
        cancellation.
      </Alert>
    );
  }

  if (report.scanStatus === "completed" && scanReport.summary.warningCount > 0) {
    return (
      <Alert severity="warning">
        The source scan completed with {formatCount(scanReport.summary.warningCount)} warning
        {scanReport.summary.warningCount === 1 ? "" : "s"}. Some entries may have been skipped.
      </Alert>
    );
  }

  return null;
}

function ReportHeader({ report, scanReport }: { report: DuplicateReport; scanReport: ScanReport }) {
  const sourceColor =
    report.scanStatus === "completed"
      ? "success"
      : report.scanStatus === "failed"
        ? "error"
        : "warning";
  const sourceIcon =
    report.scanStatus === "completed" ? (
      <CheckCircleRoundedIcon />
    ) : report.scanStatus === "failed" ? (
      <ErrorOutlineRoundedIcon />
    ) : (
      <WarningAmberRoundedIcon />
    );
  const detectionColor = detectionStatusColor(report.status);
  const detectionIcon =
    report.status === "completed" ? (
      <CheckCircleRoundedIcon />
    ) : report.status === "failed" ? (
      <ErrorOutlineRoundedIcon />
    ) : (
      <WarningAmberRoundedIcon />
    );

  return (
    <Paper variant="outlined" sx={{ p: { xs: 2, md: 2.5 } }}>
      <Stack
        direction={{ xs: "column", sm: "row" }}
        spacing={1.5}
        sx={{ justifyContent: "space-between", alignItems: { xs: "flex-start", sm: "center" } }}
      >
        <Box sx={{ minWidth: 0 }}>
          <Typography variant="caption" color="text.secondary">
            Scanned folder
          </Typography>
          <Typography variant="body2" sx={{ fontWeight: 600, wordBreak: "break-word" }}>
            {scanReport.summary.root}
          </Typography>
        </Box>
        <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: "wrap" }}>
          <Chip
            size="small"
            variant="outlined"
            color={sourceColor}
            icon={sourceIcon}
            label={scanStatusLabel(report.scanStatus)}
          />
          <Chip
            size="small"
            variant="outlined"
            color={detectionColor}
            icon={detectionIcon}
            label={detectionStatusLabel(report.status)}
          />
        </Stack>
      </Stack>
    </Paper>
  );
}

function ReportSummary({ report }: { report: DuplicateReport }) {
  return (
    <Paper variant="outlined" sx={{ p: { xs: 2, md: 2.5 } }}>
      <Stack spacing={1.5}>
        <Typography variant="h6" component="h2">
          Duplicate summary
        </Typography>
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
          <SummaryMetric label="Duplicate groups" value={formatCount(report.totalGroupCount)} />
          <SummaryMetric
            label="Estimated reclaimable"
            value={formatBytes(report.totalReclaimableBytes)}
          />
          <SummaryMetric
            label="Files hashed"
            value={`${formatCount(report.hashedFileCount)} of ${formatCount(report.candidateFileCount)} candidates`}
          />
          <SummaryMetric label="Data hashed" value={formatBytes(report.hashedBytes)} />
        </Box>
        <Typography variant="caption" color="text.secondary">
          Estimated reclaimable space counts each physical file once. Hard-linked entries share
          storage, so they are listed for review but do not inflate the estimate.
        </Typography>
        {report.groupsTruncated && (
          <Alert severity="info">
            Showing the first {formatCount(report.groups.length)} of{" "}
            {formatCount(report.totalGroupCount)} duplicate groups. Search and sort apply to the
            loaded groups.
          </Alert>
        )}
      </Stack>
    </Paper>
  );
}

function DuplicateIssues({
  issues,
  totalIssueCount,
}: {
  issues: DuplicateIssue[];
  totalIssueCount: number;
}) {
  if (totalIssueCount === 0) {
    return null;
  }

  return (
    <Alert severity="warning">
      <AlertTitle>Some files could not be hash-checked</AlertTitle>
      <Typography variant="body2">
        {formatCount(totalIssueCount)} issue{totalIssueCount === 1 ? "" : "s"} occurred while
        checking candidate files. Affected files were skipped.
      </Typography>
      {issues.length > 0 && (
        <Stack spacing={1} sx={{ mt: 1.5 }}>
          {issues.map((issue, index) => (
            <Box
              key={`${issue.kind}-${issue.path}-${index}`}
              sx={{
                p: 1.25,
                border: 1,
                borderColor: "divider",
                borderRadius: 1.5,
                bgcolor: "background.paper",
              }}
            >
              <Stack direction="row" spacing={1} sx={{ alignItems: "center", flexWrap: "wrap" }}>
                <Chip size="small" variant="outlined" label={issueLabel(issue.kind)} />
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
      )}
      {totalIssueCount > issues.length && (
        <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 1 }}>
          Showing the first {formatCount(issues.length)} of {formatCount(totalIssueCount)} issues.
        </Typography>
      )}
    </Alert>
  );
}

function EmptyDuplicateResult({ report }: { report: DuplicateReport }) {
  let description = "No content-confirmed duplicate groups were found in the scanned files.";

  if (report.status === "cancelled") {
    description =
      "No content-confirmed duplicate groups were found before duplicate detection was cancelled.";
  } else if (report.scanStatus === "partial") {
    description =
      "No content-confirmed duplicate groups were found among the files captured by this partial scan.";
  } else if (report.scanStatus === "cancelled") {
    description =
      "No content-confirmed duplicate groups were found in the files captured before the scan was cancelled.";
  }

  return (
    <Paper
      variant="outlined"
      sx={{
        minHeight: 220,
        p: { xs: 3, md: 4 },
        display: "grid",
        placeItems: "center",
        textAlign: "center",
      }}
    >
      <Stack spacing={1.5} sx={{ maxWidth: 500, alignItems: "center" }}>
        <Box
          sx={{
            width: 56,
            height: 56,
            borderRadius: 3,
            display: "grid",
            placeItems: "center",
            bgcolor: "action.hover",
            color: "text.secondary",
          }}
        >
          <ContentCopyRoundedIcon sx={{ fontSize: 28 }} />
        </Box>
        <Typography variant="h6" component="h2">
          No duplicate files found
        </Typography>
        <Typography variant="body2" color="text.secondary">
          {description}
        </Typography>
      </Stack>
    </Paper>
  );
}

function DuplicateGroupCard({
  group,
  index,
  selectedKeys,
  cleanupAvailable,
  cleanupInProgress,
  onToggleFile,
}: {
  group: DuplicateGroup;
  index: number;
  selectedKeys: ReadonlySet<string>;
  cleanupAvailable: boolean;
  cleanupInProgress: boolean;
  onToggleFile: (key: string) => void;
}) {
  const accent = GROUP_ACCENTS[index % GROUP_ACCENTS.length];
  const hasHardLinks = group.fileCount > group.physicalFileCount;
  const selectionKeyFor = (relativePath: string) =>
    fileSelectionKey(group.hash, group.sizeBytes, relativePath);
  const unselectedCount = group.files.filter(
    (file) => !selectedKeys.has(selectionKeyFor(file.relativePath)),
  ).length;
  const selectedInGroup = group.files.length - unselectedCount;

  return (
    <Paper
      component="article"
      variant="outlined"
      aria-label={`Duplicate group ${index + 1}`}
      sx={{
        p: { xs: 2, md: 2.5 },
        borderLeft: 4,
        borderLeftColor: accent,
      }}
    >
      <Stack spacing={2}>
        <Stack
          direction={{ xs: "column", sm: "row" }}
          spacing={1.5}
          sx={{ justifyContent: "space-between", alignItems: { xs: "flex-start", sm: "center" } }}
        >
          <Box sx={{ minWidth: 0 }}>
            <Typography variant="subtitle1" component="h3" sx={{ fontWeight: 700 }}>
              Duplicate group {index + 1}
            </Typography>
            <Typography
              variant="caption"
              color="text.secondary"
              sx={{ fontFamily: "monospace", wordBreak: "break-all" }}
            >
              BLAKE3: {group.hash}
            </Typography>
          </Box>
          <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: "wrap" }}>
            <Chip size="small" variant="outlined" label={formatBytes(group.sizeBytes)} />
            <Chip
              size="small"
              variant="outlined"
              label={`${formatCount(group.fileCount)} file${group.fileCount === 1 ? "" : "s"}`}
            />
            {selectedInGroup > 0 && (
              <Chip
                size="small"
                variant="outlined"
                color="warning"
                label={`${formatCount(selectedInGroup)} selected`}
              />
            )}
          </Stack>
        </Stack>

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
          <SummaryMetric label="Reclaimable estimate" value={formatBytes(group.reclaimableBytes)} />
          <SummaryMetric label="Size per file" value={formatBytes(group.sizeBytes)} />
          <SummaryMetric label="Files" value={formatCount(group.fileCount)} />
          <SummaryMetric label="Physical copies" value={formatCount(group.physicalFileCount)} />
        </Box>

        {hasHardLinks && (
          <Typography variant="caption" color="text.secondary">
            Includes hard-linked entries that share one physical file. The reclaimable estimate
            counts each physical file once.
          </Typography>
        )}

        <Box sx={{ border: 1, borderColor: "divider", borderRadius: 1.5 }}>
          <Stack divider={<Divider flexItem />}>
            {group.files.map((file) => {
              const selectionKey = selectionKeyFor(file.relativePath);
              const selected = selectedKeys.has(selectionKey);
              const isLastUnselected = !selected && unselectedCount === 1;
              const checkboxDisabled = !cleanupAvailable || cleanupInProgress || isLastUnselected;

              return (
                <Stack
                  key={file.relativePath}
                  direction="row"
                  spacing={1}
                  sx={{
                    px: { xs: 1, sm: 1.5 },
                    py: 1.5,
                    alignItems: "flex-start",
                  }}
                >
                  <Checkbox
                    checked={selected}
                    disabled={checkboxDisabled}
                    onChange={() => onToggleFile(selectionKey)}
                    slotProps={{
                      input: {
                        "aria-label": `Select ${file.relativePath}`,
                      },
                    }}
                    sx={{ p: 0.5, mt: 0.25 }}
                  />
                  <Stack
                    direction={{ xs: "column", sm: "row" }}
                    spacing={1}
                    sx={{
                      flex: 1,
                      minWidth: 0,
                      pr: { sm: 0.5 },
                      justifyContent: "space-between",
                      alignItems: { xs: "flex-start", sm: "center" },
                    }}
                  >
                    <Box sx={{ minWidth: 0 }}>
                      <Stack
                        direction="row"
                        spacing={1}
                        useFlexGap
                        sx={{ alignItems: "center", flexWrap: "wrap" }}
                      >
                        <Typography
                          variant="body2"
                          sx={{ fontWeight: 600, wordBreak: "break-word" }}
                        >
                          {file.name}
                        </Typography>
                        {file.hardLink && (
                          <Tooltip title="This path shares the same physical file as another entry in this group.">
                            <Chip size="small" variant="outlined" color="info" label="Hard link" />
                          </Tooltip>
                        )}
                        {selected && (
                          <Chip
                            size="small"
                            variant="outlined"
                            color="warning"
                            label="Selected for trash"
                          />
                        )}
                        {!selected && isLastUnselected && (
                          <Tooltip title="At least one copy in every duplicate group must stay retained.">
                            <Chip
                              size="small"
                              variant="outlined"
                              color="success"
                              label="Kept copy"
                            />
                          </Tooltip>
                        )}
                        {!selected && !isLastUnselected && (
                          <Chip size="small" variant="outlined" label="Retained" />
                        )}
                      </Stack>
                      <Typography
                        variant="caption"
                        color="text.secondary"
                        sx={{ display: "block", wordBreak: "break-word" }}
                      >
                        {file.relativePath}
                      </Typography>
                    </Box>
                    <Stack
                      direction="row"
                      spacing={1.5}
                      sx={{
                        alignItems: "center",
                        flexWrap: "wrap",
                        justifyContent: { xs: "flex-start", sm: "flex-end" },
                      }}
                    >
                      <Typography variant="body2" sx={{ whiteSpace: "nowrap" }}>
                        {formatBytes(file.sizeBytes)}
                      </Typography>
                      <Typography
                        variant="caption"
                        color="text.secondary"
                        sx={{ whiteSpace: "nowrap" }}
                      >
                        {formatModifiedTime(file.modifiedAtMs)}
                      </Typography>
                    </Stack>
                  </Stack>
                </Stack>
              );
            })}
          </Stack>
        </Box>

        {group.filesTruncated && (
          <Alert severity="info">
            Showing the first {formatCount(group.files.length)} of {formatCount(group.fileCount)}{" "}
            files in this group.
          </Alert>
        )}
      </Stack>
    </Paper>
  );
}

function DuplicateGroups({
  report,
  selectedKeys,
  cleanupAvailable,
  cleanupInProgress,
  onToggleFile,
}: {
  report: DuplicateReport;
  selectedKeys: ReadonlySet<string>;
  cleanupAvailable: boolean;
  cleanupInProgress: boolean;
  onToggleFile: (key: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<SortState>({ key: "reclaimable", direction: "desc" });
  const sortLabelId = useId();
  const sortSelectId = useId();

  const visibleGroups = useMemo(() => {
    const filtered = report.groups.filter((group) => groupMatchesSearch(group, query));

    return [...filtered].sort((left, right) => {
      const primary = compareGroups(left, right, sort.key);
      if (primary !== 0) {
        return sort.direction === "asc" ? primary : -primary;
      }

      return left.hash.localeCompare(right.hash);
    });
  }, [query, report.groups, sort]);

  const directionActionLabel = sort.direction === "desc" ? "Sort ascending" : "Sort descending";

  return (
    <Stack spacing={2}>
      <Paper variant="outlined" sx={{ p: 2 }}>
        <Stack
          direction={{ xs: "column", md: "row" }}
          spacing={1.5}
          sx={{ alignItems: { xs: "stretch", md: "center" } }}
        >
          <TextField
            size="small"
            label="Search duplicate files"
            placeholder="File name, path, or hash"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            sx={{ flex: 1, maxWidth: { md: 440 } }}
          />
          <FormControl size="small" sx={{ minWidth: 210 }}>
            <InputLabel id={sortLabelId}>Sort groups</InputLabel>
            <Select
              labelId={sortLabelId}
              id={sortSelectId}
              value={sort.key}
              label="Sort groups"
              onChange={(event) => {
                const key = event.target.value as DuplicateSortKey;
                setSort({ key, direction: DEFAULT_SORT_DIRECTIONS[key] });
              }}
            >
              <MenuItem value="reclaimable">Reclaimable space</MenuItem>
              <MenuItem value="size">File size</MenuItem>
              <MenuItem value="fileCount">File count</MenuItem>
              <MenuItem value="hash">Hash</MenuItem>
            </Select>
          </FormControl>
          <Tooltip title={directionActionLabel}>
            <IconButton
              aria-label={directionActionLabel}
              onClick={() =>
                setSort((current) => ({
                  ...current,
                  direction: current.direction === "asc" ? "desc" : "asc",
                }))
              }
            >
              {sort.direction === "desc" ? (
                <ArrowDownwardRoundedIcon />
              ) : (
                <ArrowUpwardRoundedIcon />
              )}
            </IconButton>
          </Tooltip>
        </Stack>
      </Paper>

      {visibleGroups.length === 0 ? (
        <Alert severity="info">No duplicate groups match this search.</Alert>
      ) : (
        visibleGroups.map((group, index) => (
          <DuplicateGroupCard
            key={`${group.hash}-${group.sizeBytes}`}
            group={group}
            index={index}
            selectedKeys={selectedKeys}
            cleanupAvailable={cleanupAvailable}
            cleanupInProgress={cleanupInProgress}
            onToggleFile={onToggleFile}
          />
        ))
      )}
    </Stack>
  );
}

function DuplicateReportContent({
  report,
  scanReport,
  persistenceWarning,
}: {
  report: DuplicateReport;
  scanReport: ScanReport;
  persistenceWarning?: string | null;
}) {
  const { state: cleanupState, startCleanup, cancelCleanup, clearResult } = useCleanup();
  const [selectedKeys, setSelectedKeys] = useState<ReadonlySet<string>>(() => new Set<string>());
  const [cleanupNotice, setCleanupNotice] = useState<string | null>(null);
  const cleanupInProgress = cleanupState.status === "starting" || cleanupState.status === "running";

  const validSelectedKeys = useMemo(() => {
    if (selectedKeys.size === 0) {
      return selectedKeys;
    }

    const validKeys = new Set<string>();
    for (const group of report.groups) {
      for (const file of group.files) {
        validKeys.add(fileSelectionKey(group.hash, group.sizeBytes, file.relativePath));
      }
    }

    let changed = false;
    const next = new Set<string>();
    for (const key of selectedKeys) {
      if (validKeys.has(key)) {
        next.add(key);
      } else {
        changed = true;
      }
    }
    return changed ? next : selectedKeys;
  }, [report.groups, selectedKeys]);

  const selection = useMemo(
    () => buildCleanupSelection(report, validSelectedKeys),
    [report, validSelectedKeys],
  );
  const cleanupAvailable = report.status === "completed";

  function handleToggleFile(key: string) {
    setCleanupNotice(null);
    if (!validSelectedKeys.has(key) && validSelectedKeys.size >= MAX_CLEANUP_TARGETS) {
      setCleanupNotice(
        `You can select up to ${formatCount(MAX_CLEANUP_TARGETS)} files for one cleanup.`,
      );
      return;
    }

    setSelectedKeys(() => {
      const next = new Set(validSelectedKeys);
      if (next.has(key)) {
        next.delete(key);
      } else {
        next.add(key);
      }
      return next;
    });
  }

  function handleClearSelection() {
    setSelectedKeys(new Set<string>());
    setCleanupNotice(null);
  }

  async function handleStartCleanup(targets: CleanupTarget[]): Promise<boolean> {
    const started = await startCleanup(report.scanId, targets);
    if (started) {
      setSelectedKeys(new Set<string>());
      setCleanupNotice(null);
    }
    return started;
  }

  if (report.status === "failed") {
    return (
      <Stack spacing={2}>
        <ReportHeader report={report} scanReport={scanReport} />
        <Paper variant="outlined" sx={{ p: { xs: 2, md: 3 } }}>
          <Stack spacing={2}>
            <Typography variant="h6" component="h2">
              Duplicate detection failed
            </Typography>
            <Alert severity="error">
              {report.failureMessage ?? "Duplicate detection could not be completed."}
            </Alert>
            <Typography variant="body2" color="text.secondary">
              Run another scan to try duplicate detection again.
            </Typography>
          </Stack>
        </Paper>
      </Stack>
    );
  }

  return (
    <Stack spacing={2}>
      <ReportHeader report={report} scanReport={scanReport} />
      {persistenceWarning && <Alert severity="warning">{persistenceWarning}</Alert>}
      {report.status === "cancelled" && (
        <Alert severity="info">
          Duplicate detection was cancelled before all candidates were hashed. Only groups confirmed
          before cancellation are shown.
        </Alert>
      )}
      <SourceNotices report={report} scanReport={scanReport} />
      <CleanupStatusPanel
        state={cleanupState}
        scanId={report.scanId}
        onCancel={() => {
          void cancelCleanup();
        }}
        onDismiss={clearResult}
      />
      <ReportSummary report={report} />
      <DuplicateIssues issues={report.issues} totalIssueCount={report.totalIssueCount} />
      {report.totalGroupCount === 0 ? (
        <EmptyDuplicateResult report={report} />
      ) : (
        <>
          <CleanupSelectionPanel
            summary={selection}
            cleanupAvailable={cleanupAvailable}
            cleanupInProgress={cleanupInProgress}
            notice={cleanupNotice}
            onClearSelection={handleClearSelection}
            onStartCleanup={() => handleStartCleanup(selection.targets)}
          />
          <DuplicateGroups
            report={report}
            selectedKeys={validSelectedKeys}
            cleanupAvailable={cleanupAvailable}
            cleanupInProgress={cleanupInProgress}
            onToggleFile={handleToggleFile}
          />
        </>
      )}
    </Stack>
  );
}

function DuplicateLoadError({ message }: { message: string }) {
  return (
    <Paper variant="outlined" sx={{ p: { xs: 2, md: 3 } }}>
      <Stack spacing={2}>
        <Typography variant="h6" component="h2">
          Duplicate detection unavailable
        </Typography>
        <Alert severity="error">{message}</Alert>
        <Typography variant="body2" color="text.secondary">
          Run another scan to try duplicate detection again.
        </Typography>
      </Stack>
    </Paper>
  );
}

export function DuplicatesPage() {
  const { state: scannerState } = useScanner();
  const { state: duplicateState, cancelDetection } = useDuplicates();

  if (scannerState.status === "idle") {
    return (
      <FeatureEmptyState
        icon={ContentCopyRoundedIcon}
        title="No duplicate groups yet"
        description="Scan a folder from Overview to find duplicate files by size and BLAKE3 content hash."
      />
    );
  }

  if (scannerState.status === "scanning") {
    return <WaitingForScan />;
  }

  if (scannerState.status === "failed") {
    return <ScannerFailure message={scannerState.error} />;
  }

  const scanReport = scannerState.result;

  if (
    duplicateState.status === "error" &&
    (duplicateState.scanId === null || duplicateState.scanId === scanReport.scanId)
  ) {
    return <DuplicateLoadError message={duplicateState.error} />;
  }

  if (duplicateState.status === "detecting" && duplicateState.scanId === scanReport.scanId) {
    return <DetectionInProgress state={duplicateState} onCancel={() => void cancelDetection()} />;
  }

  if (duplicateState.status === "finished" && duplicateState.report.scanId === scanReport.scanId) {
    return (
      <DuplicateReportContent
        key={duplicateState.report.scanId}
        report={duplicateState.report}
        scanReport={scanReport}
        persistenceWarning={duplicateState.persistenceWarning}
      />
    );
  }

  return <DetectionPreparing />;
}
