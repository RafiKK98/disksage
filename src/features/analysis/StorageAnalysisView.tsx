import {
  Alert,
  Box,
  Chip,
  LinearProgress,
  Paper,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TablePagination,
  TableRow,
  TableSortLabel,
  TextField,
  Typography,
} from "@mui/material";
import { useMemo, useState, type ReactNode } from "react";
import type {
  ExtensionUsage,
  FileCategory,
  FileCategoryUsage,
  LargestDirectory,
  LargestFile,
  StorageAnalysis,
} from "../../api/scanner";
import {
  categoryLabel,
  extensionLabel,
  formatBytes,
  formatCount,
  formatModifiedTime,
  formatPercentage,
  sharePercent,
} from "./format";

type SortDirection = "asc" | "desc";
type SortValue = string | number | null;

interface SortState<Key extends string> {
  key: Key;
  direction: SortDirection;
}

const CATEGORY_COLORS: Record<FileCategory, string> = {
  documents: "primary.main",
  images: "success.main",
  videos: "secondary.main",
  audio: "info.main",
  archives: "warning.main",
  code: "primary.dark",
  applications: "secondary.dark",
  other: "text.disabled",
};

function compareValues(left: SortValue, right: SortValue): number {
  if (left === right) {
    return 0;
  }

  if (left === null) {
    return 1;
  }

  if (right === null) {
    return -1;
  }

  if (typeof left === "number" && typeof right === "number") {
    return left - right;
  }

  return String(left).localeCompare(String(right), "en", {
    numeric: true,
    sensitivity: "base",
  });
}

function directedCompare(result: number, direction: SortDirection): number {
  return direction === "asc" ? result : -result;
}

function matchesSearch(query: string, fields: Array<string | null>): boolean {
  const normalized = query.trim().toLowerCase();
  if (normalized.length === 0) {
    return true;
  }

  return fields.some((field) => field !== null && field.toLowerCase().includes(normalized));
}

function toggleSort<Key extends string>(
  current: SortState<Key>,
  key: Key,
  defaultDirection: SortDirection,
): SortState<Key> {
  if (current.key === key) {
    return { key, direction: current.direction === "asc" ? "desc" : "asc" };
  }

  return { key, direction: defaultDirection };
}

function shouldShowPagination(count: number): boolean {
  return count > 5;
}

interface AnalysisSectionProps {
  title: string;
  description?: string;
  headingComponent?: "h2" | "h3";
  children: ReactNode;
}

