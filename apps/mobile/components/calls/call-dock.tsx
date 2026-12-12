import { ScrollView } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useSideInsets } from "../../lib/layout/side-insets";
import { native } from "../../lib/native/native";
import { CallCard } from "./CallCard";
import { VoicePlayerBar } from "./voice-player-bar";

export function CallDock({ call }: { call: boolean }) {
  const sides = useSideInsets();
  const { bottom } = useSafeAreaInsets();
  return (
    <ScrollView
      keyboardShouldPersistTaps="handled"
      // The dock sits outside the screens, over the bare window: paint it as a page.
      style={{
        flexGrow: 0,
        flexShrink: 1,
        maxHeight: "50%",
        backgroundColor: String(native.page),
      }}
      contentContainerStyle={sides}
    >
      <CallCard />
      {/* On a call, the call card holds Stop for the reply being said. */}
      {call ? null : <VoicePlayerBar style={{ marginTop: 8, marginBottom: bottom + 8 }} />}
    </ScrollView>
  );
}
