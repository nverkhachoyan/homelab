import { Redirect } from "expo-router";

/** The activity card on the overview has the whole feed outside iOS. */
export function ActivityScreen() {
  return <Redirect href="/overview" />;
}
