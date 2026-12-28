import { Stack } from "expo-router/stack";
import type { ReactNode } from "react";
import { RefreshControl, ScrollView, StyleSheet } from "react-native";
import { useHubConnection } from "../hooks/useHubStatus";
import { useLayout } from "../hooks/useLayout";
import { usePullToRefresh } from "../hooks/usePullToRefresh";
import { useSections } from "../hooks/useSections";
import { SECTIONS, type SectionId } from "../sections";
import { metrics } from "../theme";
import { AlertBanners } from "./AlertBanners";
import { Card } from "./Card";
import { HeaderMenu } from "./HeaderMenu.ios";
import { ProblemBadges } from "./ProblemBadges";
import { CardSkeleton } from "./Skeleton";

export function SectionScreen({ id, children }: { id: SectionId; children: ReactNode }) {
  const { gap } = useLayout();
  const { status } = useSections();
  const { error } = useHubConnection();
  const pull = usePullToRefresh();
  const isOverview = id === "overview";
  const { icon, label } = SECTIONS.find((candidate) => candidate.id === id) ?? SECTIONS[0];

  return (
    <>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        automaticallyAdjustKeyboardInsets
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="interactive"
        refreshControl={<RefreshControl {...pull} />}
        contentContainerStyle={[styles.content, { gap }]}
      >
        {(isOverview || error) && <ProblemBadges />}
        {isOverview && status && <AlertBanners alerts={status.alerts} />}
        {!status ? (
          <Card icon={icon} title={label} error={error}>
            {!error && <CardSkeleton rows={3} />}
          </Card>
        ) : (
          children
        )}
      </ScrollView>
      <Stack.Screen options={{ title: label }} />
      <HeaderMenu />
    </>
  );
}

const styles = StyleSheet.create({
  content: {
    width: "100%",
    maxWidth: metrics.contentMaxWidth,
    alignSelf: "center",
    paddingHorizontal: 16,
    paddingTop: 8,
    paddingBottom: 24,
  },
});
