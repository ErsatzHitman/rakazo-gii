import { t } from "@lingui/core/macro";
import { typeScale } from "@rakazo/ui-tokens";
import * as SplashScreen from "expo-splash-screen";
import type { ReactNode } from "react";
import { Component } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { mobileTokens } from "../../lib/appearance/appearance";
import { shape } from "../../lib/appearance/shape";
import { reportMobileError } from "../../lib/platform/monitoring";
import { completeMobileStartup } from "../../lib/platform/startup";

type Props = { children: ReactNode };
type State = { failed: boolean };

/** Keep a render failure from becoming a blank release screen. */
export class AppErrorBoundary extends Component<Props, State> {
  override state: State = { failed: false };

  static getDerivedStateFromError(): State {
    return { failed: true };
  }

  override componentDidCatch(error: Error) {
    reportMobileError(error, "react.render");
    void SplashScreen.hideAsync()
      .then(completeMobileStartup)
      .catch(() => undefined);
  }

  override render() {
    if (!this.state.failed) return this.props.children;
    const tokens = mobileTokens();
    return (
      <View style={[styles.screen, { backgroundColor: tokens.background }]}>
        <Text accessibilityRole="header" style={[styles.title, { color: tokens.foreground }]}>
          {t`Could not load`}
        </Text>
        <Pressable
          accessibilityRole="button"
          onPress={() => this.setState({ failed: false })}
          style={({ pressed }) => [
            styles.action,
            { backgroundColor: tokens.primary, opacity: pressed ? 0.7 : 1 },
          ]}
        >
          <Text style={[styles.actionText, { color: tokens.primaryForeground }]}>
            {t`Try again`}
          </Text>
        </Pressable>
      </View>
    );
  }
}

// Plain views and a plain press: this screen must draw even when the rest of the app cannot.
const styles = StyleSheet.create({
  screen: { flex: 1, alignItems: "center", justifyContent: "center", gap: 24, padding: 32 },
  title: { ...typeScale.headline, textAlign: "center" },
  action: {
    ...shape.button,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 28,
  },
  actionText: { ...typeScale.cardTitle },
});
