import FolderOpenRoundedIcon from "@mui/icons-material/FolderOpenRounded";
import { FeatureEmptyState } from "../../components/FeatureEmptyState";

export function LargeFilesPage() {
  return (
    <FeatureEmptyState
      icon={FolderOpenRoundedIcon}
      title="No large files yet"
      description="After a directory scan, the largest files will be listed here with their sizes and locations."
      milestone="M3"
    />
  );
}
