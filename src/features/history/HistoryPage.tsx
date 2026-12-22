import HistoryRoundedIcon from "@mui/icons-material/HistoryRounded";
import { FeatureEmptyState } from "../../components/FeatureEmptyState";

export function HistoryPage() {
  return (
    <FeatureEmptyState
      icon={HistoryRoundedIcon}
      title="No scan history yet"
      description="Completed scan summaries will be stored locally and made available here for comparison."
      milestone="M6"
    />
  );
}
