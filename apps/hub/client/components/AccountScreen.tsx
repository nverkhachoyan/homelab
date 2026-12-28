import { Redirect } from "expo-router";

/** The account menu in the header covers this outside iOS. */
export function AccountScreen() {
  return <Redirect href="/overview" />;
}
