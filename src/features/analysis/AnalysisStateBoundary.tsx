import CheckCircleRoundedIcon from "@mui/icons-material/CheckCircleRounded";
import WarningAmberRoundedIcon from "@mui/icons-material/WarningAmberRounded";
import type { SvgIconProps } from "@mui/material/SvgIcon";
import { Alert, Box, Chip, LinearProgress, Paper, Stack, Typography } from "@mui/material";
import type { ComponentType, ReactNode } from "react";
import type { ScanReport } from "../../api/scanner";
import { FeatureEmptyState } from "../../components/FeatureEmptyState";
import { useScanner } from "../scanner/useScanner";
import { formatBytes, formatCount } from "./format";

interface AnalysisStateBoundaryProps {
  emptyIcon: ComponentType<SvgIconProps>;
  emptyTitle: string;
  emptyDescription: string;
  children: (report: ScanReport) => ReactNode;
}

function AnalysisStatusHeader({ report }: { report: ScanReport }) {
  const { summary } = report;
  const incomplete = summary.status !== "completed" || summary.warningCount > 0;
  const label =
    summary.status === "partial"
      ? "Partial scan"
      : summary.status === "cancelled"
        ? "Cancelled scan"
        : summary.warningCount > 0
          ? "Completed with warnings"
          : "Complete scan";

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
            {summary.root}
          </Typography>
        </Box>
        <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: "wrap" }}>
          <Chip
            size="small"
            variant="outlined"
            color={incomplete ? "warning" : "success"}
            icon={incomplete ? <WarningAmberRoundedIcon /> : <CheckCircleRoundedIcon />}
            label={label}
          />
          <Chip
            size="small"
            variant="outlined"
            label={`${formatCount(report.analysis.fileCount)} files · ${formatBytes(report.analysis.totalBytes)}`}
          />
        </Stack>
      </Stack>
    </Paper>
  );
}

function AnalysisNotice({ report }: { report: ScanReport }) {
  const { summary } = report;

  if (summary.status === "partial") {
    return (
      <Alert severity="warning">
        This is a partial scan. Storage analysis includes only entries captured before filesystem
        errors, so totals may be incomplete.
      </Alert>
    );
  }

  if (summary.status === "cancelled") {
    return (
      <Alert severity="info">
        This scan was cancelled. Storage analysis includes only files processed before cancellation.
      </Alert>
    );
  }

  if (summary.warningCount > 0) {
    return (
      <Alert severity="warning">
        This scan completed with {formatCount(summary.warningCount)} warning
        {summary.warningCount === 1 ? "" : "s"}. Some entries may have been skipped.
      </Alert>
    );
  }

  return null;
}

export function AnalysisStateBoundary({
  emptyIcon,
  emptyTitle,
  emptyDescription,
  children,
}: AnalysisStateBoundaryProps) {
  const { state } = useScanner();

  if (state.status === "idle") {
    return <FeatureEmptyState icon={emptyIcon} title={emptyTitle} description={emptyDescription} />;
  }

  if (state.status === "scanning") {
    return (
      <Paper variant="outlined" aria-busy="true" sx={{ p: { xs: 2, md: 3 } }}>
        <Stack spacing={2}>
          <Typography variant="h6" component="h2">
            {state.finishing ? "Preparing storage analysis" : "Storage analysis in progress"}
          </Typography>
          <LinearProgress sx={{ borderRadius: 1 }} />
          <Typography variant="body2" color="text.secondary">
            {state.finishing
              ? "Loading the completed scan report and its storage analysis..."
              : "Storage analysis is calculated from the completed scan report. It will appear here when scanning finishes."}
          </Typography>
        </Stack>
      </Paper>
    );
  }

  if (state.status === "failed") {
    return (
      <Paper variant="outlined" sx={{ p: { xs: 2, md: 3 } }}>
        <Stack spacing={2}>
          <Typography variant="h6" component="h2">
            Storage analysis unavailable
          </Typography>
          <Alert severity="error">{state.error}</Alert>
          <Typography variant="body2" color="text.secondary">
            Resolve the scan issue and run another scan to generate storage analysis.
          </Typography>
        </Stack>
      </Paper>
    );
  }

  return (
    <Stack spacing={2}>
      <AnalysisStatusHeader report={state.result} />
      <AnalysisNotice report={state.result} />
      {children(state.result)}
    </Stack>
  );
}
