import { Camera } from "lucide-react-native";
import { formatTimeAgo, type PluginUi, Tile, usePolling } from "../../client/sdk";
import { CAMERAS_REFRESH_MS, getActivity, getCameras, REFRESH_MS, TOPIC } from "./ui/api";
import { CamerasScreen } from "./ui/CamerasScreen";
import { describeEvent } from "./ui/events";

function CameraTile() {
  const { data } = usePolling(getActivity, REFRESH_MS, TOPIC);
  const cameras = usePolling(getCameras, CAMERAS_REFRESH_MS);
  const latest = data?.events[0];
  const cameraName =
    cameras.data?.cameras.find(({ name }) => name === latest?.camera)?.friendlyName ??
    latest?.camera;
  return (
    <Tile
      icon={Camera}
      label="Cameras"
      value={!data ? "—" : latest ? describeEvent({ ...latest, subLabel: null }) : "Quiet"}
      detail={
        latest ? `${cameraName} · ${formatTimeAgo(latest.receivedAt)}` : data && "No new activity"
      }
    />
  );
}

export default {
  icon: Camera,
  section: "cameras",
  cards: [CamerasScreen],
  tiles: [CameraTile],
} satisfies PluginUi;
