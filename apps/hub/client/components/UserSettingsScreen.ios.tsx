import {
  Button,
  Form,
  Host,
  LabeledContent,
  Picker,
  ProgressView,
  Section,
  Text,
} from "@expo/ui/swift-ui";
import { disabled, foregroundStyle, tag } from "@expo/ui/swift-ui/modifiers";
import { Redirect, useLocalSearchParams } from "expo-router";
import { Stack } from "expo-router/stack";
import { Linking } from "react-native";
import type { PluginAccessLevel, UserPermissionOverrides } from "../../server/types.js";
import { useAdminOverview, useUserActions } from "../hooks/useAdmin";
import { useHub } from "../hooks/useHub";
import { useSections } from "../hooks/useSections";
import { accessLevelLabel, groupPlugins, resolveInheritedPluginLevel } from "../lib/admin";
import { confirmDestructive } from "../lib/confirm.ios";
import { formatTimeAgo } from "../lib/format";
import { findPluginLabel, findPluginSection } from "../plugin";
import { SECTIONS } from "../sections";
import { CloseButton } from "./CloseButton.ios";

type PluginOverrideChoice = "inherit" | PluginAccessLevel;
type BoolOverrideChoice = "inherit" | "on" | "off";

const secondary = foregroundStyle({ type: "hierarchical", style: "secondary" });

function toBoolChoice(value: boolean | undefined): BoolOverrideChoice {
  if (value === undefined) return "inherit";
  return value ? "on" : "off";
}

function fromBoolChoice(choice: BoolOverrideChoice): boolean | undefined {
  if (choice === "inherit") return undefined;
  return choice === "on";
}

