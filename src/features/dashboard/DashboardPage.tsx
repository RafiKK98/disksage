import CheckCircleRoundedIcon from "@mui/icons-material/CheckCircleRounded";
import ErrorOutlineRoundedIcon from "@mui/icons-material/ErrorOutlineRounded";
import RefreshRoundedIcon from "@mui/icons-material/RefreshRounded";
import StorageRoundedIcon from "@mui/icons-material/StorageRounded";
import {
  Alert,
  Box,
  Button,
  Chip,
  CircularProgress,
  LinearProgress,
  Paper,
  Stack,
  Typography,
} from "@mui/material";
import { AnalysisStateBoundary } from "../analysis/AnalysisStateBoundary";
import { StorageAnalysisOverview } from "../analysis/StorageAnalysisView";
import { ScannerPanel } from "../scanner/ScannerPanel";
import { useAppStatus } from "./useAppStatus";

function StatusField({ label, value }: { label: string; value: string }) {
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

export function DashboardPage() {
  const { state, reload } = useAppStatus();

  return (
    <Stack spacing={3}>
      <ScannerPanel />

      <AnalysisStateBoundary
        emptyIcon={StorageRoundedIcon}
        emptyTitle="No storage analysis yet"
        emptyDescription="Scan a folder above to calculate total size, category breakdown, and largest items."
      >
        {(report) => <StorageAnalysisOverview key={report.scanId} analysis={report.analysis} />}
      </AnalysisStateBoundary>

      <Paper variant="outlined" sx={{ p: { xs: 2, md: 3 } }}>
        <Stack spacing={2.5}>
          <Stack
            direction={{ xs: "column", sm: "row" }}
            spacing={2}
            sx={{
              justifyContent: "space-between",
              alignItems: { xs: "flex-start", sm: "center" },
            }}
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
                <CheckCircleRoundedIcon />
              </Box>
              <Box>
                <Typography variant="h6" component="h2">
                  Application status
                </Typography>
                <Typography variant="body2" color="text.secondary">
                  Live response from the Rust backend.
                </Typography>
              </Box>
            </Stack>
            {state.status === "loading" && (
              <Chip
                size="small"
                icon={<CircularProgress size={14} />}
                label="Checking"
                variant="outlined"
              />
            )}
            {state.status === "success" && (
              <Chip
                size="small"
                color="success"
                variant="outlined"
                icon={<CheckCircleRoundedIcon />}
                label="Connected"
              />
            )}
            {state.status === "error" && (
              <Chip
                size="small"
                color="error"
                variant="outlined"
                icon={<ErrorOutlineRoundedIcon />}
                label="Unavailable"
              />
            )}
          </Stack>

          {state.status === "loading" && (
            <Stack spacing={1.5}>
              <LinearProgress sx={{ borderRadius: 1 }} />
              <Typography variant="body2" color="text.secondary">
                Contacting the DiskSage backend...
              </Typography>
            </Stack>
          )}

          {state.status === "error" && (
            <Alert
              severity="error"
              action={
                <Button
                  color="inherit"
                  size="small"
                  startIcon={<RefreshRoundedIcon />}
                  onClick={reload}
                >
                  Retry
                </Button>
              }
            >
              {state.error}
            </Alert>
          )}

          {state.status === "success" && (
            <Box
              sx={{
                display: "grid",
                gap: 1.5,
                gridTemplateColumns: { xs: "1fr", sm: "repeat(2, minmax(0, 1fr))" },
              }}
            >
              <StatusField label="Application" value={state.data.appName} />
              <StatusField label="Version" value={state.data.version} />
              <StatusField label="Environment" value={state.data.environment} />
              <StatusField label="Command" value="get_app_status" />
            </Box>
          )}
        </Stack>
      </Paper>
    </Stack>
  );
}
