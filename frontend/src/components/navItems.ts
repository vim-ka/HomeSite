import { BarChart3, BatteryCharging, Droplets, Flame, Info, LayoutDashboard, ScrollText, Settings, Workflow } from "lucide-react";

/** Sidebar menu (all roles see every item; pages limit what a role may change). */
export const NAV_ITEMS = [
  { to: "/dashboard", key: "dashboard", icon: LayoutDashboard },
  { to: "/scheme", key: "scheme", icon: Workflow },
  { to: "/heating", key: "heating", icon: Flame },
  { to: "/water-supply", key: "waterSupply", icon: Droplets },
  { to: "/statistics", key: "statistics", icon: BarChart3 },
  { to: "/ups", key: "ups", icon: BatteryCharging },
  { to: "/events", key: "events", icon: ScrollText },
  { to: "/settings", key: "settings", icon: Settings },
  { to: "/about", key: "about", icon: Info },
] as const;
