import ArrowBackRoundedIcon from "@mui/icons-material/ArrowBackRounded";
import DeleteSweepRoundedIcon from "@mui/icons-material/DeleteSweepRounded";
import HistoryRoundedIcon from "@mui/icons-material/HistoryRounded";
import RefreshRoundedIcon from "@mui/icons-material/RefreshRounded";
import SearchRoundedIcon from "@mui/icons-material/SearchRounded";
import {
  Alert,
  Box,
  Button,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControl,
  IconButton,
  InputAdornment,
  InputLabel,
  LinearProgress,
  MenuItem,
  Pagination,
  Paper,
  Select,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Tooltip,
  Typography,
} from "@mui/material";
import { useEffect, useRef, useState } from "react";
import {
  clearScanHistory,
  fetchScanHistory,
  fetchScanHistoryDetail,
  type HistoryListQuery,
  type HistoryScanItem,
  type HistorySort,
  type ScanHistoryDetail,
} from "../../api/history";
import type { ScanStatus } from "../../api/scanner";
import type { DuplicateStatus } from "../../api/duplicates";
import { FeatureEmptyState } from "../../components/FeatureEmptyState";
import { formatBytes, formatCount, formatModifiedTime } from "../analysis/format";
import { StorageAnalysisOverview } from "../analysis/StorageAnalysisView";

function scanStatusLabel(status: ScanStatus): string {
  switch (status) {
    case "completed":
      return "Complete";
    case "partial":
      return "Partial";
    case "cancelled":
      return "Cancelled";
    case "failed":
      return "Failed";
  }
}

function scanStatusColor(status: ScanStatus): "success" | "warning" | "error" | "default" {
  switch (status) {
    case "completed":
      return "success";
    case "partial":
    case "cancelled":
      return "warning";
    case "failed":
      return "error";
  }
}

function duplicateStatusLabel(status: DuplicateStatus | null): string {
  if (!status) return "Not run";
  switch (status) {
    case "completed":
      return "Duplicates found";
    case "cancelled":
      return "Duplicates cancelled";
    case "failed":
      return "Duplicates failed";
  }
}

