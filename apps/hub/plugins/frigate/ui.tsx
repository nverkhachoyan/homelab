import { Camera } from "lucide-react-native";
import type { PluginUi } from "../../client/sdk";
import { CamerasScreen } from "./ui/CamerasScreen";
import { HomeCamera } from "./ui/HomeCamera";

export default {
  label: "Cameras",
  icon: Camera,
  section: "cameras",
  cards: [CamerasScreen],
  home: { camera: HomeCamera },
} satisfies PluginUi;
