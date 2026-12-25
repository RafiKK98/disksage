import type { SvgIconProps } from "@mui/material/SvgIcon";
import { Box, Chip, Paper, Stack, Typography } from "@mui/material";
import type { ComponentType } from "react";

interface FeatureEmptyStateProps {
  icon: ComponentType<SvgIconProps>;
  title: string;
  description: string;
  milestone?: string;
}

export function FeatureEmptyState({
  icon: Icon,
  title,
  description,
  milestone,
}: FeatureEmptyStateProps) {
  return (
    <Paper
      variant="outlined"
      sx={{
        minHeight: 320,
        p: { xs: 3, md: 5 },
        display: "grid",
        placeItems: "center",
        textAlign: "center",
      }}
    >
      <Stack spacing={2} sx={{ maxWidth: 480, alignItems: "center" }}>
        <Box
          sx={{
            width: 64,
            height: 64,
            borderRadius: 3,
            display: "grid",
            placeItems: "center",
            bgcolor: "action.hover",
            color: "text.secondary",
          }}
        >
          <Icon sx={{ fontSize: 32 }} />
        </Box>
        <Typography variant="h5" component="h2">
          {title}
        </Typography>
        <Typography variant="body2" color="text.secondary">
          {description}
        </Typography>
        {milestone && <Chip size="small" variant="outlined" label={`Planned for ${milestone}`} />}
      </Stack>
    </Paper>
  );
}
