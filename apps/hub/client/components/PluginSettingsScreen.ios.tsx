import {
  Button,
  Form,
  Host,
  LabeledContent,
  Menu,
  Picker,
  ProgressView,
  Section,
  SwipeActions,
  Text,
  Toggle,
  VStack,
} from "@expo/ui/swift-ui";
import { disabled, font, foregroundStyle, tag } from "@expo/ui/swift-ui/modifiers";
import { Redirect, useLocalSearchParams } from "expo-router";
import { Stack } from "expo-router/stack";
import { View } from "react-native";
import type { PluginAccessLevel } from "../../server/types.js";
import { useAdminOverview } from "../hooks/useAdmin";
import { useAlertSettings } from "../hooks/useAlertSettings";
import { useSections } from "../hooks/useSections";
import { ACCESS_OPTIONS, accessLevelLabel, resolveInheritedPluginLevel } from "../lib/admin";
import { findPluginLabel, findPluginSection, findPluginUi } from "../plugin";
import { SECTIONS } from "../sections";
import { Boundary } from "./Boundary";
import { CloseButton } from "./CloseButton.ios";

const secondary = foregroundStyle({ type: "hierarchical", style: "secondary" });

export function PluginSettingsScreen() {
  const { id: rawId } = useLocalSearchParams<{ id: string }>();
  const id = typeof rawId === "string" ? decodeURIComponent(rawId) : "";
  const { status } = useSections();
  const isAdmin = status?.capabilities?.admin;
  const { overview, error, saving, load, savePluginSettings, savePluginAccess } = useAdminOverview(
    isAdmin !== false,
  );
  const { settings: alertSettings, change: changePhoneAlert } = useAlertSettings();

  if (status && !isAdmin) return <Redirect href="/settings" />;

  const ui = findPluginUi(id);
  const label = findPluginLabel(id);
  const sectionLabel =
    SECTIONS.find((section) => section.id === findPluginSection(id))?.label ?? "System";
  const detail = overview?.pluginDetails.find((plugin) => plugin.id === id);
  const PluginSpecificSettings = ui?.settings;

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

    if (!detail) {
      return (
        <Section>
          <Text modifiers={[secondary]}>This plugin is not currently loaded on the hub.</Text>
        </Section>
      );
    }

    const members = overview.users.filter((user) => user.role !== "admin");
    const overriddenMembers = members.filter(
      (user) =>
        overview.userOverrides[user.id]?.plugins &&
        id in (overview.userOverrides[user.id]?.plugins ?? {}),
    );
    const availableMembers = members.filter(
      (user) =>
        !(
          overview.userOverrides[user.id]?.plugins &&
          id in (overview.userOverrides[user.id]?.plugins ?? {})
        ),
    );
    const pluginPhoneAlerts =
      alertSettings?.alerts.filter((alert) => alert.id.startsWith(`${id}/`)) ?? [];
    const hasOverviewWidget = Boolean(ui?.home && Object.keys(ui.home).length > 0);
    const hasSectionCards = (ui?.cards.length ?? 0) > 0;

    return (
      <>
        {(detail.error || detail.pill || detail.activeAlerts > 0) && (
          <Section title="Status">
            {detail.error && <Text modifiers={[foregroundStyle("red")]}>{detail.error}</Text>}
            {detail.pill && (
              <LabeledContent label="State">
                <Text>{detail.pill.text}</Text>
              </LabeledContent>
            )}
            {detail.activeAlerts > 0 && (
              <LabeledContent label="Active Alerts">
                <Text>
                  {`${detail.activeAlerts}${detail.settings.muteAlerts ? " (muted)" : ""}`}
                </Text>
              </LabeledContent>
            )}
          </Section>
        )}

        <Section
          title="Role Access"
          footer={<Text>Admins always keep full control.</Text>}
          modifiers={[disabled(saving)]}
        >
          {overview.roles.map((role) => (
            <Picker<PluginAccessLevel>
              key={role.id}
              label={role.name}
              selection={role.permissions.plugins[id] ?? "none"}
              onSelectionChange={(level) =>
                void savePluginAccess(id, { roles: { [role.id]: level } })
              }
            >
              {ACCESS_OPTIONS.map(({ value, label: optionLabel }) => (
                <Text key={value} modifiers={[tag(value)]}>
                  {optionLabel}
                </Text>
              ))}
            </Picker>
          ))}
        </Section>

        {members.length > 0 && (
          <Section
            title="Per-Person Overrides"
            footer={<Text>Swipe left on a person to reset them back to their role.</Text>}
            modifiers={[disabled(saving)]}
          >
            {overriddenMembers.length === 0 && (
              <Text modifiers={[secondary]}>No per-person overrides.</Text>
            )}
            {overriddenMembers.map((user) => {
              const inherited = resolveInheritedPluginLevel(user.groups, overview.roles, id);
              const level = overview.userOverrides[user.id]?.plugins?.[id] ?? inherited;
              return (
                <SwipeActions key={user.id}>
                  <Picker<PluginAccessLevel>
                    label={user.name}
                    selection={level}
                    onSelectionChange={(next) =>
                      void savePluginAccess(id, { users: { [user.id]: next } })
                    }
                  >
                    {ACCESS_OPTIONS.map(({ value, label: optionLabel }) => (
                      <Text key={value} modifiers={[tag(value)]}>
                        {optionLabel}
                      </Text>
                    ))}
                  </Picker>
                  <SwipeActions.Actions edge="trailing" allowsFullSwipe={false}>
                    <Button
                      role="destructive"
                      label="Reset"
                      onPress={() => void savePluginAccess(id, { users: { [user.id]: null } })}
                    />
                  </SwipeActions.Actions>
                </SwipeActions>
              );
            })}
            {availableMembers.length > 0 && (
              <Menu label="Add Person Override" systemImage="person.badge.plus">
                {availableMembers.map((user) => {
                  const inherited = resolveInheritedPluginLevel(user.groups, overview.roles, id);
                  return (
                    <Button
                      key={user.id}
                      label={`${user.name} (${accessLevelLabel(inherited)})`}
                      onPress={() =>
                        void savePluginAccess(id, {
                          users: { [user.id]: inherited === "none" ? "read" : "none" },
                        })
                      }
                    />
                  );
                })}
              </Menu>
            )}
          </Section>
        )}

        {(hasOverviewWidget || hasSectionCards) && (
          <Section
            title="Visibility"
            footer={
              <Text>
                Hiding widgets or cards keeps the plugin running for alerts and automations.
              </Text>
            }
            modifiers={[disabled(saving)]}
          >
            {hasOverviewWidget && (
              <Toggle
                label="Show on Overview"
                isOn={detail.settings.showOnOverview}
                onIsOnChange={(showOnOverview) => void savePluginSettings(id, { showOnOverview })}
              />
            )}
            {hasSectionCards && (
              <Toggle
                label={`Show Cards on ${sectionLabel}`}
                isOn={detail.settings.showCards}
                onIsOnChange={(showCards) => void savePluginSettings(id, { showCards })}
              />
            )}
          </Section>
        )}

        <Section title="Alerts & Notifications" modifiers={[disabled(saving)]}>
          {detail.hasAlerts && (
            <Toggle
              label="Dashboard & Admin Alerts"
              isOn={!detail.settings.muteAlerts}
              onIsOnChange={(enabled) => void savePluginSettings(id, { muteAlerts: !enabled })}
            />
          )}
          {detail.announces && (
            <Toggle
              label="Echo Voice Announcements"
              isOn={!detail.settings.muteVoice}
              onIsOnChange={(enabled) => void savePluginSettings(id, { muteVoice: !enabled })}
            />
          )}
          <Toggle
            label="Record Activity History"
            isOn={!detail.settings.muteActivity}
            onIsOnChange={(enabled) => void savePluginSettings(id, { muteActivity: !enabled })}
          />
        </Section>

        {pluginPhoneAlerts.length > 0 && (
          <Section title="Your Phone Alerts">
            {pluginPhoneAlerts.map(({ id: alertId, title, detail: alertDetail, enabled }) => (
              <Toggle
                key={alertId}
                isOn={enabled}
                onIsOnChange={(next) => changePhoneAlert(alertId, next)}
              >
                <VStack alignment="leading" spacing={2}>
                  <Text>{title}</Text>
                  <Text modifiers={[font({ textStyle: "footnote" }), secondary]}>
                    {alertDetail}
                  </Text>
                </VStack>
              </Toggle>
            ))}
          </Section>
        )}
      </>
    );
  };

  return (
    <>
      <View style={{ flex: 1 }}>
        <Host style={{ flex: 1 }}>
          <Form>{renderForm()}</Form>
        </Host>
        {PluginSpecificSettings && (
          <Boundary fallback={() => null}>
            <PluginSpecificSettings />
          </Boundary>
        )}
      </View>
      <Stack.Screen options={{ title: label }} />
      <CloseButton />
    </>
  );
}
