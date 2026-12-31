import { router } from "expo-router";
import { ChevronLeft } from "lucide-react-native";
import type { ReactNode } from "react";
import { ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useLayout } from "../hooks/useLayout";
import { metrics } from "../theme";
import { Button } from "./Button";
import { Header } from "./Header";
import { ConnectionLine } from "./ProblemLine";
import { Text } from "./Text";

interface SettingsPageProps {
  title: string;
  subtitle?: string;
  backHref?: "/settings";
  action?: ReactNode;
  children: ReactNode;
}

export function SettingsPage({ title, subtitle, backHref, action, children }: SettingsPageProps) {
  const { isWide, gap } = useLayout();
  const insets = useSafeAreaInsets();
  const gutter = isWide ? 28 : 14;
  const paddingLeft = gutter + (isWide ? 0 : insets.left);
  const paddingRight = gutter + insets.right;

  const goBack = () => {
    if (router.canGoBack()) router.back();
    else router.replace(backHref ?? "/settings");
  };

  return (
    <View style={styles.screen}>
      <Header
        title={backHref ? "Settings" : title}
        paddingLeft={paddingLeft}
        paddingRight={paddingRight}
      />
      <ScrollView
        automaticallyAdjustKeyboardInsets
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={[
          styles.width,
          { gap, paddingLeft, paddingRight, paddingTop: gap, paddingBottom: isWide ? 48 : 24 },
        ]}
      >
        <ConnectionLine />
        {backHref && (
          <View style={styles.subhead}>
            <Button variant="ghost" icon={ChevronLeft} label="Back to Settings" onPress={goBack} />
            <View style={styles.subheadText}>
              <Text role="heading" aria-level={2} size={18} weight="600" numberOfLines={1}>
                {title}
              </Text>
              {subtitle && (
                <Text color="muted" size={12.5} numberOfLines={1}>
                  {subtitle}
                </Text>
              )}
            </View>
            {action}
          </View>
        )}
        {children}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  width: { width: "100%", maxWidth: metrics.contentMaxWidth, alignSelf: "center" },
  subhead: { flexDirection: "row", alignItems: "center", gap: 8 },
  subheadText: { flex: 1, minWidth: 0, gap: 2 },
});
