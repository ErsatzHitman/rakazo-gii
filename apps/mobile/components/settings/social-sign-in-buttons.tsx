import { ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import type { SignInProvider } from "@rakazo/contracts";
import { signInProviderGroups } from "@rakazo/contracts";
import { fontWeight, typeScale } from "@rakazo/ui-tokens";
import type { ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import Svg, { Path } from "react-native-svg";
import { dimOnPress } from "../../lib/appearance/press";
import { iconSize, shape } from "../../lib/appearance/shape";
import { useMobileTokens, useResolvedAppearance } from "../../lib/native/native";
import { NativeProviderButton } from "../native/native-provider-button";
import { NativeSymbol } from "../native/native-symbol";
import { PressableScale } from "../ui/pressable-scale";

/**
 * The ways in, as 52pt pills: each provider (a solid provider in ink, an outline one in the
 * neutral fill), then email and passkey in the neutral fill. Organization SSO beside personal
 * providers is a quiet text action below them.
 */
export function SocialSignInButtons({
  providers,
  disabled,
  onPress,
  onEmail,
  onPasskey,
}: {
  providers: SignInProvider[];
  disabled?: boolean;
  onPress: (providerId: string) => void;
  onEmail?: () => void;
  onPasskey?: () => void;
}) {
  const { t } = useLingui();
  const tokens = useMobileTokens();
  const scheme = useResolvedAppearance();
  if (providers.length === 0 && !onEmail && !onPasskey) return null;
  const { primary, secondary } = signInProviderGroups(providers);
  const dark = scheme === "dark";
  const neutral = providerColors("outline", tokens);
  return (
    <View style={{ gap: 12 }}>
      {primary.map((provider) => {
        const colors = providerColors(provider.presentation?.variant, tokens);
        return (
          <NativeProviderButton
            key={provider.id}
            provider={provider}
            disabled={disabled}
            dark={dark}
            onPress={() => onPress(provider.id)}
          >
            <Choice
              label={t`Continue with ${ph({ name: provider.name })}`}
              disabled={disabled}
              onPress={() => onPress(provider.id)}
              colors={colors}
              mark={
                provider.presentation?.mark ? (
                  <Svg
                    width={iconSize.circle}
                    height={iconSize.circle}
                    viewBox={provider.presentation.mark.viewBox}
                  >
                    {provider.presentation.mark.paths.map((path) => (
                      <Path key={path.d} d={path.d} fill={path.fill ?? colors.label} />
                    ))}
                  </Svg>
                ) : null
              }
            />
          </NativeProviderButton>
        );
      })}
      {onEmail ? (
        <Choice
          label={t`Continue with email`}
          mark={
            <NativeSymbol
              ios="envelope"
              android="mail-outline"
              size={iconSize.circle}
              color={neutral.label}
            />
          }
          disabled={disabled}
          onPress={onEmail}
          colors={neutral}
        />
      ) : null}
      {onPasskey ? (
        <Choice
          label={t`Continue with passkey`}
          mark={
            <NativeSymbol
              ios="key"
              android="key-outline"
              size={iconSize.circle}
              color={neutral.label}
            />
          }
          disabled={disabled}
          onPress={onPasskey}
          colors={neutral}
        />
      ) : null}
      {secondary.map((provider) => (
        <Pressable
          key={provider.id}
          accessibilityRole="button"
          disabled={disabled}
          onPress={() => onPress(provider.id)}
          style={dimOnPress({
            alignSelf: "center",
            maxWidth: "100%",
            minHeight: 44,
            justifyContent: "center",
            paddingHorizontal: 8,
            opacity: disabled ? 0.45 : 1,
          })}
        >
          <Text
            style={{
              ...typeScale.secondary,
              textAlign: "center",
              flexShrink: 1,
              fontWeight: fontWeight.medium,
              color: tokens.mutedForeground,
            }}
          >
            {t`Continue with ${ph({ name: provider.name })}`}
          </Text>
        </Pressable>
      ))}
    </View>
  );
}

type ChoiceColors = { background: string; label: string };

/** A solid provider is the ink pill; everything else sits in the neutral fill. */
function providerColors(
  variant: string | undefined,
  tokens: ReturnType<typeof useMobileTokens>,
): ChoiceColors {
  return variant === "outline"
    ? { background: tokens.secondary, label: tokens.foreground }
    : { background: tokens.primary, label: tokens.primaryForeground };
}

function Choice({
  label,
  disabled,
  onPress,
  mark,
  colors,
}: {
  label: string;
  disabled?: boolean;
  onPress: () => void;
  mark: ReactNode;
  colors: ChoiceColors;
}) {
  return (
    <PressableScale
      accessibilityRole="button"
      accessibilityState={disabled ? { disabled } : undefined}
      disabled={disabled}
      onPress={onPress}
      style={{
        ...shape.button,
        alignSelf: "stretch",
        backgroundColor: colors.background,
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "center",
        gap: 10,
        paddingHorizontal: shape.row.paddingHorizontal,
        paddingVertical: 10,
        opacity: disabled ? 0.45 : 1,
      }}
    >
      {mark}
      <Text
        style={{ ...typeScale.cardTitle, flexShrink: 1, textAlign: "center", color: colors.label }}
      >
        {label}
      </Text>
    </PressableScale>
  );
}
