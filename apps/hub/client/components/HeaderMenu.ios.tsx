import { router } from "expo-router";
import { Stack } from "expo-router/stack";
import { useAuth } from "../auth/AuthProvider";
import { useRefreshAll } from "../hooks/usePolling";
import { useSections } from "../hooks/useSections";
import { type ThemePreference, useTheme } from "../theme";

const { Menu, MenuAction } = Stack.Toolbar;

const APPEARANCES = [
  { value: "system", label: "System", icon: "circle.lefthalf.filled" },
  { value: "light", label: "Light", icon: "sun.max" },
  { value: "dark", label: "Dark", icon: "moon" },
] as const satisfies { value: ThemePreference; label: string; icon: string }[];

export function HeaderMenu() {
  const { state } = useAuth();
  const { status } = useSections();
  const { preference, setPreference } = useTheme();
  const refreshAll = useRefreshAll();
  const user = status?.user ?? (state.status === "signed-in" ? state.user : undefined);

  return (
    <Stack.Toolbar placement="right">
      <Menu
        icon="person.crop.circle"
        title={user?.name}
        accessibilityLabel={user ? `Account and settings for ${user.name}` : "Settings"}
      >
        {user && (
          <MenuAction icon="person.text.rectangle" onPress={() => router.navigate("/account")}>
            Account & Devices
          </MenuAction>
        )}
        {user && (
          <MenuAction icon="bell.badge" onPress={() => router.navigate("/account/alerts")}>
            Phone Alerts
          </MenuAction>
        )}
        {status?.capabilities?.admin && (
          <MenuAction
            icon="person.2.badge.gearshape"
            onPress={() => router.navigate("/account/admin")}
          >
            Family Access
          </MenuAction>
        )}
        <Menu title="Appearance" icon="circle.lefthalf.filled">
          {APPEARANCES.map(({ value, label, icon }) => (
            <MenuAction
              key={value}
              icon={icon}
              isOn={preference === value}
              onPress={() => setPreference(value)}
            >
              {label}
            </MenuAction>
          ))}
        </Menu>
        <MenuAction icon="arrow.clockwise" onPress={refreshAll}>
          Refresh All
        </MenuAction>
      </Menu>
    </Stack.Toolbar>
  );
}
