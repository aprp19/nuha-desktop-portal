import {
  AppWindow, BookOpen, Briefcase, ChartColumn, Clock, FileText, LifeBuoy, Package,
  SquareKanban, Users, Wallet, type LucideIcon,
} from "lucide-react";

const icons: Record<string, LucideIcon> = {
  book: BookOpen, briefcase: Briefcase, chart: ChartColumn, clock: Clock, file: FileText,
  lifebuoy: LifeBuoy, package: Package, kanban: SquareKanban, users: Users, wallet: Wallet,
};

// Unknown names from the backend fall back to a generic icon.
export function AppIcon({ name }: { name: string }) {
  const Icon = Object.prototype.hasOwnProperty.call(icons, name) ? icons[name] : AppWindow;
  return <Icon />;
}
