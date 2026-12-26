import {
  Alert,
  Box,
  Button,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Stack,
  Typography,
} from "@mui/material";
import { useId, useState } from "react";
import { MAX_CLEANUP_TARGETS } from "../../api/cleanup";
import { formatBytes, formatCount } from "../analysis/format";
import type { CleanupSelectionSummary } from "../duplicates/cleanupSelection";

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

function fileCountLabel(count: number): string {
  return `${formatCount(count)} file${count === 1 ? "" : "s"}`;
}

export function CleanupSelectionPanel({
  summary,
  cleanupAvailable,
  cleanupInProgress,
  notice,
  onClearSelection,
  onStartCleanup,
}: {
  summary: CleanupSelectionSummary;
  cleanupAvailable: boolean;
  cleanupInProgress: boolean;
  notice: string | null;
  onClearSelection: () => void;
  onStartCleanup: () => Promise<boolean>;
}) {
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const dialogTitleId = useId();
  const atTargetLimit = summary.selectedCount >= MAX_CLEANUP_TARGETS;
  const canStart =
    cleanupAvailable &&
    !cleanupInProgress &&
    !submitting &&
    summary.selectedCount > 0 &&
    summary.targets.length === summary.selectedCount;
  const dialogOpen = confirmOpen && cleanupAvailable && !cleanupInProgress;

  if (confirmOpen && !dialogOpen) {
    setConfirmOpen(false);
  }

  async function handleConfirm() {
    if (!canStart) {
      return;
    }

    setSubmitting(true);
    try {
      await onStartCleanup();
    } finally {
      setSubmitting(false);
      setConfirmOpen(false);
    }
  }

  return (
    <Box component="section" aria-labelledby="cleanup-selection-title">
      <Stack
        spacing={2}
        sx={{
          p: { xs: 2, md: 2.5 },
          border: 1,
          borderColor: "divider",
          borderRadius: 2,
          bgcolor: "background.paper",
        }}
      >
        <Box>
          <Typography id="cleanup-selection-title" variant="h6" component="h2">
            Cleanup selection
          </Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
            Choose files to move to the system trash. At least one copy in each duplicate group must
            stay retained.
          </Typography>
        </Box>

        {!cleanupAvailable && (
          <Alert severity="info">
            Cleanup is available only after duplicate detection completes.
          </Alert>
        )}
        {cleanupInProgress && cleanupAvailable && (
          <Alert severity="info">A cleanup is already in progress for this scan.</Alert>
        )}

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
          <Metric label="Selected files" value={formatCount(summary.selectedCount)} />
          <Metric label="Selected groups" value={formatCount(summary.selectedGroupCount)} />
          <Metric label="Selected size" value={formatBytes(summary.selectedBytes)} />
          <Metric label="Estimated space freed" value={formatBytes(summary.reclaimableBytes)} />
        </Box>

        <Typography variant="caption" color="text.secondary">
          Selection estimates count each physical file once. Selecting hard-linked paths that share
          a physical file with a retained copy does not add reclaimable space.
        </Typography>

        {summary.containsTruncatedGroup && summary.selectedCount > 0 && (
          <Alert severity="info">
            One or more selected groups are truncated. Reclaimable space is an estimate until
            cleanup validates all links.
          </Alert>
        )}

        {notice && <Alert severity="warning">{notice}</Alert>}

        {atTargetLimit && (
          <Alert severity="info">
            You have selected the maximum of {formatCount(MAX_CLEANUP_TARGETS)} files for one
            cleanup.
          </Alert>
        )}

        {summary.selectedCount === 0 ? (
          <Typography variant="body2" color="text.secondary">
            Select one or more files below. Unselected files stay in place, and the last copy in
            each group cannot be selected.
          </Typography>
        ) : (
          <Box>
            <Typography variant="subtitle2" component="h3" sx={{ mb: 1 }}>
              Selected files ({formatCount(summary.selectedCount)})
            </Typography>
            <Box
              component="ul"
              aria-label="Selected files preview"
              sx={{
                listStyle: "none",
                m: 0,
                p: 0,
                border: 1,
                borderColor: "divider",
                borderRadius: 1.5,
                maxHeight: 210,
                overflow: "auto",
              }}
            >
              {summary.entries.slice(0, 8).map((entry) => (
                <Box
                  component="li"
                  key={entry.key}
                  sx={{
                    px: 1.5,
                    py: 1,
                    borderBottom: 1,
                    borderColor: "divider",
                    "&:last-of-type": { borderBottom: 0 },
                  }}
                >
                  <Stack
                    direction="row"
                    spacing={1}
                    sx={{ justifyContent: "space-between", alignItems: "center", gap: 1 }}
                  >
                    <Box sx={{ minWidth: 0 }}>
                      <Typography variant="body2" sx={{ fontWeight: 600, wordBreak: "break-word" }}>
                        {entry.name}
                      </Typography>
                      <Typography
                        variant="caption"
                        color="text.secondary"
                        sx={{ display: "block", wordBreak: "break-word" }}
                      >
                        {entry.relativePath}
                      </Typography>
                    </Box>
                    <Typography variant="body2" sx={{ whiteSpace: "nowrap" }}>
                      {formatBytes(entry.sizeBytes)}
                    </Typography>
                  </Stack>
                </Box>
              ))}
            </Box>
            {summary.selectedCount > 8 && (
              <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 1 }}>
                Showing the first 8 of {formatCount(summary.selectedCount)} selected files. The
                confirmation dialog lists every selected file.
              </Typography>
            )}
          </Box>
        )}

        <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: "wrap" }}>
          <Button
            variant="contained"
            color="warning"
            onClick={() => setConfirmOpen(true)}
            disabled={!canStart}
          >
            Review cleanup
          </Button>
          <Button
            variant="outlined"
            onClick={onClearSelection}
            disabled={summary.selectedCount === 0 || cleanupInProgress || submitting}
          >
            Clear selection
          </Button>
        </Stack>
      </Stack>

      <Dialog
        open={dialogOpen}
        onClose={submitting ? undefined : () => setConfirmOpen(false)}
        fullWidth
        maxWidth="md"
        aria-labelledby={dialogTitleId}
      >
        <DialogTitle id={dialogTitleId}>
          Move {fileCountLabel(summary.selectedCount)} to the system trash?
        </DialogTitle>
        <DialogContent dividers>
          <Stack spacing={2}>
            <Alert severity="warning">
              This moves only the selected files to your system trash. At least one unchanged copy
              in every duplicate group will stay retained. DiskSage never permanently deletes files
              and does not fall back to permanent deletion if the system trash is unavailable.
            </Alert>
            <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: "wrap" }}>
              <Chip
                size="small"
                variant="outlined"
                label={`${formatCount(summary.selectedCount)} selected`}
              />
              <Chip
                size="small"
                variant="outlined"
                label={`Selected size: ${formatBytes(summary.selectedBytes)}`}
              />
              <Chip
                size="small"
                variant="outlined"
                color="success"
                label={`Estimated reclaimable: ${formatBytes(summary.reclaimableBytes)}`}
              />
            </Stack>
            <Box>
              <Typography variant="subtitle2" component="h3" sx={{ mb: 1 }}>
                Files to move to trash
              </Typography>
              <Box
                component="ul"
                aria-label="Files to move to trash"
                sx={{
                  listStyle: "none",
                  m: 0,
                  p: 0,
                  border: 1,
                  borderColor: "divider",
                  borderRadius: 1.5,
                  maxHeight: 240,
                  overflow: "auto",
                }}
              >
                {summary.entries.map((entry) => (
                  <Box
                    component="li"
                    key={entry.key}
                    sx={{
                      px: 1.5,
                      py: 1,
                      borderBottom: 1,
                      borderColor: "divider",
                      "&:last-of-type": { borderBottom: 0 },
                    }}
                  >
                    <Stack
                      direction="row"
                      spacing={1}
                      sx={{ justifyContent: "space-between", alignItems: "center", gap: 1 }}
                    >
                      <Box sx={{ minWidth: 0 }}>
                        <Typography
                          variant="body2"
                          sx={{ fontWeight: 600, wordBreak: "break-word" }}
                        >
                          {entry.name}
                        </Typography>
                        <Typography
                          variant="caption"
                          color="text.secondary"
                          sx={{ display: "block", wordBreak: "break-word" }}
                        >
                          {entry.relativePath}
                        </Typography>
                      </Box>
                      <Typography variant="body2" sx={{ whiteSpace: "nowrap" }}>
                        {formatBytes(entry.sizeBytes)}
                      </Typography>
                    </Stack>
                  </Box>
                ))}
              </Box>
            </Box>
            {summary.containsTruncatedGroup && (
              <Alert severity="info">
                One or more selected groups are truncated. Reclaimable space is an estimate until
                cleanup validates all links.
              </Alert>
            )}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setConfirmOpen(false)} disabled={submitting}>
            Cancel
          </Button>
          <Button
            variant="contained"
            color="warning"
            onClick={() => void handleConfirm()}
            disabled={!canStart}
          >
            {submitting
              ? "Starting cleanup..."
              : `Move ${fileCountLabel(summary.selectedCount)} to trash`}
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
