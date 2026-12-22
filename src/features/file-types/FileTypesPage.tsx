import CategoryRoundedIcon from "@mui/icons-material/CategoryRounded";
import { FeatureEmptyState } from "../../components/FeatureEmptyState";

export function FileTypesPage() {
  return (
    <FeatureEmptyState
      icon={CategoryRoundedIcon}
      title="No file type breakdown yet"
      description="Scanned storage will be grouped by file extension so you can see which kinds of files use the most space."
      milestone="M3"
    />
  );
}
