import { AuthGate } from "../../components/AuthGate";
import { RootStack } from "../../components/RootStack";

export default function HubLayout() {
  return (
    <AuthGate>
      <RootStack />
    </AuthGate>
  );
}
