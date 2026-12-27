import ChevronRightRoundedIcon from "@mui/icons-material/ChevronRightRounded";
import DarkModeRoundedIcon from "@mui/icons-material/DarkModeRounded";
import LightModeRoundedIcon from "@mui/icons-material/LightModeRounded";
import MenuRoundedIcon from "@mui/icons-material/MenuRounded";
import StorageRoundedIcon from "@mui/icons-material/StorageRounded";
import {
  Box,
  Divider,
  Drawer,
  IconButton,
  List,
  ListItem,
  ListItemButton,
  ListItemIcon,
  ListItemText,
  Stack,
  Tooltip,
  Typography,
} from "@mui/material";
import { useState } from "react";
import { useThemeMode } from "../theme/useThemeMode";
import { APP_SECTIONS, getAppSection, type AppSectionId } from "./navigation";

const DRAWER_WIDTH = 264;

interface SidebarProps {
  activeSectionId: AppSectionId;
  onNavigate: (sectionId: AppSectionId) => void;
}

function Sidebar({ activeSectionId, onNavigate }: SidebarProps) {
  return (
    <Box
      sx={{
        width: DRAWER_WIDTH,
        height: "100%",
        display: "flex",
        flexDirection: "column",
        bgcolor: "background.paper",
        borderRight: 1,
        borderColor: "divider",
      }}
    >
      <Stack direction="row" spacing={1.5} sx={{ px: 2.5, py: 2.5, alignItems: "center" }}>
        <Box
          sx={{
            width: 42,
            height: 42,
            borderRadius: 2,
            display: "grid",
            placeItems: "center",
            bgcolor: "primary.main",
            color: "primary.contrastText",
          }}
        >
          <StorageRoundedIcon />
        </Box>
        <Box>
          <Typography variant="h6" component="div" sx={{ fontWeight: 700 }}>
            DiskSage
          </Typography>
          <Typography variant="caption" color="text.secondary">
            Disk analysis utility
          </Typography>
        </Box>
      </Stack>

      <Divider />

      <Box component="nav" aria-label="Primary navigation" sx={{ px: 1.5, py: 1.5 }}>
        <List disablePadding>
          {APP_SECTIONS.map((section) => {
            const Icon = section.icon;
            const selected = section.id === activeSectionId;

            return (
              <ListItem key={section.id} disablePadding sx={{ mb: 0.5 }}>
                <ListItemButton
                  selected={selected}
                  onClick={() => onNavigate(section.id)}
                  aria-current={selected ? "page" : undefined}
                  sx={{
                    gap: 1.5,
                    px: 1.5,
                    py: 1,
                    "& .MuiListItemText-primary": {
                      fontSize: "0.875rem",
                      fontWeight: selected ? 600 : 500,
                    },
                  }}
                >
                  <ListItemIcon
                    sx={{
                      minWidth: 0,
                      color: selected ? "primary.main" : "text.secondary",
                    }}
                  >
                    <Icon fontSize="small" />
                  </ListItemIcon>
                  <ListItemText primary={section.label} />
                  {selected && <ChevronRightRoundedIcon fontSize="small" color="primary" />}
                </ListItemButton>
              </ListItem>
            );
          })}
        </List>
      </Box>

      <Box sx={{ mt: "auto", px: 2.5, py: 2, borderTop: 1, borderColor: "divider" }}>
        <Typography variant="caption" color="text.secondary">
          Local-first disk analysis
        </Typography>
      </Box>
    </Box>
  );
}

export function AppShell() {
  const [activeSectionId, setActiveSectionId] = useState<AppSectionId>("overview");
  const [mobileNavigationOpen, setMobileNavigationOpen] = useState(false);
  const { mode, toggleMode } = useThemeMode();
  const section = getAppSection(activeSectionId);
  const Page = section.page;
  const nextModeLabel = mode === "dark" ? "light" : "dark";

  function handleNavigate(sectionId: AppSectionId) {
    setActiveSectionId(sectionId);
    setMobileNavigationOpen(false);
  }

  return (
    <Box sx={{ height: "100vh", display: "flex", overflow: "hidden" }}>
      <Box component="aside" sx={{ display: { xs: "none", md: "block" }, flexShrink: 0 }}>
        <Sidebar activeSectionId={activeSectionId} onNavigate={handleNavigate} />
      </Box>

      <Drawer
        variant="temporary"
        open={mobileNavigationOpen}
        onClose={() => setMobileNavigationOpen(false)}
        ModalProps={{ keepMounted: true }}
        slotProps={{ paper: { sx: { width: DRAWER_WIDTH } } }}
      >
        <Sidebar activeSectionId={activeSectionId} onNavigate={handleNavigate} />
      </Drawer>

      <Box sx={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column" }}>
        <Box
          component="header"
          sx={{
            px: { xs: 2, md: 4 },
            py: 2,
            display: "flex",
            alignItems: "center",
            gap: 1.5,
            bgcolor: "background.paper",
            borderBottom: 1,
            borderColor: "divider",
          }}
        >
          <IconButton
            aria-label="Open navigation"
            onClick={() => setMobileNavigationOpen(true)}
            sx={{ display: { xs: "inline-flex", md: "none" } }}
          >
            <MenuRoundedIcon />
          </IconButton>
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <Typography variant="h5" component="h1" noWrap>
              {section.label}
            </Typography>
            <Typography variant="body2" color="text.secondary" noWrap>
              {section.description}
            </Typography>
          </Box>
          <Tooltip title={`Switch to ${nextModeLabel} theme`}>
            <IconButton
              aria-label={`Switch to ${nextModeLabel} theme`}
              onClick={toggleMode}
              color="inherit"
            >
              {mode === "dark" ? <LightModeRoundedIcon /> : <DarkModeRoundedIcon />}
            </IconButton>
          </Tooltip>
        </Box>

        <Box
          component="main"
          sx={{
            flex: 1,
            overflowY: "auto",
            px: { xs: 2, md: 4 },
            py: { xs: 2, md: 3 },
          }}
        >
          <Box sx={{ maxWidth: 1200, mx: "auto" }}>
            <Page />
          </Box>
        </Box>
      </Box>
    </Box>
  );
}
