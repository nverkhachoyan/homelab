import { Link } from "expo-router";
import {
  ChevronDown,
  ChevronRight,
  type LucideIcon,
  RefreshCw,
  TriangleAlert,
  X,
} from "lucide-react-native";
import { type ReactNode, useContext, useState } from "react";
import { Platform, Pressable, StyleSheet, View } from "react-native";
import { HubContext } from "../hooks/useHub";
import { useDismissAlert, useHubConnection } from "../hooks/useHubStatus";
import { useRefreshAll } from "../hooks/usePolling";
import { pluginLabel } from "../lib/admin";
import { formatWhen } from "../lib/format";
import { listProblems, type Problem } from "../lib/home";
import { findPluginSection, findPluginUi } from "../plugin";
import { type SectionId, sectionHref } from "../sections";
import { metrics, separatorWidth, useTheme } from "../theme";
import { Button } from "./Button";
import { Icon } from "./Icon";
import { Text } from "./Text";

interface LineProps {
  icon: LucideIcon;
  tone: Problem["tone"];
  text: string;
  trailing?: ReactNode;
}

function Line({ icon, tone, text, trailing }: LineProps) {
  const { colors } = useTheme();
  return (
    <View style={styles.line}>
      <Icon icon={icon} size={16} color={colors[tone]} />
      <Text color={tone} size={13.5} weight="500" style={styles.text}>
        {text}
      </Text>
      {trailing}
    </View>
  );
}

function Box({ tone, children }: { tone: Problem["tone"]; children: ReactNode }) {
  const { colors } = useTheme();
  return (
    <View
      role="alert"
      style={[styles.box, { backgroundColor: tone === "err" ? colors.errSoft : colors.warnSoft }]}
    >
      {children}
    </View>
  );
}

/** Said once for the whole page. Everything below it is as old as it says. */
export function ConnectionLine() {
  const { error, lostSince, refreshing } = useHubConnection();
  const refreshAll = useRefreshAll();
  if (!error) return null;
  const since = lostSince ? ` Showing ${formatWhen(new Date(lostSince).toISOString())}.` : "";
  return (
    <Box tone="err">
      <Line
        icon={TriangleAlert}
        tone="err"
        text={`Can't reach home.${since}`}
        trailing={
          <Button
            size="sm"
            variant="ghost"
            icon={RefreshCw}
            label="Try again"
            loading={refreshing}
            onPress={refreshAll}
          />
        }
      />
    </Box>
  );
}

type DismissButtonProps = Pick<Problem, "id" | "tone" | "message">;

function DismissButton({ id, tone, message }: DismissButtonProps) {
  const { colors } = useTheme();
  const dismiss = useDismissAlert();
  if (!id) return null;
  return (
    <Pressable
      role="button"
      aria-label={`Dismiss: ${message}`}
      onPress={() => dismiss(id)}
      style={({ pressed }) => [styles.dismiss, { opacity: pressed ? 0.5 : 1 }]}
    >
      <Icon icon={X} size={Platform.OS === "ios" ? 12 : 16} color={colors[tone]} />
    </Pressable>
  );
}

function ProblemLink({ problem: { id, plugin, tone, message } }: { problem: Problem }) {
  const { colors } = useTheme();
  return (
    <View style={styles.row}>
      <Link href={sectionHref(findPluginSection(plugin))} asChild>
        <Pressable style={styles.text}>
          <Line
            icon={findPluginUi(plugin)?.icon ?? TriangleAlert}
            tone={tone}
            text={message}
            trailing={
              <Icon
                icon={ChevronRight}
                size={Platform.OS === "ios" ? 11 : 15}
                color={colors[tone]}
              />
            }
          />
        </Pressable>
      </Link>
      <DismissButton id={id} tone={tone} message={message} />
    </View>
  );
}

/** One line for all that needs a look and that no card on the Overview says itself. */
export function ProblemLine() {
  const { colors } = useTheme();
  const status = useContext(HubContext);
  const { error } = useHubConnection();
  const [open, setOpen] = useState(false);
  if (!status || error) return null;

  // A plugin that did not start has no card to say so.
  const failed = new Set(status.plugins.filter(({ error }) => error).map(({ id }) => id));
  const problems = listProblems(status, pluginLabel).filter(
    ({ plugin, message }) => failed.has(plugin) || !findPluginUi(plugin)?.homeSays?.(message),
  );
  const [first] = problems;
  if (!first) return null;
  if (problems.length === 1) {
    return (
      <Box tone={first.tone}>
        <ProblemLink problem={first} />
      </Box>
    );
  }
  return (
    <Box tone={first.tone}>
      <Pressable role="button" aria-expanded={open} onPress={() => setOpen(!open)}>
        <Line
          icon={TriangleAlert}
          tone={first.tone}
          text={`${problems.length} things need a look`}
          trailing={
            <Icon
              icon={open ? ChevronDown : ChevronRight}
              size={Platform.OS === "ios" ? 11 : 15}
              color={colors[first.tone]}
            />
          }
        />
      </Pressable>
      {open &&
        problems.map((problem) => (
          <View
            key={`${problem.plugin}:${problem.message}`}
            style={{ borderTopWidth: separatorWidth, borderColor: colors.border }}
          >
            <ProblemLink problem={problem} />
          </View>
        ))}
    </Box>
  );
}

/** What is wrong with the things on this page, above their cards. */
export function SectionProblems({ section }: { section: SectionId }) {
  const status = useContext(HubContext);
  const { error } = useHubConnection();
  if (!status || error) return null;
  const alerts = status.alerts.filter(
    ({ plugin, message }) =>
      findPluginSection(plugin) === section && !findPluginUi(plugin)?.homeSays?.(message),
  );
  return alerts.map(({ id, plugin, message, urgent }) => {
    const tone = urgent ? "err" : "warn";
    return (
      <Box key={`${plugin}:${message}`} tone={tone}>
        <Line
          icon={findPluginUi(plugin)?.icon ?? TriangleAlert}
          tone={tone}
          text={message}
          trailing={<DismissButton id={id} tone={tone} message={message} />}
        />
      </Box>
    );
  });
}

const styles = StyleSheet.create({
  box: {
    paddingHorizontal: 14,
    borderRadius: metrics.radius,
    borderCurve: "continuous",
    overflow: "hidden",
  },
  line: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    minHeight: metrics.touchTarget,
    paddingVertical: 8,
  },
  text: { flex: 1 },
  row: { flexDirection: "row", alignItems: "center" },
  dismiss: {
    width: metrics.touchTarget,
    height: metrics.touchTarget,
    marginRight: -14,
    alignItems: "center",
    justifyContent: "center",
  },
});