export function UserSettingsScreen() {
  const { id: rawId } = useLocalSearchParams<{ id: string }>();
  const userId = typeof rawId === "string" ? decodeURIComponent(rawId) : "";
  const { user: currentUser } = useHub();
  const { status } = useSections();
  const isAdmin = status?.capabilities?.admin;
  const { overview, error, saving, load, saveUserOverrides } = useAdminOverview(isAdmin !== false);
  const { busyId, toggleDisabled, signOutDevices } = useUserActions(load);

  if (status && !isAdmin) return <Redirect href="/settings" />;

  const user = overview?.users.find((candidate) => candidate.id === userId);

  const renderForm = () => {
    if (!overview) {
      return (
        <Section>
          {error ? (
            <>
              <Text modifiers={[foregroundStyle("red")]}>{error}</Text>
              <Button label="Try Again" onPress={() => void load()} />
            </>
          ) : (
            <ProgressView />
          )}
        </Section>
      );
    }

    if (!user) {
      return (
        <Section>
          <Text modifiers={[secondary]}>This user account could not be found.</Text>
        </Section>
      );
    }

    const isSelf = user.id === currentUser?.id;
    const isUserAdmin = user.role === "admin";
    const isDisabled = Boolean(user.disabledAt);
    const busy = busyId === user.id;
    const overrides: UserPermissionOverrides = overview.userOverrides[user.id] ?? {};
    const hasAnyOverride =
      Object.keys(overrides.plugins ?? {}).length > 0 ||
      overrides.showSystemSection !== undefined ||
      overrides.showActivity !== undefined ||
      overrides.allowSpeech !== undefined;

    const updateOverrides = (next: UserPermissionOverrides, message?: string) =>
      void saveUserOverrides(user.id, next, message);

    const setPluginChoice = (pluginId: string, choice: PluginOverrideChoice) => {
      const plugins = { ...overrides.plugins };
      if (choice === "inherit") delete plugins[pluginId];
      else plugins[pluginId] = choice;
      updateOverrides({ ...overrides, plugins });
    };

    return (
      <>
        <Section title="Account" footer={<Text>Group membership is managed in Pocket ID.</Text>}>
          {user.email && (
            <LabeledContent label="Email">
              <Text modifiers={[secondary]}>{user.email}</Text>
            </LabeledContent>
          )}
          <LabeledContent label="Role">
            <Text>{isUserAdmin ? "Admin" : user.groups.join(", ") || "Default"}</Text>
          </LabeledContent>
          <LabeledContent label="Active Devices">
            <Text>{String(user.activeSessionCount)}</Text>
          </LabeledContent>
          {user.lastSeenAt && (
            <LabeledContent label="Last Active">
              <Text modifiers={[secondary]}>{formatTimeAgo(user.lastSeenAt)}</Text>
            </LabeledContent>
          )}
          {overview.oidcIssuer && (
            <Button
              label="Open Pocket ID"
              systemImage="arrow.up.right.square"
              onPress={() => void Linking.openURL(overview.oidcIssuer ?? "")}
            />
          )}
        </Section>

        <Section modifiers={[disabled(busy)]}>
          <Button
            label="Sign Out Devices"
            systemImage="rectangle.portrait.and.arrow.right"
            modifiers={[disabled(user.activeSessionCount === 0)]}
            onPress={() =>
              confirmDestructive(
                `Sign out ${user.name}?`,
                `This ends ${user.activeSessionCount} active ${user.activeSessionCount === 1 ? "session" : "sessions"}.`,
                "Sign Out",
                () => void signOutDevices(user),
              )
            }
          />
          {!isSelf &&
            (isDisabled ? (
              <Button
                label="Re-enable Account"
                systemImage="person.fill.checkmark"
                onPress={() => void toggleDisabled(user)}
              />
            ) : (
              <Button
                role="destructive"
                label="Disable Account"
                systemImage="person.fill.xmark"
                onPress={() =>
                  confirmDestructive(
                    `Disable ${user.name}?`,
                    "They lose access until you re-enable the account.",
                    "Disable",
                    () => void toggleDisabled(user),
                  )
                }
              />
            ))}
        </Section>

        {!isUserAdmin && (
          <>
            <Section
              title="Section Overrides"
              footer={<Text>Leave on Role to inherit from Pocket ID groups.</Text>}
              modifiers={[disabled(saving)]}
            >
              {(
                [
                  ["showSystemSection", "System page & alerts"],
                  ["showActivity", "Recent activity"],
                  ["allowSpeech", "Echo announcements"],
                ] as const
              ).map(([key, label]) => (
                <Picker<BoolOverrideChoice>
                  key={key}
                  label={label}
                  selection={toBoolChoice(overrides[key])}
                  onSelectionChange={(choice) =>
                    updateOverrides({ ...overrides, [key]: fromBoolChoice(choice) })
                  }
                >
                  <Text modifiers={[tag("inherit")]}>Role</Text>
                  <Text modifiers={[tag("on")]}>On</Text>
                  <Text modifiers={[tag("off")]}>Off</Text>
                </Picker>
              ))}
            </Section>

            {groupPlugins(overview.plugins, findPluginSection).map(({ section, ids }) => (
              <Section
                key={section}
                title={`Plugin Overrides · ${SECTIONS.find(({ id }) => id === section)?.label ?? section}`}
                modifiers={[disabled(saving)]}
              >
                {ids.map((pluginId) => {
                  const inherited = resolveInheritedPluginLevel(
                    user.groups,
                    overview.roles,
                    pluginId,
                  );
                  const current: PluginOverrideChoice = overrides.plugins?.[pluginId] ?? "inherit";
                  return (
                    <Picker<PluginOverrideChoice>
                      key={pluginId}
                      label={findPluginLabel(pluginId)}
                      selection={current}
                      onSelectionChange={(choice) => setPluginChoice(pluginId, choice)}
                    >
                      <Text modifiers={[tag("inherit")]}>
                        {`Role (${accessLevelLabel(inherited)})`}
                      </Text>
                      <Text modifiers={[tag("none")]}>Off</Text>
                      <Text modifiers={[tag("read")]}>View</Text>
                      <Text modifiers={[tag("control")]}>Control</Text>
                    </Picker>
                  );
                })}
              </Section>
            ))}

            {hasAnyOverride && (
              <Section>
                <Button
                  role="destructive"
                  label="Reset All Overrides"
                  modifiers={[disabled(saving)]}
                  onPress={() => void saveUserOverrides(user.id, null, "Reset overrides")}
                />
              </Section>
            )}
          </>
        )}
      </>
    );
  };

  return (
    <>
      <Host style={{ flex: 1 }}>
        <Form>{renderForm()}</Form>
      </Host>
      <Stack.Screen options={{ title: user?.name ?? "Person" }} />
      <CloseButton />
    </>
  );
}
