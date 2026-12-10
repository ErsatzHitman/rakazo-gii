import { ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import type { BotAvatarSet } from "@rakazo/contracts";
import { BOT_COLORS } from "@rakazo/contracts";
import {
  botLookState,
  botLookWithColor,
  botLookWithShape,
  SHIPPED_BOT_AVATAR_SHAPE_KEYS,
} from "@rakazo/core";
import { typeScale } from "@rakazo/ui-tokens";
import type { ReactNode } from "react";
import { Text, View } from "react-native";
import { shape as shapes } from "../../lib/appearance/shape";
import { useMobileTokens } from "../../lib/native/native";
import { PressableScale } from "../ui/pressable-scale";
import { BotAvatar } from "./bot-avatar";
/**
 * The shape grid and color row for a bot's look, as on web. With `organicIdentities`, the grid
 * offers the organic body each identity draws (for a bot that has no id yet); without them,
 * "Default" restores the bot's own organic body.
 */
export function BotLookPicker({
  value,
  identity,
  organicIdentities,
  avatarSet,
  disabled = false,
  onChange,
}: {
  value: string;
  identity?: string;
  organicIdentities?: readonly string[];
  avatarSet: BotAvatarSet;
  /** While the look is being saved, so what is shown stays what is saved. */
  disabled?: boolean;
  onChange: (value: string, identity?: string) => void;
}) {
  const { t } = useLingui();
  const tokens = useMobileTokens();
  const { photo, shapeIndex: shape, color, defaultLook } = botLookState(value);
  const labeled = !organicIdentities;

  return (
    <View style={{ gap: 24 }}>
      {avatarSet === "organic" ? (
        <View style={section}>
          {labeled ? <Label>{t`Shape`}</Label> : null}
          <View accessibilityRole="radiogroup" style={[grid, { backgroundColor: tokens.card }]}>
            {organicIdentities ? (
              organicIdentities.map((organic, index) => (
                <Choice
                  disabled={disabled}
                  key={organic}
                  label={t`Shape ${ph({ number: index + 1 })}`}
                  selected={defaultLook && identity === organic}
                  onPress={() => onChange(color, organic)}
                >
                  <BotAvatar color={color} identity={organic} size={SWATCH} />
                </Choice>
              ))
            ) : (
              <Choice
                disabled={disabled}
                label={t`Default`}
                selected={defaultLook}
                onPress={() => onChange(color)}
              >
                <BotAvatar color={color} identity={identity} size={SWATCH} />
              </Choice>
            )}
            {SHIPPED_BOT_AVATAR_SHAPE_KEYS.map((key, index) => (
              <Choice
                disabled={disabled}
                key={key}
                label={t`Shape ${ph({ number: index + 1 + (organicIdentities?.length ?? 0) })}`}
                selected={shape === index}
                onPress={() => onChange(botLookWithShape(color, index))}
              >
                <BotAvatar
                  color={botLookWithShape(color, index)}
                  identity={identity}
                  size={SWATCH}
                />
              </Choice>
            ))}
          </View>
        </View>
      ) : null}
      <View style={section}>
        {labeled ? <Label>{t`Color`}</Label> : null}
        <View accessibilityRole="radiogroup" style={[grid, { backgroundColor: tokens.card }]}>
          {BOT_COLORS.map((option, index) => {
            const selected = !photo && color.toLowerCase() === option.toLowerCase();
            return (
              <PressableScale
                key={option}
                accessibilityRole="radio"
                accessibilityLabel={t`Color ${ph({ number: index + 1 })}`}
                accessibilityState={{ checked: selected, disabled }}
                disabled={disabled}
                onPress={() => onChange(botLookWithColor(value, option))}
                style={{
                  width: SWATCH + RING * 2,
                  height: SWATCH + RING * 2,
                  borderRadius: SWATCH / 2 + RING,
                  padding: 3,
                  borderWidth: 2,
                  borderColor: selected ? tokens.foreground : "transparent",
                }}
              >
                <View
                  style={{
                    flex: 1,
                    borderRadius: SWATCH / 2,
                    backgroundColor: option,
                  }}
                />
              </PressableScale>
            );
          })}
        </View>
      </View>
    </View>
  );
}

/** The size of a shape or colour choice, and the ring around the selected one. */
const SWATCH = 40;
const RING = 4;

const section = { gap: 7 } as const;

const grid = {
  ...shapes.card,
  flexDirection: "row",
  flexWrap: "wrap",
  justifyContent: "center",
  gap: 8,
  padding: 12,
} as const;

function Label({ children }: { children: string }) {
  const tokens = useMobileTokens();
  return (
    <Text
      accessibilityRole="header"
      style={{
        ...typeScale.label,
        color: tokens.mutedForeground,
        paddingStart: shapes.row.paddingHorizontal,
      }}
    >
      {children}
    </Text>
  );
}

function Choice({
  disabled,
  label,
  selected,
  onPress,
  children,
}: {
  disabled: boolean;
  label: string;
  selected: boolean;
  onPress: () => void;
  children: ReactNode;
}) {
  const tokens = useMobileTokens();
  return (
    <PressableScale
      accessibilityRole="radio"
      accessibilityLabel={label}
      accessibilityState={{ checked: selected, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={{
        ...shapes.option,
        padding: RING - 2,
        borderWidth: 2,
        borderColor: selected ? tokens.foreground : "transparent",
      }}
    >
      {children}
    </PressableScale>
  );
}
