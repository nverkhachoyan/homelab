import { Radio } from "lucide-react-native";
import type { PluginUi } from "../../client/sdk";
import { EchoCard } from "./ui/EchoCard";

export default { icon: Radio, section: "devices", cards: [EchoCard] } satisfies PluginUi;
