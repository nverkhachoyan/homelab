import {
  Button,
  Form,
  Host,
  HStack,
  Image,
  LabeledContent,
  ProgressView,
  Section,
  Spacer,
  SwipeActions,
  Text,
  VStack,
} from "@expo/ui/swift-ui";
import { disabled, font, foregroundStyle, frame, lineLimit } from "@expo/ui/swift-ui/modifiers";
import { router } from "expo-router";
import { Stack } from "expo-router/stack";
import { useState } from "react";
import type { AuthSessionSummary } from "../../server/types.js";
import { useAuth } from "../auth/AuthProvider";
import { useSections } from "../hooks/useSections";
import { useSessions } from "../hooks/useSessions";
import { confirmDestructive } from "../lib/confirm.ios";
import { errorMessage, formatTimeAgo } from "../lib/format";
import { CloseButton } from "./CloseButton.ios";

const secondary = foregroundStyle({ type: "hierarchical", style: "secondary" });

interface SessionRowProps {
  session: AuthSessionSummary;
  busy: boolean;
  onRevoke(): void;
}

function sessionSymbol({ kind, deviceName }: AuthSessionSummary) {
  if (kind !== "bearer") return "laptopcomputer";
  return deviceName?.includes("iPad") ? "ipad" : "iphone";
}

function SessionRow({ session, busy, onRevoke }: SessionRowProps) {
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

export function AccountScreen() {
  const { state, signOut } = useAuth();
  const { status } = useSections();
  const [error, setError] = useState<string | null>(null);
  const [signingOut, setSigningOut] = useState(false);
  const { sessions, busyId, revoke } = useSessions(setError);

  const signedIn = state.status === "signed-in" ? state : null;
  const user = status?.user ?? signedIn?.user;
  const isAdmin = status?.capabilities?.admin ?? user?.role === "admin";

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

  return (
    <>
      <Host style={{ flex: 1 }}>
        <Form>
          {user && (
            <Section>
              <HStack spacing={14}>
                <Image systemName="person.crop.circle.fill" size={48} modifiers={[secondary]} />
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
                <Text>{isAdmin ? "Admin" : "Family"}</Text>
              </LabeledContent>
            </Section>
          )}
          <Section>
            <Button
              label="Phone Alerts"
              systemImage="bell.badge"
              onPress={() => router.push("/account/alerts")}
            />
            {isAdmin && (
              <Button
                label="Family Access & Users"
                systemImage="person.2.badge.gearshape"
                onPress={() => router.push("/account/admin")}
              />
            )}
          </Section>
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
      <Stack.Screen options={{ title: "Account" }} />
      <CloseButton />
    </>
  );
}
