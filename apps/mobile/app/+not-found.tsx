import { Redirect } from "expo-router";

/** An unknown link, such as one from a newer server, opens the start screen instead of a developer page. */
export default function NotFound() {
  return <Redirect href="/" />;
}