export function AnalysisSection({
  title,
  description,
  headingComponent = "h2",
  children,
}: AnalysisSectionProps) {
  return (
    <Paper variant="outlined" sx={{ p: { xs: 2, md: 2.5 } }}>
      <Stack spacing={2}>
        <Box>
          <Typography variant="h6" component={headingComponent}>
            {title}
          </Typography>
          {description && (
            <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
              {description}
            </Typography>
          )}
        </Box>
        {children}
      </Stack>
    </Paper>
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

export function StorageSummaryGrid({ analysis }: { analysis: StorageAnalysis }) {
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
      <SummaryMetric label="Total size" value={formatBytes(analysis.totalBytes)} />
      <SummaryMetric label="Files" value={formatCount(analysis.fileCount)} />
      <SummaryMetric label="Folders" value={formatCount(analysis.directoryCount)} />
      <SummaryMetric label="Zero-byte files" value={formatCount(analysis.zeroByteFileCount)} />
    </Box>
  );
}

interface CategoryBreakdownProps {
  categories: FileCategoryUsage[];
  totalBytes: number;
}

export function CategoryBreakdown({ categories, totalBytes }: CategoryBreakdownProps) {
  if (categories.length === 0) {
    return <Alert severity="info">No file category data was captured for this scan.</Alert>;
  }

  return (
    <Stack spacing={2}>
      {categories.map((usage) => {
        const percentage = sharePercent(usage.totalBytes, totalBytes);
        const label = categoryLabel(usage.category);

        return (
          <Box key={usage.category}>
            <Stack
              direction={{ xs: "column", sm: "row" }}
              spacing={0.5}
              sx={{ justifyContent: "space-between", mb: 0.75 }}
            >
              <Typography variant="body2" sx={{ fontWeight: 600 }}>
                {label}
              </Typography>
              <Typography variant="body2" color="text.secondary">
                {formatBytes(usage.totalBytes)} · {formatCount(usage.fileCount)} file
                {usage.fileCount === 1 ? "" : "s"} · {formatPercentage(percentage)}
              </Typography>
            </Stack>
            <LinearProgress
              variant="determinate"
              value={Math.min(100, Math.max(0, percentage))}
              aria-label={`${label} storage share`}
              sx={{
                height: 10,
                borderRadius: 1,
                bgcolor: "action.hover",
                "& .MuiLinearProgress-bar": {
                  bgcolor: CATEGORY_COLORS[usage.category],
                  borderRadius: 1,
                },
              }}
            />
          </Box>
        );
      })}
    </Stack>
  );
}

type ExtensionSortKey = "extension" | "category" | "fileCount" | "totalBytes";

function extensionSortValue(usage: ExtensionUsage, key: ExtensionSortKey): SortValue {
  switch (key) {
    case "extension":
      return extensionLabel(usage.extension);
    case "category":
      return categoryLabel(usage.category);
    case "fileCount":
      return usage.fileCount;
    case "totalBytes":
      return usage.totalBytes;
  }
}

interface ExtensionUsageTableProps {
  extensions: ExtensionUsage[];
  totalBytes: number;
  initialRowsPerPage?: number;
}

export function ExtensionUsageTable({
  extensions,
  totalBytes,
  initialRowsPerPage = 5,
}: ExtensionUsageTableProps) {
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<SortState<ExtensionSortKey>>({
    key: "totalBytes",
    direction: "desc",
  });
  const [page, setPage] = useState(0);
  const [rowsPerPage, setRowsPerPage] = useState(initialRowsPerPage);

  const sorted = useMemo(() => {
    const filtered = extensions.filter((usage) =>
      matchesSearch(query, [
        extensionLabel(usage.extension),
        usage.extension,
        categoryLabel(usage.category),
      ]),
    );

    return filtered.sort((left, right) => {
      const primary = directedCompare(
        compareValues(extensionSortValue(left, sort.key), extensionSortValue(right, sort.key)),
        sort.direction,
      );
      if (primary !== 0) {
        return primary;
      }

      return compareValues(extensionLabel(left.extension), extensionLabel(right.extension));
    });
  }, [extensions, query, sort]);

  const visible = sorted.slice(page * rowsPerPage, page * rowsPerPage + rowsPerPage);

  function handleSort(key: ExtensionSortKey) {
    setSort((current) =>
      toggleSort(current, key, key === "fileCount" || key === "totalBytes" ? "desc" : "asc"),
    );
    setPage(0);
  }

  if (extensions.length === 0) {
    return <Alert severity="info">No extension data was captured for this scan.</Alert>;
  }

  return (
    <Stack spacing={1.5}>
      <TextField
        size="small"
        label="Search extensions"
        placeholder="Extension or category"
        value={query}
        onChange={(event) => {
          setQuery(event.target.value);
          setPage(0);
        }}
        sx={{ maxWidth: 360 }}
      />
      <TableContainer
        sx={{ border: 1, borderColor: "divider", borderRadius: 2, overflowX: "auto" }}
      >
        <Table size="small" aria-label="Top file extensions">
          <TableHead>
            <TableRow>
              <TableCell sortDirection={sort.key === "extension" ? sort.direction : false}>
                <TableSortLabel
                  active={sort.key === "extension"}
                  direction={sort.key === "extension" ? sort.direction : "asc"}
                  onClick={() => handleSort("extension")}
                >
                  Extension
                </TableSortLabel>
              </TableCell>
              <TableCell sortDirection={sort.key === "category" ? sort.direction : false}>
                <TableSortLabel
                  active={sort.key === "category"}
                  direction={sort.key === "category" ? sort.direction : "asc"}
                  onClick={() => handleSort("category")}
                >
                  Category
                </TableSortLabel>
              </TableCell>
              <TableCell
                align="right"
                sortDirection={sort.key === "fileCount" ? sort.direction : false}
              >
                <TableSortLabel
                  active={sort.key === "fileCount"}
                  direction={sort.key === "fileCount" ? sort.direction : "asc"}
                  onClick={() => handleSort("fileCount")}
                >
                  Files
                </TableSortLabel>
              </TableCell>
              <TableCell
                align="right"
                sortDirection={sort.key === "totalBytes" ? sort.direction : false}
              >
                <TableSortLabel
                  active={sort.key === "totalBytes"}
                  direction={sort.key === "totalBytes" ? sort.direction : "asc"}
                  onClick={() => handleSort("totalBytes")}
                >
                  Size
                </TableSortLabel>
              </TableCell>
              <TableCell align="right">Share</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {visible.length === 0 ? (
              <TableRow>
                <TableCell colSpan={5} align="center" sx={{ color: "text.secondary", py: 3 }}>
                  No extensions match this search.
                </TableCell>
              </TableRow>
            ) : (
              visible.map((usage) => (
                <TableRow key={usage.extension ?? "__no_extension__"} hover>
                  <TableCell sx={{ fontWeight: 600 }}>{extensionLabel(usage.extension)}</TableCell>
                  <TableCell>{categoryLabel(usage.category)}</TableCell>
                  <TableCell align="right">{formatCount(usage.fileCount)}</TableCell>
                  <TableCell align="right">{formatBytes(usage.totalBytes)}</TableCell>
                  <TableCell align="right">
                    {formatPercentage(sharePercent(usage.totalBytes, totalBytes))}
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </TableContainer>
      {shouldShowPagination(sorted.length) && (
        <TablePagination
          component="div"
          count={sorted.length}
          page={page}
          rowsPerPage={rowsPerPage}
          rowsPerPageOptions={[5, 10, 20]}
          onPageChange={(_, nextPage) => setPage(nextPage)}
          onRowsPerPageChange={(event) => {
            setRowsPerPage(Number(event.target.value));
            setPage(0);
          }}
          labelRowsPerPage="Rows per page:"
        />
      )}
    </Stack>
  );
}

type FileSortKey = "name" | "category" | "extension" | "sizeBytes" | "modifiedAtMs";

function fileSortValue(file: LargestFile, key: FileSortKey): SortValue {
  switch (key) {
    case "name":
      return file.name;
    case "category":
      return categoryLabel(file.category);
    case "extension":
      return extensionLabel(file.extension);
    case "sizeBytes":
      return file.sizeBytes;
    case "modifiedAtMs":
      return file.modifiedAtMs;
  }
}

interface LargestFilesTableProps {
  files: LargestFile[];
  initialRowsPerPage?: number;
  emptyMessage?: string;
}

export function LargestFilesTable({
  files,
  initialRowsPerPage = 10,
  emptyMessage = "No files were captured for this scan.",
}: LargestFilesTableProps) {
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<SortState<FileSortKey>>({
    key: "sizeBytes",
    direction: "desc",
  });
  const [page, setPage] = useState(0);
  const [rowsPerPage, setRowsPerPage] = useState(initialRowsPerPage);

  const sorted = useMemo(() => {
    const filtered = files.filter((file) =>
      matchesSearch(query, [
        file.name,
        file.relativePath,
        categoryLabel(file.category),
        extensionLabel(file.extension),
        file.extension,
      ]),
    );

    return filtered.sort((left, right) => {
      const primary = directedCompare(
        compareValues(fileSortValue(left, sort.key), fileSortValue(right, sort.key)),
        sort.direction,
      );
      if (primary !== 0) {
        return primary;
      }

      return compareValues(left.relativePath, right.relativePath);
    });
  }, [files, query, sort]);

  const visible = sorted.slice(page * rowsPerPage, page * rowsPerPage + rowsPerPage);

  function handleSort(key: FileSortKey) {
    setSort((current) =>
      toggleSort(current, key, key === "sizeBytes" || key === "modifiedAtMs" ? "desc" : "asc"),
    );
    setPage(0);
  }

  if (files.length === 0) {
    return <Alert severity="info">{emptyMessage}</Alert>;
  }

  return (
    <Stack spacing={1.5}>
      <TextField
        size="small"
        label="Search largest files"
        placeholder="Name, path, category, or extension"
        value={query}
        onChange={(event) => {
          setQuery(event.target.value);
          setPage(0);
        }}
        sx={{ maxWidth: 420 }}
      />
      <TableContainer
        sx={{ border: 1, borderColor: "divider", borderRadius: 2, overflowX: "auto" }}
      >
        <Table size="small" aria-label="Largest files">
          <TableHead>
            <TableRow>
              <TableCell sortDirection={sort.key === "name" ? sort.direction : false}>
                <TableSortLabel
                  active={sort.key === "name"}
                  direction={sort.key === "name" ? sort.direction : "asc"}
                  onClick={() => handleSort("name")}
                >
                  File
                </TableSortLabel>
              </TableCell>
              <TableCell sortDirection={sort.key === "category" ? sort.direction : false}>
                <TableSortLabel
                  active={sort.key === "category"}
                  direction={sort.key === "category" ? sort.direction : "asc"}
                  onClick={() => handleSort("category")}
                >
                  Category
                </TableSortLabel>
              </TableCell>
              <TableCell sortDirection={sort.key === "extension" ? sort.direction : false}>
                <TableSortLabel
                  active={sort.key === "extension"}
                  direction={sort.key === "extension" ? sort.direction : "asc"}
                  onClick={() => handleSort("extension")}
                >
                  Extension
                </TableSortLabel>
              </TableCell>
              <TableCell
                align="right"
                sortDirection={sort.key === "sizeBytes" ? sort.direction : false}
              >
                <TableSortLabel
                  active={sort.key === "sizeBytes"}
                  direction={sort.key === "sizeBytes" ? sort.direction : "asc"}
                  onClick={() => handleSort("sizeBytes")}
                >
                  Size
                </TableSortLabel>
              </TableCell>
              <TableCell sortDirection={sort.key === "modifiedAtMs" ? sort.direction : false}>
                <TableSortLabel
                  active={sort.key === "modifiedAtMs"}
                  direction={sort.key === "modifiedAtMs" ? sort.direction : "asc"}
                  onClick={() => handleSort("modifiedAtMs")}
                >
                  Modified
                </TableSortLabel>
              </TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {visible.length === 0 ? (
              <TableRow>
                <TableCell colSpan={5} align="center" sx={{ color: "text.secondary", py: 3 }}>
                  No files match this search.
                </TableCell>
              </TableRow>
            ) : (
              visible.map((file, index) => (
                <TableRow key={`${file.relativePath}-${index}`} hover>
                  <TableCell sx={{ minWidth: 200 }}>
                    <Typography variant="body2" sx={{ fontWeight: 600, wordBreak: "break-word" }}>
                      {file.name}
                    </Typography>
                    <Typography
                      variant="caption"
                      color="text.secondary"
                      sx={{ wordBreak: "break-word" }}
                    >
                      {file.relativePath}
                    </Typography>
                  </TableCell>
                  <TableCell>
                    <Chip size="small" variant="outlined" label={categoryLabel(file.category)} />
                  </TableCell>
                  <TableCell>{extensionLabel(file.extension)}</TableCell>
                  <TableCell align="right" sx={{ whiteSpace: "nowrap" }}>
                    {formatBytes(file.sizeBytes)}
                  </TableCell>
                  <TableCell sx={{ whiteSpace: "nowrap" }}>
                    {formatModifiedTime(file.modifiedAtMs)}
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </TableContainer>
      {shouldShowPagination(sorted.length) && (
        <TablePagination
          component="div"
          count={sorted.length}
          page={page}
          rowsPerPage={rowsPerPage}
          rowsPerPageOptions={[5, 10, 25]}
          onPageChange={(_, nextPage) => setPage(nextPage)}
          onRowsPerPageChange={(event) => {
            setRowsPerPage(Number(event.target.value));
            setPage(0);
          }}
          labelRowsPerPage="Rows per page:"
        />
      )}
    </Stack>
  );
}

type DirectorySortKey = "relativePath" | "fileCount" | "totalBytes";

function directorySortValue(directory: LargestDirectory, key: DirectorySortKey): SortValue {
  switch (key) {
    case "relativePath":
      return directory.relativePath;
    case "fileCount":
      return directory.fileCount;
    case "totalBytes":
      return directory.totalBytes;
  }
}

interface LargestDirectoriesTableProps {
  directories: LargestDirectory[];
  totalBytes: number;
  initialRowsPerPage?: number;
}

export function LargestDirectoriesTable({
  directories,
  totalBytes,
  initialRowsPerPage = 10,
}: LargestDirectoriesTableProps) {
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<SortState<DirectorySortKey>>({
    key: "totalBytes",
    direction: "desc",
  });
  const [page, setPage] = useState(0);
  const [rowsPerPage, setRowsPerPage] = useState(initialRowsPerPage);

  const sorted = useMemo(() => {
    const filtered = directories.filter((directory) =>
      matchesSearch(query, [directory.relativePath]),
    );

    return filtered.sort((left, right) => {
      const primary = directedCompare(
        compareValues(directorySortValue(left, sort.key), directorySortValue(right, sort.key)),
        sort.direction,
      );
      if (primary !== 0) {
        return primary;
      }

      return compareValues(left.relativePath, right.relativePath);
    });
  }, [directories, query, sort]);

  const visible = sorted.slice(page * rowsPerPage, page * rowsPerPage + rowsPerPage);

  function handleSort(key: DirectorySortKey) {
    setSort((current) =>
      toggleSort(current, key, key === "fileCount" || key === "totalBytes" ? "desc" : "asc"),
    );
    setPage(0);
  }

  if (directories.length === 0) {
    return (
      <Alert severity="info">
        No subdirectories with captured files are available for this scan.
      </Alert>
    );
  }

  return (
    <Stack spacing={1.5}>
      <TextField
        size="small"
        label="Search directories"
        placeholder="Folder path"
        value={query}
        onChange={(event) => {
          setQuery(event.target.value);
          setPage(0);
        }}
        sx={{ maxWidth: 360 }}
      />
      <TableContainer
        sx={{ border: 1, borderColor: "divider", borderRadius: 2, overflowX: "auto" }}
      >
        <Table size="small" aria-label="Largest directories">
          <TableHead>
            <TableRow>
              <TableCell sortDirection={sort.key === "relativePath" ? sort.direction : false}>
                <TableSortLabel
                  active={sort.key === "relativePath"}
                  direction={sort.key === "relativePath" ? sort.direction : "asc"}
                  onClick={() => handleSort("relativePath")}
                >
                  Folder
                </TableSortLabel>
              </TableCell>
              <TableCell
                align="right"
                sortDirection={sort.key === "fileCount" ? sort.direction : false}
              >
                <TableSortLabel
                  active={sort.key === "fileCount"}
                  direction={sort.key === "fileCount" ? sort.direction : "asc"}
                  onClick={() => handleSort("fileCount")}
                >
                  Files
                </TableSortLabel>
              </TableCell>
              <TableCell
                align="right"
                sortDirection={sort.key === "totalBytes" ? sort.direction : false}
              >
                <TableSortLabel
                  active={sort.key === "totalBytes"}
                  direction={sort.key === "totalBytes" ? sort.direction : "asc"}
                  onClick={() => handleSort("totalBytes")}
                >
                  Size
                </TableSortLabel>
              </TableCell>
              <TableCell align="right">Share</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {visible.length === 0 ? (
              <TableRow>
                <TableCell colSpan={4} align="center" sx={{ color: "text.secondary", py: 3 }}>
                  No directories match this search.
                </TableCell>
              </TableRow>
            ) : (
              visible.map((directory) => (
                <TableRow key={directory.relativePath} hover>
                  <TableCell sx={{ fontWeight: 600, wordBreak: "break-word" }}>
                    {directory.relativePath}
                  </TableCell>
                  <TableCell align="right">{formatCount(directory.fileCount)}</TableCell>
                  <TableCell align="right" sx={{ whiteSpace: "nowrap" }}>
                    {formatBytes(directory.totalBytes)}
                  </TableCell>
                  <TableCell align="right">
                    {formatPercentage(sharePercent(directory.totalBytes, totalBytes))}
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </TableContainer>
      {shouldShowPagination(sorted.length) && (
        <TablePagination
          component="div"
          count={sorted.length}
          page={page}
          rowsPerPage={rowsPerPage}
          rowsPerPageOptions={[5, 10, 25]}
          onPageChange={(_, nextPage) => setPage(nextPage)}
          onRowsPerPageChange={(event) => {
            setRowsPerPage(Number(event.target.value));
            setPage(0);
          }}
          labelRowsPerPage="Rows per page:"
        />
      )}
    </Stack>
  );
}

export function StorageAnalysisOverview({ analysis }: { analysis: StorageAnalysis }) {
  if (analysis.fileCount === 0) {
    return (
      <Stack spacing={2}>
        <Alert severity="info">
          This scan captured no files, so there is no storage breakdown to display.
        </Alert>
        <AnalysisSection title="Storage summary" headingComponent="h2">
          <StorageSummaryGrid analysis={analysis} />
        </AnalysisSection>
      </Stack>
    );
  }

  return (
    <Stack spacing={2}>
      <AnalysisSection
        title="Storage summary"
        description="Totals calculated once from the completed scan report."
        headingComponent="h2"
      >
        <StorageSummaryGrid analysis={analysis} />
      </AnalysisSection>

      <Box
        sx={{
          display: "grid",
          gap: 2,
          gridTemplateColumns: { xs: "1fr", lg: "repeat(2, minmax(0, 1fr))" },
        }}
      >
        <AnalysisSection
          title="Storage by file category"
          description="Bytes and file counts grouped into broad file categories."
          headingComponent="h3"
        >
          <CategoryBreakdown categories={analysis.categories} totalBytes={analysis.totalBytes} />
        </AnalysisSection>

        <AnalysisSection
          title="Top extensions"
          description="Up to 20 extensions ranked by total bytes."
          headingComponent="h3"
        >
          <ExtensionUsageTable
            extensions={analysis.topExtensions}
            totalBytes={analysis.totalBytes}
            initialRowsPerPage={5}
          />
        </AnalysisSection>
      </Box>

      <AnalysisSection
        title="Largest files"
        description="Up to 100 files ranked by size. Search, sort, or page through the list."
        headingComponent="h3"
      >
        <LargestFilesTable files={analysis.largestFiles} initialRowsPerPage={5} />
      </AnalysisSection>

      <AnalysisSection
        title="Largest directories"
        description="Up to 50 subdirectories ranked by recursive size; the scan root is shown in the summary."
        headingComponent="h3"
      >
        <LargestDirectoriesTable
          directories={analysis.largestDirectories}
          totalBytes={analysis.totalBytes}
          initialRowsPerPage={5}
        />
      </AnalysisSection>
    </Stack>
  );
}
