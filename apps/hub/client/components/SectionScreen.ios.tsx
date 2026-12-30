import { Stack } from "expo-router/stack";
import { type ReactNode, useCallback, useRef } from "react";
import { RefreshControl, ScrollView, type ScrollViewInstance, StyleSheet } from "react-native";
import { SafeAreaProvider, useSafeAreaInsets } from "react-native-safe-area-context";
import { useHubConnection } from "../hooks/useHubStatus";
import { useLayout } from "../hooks/useLayout";
import { usePullToRefresh } from "../hooks/usePullToRefresh";
import { ScrollToTopContext } from "../hooks/useScrollToTop";
import { useSections } from "../hooks/useSections";
import { SECTIONS, type SectionId } from "../sections";
import { metrics } from "../theme";
import { AlertBanners } from "./AlertBanners";
import { Card } from "./Card";
import { HeaderMenu } from "./HeaderMenu.ios";
import { ProblemBadges } from "./ProblemBadges";
import { CardSkeleton } from "./Skeleton";

const PADDING = 16;

interface SectionScreenProps {
  id: SectionId;
  children: ReactNode;
}

/** The iPad's sidebar lies over the screen, and only a provider inside the screen knows its width. */
export function SectionScreen(props: SectionScreenProps) {
  return (
    <SafeAreaProvider>
      <SectionContent {...props} />
    </SafeAreaProvider>
  );
}

function SectionContent({ id, children }: SectionScreenProps) {
  const { gap } = useLayout();
  const { left, right } = useSafeAreaInsets();
  const { status } = useSections();
  const { error } = useHubConnection();
  const pull = usePullToRefresh();
  const scroller = useRef<ScrollViewInstance>(null);
  const { top } = useSafeAreaInsets();
  // Below the header, which the content starts behind.
  const scrollToTop = useCallback(
    () => scroller.current?.scrollTo({ y: -top, animated: true }),
    [top],
  );
  const isOverview = id === "overview";
  const { icon, label } = SECTIONS.find((candidate) => candidate.id === id) ?? SECTIONS[0];

  return (
    <>
      <ScrollView
        ref={scroller}
        contentInsetAdjustmentBehavior="automatic"
        automaticallyAdjustKeyboardInsets
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="interactive"
        refreshControl={<RefreshControl {...pull} />}
        contentContainerStyle={[
          styles.content,
          {
            gap,
            maxWidth: metrics.contentMaxWidth + left + right,
            paddingLeft: PADDING + left,
            paddingRight: PADDING + right,
          },
        ]}
      >
        {(isOverview || error) && <ProblemBadges />}
        {isOverview && status && <AlertBanners alerts={status.alerts} />}
        {!status ? (
          <Card icon={icon} title={label} error={error}>
            {!error && <CardSkeleton rows={3} />}
          </Card>
        ) : (
          <ScrollToTopContext value={scrollToTop}>{children}</ScrollToTopContext>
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
    alignSelf: "center",
    paddingTop: 8,
    paddingBottom: 24,
  },
});
