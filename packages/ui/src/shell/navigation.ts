import { Activity, BookOpen, CalendarClock, Cable, ClipboardCheck, Settings2, Terminal } from "lucide-react";

export const workspaces = [
  { to: "/approvals", label: "Approvals", description: "Review pending agent decisions", icon: ClipboardCheck },
  { to: "/runs", label: "Activity", description: "Inspect live and recent runs", icon: Activity },
  { to: "/console", label: "Console", description: "Start or steer an agent session", icon: Terminal },
  { to: "/skills", label: "Skills", description: "Browse and author skills", icon: BookOpen },
  { to: "/routines", label: "Routines", description: "Build playbooks and schedules", icon: CalendarClock },
  { to: "/plugins", label: "Plugins", description: "Manage capabilities and budgets", icon: Cable },
  { to: "/settings", label: "Settings", description: "Manage daemon access", icon: Settings2 },
] as const;