export function HistoryPage() {
  const [query, setQuery] = useState<HistoryListQuery>({
    page: 1,
    pageSize: 10,
    search: null,
    status: null,
    sort: "started_desc",
  });
  const [searchInput, setSearchInput] = useState("");
  const [items, setItems] = useState<HistoryScanItem[]>([]);
  const [totalItems, setTotalItems] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [requestId, setRequestId] = useState(0);

  const [selectedScanId, setSelectedScanId] = useState<string | null>(null);
  const [detail, setDetail] = useState<ScanHistoryDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);

  const [clearDialogOpen, setClearDialogOpen] = useState(false);
  const [clearing, setClearing] = useState(false);
  const detailRequestRef = useRef(0);

  useEffect(() => {
    let active = true;
    fetchScanHistory(query)
      .then((pageData) => {
        if (active) {
          setItems(pageData.items);
          setTotalItems(pageData.totalItems);
          setLoading(false);
          setError(null);
        }
      })
      .catch((err: unknown) => {
        if (active) {
          setError(err instanceof Error ? err.message : "Scan history could not be loaded.");
          setLoading(false);
        }
      });

    return () => {
      active = false;
    };
  }, [query, requestId]);

  async function loadDetail(scanId: string) {
    const requestId = detailRequestRef.current + 1;
    detailRequestRef.current = requestId;
    setSelectedScanId(scanId);
    setDetail(null);
    setDetailLoading(true);
    setDetailError(null);
    try {
      const scanDetail = await fetchScanHistoryDetail(scanId);
      if (detailRequestRef.current !== requestId) {
        return;
      }
      if (scanDetail.scanId !== scanId) {
        throw new Error("The scan history detail did not match the selected scan.");
      }
      setDetail(scanDetail);
    } catch (err: unknown) {
      if (detailRequestRef.current === requestId) {
        setDetailError(
          err instanceof Error ? err.message : "Scan history detail could not be loaded.",
        );
      }
    } finally {
      if (detailRequestRef.current === requestId) {
        setDetailLoading(false);
      }
    }
  }

  function closeDetail() {
    detailRequestRef.current += 1;
    setSelectedScanId(null);
    setDetail(null);
    setDetailLoading(false);
    setDetailError(null);
  }

  function handleSearchSubmit(e: React.FormEvent) {
    e.preventDefault();
    setQuery((prev) => ({ ...prev, page: 1, search: searchInput.trim() || null }));
  }

  async function handleClearConfirm() {
    setClearing(true);
    try {
      await clearScanHistory();
      setClearDialogOpen(false);
      closeDetail();
      setQuery((current) => ({ ...current, page: 1 }));
      setLoading(true);
      setRequestId((r) => r + 1);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Scan history could not be cleared.");
    } finally {
      setClearing(false);
    }
  }

  if (selectedScanId !== null) {
    return (
      <Stack spacing={3}>
        <Stack
          direction="row"
          spacing={2}
          sx={{ alignItems: "center", justifyContent: "space-between" }}
        >
          <Button variant="outlined" startIcon={<ArrowBackRoundedIcon />} onClick={closeDetail}>
            Back to history
          </Button>
          {detail && (
            <Typography variant="caption" color="text.secondary">
              Persisted {formatModifiedTime(detail.persistedAtMs)}
            </Typography>
          )}
        </Stack>

        {detailLoading && (
          <Paper variant="outlined" sx={{ p: 4 }}>
            <LinearProgress sx={{ mb: 2 }} />
            <Typography align="center" color="text.secondary">
              Loading scan history details...
            </Typography>
          </Paper>
        )}

        {detailError && (
          <Alert
            severity="error"
            action={
              <Button color="inherit" size="small" onClick={() => void loadDetail(selectedScanId)}>
                Retry
              </Button>
            }
          >
            {detailError}
          </Alert>
        )}

        {detail && !detailLoading && (
          <Stack spacing={3}>
            <Paper variant="outlined" sx={{ p: { xs: 2, md: 3 } }}>
              <Stack spacing={1.5}>
                <Typography variant="h6" component="h2">
                  {detail.summary.root}
                </Typography>
                <Stack direction="row" spacing={1} sx={{ flexWrap: "wrap" }}>
                  <Chip
                    size="small"
                    color={scanStatusColor(detail.summary.status)}
                    label={scanStatusLabel(detail.summary.status)}
                  />
                  <Chip
                    size="small"
                    variant="outlined"
                    label={`${formatCount(detail.summary.fileCount)} files · ${formatBytes(detail.summary.totalBytes)}`}
                  />
                  <Chip
                    size="small"
                    variant="outlined"
                    label={`${formatCount(detail.summary.directoryCount)} directories`}
                  />
                  <Chip
                    size="small"
                    variant="outlined"
                    label={`Duration: ${detail.summary.durationMs} ms`}
                  />
                </Stack>
                {detail.failureMessage && (
                  <Alert severity="error" sx={{ mt: 1 }}>
                    {detail.failureMessage}
                  </Alert>
                )}
              </Stack>
            </Paper>

            <StorageAnalysisOverview analysis={detail.analysis} />

            {detail.duplicateReport && (
              <Paper variant="outlined" sx={{ p: { xs: 2, md: 3 } }}>
                <Stack spacing={1.5}>
                  <Typography variant="h6" component="h3">
                    Duplicate Detection
                  </Typography>
                  <Stack direction="row" spacing={1} sx={{ flexWrap: "wrap" }}>
                    <Chip
                      size="small"
                      color={detail.duplicateReport.status === "completed" ? "success" : "warning"}
                      label={`Duplicates: ${detail.duplicateReport.status}`}
                    />
                    <Chip
                      size="small"
                      variant="outlined"
                      label={`Groups: ${formatCount(detail.duplicateReport.totalGroupCount)}`}
                    />
                    <Chip
                      size="small"
                      variant="outlined"
                      label={`Reclaimable: ${formatBytes(detail.duplicateReport.totalReclaimableBytes)}`}
                    />
                  </Stack>
                </Stack>
              </Paper>
            )}

            {detail.cleanupReports.length > 0 && (
              <Paper variant="outlined" sx={{ p: { xs: 2, md: 3 } }}>
                <Stack spacing={1.5}>
                  <Typography variant="h6" component="h3">
                    Cleanup History ({detail.cleanupReports.length}
                    {detail.totalCleanupCount > detail.cleanupReports.length
                      ? ` of ${detail.totalCleanupCount}`
                      : ""}
                    )
                  </Typography>
                  {detail.cleanupReports.map((cleanup) => (
                    <Box
                      key={cleanup.cleanupId}
                      sx={{ p: 1.5, border: 1, borderColor: "divider", borderRadius: 2 }}
                    >
                      <Stack
                        direction="row"
                        sx={{ justifyContent: "space-between", alignItems: "center" }}
                      >
                        <Typography variant="body2" sx={{ fontWeight: 600 }}>
                          Cleanup {cleanup.cleanupId} ({cleanup.status})
                        </Typography>
                        <Typography variant="caption" color="text.secondary">
                          {formatModifiedTime(cleanup.finishedAtMs)}
                        </Typography>
                      </Stack>
                      <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
                        Moved {formatCount(cleanup.trashedCount)} file
                        {cleanup.trashedCount === 1 ? "" : "s"} to trash (
                        {formatBytes(cleanup.reclaimableBytes)} reclaimed).
                      </Typography>
                    </Box>
                  ))}
                </Stack>
              </Paper>
            )}
          </Stack>
        )}
      </Stack>
    );
  }

  return (
    <Stack spacing={3}>
      <Paper variant="outlined" sx={{ p: { xs: 2, md: 2.5 } }}>
        <Stack
          direction={{ xs: "column", sm: "row" }}
          spacing={2}
          sx={{ justifyContent: "space-between", alignItems: { xs: "stretch", sm: "center" } }}
        >
          <Box
            component="form"
            onSubmit={handleSearchSubmit}
            sx={{ display: "flex", gap: 1, flex: 1, maxWidth: 400 }}
          >
            <TextField
              size="small"
              placeholder="Filter by folder path or scan ID"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              fullWidth
              slotProps={{
                htmlInput: { maxLength: 256, "aria-label": "Filter scan history" },
                input: {
                  startAdornment: (
                    <InputAdornment position="start">
                      <SearchRoundedIcon fontSize="small" />
                    </InputAdornment>
                  ),
                },
              }}
            />
            <Button type="submit" variant="outlined" size="small">
              Search
            </Button>
          </Box>

          <Stack direction="row" spacing={1.5} sx={{ alignItems: "center" }}>
            <FormControl size="small" sx={{ minWidth: 140 }}>
              <InputLabel id="status-filter-label">Status</InputLabel>
              <Select
                labelId="status-filter-label"
                label="Status"
                value={query.status ?? ""}
                onChange={(e) => {
                  setLoading(true);
                  setQuery((prev) => ({
                    ...prev,
                    page: 1,
                    status: (e.target.value as ScanStatus) || null,
                  }));
                }}
              >
                <MenuItem value="">All statuses</MenuItem>
                <MenuItem value="completed">Completed</MenuItem>
                <MenuItem value="partial">Partial</MenuItem>
                <MenuItem value="cancelled">Cancelled</MenuItem>
                <MenuItem value="failed">Failed</MenuItem>
              </Select>
            </FormControl>

            <FormControl size="small" sx={{ minWidth: 150 }}>
              <InputLabel id="sort-order-label">Sort by</InputLabel>
              <Select
                labelId="sort-order-label"
                label="Sort by"
                value={query.sort}
                onChange={(e) => {
                  setLoading(true);
                  setQuery((prev) => ({
                    ...prev,
                    page: 1,
                    sort: e.target.value as HistorySort,
                  }));
                }}
              >
                <MenuItem value="started_desc">Newest first</MenuItem>
                <MenuItem value="started_asc">Oldest first</MenuItem>
                <MenuItem value="total_bytes_desc">Largest size</MenuItem>
                <MenuItem value="file_count_desc">Most files</MenuItem>
              </Select>
            </FormControl>

            <Tooltip title="Refresh history">
              <IconButton
                onClick={() => {
                  setLoading(true);
                  setRequestId((r) => r + 1);
                }}
                aria-label="Refresh history"
              >
                <RefreshRoundedIcon />
              </IconButton>
            </Tooltip>

            <Tooltip title="Clear all history">
              <span>
                <IconButton
                  color="error"
                  disabled={totalItems === 0}
                  onClick={() => setClearDialogOpen(true)}
                  aria-label="Clear all history"
                >
                  <DeleteSweepRoundedIcon />
                </IconButton>
              </span>
            </Tooltip>
          </Stack>
        </Stack>
      </Paper>

      {error && (
        <Alert
          severity="error"
          action={
            <Button
              color="inherit"
              size="small"
              onClick={() => {
                setLoading(true);
                setRequestId((r) => r + 1);
              }}
            >
              Retry
            </Button>
          }
        >
          {error}
        </Alert>
      )}

      {loading && (
        <Paper variant="outlined" sx={{ p: 4 }}>
          <LinearProgress sx={{ mb: 2 }} />
          <Typography align="center" color="text.secondary">
            Loading scan history...
          </Typography>
        </Paper>
      )}

      {!loading && !error && items.length === 0 && (
        <FeatureEmptyState
          icon={HistoryRoundedIcon}
          title="No scan history yet"
          description="Completed scan summaries are stored locally and will appear here for review and comparison across application restarts."
        />
      )}

      {!loading && !error && items.length > 0 && (
        <Paper variant="outlined">
          <TableContainer>
            <Table aria-label="Scan history table">
              <TableHead>
                <TableRow>
                  <TableCell>Folder / Scan ID</TableCell>
                  <TableCell>Status</TableCell>
                  <TableCell align="right">Files</TableCell>
                  <TableCell align="right">Directories</TableCell>
                  <TableCell align="right">Total Size</TableCell>
                  <TableCell>Duplicates</TableCell>
                  <TableCell align="right">Cleanups</TableCell>
                  <TableCell align="right">Scanned At</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {items.map((scan) => (
                  <TableRow
                    key={scan.scanId}
                    hover
                    tabIndex={0}
                    onClick={() => void loadDetail(scan.scanId)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" || event.key === " ") {
                        event.preventDefault();
                        void loadDetail(scan.scanId);
                      }
                    }}
                    aria-label={`View scan of ${scan.summary.root}`}
                    sx={{
                      cursor: "pointer",
                      "&:focus-visible": {
                        outline: 2,
                        outlineColor: "primary.main",
                        outlineOffset: -2,
                      },
                    }}
                  >
                    <TableCell>
                      <Typography variant="body2" sx={{ fontWeight: 600, wordBreak: "break-word" }}>
                        {scan.summary.root}
                      </Typography>
                      <Typography variant="caption" color="text.secondary">
                        {scan.scanId}
                      </Typography>
                    </TableCell>
                    <TableCell>
                      <Chip
                        size="small"
                        color={scanStatusColor(scan.summary.status)}
                        label={scanStatusLabel(scan.summary.status)}
                      />
                    </TableCell>
                    <TableCell align="right">{formatCount(scan.summary.fileCount)}</TableCell>
                    <TableCell align="right">{formatCount(scan.summary.directoryCount)}</TableCell>
                    <TableCell align="right">{formatBytes(scan.summary.totalBytes)}</TableCell>
                    <TableCell>{duplicateStatusLabel(scan.duplicateStatus)}</TableCell>
                    <TableCell align="right">{scan.cleanupCount}</TableCell>
                    <TableCell align="right">
                      <Typography variant="body2">
                        {formatModifiedTime(scan.summary.startedAtMs)}
                      </Typography>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>

          <Box
            sx={{ p: 2, display: "flex", justifyContent: "space-between", alignItems: "center" }}
          >
            <Typography variant="body2" color="text.secondary">
              Showing {items.length} of {totalItems} scan{totalItems === 1 ? "" : "s"}
            </Typography>
            <Pagination
              count={Math.max(1, Math.ceil(totalItems / query.pageSize))}
              page={query.page}
              onChange={(_, newPage) => {
                setLoading(true);
                setQuery((prev) => ({ ...prev, page: newPage }));
              }}
              color="primary"
            />
          </Box>
        </Paper>
      )}

      <Dialog open={clearDialogOpen} onClose={() => setClearDialogOpen(false)}>
        <DialogTitle>Clear all scan history?</DialogTitle>
        <DialogContent>
          <Typography variant="body2" color="text.secondary">
            This removes stored scan summaries from DiskSage. It does not delete files from disk.
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setClearDialogOpen(false)} disabled={clearing}>
            Cancel
          </Button>
          <Button color="error" onClick={() => void handleClearConfirm()} disabled={clearing}>
            {clearing ? "Clearing..." : "Clear history"}
          </Button>
        </DialogActions>
      </Dialog>
    </Stack>
  );
}
