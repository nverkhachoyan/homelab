import { Button, Form, Host, ProgressView, Section, Text, Toggle, VStack } from "@expo/ui/swift-ui";
import { font, foregroundStyle } from "@expo/ui/swift-ui/modifiers";
import { Stack } from "expo-router/stack";
import { Linking } from "react-native";
import type { AlertSettings } from "../../server/types.js";
import { usePushBlocked } from "../auth/push";
import { isProblemAlert, useAlertSettings } from "../hooks/useAlertSettings";
import { CloseButton } from "./CloseButton.ios";

const secondary = foregroundStyle({ type: "hierarchical", style: "secondary" });

export function AlertSettingsScreen() {
  const { settings, error, load, change } = useAlertSettings();
  const isBlocked = usePushBlocked();

  const renderAlerts = (alerts: AlertSettings["alerts"]) =>
    alerts.map(({ id, title, detail, enabled }) => (
      <Toggle key={id} isOn={enabled} onIsOnChange={(next) => change(id, next)}>
        <VStack alignment="leading" spacing={2}>
          <Text>{title}</Text>
          <Text modifiers={[font({ textStyle: "footnote" }), secondary]}>{detail}</Text>
        </VStack>
      </Toggle>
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
          {problems.length > 0 && (
            <Section
              title="Home problems"
              footer={<Text>You always hear it if the gate may be unlocked.</Text>}
            >
              {renderAlerts(problems)}
            </Section>
          )}
        </Form>
      </Host>
      <Stack.Screen options={{ title: "Phone Alerts" }} />
      <CloseButton />
    </>
  );
}
