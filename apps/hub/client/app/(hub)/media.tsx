import { Redirect } from "expo-router";

/** Where the page used to be, for bookmarks. */
export default function OldMediaScreen() {
  return <Redirect href="/overview/media" />;
}
