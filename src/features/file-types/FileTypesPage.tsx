import CategoryRoundedIcon from "@mui/icons-material/CategoryRounded";
import { Stack } from "@mui/material";
import { AnalysisStateBoundary } from "../analysis/AnalysisStateBoundary";
import {
  AnalysisSection,
  CategoryBreakdown,
  ExtensionUsageTable,
} from "../analysis/StorageAnalysisView";

export function FileTypesPage() {
  return (
    <AnalysisStateBoundary
      emptyIcon={CategoryRoundedIcon}
      emptyTitle="No file type breakdown yet"
      emptyDescription="Scan a folder from Overview to see storage grouped by file category and extension."
    >
      {(report) => {
        const { analysis } = report;

        return (
          <Stack key={report.scanId} spacing={2}>
            <AnalysisSection
              title="Storage by file category"
              description="Bytes and file counts grouped into broad file categories."
              headingComponent="h2"
            >
              <CategoryBreakdown
                categories={analysis.categories}
                totalBytes={analysis.totalBytes}
              />
            </AnalysisSection>

            <AnalysisSection
              title="Top extensions"
              description="Extensions are normalized to lowercase. Extensionless files are grouped separately as No extension. Up to 20 extensions are ranked by total bytes."
              headingComponent="h2"
            >
              <ExtensionUsageTable
                extensions={analysis.topExtensions}
                totalBytes={analysis.totalBytes}
                initialRowsPerPage={10}
              />
            </AnalysisSection>
          </Stack>
        );
      }}
    </AnalysisStateBoundary>
  );
}
