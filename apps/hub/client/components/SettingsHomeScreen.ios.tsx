import {
  Button,
  Form,
  Host,
  HStack,
  Image,
  LabeledContent,
  Picker,
  ProgressView,
  Section,
  Spacer,
  SwipeActions,
  Text,
  VStack,
} from "@expo/ui/swift-ui";
import {
  disabled,
  font,
  foregroundStyle,
  frame,
  lineLimit,
  tag,
} from "@expo/ui/swift-ui/modifiers";
import { router } from "expo-router";
import { Stack } from "expo-router/stack";
import { useState } from "react";
import { Linking } from "react-native";
import type { AdminPluginSummary, AuthSessionSummary } from "../../server/types.js";
import { useAuth } from "../auth/AuthProvider";
import { useAdminOverview } from "../hooks/useAdmin";
import { useSections } from "../hooks/useSections";
import { useSessions } from "../hooks/useSessions";
import { groupPlugins, summarizePluginRow, summarizeRole } from "../lib/admin";
import { confirmDestructive } from "../lib/confirm.ios";
import { errorMessage, formatTimeAgo } from "../lib/format";
import { symbolFor } from "../lib/symbols.ios";
import { findPluginLabel, findPluginSection, findPluginUi } from "../plugin";
import { SECTIONS } from "../sections";
import { type ThemePreference, useTheme } from "../theme";
import { CloseButton } from "./CloseButton.ios";

const secondary = foregroundStyle({ type: "hierarchical", style: "secondary" });

