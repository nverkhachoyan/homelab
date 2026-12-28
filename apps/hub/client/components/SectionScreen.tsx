import { Redirect } from "expo-router";
import type { ReactNode } from "react";
import { ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useHubConnection } from "../hooks/useHubStatus";
import { useLayout } from "../hooks/useLayout";
import { useSections } from "../hooks/useSections";
import { SECTIONS, type SectionId } from "../sections";
import { metrics } from "../theme";
import { AlertBanners } from "./AlertBanners";
import { Card } from "./Card";
import { Header } from "./Header";
import { CardSkeleton } from "./Skeleton";
import { Text } from "./Text";

export function SectionScreen({ id, children }: { id: SectionId; children?: ReactNode }) {
  const { isWide, gap } = useLayout();
  const { status, sections } = useSections();
  const { error } = useHubConnection();
  const insets = useSafeAreaInsets();
  const section = SECTIONS.find((candidate) => candidate.id === id);

  // Whether a page like Admin is allowed is only known once the hub has answered.
  if (!section || (status && !sections.includes(section))) return <Redirect href="/overview" />;

  const gutter = isWide ? 28 : 14;
  const paddingLeft = gutter + (isWide ? 0 : insets.left);
  const paddingRight = gutter + insets.right;

  return (
    <View style={styles.screen}>
      <Header title={section.label} paddingLeft={paddingLeft} paddingRight={paddingRight} />
      <ScrollView
        contentContainerStyle={[
          styles.width,
          { gap, paddingLeft, paddingRight, paddingTop: gap, paddingBottom: isWide ? 48 : 22 },
        ]}
      >
        {status && <AlertBanners alerts={status.alerts} />}
        {!status ? (
          <Card icon={section.icon} title={section.label} error={error}>
            {!error && <CardSkeleton rows={3} />}
          </Card>
        ) : (
          (children ?? (
            <Card icon={section.icon} title={section.label}>
              <Text color="muted" size={13}>
                Nothing to show here yet.
              </Text>
            </Card>
          ))
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  width: { width: "100%", maxWidth: metrics.contentMaxWidth, alignSelf: "center" },
});
