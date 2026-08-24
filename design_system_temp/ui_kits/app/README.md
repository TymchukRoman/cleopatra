# Cleopatra App — UI kit

Interactive recreation of the Cleopatra app (fictional premium SaaS: contracts, treasury, council). `index.html` is a click-through: login → dashboard (stats, chart, oracle frame, contracts table) → settings (profile / notifications / billing tabs, danger-zone modal). Stub routes show EmptyState.

Files: `icons.jsx` (shared 24px stroke icon set, window.ClpIcons), `AppShell.jsx` (SideNav + TopBar chrome), `LoginScreen.jsx`, `DashboardScreen.jsx`, `SettingsScreen.jsx`. All screens compose the design-system primitives from `window.CleopatraDesignSystem_e9996c` — no re-implemented components.
