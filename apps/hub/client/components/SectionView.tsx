import { useIsFocused } from "expo-router";
import { TriangleAlert } from "lucide-react-native";
import type { ReactElement } from "react";
import { Platform } from "react-native";
import type { PluginStatus } from "../../server/types.js";
import { useHub } from "../hooks/useHub";
import { useLayout } from "../hooks/useLayout";
import { PollingScope } from "../hooks/usePolling";
import { findPluginLabel, findPluginSection, findPluginUi } from "../plugin";
import { SECTIONS, type SectionId } from "../sections";
import { Boundary } from "./Boundary";
import { Button } from "./Button";
import { Card } from "./Card";
import { Columns } from "./Columns";
import { Overview } from "./Overview";
import { SectionProblems } from "./ProblemLine";
import { ConnectionsCard, SettingsShortcutCard } from "./SystemCards";
import { Text } from "./Text";

interface PluginErrorProps {
  id: string;
  message: string;
  onRetry?(): void;
}

function PluginError({ id, message, onRetry }: PluginErrorProps) {
  return (
    <Card icon={TriangleAlert} title={findPluginLabel(id)} tone="err">
      <Text role="alert" color="err" size={13}>
        {message}
      </Text>
      {onRetry && <Button onPress={onRetry}>Try again</Button>}
    </Card>
  );
}

function listCards({ id, error, showCards }: PluginStatus): ReactElement[] {
  if (error) return [<PluginError key={id} id={id} message={error} />];
  if (showCards === false) return [];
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

function SectionCards({ section }: { section: SectionId }) {
  const { plugins, capabilities } = useHub();
  const { hasSidebar } = useLayout();
  const cards = plugins.filter(({ id }) => findPluginSection(id) === section).flatMap(listCards);
  if (section === "system") cards.push(<ConnectionsCard key="connections" />);
  return (
    <>
      <SectionProblems section={section} />
      {section === "system" && Platform.OS !== "ios" && !hasSidebar && capabilities?.admin && (
        <SettingsShortcutCard />
      )}
      {cards.length > 0 ? <Columns>{cards}</Columns> : <EmptySection section={section} />}
    </>
  );
}

export function SectionView({ section }: { section: SectionId }) {
  return (
    <PollingScope active={useIsFocused()}>
      {section === "overview" ? <Overview /> : <SectionCards section={section} />}
    </PollingScope>
  );
}
