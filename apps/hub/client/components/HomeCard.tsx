import { Link } from "expo-router";
import { ChevronRight, type LucideIcon } from "lucide-react-native";
import { createContext, type ReactNode, useContext } from "react";
import { Platform, Pressable, StyleSheet, View, type ViewStyle } from "react-native";
import { useHover } from "../hooks/useHover";
import { useIsConnected } from "../hooks/useHubStatus";
import type { Polled } from "../hooks/usePolling";
import { type SectionId, sectionHref } from "../sections";
import { metrics, type ThemeColors, useTheme } from "../theme";
import { Button } from "./Button";
import { Icon } from "./Icon";
import { Skeleton } from "./Skeleton";
import { Text } from "./Text";

const IS_IOS = Platform.OS === "ios";
const PADDING = IS_IOS ? 14 : 16;

/** Lets the Overview put cards next to each other, however many a plugin has. */
export const HomeCellContext = createContext<ViewStyle | undefined>(undefined);

/** The plain surface that everything on the Overview lies on. */
export function HomeSurface({ children }: { children: ReactNode }) {
  const { colors } = useTheme();
  return (
    <View
      style={[
        styles.surface,
        {
          backgroundColor: colors.surface,
          borderColor: colors.border,
          boxShadow: colors.shadowCard,
        },
      ]}
    >
      {children}
    </View>
  );
}

interface HomeCardHeadProps {
  icon: LucideIcon;
  title: string;
  section: SectionId;
  /** A lesser number, across from the title. */
  aside?: string | false | null;
}

function HomeCardHead({ icon, title, section, aside }: HomeCardHeadProps) {
  const { colors } = useTheme();
  const { hovered, hoverProps } = useHover();
  return (
    <Link href={sectionHref(section)} asChild>
      <Pressable {...hoverProps} hitSlop={8} style={styles.head}>
        <Icon icon={icon} size={15} color={IS_IOS ? colors.accent : colors.muted} />
        <Text color="muted" size={13} weight="600" numberOfLines={1} style={styles.title}>
          {title}
        </Text>
        {aside && (
          <Text color="muted" size={12.5}>
            {aside}
          </Text>
        )}
        <Icon
          icon={ChevronRight}
          size={IS_IOS ? 10 : 13}
          color={colors.muted}
          opacity={hovered ? 1 : 0.6}
        />
      </Pressable>
    </Link>
  );
}

/** Fills the top of a surface up to its edges. */
export function HomePicture({ children }: { children: ReactNode }) {
  return <View style={styles.picture}>{children}</View>;
}

export interface HomeCardProps extends HomeCardHeadProps {
  /** Where the value comes from, to say so if there is no new one. */
  polled: Pick<Polled<unknown>, "error" | "refresh">;
  /** How it is, in a word or two. Null while that is not known yet. */
  value: string | null;
  detail?: string | false | null;
  detailColor?: keyof ThemeColors;
  /** A small control next to the value, for cards without a row of them. */
  trailing?: ReactNode;
  children?: ReactNode;
}

/** One thing at home: how it is, and what can be done about it, always at the same height. */
export function HomeCard({
  polled,
  value,
  detail,
  detailColor = "muted",
  trailing,
  children,
  ...head
}: HomeCardProps) {
  const cell = useContext(HomeCellContext);
  // Without a connection, the page says it once for all of its cards.
  const isConnected = useIsConnected();
  const isFailing = polled.error !== null && isConnected;
  if (value === null && polled.error) {
    return (
      <HomeCard
        {...head}
        polled={{ ...polled, error: null }}
        value="Not known"
        detail={isFailing && "No answer"}
      >
        {isFailing && <Button onPress={() => void polled.refresh()}>Try again</Button>}
      </HomeCard>
    );
  }
  return (
    <View style={cell}>
      <HomeSurface>
        <HomeCardHead {...head} />
        {value === null ? (
          <View role="status" aria-busy aria-label={`Loading ${head.title}`} style={styles.loading}>
            <Skeleton width="70%" height={24} />
            <Skeleton width="50%" />
          </View>
        ) : (
          <View style={styles.row}>
            <View style={styles.reading}>
              <Text size={20} weight="700" numberOfLines={1} style={styles.value}>
                {value}
              </Text>
              <Text color={isFailing ? "err" : detailColor} size={12.5}>
                {isFailing ? "Could not update" : detail || " "}
              </Text>
            </View>
            {trailing}
          </View>
        )}
        {children && <View style={styles.controls}>{children}</View>}
      </HomeSurface>
    </View>
  );
}

const styles = StyleSheet.create({
  surface: {
    flexGrow: 1,
    minWidth: 0,
    padding: PADDING,
    gap: 8,
    borderWidth: IS_IOS ? 0 : 1,
    borderRadius: metrics.radius,
    borderCurve: "continuous",
  },
  picture: {
    margin: -PADDING,
    marginBottom: 4,
    borderTopLeftRadius: metrics.radius,
    borderTopRightRadius: metrics.radius,
    borderCurve: "continuous",
    overflow: "hidden",
  },
  head: { flexDirection: "row", alignItems: "center", gap: 7, minHeight: 24 },
  title: { flex: 1 },
  row: { flexDirection: "row", alignItems: "center", gap: 8 },
  reading: { flex: 1, minWidth: 0, gap: 1 },
  value: { fontVariant: ["tabular-nums"], letterSpacing: -0.3 },
  loading: { gap: 8, minHeight: 46, justifyContent: "center" },
  controls: { minHeight: metrics.touchTarget, marginTop: "auto", justifyContent: "flex-end" },
});
