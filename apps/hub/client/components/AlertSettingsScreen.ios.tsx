import {
  Button,
  Form,
  Host,
  HStack,
  ProgressView,
  Section,
  Spacer,
  Text,
  Toggle,
  VStack,
} from "@expo/ui/swift-ui";
import {
  accessibilityLabel,
  buttonStyle,
  disabled,
  font,
  foregroundStyle,
} from "@expo/ui/swift-ui/modifiers";
import { Stack } from "expo-router/stack";
import { Fragment } from "react";
import { Linking } from "react-native";
import type { AlertSettings } from "../../server/types.js";
import { usePushBlocked } from "../auth/push";
import { isProblemAlert, useAlertSettings } from "../hooks/useAlertSettings";
import { scopeName, snoozeLabel } from "../lib/alerts";
import { CloseButton } from "./CloseButton.ios";

const secondary = foregroundStyle({ type: "hierarchical", style: "secondary" });

export function AlertSettingsScreen() {
  const { settings, error, load, change, snoozesOf, unsnooze, isUnsnoozing } = useAlertSettings();
  const isBlocked = usePushBlocked();

  const renderAlerts = (alerts: AlertSettings["alerts"]) =>
    alerts.map(({ id, title, detail, enabled }) => (
      <Fragment key={id}>
        <Toggle isOn={enabled} onIsOnChange={(next) => change(id, next)}>
          <VStack alignment="leading" spacing={2}>
            <Text>{title}</Text>
            <Text modifiers={[font({ textStyle: "footnote" }), secondary]}>{detail}</Text>
          </VStack>
        </Toggle>
        {snoozesOf(id).map((snooze) => {
          const { scope } = snooze;
          return (
            <HStack key={scope ?? ""} spacing={12}>
              <Text modifiers={[font({ textStyle: "footnote" }), secondary]}>
                {snoozeLabel(snooze)}
              </Text>
              <Spacer />
              <Button
                label="Unsnooze"
                // Borderless, or a tap anywhere on the row would press it.
                modifiers={[
                  buttonStyle("borderless"),
                  disabled(isUnsnoozing(id, scope)),
                  accessibilityLabel(`Unsnooze ${title}${scope ? `, ${scopeName(scope)}` : ""}`),
                ]}
                onPress={() => void unsnooze(id, scope)}
              />
            </HStack>
          );
        })}
      </Fragment>
    ));
  const problems = settings?.alerts.filter(isProblemAlert) ?? [];
  const others = settings?.alerts.filter((alert) => !isProblemAlert(alert)) ?? [];

  return (
    <>
      <Host style={{ flex: 1 }}>
        <Form>
          {isBlocked && (
            <Section
              footer={
                <Text>Nothing below can reach this phone until you allow notifications.</Text>
              }
            >
              <Text modifiers={[foregroundStyle("orange")]}>
                This phone is blocking alerts from the hub
              </Text>
              <Button label="Open Settings" onPress={() => void Linking.openSettings()} />
            </Section>
          )}
          {!settings && (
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
          )}
          {others.length > 0 && (
            <Section
              title="Alerts"
              footer={<Text>These are your own choices, for all your phones.</Text>}
            >
              {renderAlerts(others)}
            </Section>
          )}
          {problems.length > 0 && <Section title="Home problems">{renderAlerts(problems)}</Section>}
        </Form>
      </Host>
      <Stack.Screen options={{ title: "Phone Alerts" }} />
      <CloseButton />
    </>
  );
}
