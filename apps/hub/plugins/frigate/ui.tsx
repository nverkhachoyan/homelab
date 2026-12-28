import { Camera } from "lucide-react-native";
import { useState } from "react";
import {
  Badge,
  Card,
  CardSkeleton,
  formatTimeAgo,
  type PluginUi,
  Subsection,
  Tile,
  usePolling,
} from "../../client/sdk";
import type { FrigateCameras } from "./types.js";
import {
  CAMERAS_REFRESH_MS,
  getActivity,
  getCameras,
  RECORDED_EVENTS,
  REFRESH_MS,
  TOPIC,
} from "./ui/api";
import { EventFeed } from "./ui/EventFeed";
import { EventModal } from "./ui/EventModal";
import { describeEvent, type EventFilter, type FeedEvent, listEvents } from "./ui/events";
import { LiveView } from "./ui/LiveView";

function findName(cameras: FrigateCameras | null, camera: string): string {
  return cameras?.cameras.find(({ name }) => name === camera)?.friendlyName ?? camera;
}

function FrigateCard() {
  const [filter, setFilter] = useState<EventFilter>("all");
  const [opened, setOpened] = useState<FeedEvent | null>(null);
  const activity = usePolling(getActivity, REFRESH_MS, TOPIC);
  const cameras = usePolling(getCameras, CAMERAS_REFRESH_MS);
  const configured = cameras.data?.configured ?? false;
  const recorded = usePolling(RECORDED_EVENTS[filter], REFRESH_MS, {
    ...TOPIC,
    enabled: configured,
  });

  const events = listEvents(recorded.data?.events ?? null, activity.data, filter, Date.now());
  const isLoading =
    (!activity.data && !activity.error) || (configured && !recorded.data && !recorded.error);
  const nameOf = (camera: string) => findName(cameras.data, camera);

  return (
    <Card
      icon={Camera}
      title="Cameras"
      error={cameras.error ?? recorded.error ?? activity.error}
      action={events.length > 0 && <Badge tone="muted">{events.length} recent</Badge>}
    >
      {cameras.data ? (
        <LiveView
          cameras={cameras.data}
          snapshots={activity.data?.snapshots ?? []}
          paused={opened !== null}
          onRefresh={() => {
            void activity.refresh();
            if (!configured) void cameras.refresh();
          }}
        />
      ) : (
        !cameras.error && <CardSkeleton rows={2} />
      )}
      <Subsection label="Recent events">
        <EventFeed
          events={events}
          loading={isLoading}
          filter={filter}
          nameOf={nameOf}
          onFilter={setFilter}
          onOpen={setOpened}
        />
      </Subsection>
      {opened && (
        <EventModal
          event={opened}
          cameraName={nameOf(opened.camera)}
          onClose={() => setOpened(null)}
        />
      )}
    </Card>
  );
}

function CameraTile() {
  const { data } = usePolling(getActivity, REFRESH_MS, TOPIC);
  const cameras = usePolling(getCameras, CAMERAS_REFRESH_MS);
  const latest = data?.events[0];
  return (
    <Tile
      icon={Camera}
      label="Cameras"
      value={!data ? "—" : latest ? describeEvent({ ...latest, subLabel: null }) : "Quiet"}
      detail={
        latest
          ? `${findName(cameras.data, latest.camera)} · ${formatTimeAgo(latest.receivedAt)}`
          : data && "No new activity"
      }
    />
  );
}

export default {
  icon: Camera,
  section: "cameras",
  cards: [FrigateCard],
  tiles: [CameraTile],
} satisfies PluginUi;
