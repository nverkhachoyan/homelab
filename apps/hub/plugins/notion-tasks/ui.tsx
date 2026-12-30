import { CheckSquare } from "lucide-react-native";
import type { PluginUi } from "../../client/sdk";
import { HomeTasks } from "./ui/HomeTasks";

export default {
  icon: CheckSquare,
  section: "overview",
  cards: [],
  home: { tasks: HomeTasks },
} satisfies PluginUi;
