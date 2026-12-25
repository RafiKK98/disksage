import FolderOpenRoundedIcon from "@mui/icons-material/FolderOpenRounded";
import { AnalysisStateBoundary } from "../analysis/AnalysisStateBoundary";
import { AnalysisSection, LargestFilesTable } from "../analysis/StorageAnalysisView";
import { formatCount } from "../analysis/format";

export function LargeFilesPage() {
  return (
    <AnalysisStateBoundary
      emptyIcon={FolderOpenRoundedIcon}
      emptyTitle="No large files yet"
      emptyDescription="Scan a folder from Overview to rank its largest files by size."
    >
      {(report) => {
        const { analysis } = report;
        const shown = analysis.largestFiles.length;

        return (
          <AnalysisSection
            key={report.scanId}
            title="Largest files"
            description={`Showing ${formatCount(shown)} file${shown === 1 ? "" : "s"} (up to 100) from ${formatCount(analysis.fileCount)} captured files. Search, sort, or change the page size to explore the list.`}
            headingComponent="h2"
          >
            <LargestFilesTable
              files={analysis.largestFiles}
              initialRowsPerPage={10}
              emptyMessage={
                analysis.fileCount === 0
                  ? "This scan captured no files."
                  : "No largest files were returned for this scan."
              }
            />
          </AnalysisSection>
        );
      }}
    </AnalysisStateBoundary>
  );
}
