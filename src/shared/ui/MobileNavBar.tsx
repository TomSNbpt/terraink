import {
  LocationIcon,
  ThemeIcon,
  LayoutIcon,
  LayersIcon,
  MarkersIcon,
  RouteIcon,
  DesignIcon,
  ColorIcon,
  SettingsIcon,
  PresetsIcon,
  DatabaseIcon,
} from "./Icons";

export type MobileTab =
  | "location"
  | "theme"
  | "layout"
  | "style"
  | "color"
  | "layers"
  | "markers"
  | "routes"
  | "presets"
  | "db"
  | "settings";

const tabs: {
  id: MobileTab;
  label: string;
  Icon: React.ComponentType<{ className?: string }>;
}[] = [
  { id: "location", label: "Location", Icon: LocationIcon },
  { id: "layout", label: "Layout", Icon: LayoutIcon },
  { id: "theme", label: "Theme", Icon: ThemeIcon },
  { id: "style", label: "Design", Icon: DesignIcon },
  { id: "color", label: "Color", Icon: ColorIcon },
  { id: "layers", label: "Layers", Icon: LayersIcon },
  { id: "markers", label: "Markers", Icon: MarkersIcon },
  { id: "routes", label: "Routes", Icon: RouteIcon },
  { id: "presets", label: "Products", Icon: PresetsIcon },
  { id: "db", label: "DB", Icon: DatabaseIcon },
];

interface MobileNavBarProps {
  activeTab: MobileTab;
  drawerOpen: boolean;
  isLocationVisible: boolean;
  onTabChange: (tab: MobileTab) => void;
}

export default function MobileNavBar({
  activeTab,
  drawerOpen,
  isLocationVisible,
  onTabChange,
}: MobileNavBarProps) {
  return (
    <div className="mobile-nav-wrapper">
      <nav className="mobile-nav" aria-label="Mobile navigation">
        <div className="mobile-nav-scroll-container">
          <div className="mobile-nav-tabs">
            {tabs.map(({ id, label, Icon }) => {
              const isLocationTab = id === "location";
              const isActive = isLocationTab
                ? isLocationVisible
                : drawerOpen && activeTab === id;
              return (
                <button
                  key={id}
                  type="button"
                  className={`mobile-nav-tab${isActive ? " is-active" : ""}`}
                  onClick={() => onTabChange(id)}
                  aria-current={!isLocationTab && activeTab === id ? "page" : undefined}
                  aria-pressed={isLocationTab ? isLocationVisible : undefined}
                >
                  <Icon className="mobile-nav-icon" />
                  <span className="mobile-nav-label">{label}</span>
                </button>
              );
            })}
          </div>
          <div className="mobile-nav-fade" aria-hidden="true" />
        </div>
      </nav>

      <button
        type="button"
        className={`mobile-nav-settings${
          drawerOpen && activeTab === "settings" ? " is-active" : ""
        }`}
        aria-label="Settings"
        aria-pressed={drawerOpen && activeTab === "settings"}
        onClick={() => onTabChange("settings")}
      >
        <SettingsIcon className="mobile-nav-settings-icon" />
      </button>
    </div>
  );
}
