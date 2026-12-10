import {
  AppWindow, BookOpen, Briefcase, ChartColumn, Clock, FileSpreadsheet, FileText, Hospital, LifeBuoy, Package,
  SquareKanban, Users, Wallet, type LucideIcon,
} from "lucide-react";

const icons: Record<string, LucideIcon> = {
  book: BookOpen, briefcase: Briefcase, chart: ChartColumn, clock: Clock, file: FileText,
  hospital: Hospital, spreadsheet: FileSpreadsheet,
  lifebuoy: LifeBuoy, package: Package, kanban: SquareKanban, users: Users, wallet: Wallet,
};

// Unknown names from the backend fall back to a generic icon.
// The vault stores Iconify-style names such as "lucide:hospital" or "mdi:google-spreadsheet".
function iconKey(name: string) {
  const key = name.slice(name.indexOf(":") + 1).toLowerCase();
  return key.includes("spreadsheet") ? "spreadsheet" : key;
}

export function AppIcon({ name }: { name: string }) {
  const key = iconKey(name);
  const Icon = Object.prototype.hasOwnProperty.call(icons, key) ? icons[key] : AppWindow;
  return <Icon />;
}
