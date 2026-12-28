import { AuthGate } from "../../components/AuthGate";
import { NavigationShell } from "../../components/NavigationShell";

export default function HubLayout() {
  return (
    <AuthGate>
      <NavigationShell />
    </AuthGate>
  );
}
