import {
  Button,
  Form,
  Host,
  Menu,
  Picker,
  ProgressView,
  Section,
  Text,
  Toggle,
} from "@expo/ui/swift-ui";
import { disabled, foregroundStyle, tag } from "@expo/ui/swift-ui/modifiers";
import { Redirect, router, useLocalSearchParams } from "expo-router";
import { Stack } from "expo-router/stack";
import type { MemberPermissions, PluginAccessLevel } from "../../server/types.js";
import { useAdminOverview } from "../hooks/useAdmin";
import { useSections } from "../hooks/useSections";
import {
  ACCESS_OPTIONS,
  type AccessPreset,
  groupPlugins,
  PRESETS,
  presetPermissions,
} from "../lib/admin";
import { confirmDestructive } from "../lib/confirm.ios";
import { findPluginLabel, findPluginSection } from "../plugin";
import { SECTIONS } from "../sections";
import { CloseButton } from "./CloseButton.ios";

const secondary = foregroundStyle({ type: "hierarchical", style: "secondary" });

export function RoleSettingsScreen() {
  const { id: rawId } = useLocalSearchParams<{ id: string }>();
  const roleId = typeof rawId === "string" ? decodeURIComponent(rawId) : "";
  const { status } = useSections();
  const isAdmin = status?.capabilities?.admin;
  const { overview, error, saving, load, saveRole, deleteRole } = useAdminOverview(
    isAdmin !== false,
  );

  if (status && !isAdmin) return <Redirect href="/settings" />;

  const role = overview?.roles.find((candidate) => candidate.id === roleId);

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

    if (!role) {
      return (
        <Section>
          <Text modifiers={[secondary]}>This role does not exist on the hub.</Text>
        </Section>
      );
    }

    const { permissions } = role;
    const { plugins, links } = overview;
    const hidden = new Set(permissions.hiddenLinks);
    const save = (next: MemberPermissions, message?: string) =>
      void saveRole(role.id, next, message);
    const setLink = (url: string, visible: boolean) => {
      const hiddenLinks = permissions.hiddenLinks.filter((hiddenUrl) => hiddenUrl !== url);
      if (!visible) hiddenLinks.push(url);
      save({ ...permissions, hiddenLinks });
    };

    return (
      <>
        <Section
          title="General"
          footer={
            <Text>
              {role.source === "builtin"
                ? "Fallback role for members without a matching Pocket ID group."
                : `Pocket ID group "${role.id}".`}
            </Text>
          }
          modifiers={[disabled(saving)]}
        >
          <Menu label="Apply a Preset" systemImage="wand.and.stars">
            {(Object.keys(PRESETS) as AccessPreset[]).map((preset) => (
              <Button
                key={preset}
                label={PRESETS[preset].label}
                onPress={() =>
                  save(presetPermissions(preset, plugins, links), PRESETS[preset].message)
                }
              />
            ))}
          </Menu>
          <Toggle
            label="System page & alerts"
            isOn={permissions.showSystemSection}
            onIsOnChange={(showSystemSection) => save({ ...permissions, showSystemSection })}
          />
          <Toggle
            label="Recent activity"
            isOn={permissions.showActivity}
            onIsOnChange={(showActivity) => save({ ...permissions, showActivity })}
          />
          <Toggle
            label="Echo announcements"
            isOn={permissions.allowSpeech}
            onIsOnChange={(allowSpeech) => save({ ...permissions, allowSpeech })}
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
                label={findPluginLabel(id)}
                selection={permissions.plugins[id] ?? "none"}
                onSelectionChange={(level) =>
                  save({
                    ...permissions,
                    plugins: { ...permissions.plugins, [id]: level },
                  })
                }
              >
                {ACCESS_OPTIONS.map(({ value, label }) => (
                  <Text key={value} modifiers={[tag(value)]}>
                    {label}
                  </Text>
                ))}
              </Picker>
            ))}
          </Section>
        ))}

        {links.length > 0 && (
          <Section title="Service Links" modifiers={[disabled(saving)]}>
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

        {role.source === "oidc" && (
          <Section>
            <Button
              role="destructive"
              label="Remove Saved Role"
              modifiers={[disabled(saving)]}
              onPress={() =>
                confirmDestructive(
                  `Remove ${role.name}?`,
                  "Its saved hub permissions will be cleared. If the group still exists in Pocket ID, it will reappear on the next sync.",
                  "Remove",
                  () => void deleteRole(role.id, role.name).then(() => router.back()),
                )
              }
            />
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
      <Stack.Screen options={{ title: role?.name ?? "Role" }} />
      <CloseButton />
    </>
  );
}
