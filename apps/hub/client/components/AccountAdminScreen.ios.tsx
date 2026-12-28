import {
  Button,
  Form,
  Host,
  HStack,
  Image,
  Menu,
  Picker,
  ProgressView,
  Section,
  Spacer,
  Text,
  Toggle,
  VStack,
} from "@expo/ui/swift-ui";
import {
  accessibilityLabel,
  disabled,
  font,
  foregroundStyle,
  lineLimit,
  tag,
} from "@expo/ui/swift-ui/modifiers";
import { Stack } from "expo-router/stack";
import { Linking } from "react-native";
import type { AdminUserSummary, PluginAccessLevel } from "../../server/types.js";
import { useAdminOverview, useUserActions } from "../hooks/useAdmin";
import { useHub } from "../hooks/useHub";
import {
  type AccessPreset,
  groupPlugins,
  PRESETS,
  pluginLabel,
  presetPermissions,
} from "../lib/admin";
import { confirmDestructive } from "../lib/confirm.ios";
import { formatTimeAgo } from "../lib/format";
import { findPluginSection } from "../plugin";
import { SECTIONS } from "../sections";
import { CloseButton } from "./CloseButton.ios";

const LEVELS: { value: PluginAccessLevel; label: string }[] = [
  { value: "none", label: "Off" },
  { value: "read", label: "View" },
  { value: "control", label: "Control" },
];
const secondary = foregroundStyle({ type: "hierarchical", style: "secondary" });

interface UserRowProps {
  user: AdminUserSummary;
  isSelf: boolean;
  busy: boolean;
  onSignOutDevices(): void;
  onToggleDisabled(): void;
}

function UserRow({ user, isSelf, busy, onSignOutDevices, onToggleDisabled }: UserRowProps) {
  const { name, role, disabledAt, activeSessionCount: devices, lastSeenAt } = user;
  const details = [
    disabledAt ? "Disabled" : role === "admin" ? "Admin" : "Family",
    `${devices} ${devices === 1 ? "device" : "devices"}`,
    lastSeenAt && formatTimeAgo(lastSeenAt),
  ];
  return (
    <HStack spacing={12}>
      <VStack alignment="leading" spacing={2}>
        <Text modifiers={[lineLimit(1)]}>{isSelf ? `${name} (You)` : name}</Text>
        <Text modifiers={[font({ textStyle: "footnote" }), secondary]}>
          {details.filter(Boolean).join(" · ")}
        </Text>
      </VStack>
      <Spacer />
      {busy ? (
        <ProgressView />
      ) : (
        <Menu
          label={<Image systemName="ellipsis.circle" size={20} />}
          modifiers={[accessibilityLabel(`Actions for ${name}`)]}
        >
          <Button
            label="Sign Out Devices"
            systemImage="rectangle.portrait.and.arrow.right"
            modifiers={[disabled(devices === 0)]}
            onPress={() =>
              confirmDestructive(
                `Sign out ${name}?`,
                `This ends ${devices} active ${devices === 1 ? "session" : "sessions"}.`,
                "Sign Out",
                onSignOutDevices,
              )
            }
          />
          {!isSelf &&
            (disabledAt ? (
              <Button
                label="Re-enable Account"
                systemImage="person.fill.checkmark"
                onPress={onToggleDisabled}
              />
            ) : (
              <Button
                role="destructive"
                label="Disable Account"
                systemImage="person.fill.xmark"
                onPress={() =>
                  confirmDestructive(
                    `Disable ${name}?`,
                    "They lose access until you re-enable the account.",
                    "Disable",
                    onToggleDisabled,
                  )
                }
              />
            ))}
        </Menu>
      )}
    </HStack>
  );
}

export function AccountAdminScreen() {
  const { user: currentUser } = useHub();
  const { overview, error, saving, load, savePermissions } = useAdminOverview();
  const { busyId, toggleDisabled, signOutDevices } = useUserActions(load);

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

    const { permissions, plugins, links, users, oidcIssuer } = overview;
    const hidden = new Set(permissions.hiddenLinks);
    const setLink = (url: string, visible: boolean) => {
      const hiddenLinks = permissions.hiddenLinks.filter((hiddenUrl) => hiddenUrl !== url);
      if (!visible) hiddenLinks.push(url);
      void savePermissions({ ...permissions, hiddenLinks });
    };
    const applyPreset = (preset: AccessPreset) =>
      void savePermissions(presetPermissions(preset, plugins, links), PRESETS[preset].message);

    return (
      <>
        <Section
          title="People"
          footer={
            <Text>Invite people in Pocket ID. They appear here after their first sign-in.</Text>
          }
        >
          {users.length === 0 && <Text modifiers={[secondary]}>No users have signed in yet.</Text>}
          {users.map((user) => (
            <UserRow
              key={user.id}
              user={user}
              isSelf={user.id === currentUser?.id}
              busy={busyId === user.id}
              onSignOutDevices={() => void signOutDevices(user)}
              onToggleDisabled={() => void toggleDisabled(user)}
            />
          ))}
          {oidcIssuer && (
            <Button
              label="Open Pocket ID"
              systemImage="arrow.up.right.square"
              onPress={() => void Linking.openURL(oidcIssuer)}
            />
          )}
        </Section>

        <Section
          title="Family access"
          footer={<Text>Admins always keep full access.</Text>}
          modifiers={[disabled(saving)]}
        >
          <Menu label="Apply a Preset" systemImage="wand.and.stars">
            {(Object.keys(PRESETS) as AccessPreset[]).map((preset) => (
              <Button
                key={preset}
                label={PRESETS[preset].label}
                onPress={() => applyPreset(preset)}
              />
            ))}
          </Menu>
          <Toggle
            label="System page & alerts"
            isOn={permissions.showSystemSection}
            onIsOnChange={(showSystemSection) =>
              void savePermissions({ ...permissions, showSystemSection })
            }
          />
          <Toggle
            label="Recent activity"
            isOn={permissions.showActivity}
            onIsOnChange={(showActivity) => void savePermissions({ ...permissions, showActivity })}
          />
          <Toggle
            label="Echo announcements"
            isOn={permissions.allowSpeech}
            onIsOnChange={(allowSpeech) => void savePermissions({ ...permissions, allowSpeech })}
          />
        </Section>

        {groupPlugins(plugins, findPluginSection).map(({ section, ids }) => (
          <Section
            key={section}
            title={SECTIONS.find(({ id }) => id === section)?.label ?? section}
            modifiers={[disabled(saving)]}
          >
            {ids.map((id) => (
              <Picker<PluginAccessLevel>
                key={id}
                label={pluginLabel(id)}
                selection={permissions.plugins[id] ?? "none"}
                onSelectionChange={(level) =>
                  void savePermissions({
                    ...permissions,
                    plugins: { ...permissions.plugins, [id]: level },
                  })
                }
              >
                {LEVELS.map(({ value, label }) => (
                  <Text key={value} modifiers={[tag(value)]}>
                    {label}
                  </Text>
                ))}
              </Picker>
            ))}
          </Section>
        ))}

        {links.length > 0 && (
          <Section title="Service links" modifiers={[disabled(saving)]}>
            {links.map(({ label, url }) => (
              <Toggle
                key={url}
                label={label}
                isOn={!hidden.has(url)}
                onIsOnChange={(visible) => setLink(url, visible)}
              />
            ))}
          </Section>
        )}
      </>
    );
  };

  return (
    <>
      <Host style={{ flex: 1 }}>
        <Form>{renderForm()}</Form>
      </Host>
      <Stack.Screen options={{ title: "Family Access" }} />
      <CloseButton />
    </>
  );
}
