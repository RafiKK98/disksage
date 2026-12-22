import StorageRoundedIcon from "@mui/icons-material/StorageRounded";
import { Box, CssBaseline, Paper, Stack, Typography } from "@mui/material";
import { ThemeProvider } from "@mui/material/styles";
import { theme } from "../theme/theme";

function App() {
  return (
    <ThemeProvider theme={theme}>
      <CssBaseline />
      <Box
        component="main"
        sx={{
          minHeight: "100vh",
          display: "grid",
          placeItems: "center",
          p: 3,
        }}
      >
        <Paper
          elevation={0}
          sx={{
            p: 4,
            width: "100%",
            maxWidth: 480,
            textAlign: "center",
            border: 1,
            borderColor: "divider",
          }}
        >
          <Stack spacing={1.5} sx={{ alignItems: "center" }}>
            <StorageRoundedIcon color="primary" sx={{ fontSize: 48 }} />
            <Typography variant="h4" component="h1" sx={{ fontWeight: 700 }}>
              DiskSage
            </Typography>
            <Typography variant="body1" color="text.secondary">
              Desktop disk analysis foundation.
            </Typography>
          </Stack>
        </Paper>
      </Box>
    </ThemeProvider>
  );
}

export default App;
