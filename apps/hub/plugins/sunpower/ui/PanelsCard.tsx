import { LayoutGrid } from "lucide-react-native";
import { Badge, Card, formatTimeAgo, List, ListRow, Text } from "../../../client/sdk";
import type { SolarArrayStatus, SolarStatus } from "../types.js";
import { formatKw, formatKwh } from "./format";

function describePanels({
  panelCount,
  activePanels,
}: Pick<SolarStatus, "panelCount" | "activePanels">): string {
  return panelCount > 0
    ? `${activePanels} of ${panelCount} panels working`
    : "No panels have answered yet";
}

function ArrayRow({ array }: { array: SolarArrayStatus }) {
  const { name, online, error, productionKw, todayKwh, lifetimeKwh, activePanels } = array;
  const details = [
    describePanels(array),
    todayKwh !== null && `${formatKwh(todayKwh)} today`,
    lifetimeKwh !== null && `${formatKwh(lifetimeKwh)} in all`,
  ];
  return (
    <ListRow
      title={name}
      detail={error ?? details.filter(Boolean).join(" · ")}
      trailing={
        online ? (
          <Badge tone={activePanels > 0 ? "ok" : "muted"}>
            {productionKw === null ? "—" : formatKw(productionKw)}
          </Badge>
        ) : (
          <Badge tone="err">Offline</Badge>
        )
      }
    />
  );
}

/** For when something is wrong with the panels, which is not what most people come for. */
export function PanelsCard({ solar }: { solar: SolarStatus }) {
  const { arrays = [], lifetimeKwh, updatedAt } = solar;
  const details = [
    arrays.length < 2 && describePanels(solar),
    lifetimeKwh !== null && `${formatKwh(lifetimeKwh)} made since the start`,
    updatedAt && `updated ${formatTimeAgo(updatedAt)}`,
  ];
  return (
    <Card icon={LayoutGrid} title="Panels">
      {arrays.length > 1 && (
        <List>
          {arrays.map((array) => (
            <ArrayRow key={array.id} array={array} />
          ))}
        </List>
      )}
      <Text color="muted" size={12.5}>
        {details.filter(Boolean).join(", ")}
      </Text>
    </Card>
  );
}
