import ContentCopyRoundedIcon from "@mui/icons-material/ContentCopyRounded";
import { FeatureEmptyState } from "../../components/FeatureEmptyState";

export function DuplicatesPage() {
  return (
    <FeatureEmptyState
      icon={ContentCopyRoundedIcon}
      title="No duplicate groups yet"
      description="Duplicate candidates will be confirmed with content hashing and shown here for review."
      milestone="M4"
    />
  );
}
