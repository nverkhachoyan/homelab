import { useIsFocused } from "expo-router";
import { TriangleAlert } from "lucide-react-native";
import { type ReactElement, useMemo } from "react";
import { Platform, StyleSheet, View } from "react-native";
import type { PluginStatus } from "../../server/types.js";
import { useHub } from "../hooks/useHub";
import { useLayout } from "../hooks/useLayout";
import { PollingScope } from "../hooks/usePolling";
import { pluginLabel } from "../lib/admin";
import { findPluginSection, findPluginUi } from "../plugin";
import { SECTIONS, type SectionId } from "../sections";
import { ActivityCard } from "./ActivityCard";
import { Boundary } from "./Boundary";
import { Button } from "./Button";
import { Card } from "./Card";
import { Columns } from "./Columns";
import { AdminShortcutCard, ConnectionsCard, ServicesCard } from "./SystemCards";
import { Text } from "./Text";
import { TileCellContext, TileSectionContext } from "./tileContext";

interface PluginErrorProps {
  id: string;
  message: string;
  onRetry?(): void;
}

function PluginError({ id, message, onRetry }: PluginErrorProps) {
  return (
    <Card icon={TriangleAlert} title={pluginLabel(id)} tone="err">
      <Text role="alert" color="err" size={13}>
        {message}
      </Text>
      {onRetry && <Button onPress={onRetry}>Try again</Button>}
    </Card>
  );
}

function listCards({ id, error }: PluginStatus): ReactElement[] {
  if (error) return [<PluginError key={id} id={id} message={error} />];
  return (findPluginUi(id)?.cards ?? []).map((PluginCard, index) => (
    <Boundary
      // biome-ignore lint/suspicious/noArrayIndexKey: plugin card order is static
      key={`${id}-${index}`}
      fallback={(message, retry) => <PluginError id={id} message={message} onRetry={retry} />}
    >
      <PluginCard />
    </Boundary>
  ));
}

function listTiles(plugins: PluginStatus[]): ReactElement[] {
  return SECTIONS.flatMap((section) =>
    plugins
      .filter(({ id, error }) => !error && findPluginSection(id) === section.id)
      .flatMap(({ id }) =>
        (findPluginUi(id)?.tiles ?? []).map((PluginTile, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: plugin tile order is static
          <Boundary key={`${id}-${index}`} fallback={() => null}>
            <TileSectionContext value={section.id}>
              <PluginTile />
            </TileSectionContext>
          </Boundary>
        )),
      ),
  );
}

function TileGrid({ tiles }: { tiles: ReactElement[] }) {
  const { isWide, gap } = useLayout();
  const cell = useMemo(
    () => ({
      flexGrow: isWide ? 0 : 1,
      width: isWide ? ("33.3333%" as const) : ("50%" as const),
      padding: gap / 2,
    }),
    [isWide, gap],
  );
  return (
    <TileCellContext value={cell}>
      <View style={[styles.grid, { margin: -gap / 2 }]}>{tiles}</View>
    </TileCellContext>
  );
}

function EmptySection({ section }: { section: SectionId }) {
  const { icon, label } = SECTIONS.find(({ id }) => id === section) ?? SECTIONS[0];
  return (
    <Card icon={icon} title={label}>
      <Text color="muted" size={13}>
        Nothing to show here yet.
      </Text>
    </Card>
  );
}

export function SectionView({ section }: { section: SectionId }) {
  const { plugins, capabilities, links } = useHub();
  const { hasSidebar } = useLayout();
  const isFocused = useIsFocused();
  const isOverview = section === "overview";

  const tiles = isOverview ? listTiles(plugins) : [];
  const cards = plugins.filter(({ id }) => findPluginSection(id) === section).flatMap(listCards);
  if (isOverview && capabilities?.activity !== false) cards.push(<ActivityCard key="activity" />);
  if (section === "system") cards.push(<ConnectionsCard key="connections" />);

  return (
    <PollingScope active={isFocused}>
      {section === "system" && Platform.OS !== "ios" && !hasSidebar && capabilities?.admin && (
        <AdminShortcutCard />
      )}
      {tiles.length > 0 && <TileGrid tiles={tiles} />}
      {cards.length > 0 && <Columns>{cards}</Columns>}
      {isOverview && !hasSidebar && links.length > 0 && <ServicesCard links={links} />}
      {tiles.length + cards.length === 0 && <EmptySection section={section} />}
    </PollingScope>
  );
}

const styles = StyleSheet.create({
  grid: { flexDirection: "row", flexWrap: "wrap" },
});