const APPEARANCES: ReadonlyArray<{ value: ThemePreference; label: string }> = [
  { value: "system", label: "System" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
];

function sessionSymbol({ kind, deviceName }: AuthSessionSummary) {
  if (kind !== "bearer") return "laptopcomputer";
  return deviceName?.includes("iPad") ? "ipad" : "iphone";
}

function SessionRow({
  session,
  busy,
  onRevoke,
}: {
  session: AuthSessionSummary;
  busy: boolean;
  onRevoke(): void;
}) {
  const name = session.deviceName ?? "Browser";
  return (
    <SwipeActions>
      <HStack spacing={12}>
        <Image
          systemName={sessionSymbol(session)}
          size={20}
          modifiers={[secondary, frame({ width: 28 })]}
        />
        <VStack alignment="leading" spacing={2}>
          <Text modifiers={[lineLimit(1)]}>{name}</Text>
          <Text modifiers={[font({ textStyle: "footnote" }), secondary]}>
            {session.current ? "This device" : `Active ${formatTimeAgo(session.lastSeenAt)}`}
          </Text>
        </VStack>
        <Spacer />
        {busy && <ProgressView />}
      </HStack>
      {!session.current && (
        <SwipeActions.Actions edge="trailing" allowsFullSwipe={false}>
          <Button role="destructive" label="Sign Out" onPress={onRevoke} />
        </SwipeActions.Actions>
      )}
    </SwipeActions>
  );
}

export function SettingsHomeScreen() {
  const { state, signOut } = useAuth();
  const { status } = useSections();
  const { preference, setPreference } = useTheme();
  const [error, setError] = useState<string | null>(null);
  const [signingOut, setSigningOut] = useState(false);
  const { sessions, busyId, revoke } = useSessions(setError);

  const signedIn = state.status === "signed-in" ? state : null;
  const user = status?.user ?? signedIn?.user;
  const isAdmin = Boolean(status?.capabilities?.admin ?? user?.role === "admin");
  const { overview, error: adminError, syncing, load, syncGroups } = useAdminOverview(isAdmin);

  const startSignOut = async () => {
    setSigningOut(true);
    setError(null);
    try {
      await signOut();
    } catch (err) {
      setError(errorMessage(err, "Could not sign out"));
      setSigningOut(false);
    }
  };

  const pluginMap = new Map<string, AdminPluginSummary>(
    (overview?.pluginDetails ?? []).map((detail) => [detail.id, detail]),
  );

  return (
    <>
      <Host style={{ flex: 1 }}>
        <Form>
          {user && (
            <Section>
              <HStack spacing={14}>
                <Image systemName="person.crop.circle.fill" size={44} modifiers={[secondary]} />
                <VStack alignment="leading" spacing={2}>
                  <Text modifiers={[font({ textStyle: "title3", weight: "semibold" })]}>
                    {user.name}
                  </Text>
                  {user.email && (
                    <Text modifiers={[font({ textStyle: "subheadline" }), secondary]}>
                      {user.email}
                    </Text>
                  )}
                </VStack>
              </HStack>
              <LabeledContent label="Role">
                <Text>{isAdmin ? "Admin" : user.groups?.join(", ") || "Default"}</Text>
              </LabeledContent>
            </Section>
          )}

          <Section>
            {user && (
              <Button
                label="Phone Alerts"
                systemImage="bell.badge"
                onPress={() => router.push("/settings/alerts")}
              />
            )}
            <Picker<ThemePreference>
              label="Appearance"
              selection={preference}
              onSelectionChange={setPreference}
            >
              {APPEARANCES.map(({ value, label }) => (
                <Text key={value} modifiers={[tag(value)]}>
                  {label}
                </Text>
              ))}
            </Picker>
          </Section>

          {isAdmin && !overview && (
            <Section title="Hub Administration">
              {adminError ? (
                <>
                  <Text modifiers={[foregroundStyle("red")]}>{adminError}</Text>
                  <Button label="Try Again" onPress={() => void load()} />
                </>
              ) : (
                <ProgressView />
              )}
            </Section>
          )}

          {isAdmin &&
            overview &&
            groupPlugins(overview.plugins, findPluginSection).map(({ section, ids }) => (
              <Section
                key={section}
                title={`Plugins · ${SECTIONS.find(({ id }) => id === section)?.label ?? section}`}
              >
                {ids.map((id) => {
                  const detail = pluginMap.get(id);
                  const ui = findPluginUi(id);
                  const sf = ui ? symbolFor(ui.icon) : undefined;
                  const summary = detail
                    ? summarizePluginRow(detail, overview.roles, overview.userOverrides)
                    : undefined;
                  return (
                    <Button
                      key={id}
                      onPress={() => router.push(`/settings/plugins/${encodeURIComponent(id)}`)}
                    >
                      <HStack spacing={12}>
                        {sf && (
                          <Image
                            systemName={sf}
                            size={18}
                            modifiers={[
                              detail?.error ? foregroundStyle("red") : secondary,
                              frame({ width: 24 }),
                            ]}
                          />
                        )}
                        <VStack alignment="leading" spacing={2}>
                          <Text modifiers={[lineLimit(1)]}>{findPluginLabel(id)}</Text>
                          {summary && (
                            <Text
                              modifiers={[font({ textStyle: "footnote" }), secondary, lineLimit(1)]}
                            >
                              {summary}
                            </Text>
                          )}
                        </VStack>
                        <Spacer />
                        <Image systemName="chevron.right" size={12} modifiers={[secondary]} />
                      </HStack>
                    </Button>
                  );
                })}
              </Section>
            ))}

          {isAdmin && overview && (
            <Section
              title="Roles"
              footer={
                <Text>Roles come from Pocket ID groups. Admins always keep full access.</Text>
              }
            >
              <LabeledContent label="Admin">
                <Text modifiers={[secondary]}>Full access</Text>
              </LabeledContent>
              {overview.roles.map((role) => (
                <Button
                  key={role.id}
                  onPress={() => router.push(`/settings/roles/${encodeURIComponent(role.id)}`)}
                >
                  <HStack spacing={12}>
                    <VStack alignment="leading" spacing={2}>
                      <Text modifiers={[lineLimit(1)]}>{role.name}</Text>
                      <Text modifiers={[font({ textStyle: "footnote" }), secondary, lineLimit(1)]}>
                        {summarizeRole(role)}
                      </Text>
                    </VStack>
                    <Spacer />
                    <Image systemName="chevron.right" size={12} modifiers={[secondary]} />
                  </HStack>
                </Button>
              ))}
              {overview.pocketIdSyncEnabled && (
                <Button
                  label={syncing ? "Syncing from Pocket ID…" : "Sync from Pocket ID"}
                  systemImage="arrow.clockwise"
                  modifiers={[disabled(syncing)]}
                  onPress={() => void syncGroups()}
                />
              )}
              {overview.oidcIssuer && (
                <Button
                  label="Open Pocket ID"
                  systemImage="arrow.up.right.square"
                  onPress={() => void Linking.openURL(overview.oidcIssuer ?? "")}
                />
              )}
            </Section>
          )}

          {isAdmin && overview && (
            <Section
              title="People"
              footer={<Text>Invite people and assign groups in Pocket ID.</Text>}
            >
              {overview.users.length === 0 && (
                <Text modifiers={[secondary]}>No users have signed in yet.</Text>
              )}
              {overview.users.map((entry) => {
                const isSelf = entry.id === user?.id;
                const overrideCount = Object.keys(
                  overview.userOverrides[entry.id]?.plugins ?? {},
                ).length;
                const details = [
                  entry.disabledAt
                    ? "Disabled"
                    : entry.role === "admin"
                      ? "Admin"
                      : entry.groups.join(", ") || "Default",
                  overrideCount > 0 && `${overrideCount} override${overrideCount === 1 ? "" : "s"}`,
                  `${entry.activeSessionCount} device${entry.activeSessionCount === 1 ? "" : "s"}`,
                ];
                return (
                  <Button
                    key={entry.id}
                    onPress={() => router.push(`/settings/users/${encodeURIComponent(entry.id)}`)}
                  >
                    <HStack spacing={12}>
                      <VStack alignment="leading" spacing={2}>
                        <Text modifiers={[lineLimit(1)]}>
                          {isSelf ? `${entry.name} (You)` : entry.name}
                        </Text>
                        <Text
                          modifiers={[font({ textStyle: "footnote" }), secondary, lineLimit(1)]}
                        >
                          {details.filter(Boolean).join(" · ")}
                        </Text>
                      </VStack>
                      <Spacer />
                      <Image systemName="chevron.right" size={12} modifiers={[secondary]} />
                    </HStack>
                  </Button>
                );
              })}
            </Section>
          )}

          {error && (
            <Section>
              <Text modifiers={[foregroundStyle("red")]}>{error}</Text>
            </Section>
          )}

          {signedIn?.oidcEnabled && (
            <>
              <Section title="Devices" footer={<Text>Swipe left on a device to sign it out.</Text>}>
                {!sessions?.length && (
                  <Text modifiers={[secondary]}>
                    {sessions ? "No active sessions" : "Loading devices…"}
                  </Text>
                )}
                {sessions?.map((session) => (
                  <SessionRow
                    key={session.id}
                    session={session}
                    busy={busyId === session.id}
                    onRevoke={() =>
                      confirmDestructive(
                        `Sign out ${session.deviceName ?? "this browser"}?`,
                        "It will need a passkey to get back in.",
                        "Sign Out",
                        () => void revoke(session),
                      )
                    }
                  />
                ))}
              </Section>
              <Section>
                <Button
                  role="destructive"
                  label={signingOut ? "Signing Out…" : "Sign Out"}
                  modifiers={[disabled(signingOut)]}
                  onPress={() =>
                    confirmDestructive(
                      "Sign out of Homelab Hub?",
                      "This device will stop getting doorbell and alert notifications.",
                      "Sign Out",
                      () => void startSignOut(),
                    )
                  }
                />
              </Section>
            </>
          )}
        </Form>
      </Host>
      <Stack.Screen options={{ title: "Settings" }} />
      <CloseButton />
    </>
  );
}
