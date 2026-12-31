import { Wind } from "lucide-react-native";
import { Card, CardSkeleton, type PluginUi, SheetRow } from "../../client/sdk";
import { DiffuserPanel } from "./ui/DiffuserPanel";
import { describeAutomation } from "./ui/describe";
import { HomeScent } from "./ui/HomeScent";
import { ScentAutomationPanel } from "./ui/ScentAutomationPanel";
import { useDiffuser } from "./ui/useDiffuser";

function DiffuserCard() {
  const control = useDiffuser();
  const { data, error } = control.polled;
  return (
    <Card icon={Wind} title="Scent" error={error}>
      {data ? (
        <>
          <DiffuserPanel control={control} data={data} />
          <SheetRow title="Automatic scent" value={describeAutomation(data.automation)}>
            <ScentAutomationPanel polled={control.polled} automation={data.automation} />
          </SheetRow>
        </>
      ) : (
        !error && <CardSkeleton rows={2} />
      )}
    </Card>
  );
}

export default {
  label: "Scent Diffuser",
  icon: Wind,
  section: "devices",
  cards: [DiffuserCard],
  home: { scent: HomeScent },
  homeSays: () => true,
} satisfies PluginUi;
