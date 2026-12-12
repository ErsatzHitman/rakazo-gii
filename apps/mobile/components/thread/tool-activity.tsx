import { plural } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { ChatMarkdown } from "@rakazo/chat-ui/native";
import type { ActivityStatus } from "@rakazo/chat-ui/tool-activity";
import {
  LIVE_TOOL_STEP_WINDOW,
  toolActivity,
  toolActivityIcon,
  toolStepStatus,
} from "@rakazo/chat-ui/tool-activity";
import type { MessageBlock } from "@rakazo/contracts";
import type { ToolStep } from "@rakazo/core";
import { formatCompactDuration } from "@rakazo/core";
import { fontWeight, typeScale } from "@rakazo/ui-tokens";
import { useState } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import { useReducedMotion } from "react-native-reanimated";
import { mobileTokens } from "../../lib/appearance/appearance";
import { dimOnPress } from "../../lib/appearance/press";
import { shape } from "../../lib/appearance/shape";
import { useResolvedAppearance } from "../../lib/native/native";
import { NativeSymbol } from "../native/native-symbol";

const tools = {
  time: { ios: "clock", android: "time-outline" },
  draft: { ios: "square.and.pencil", android: "create-outline" },
  web: { ios: "globe", android: "globe-outline" },
  mail: { ios: "envelope", android: "mail-outline" },
  search: { ios: "magnifyingglass", android: "search-outline" },
  terminal: { ios: "terminal", android: "terminal-outline" },
  file: { ios: "doc.text", android: "document-text-outline" },
  agent: { ios: "person.2", android: "people-outline" },
  computer: { ios: "desktopcomputer", android: "desktop-outline" },
  calendar: { ios: "calendar", android: "calendar-outline" },
  tool: { ios: "wrench", android: "build-outline" },
} as const;

export function ToolSymbol({ label }: { label: string }) {
  return (
    <NativeSymbol
      {...tools[toolActivityIcon(label)]}
      size={16}
      color={mobileTokens().mutedForeground}
    />
  );
}

function tone(status: ActivityStatus) {
  const tokens = mobileTokens();
  return status === "failed"
    ? tokens.destructive
    : status === "done"
      ? tokens.success
      : tokens.mutedForeground;
}

export function ActivitySymbol({ status }: { status: ActivityStatus }) {
  const reduced = useReducedMotion();
  const color = tone(status);
  if (status === "running" && !reduced) return <ActivityIndicator size="small" color={color} />;
  const icon = {
    done: { ios: "checkmark.circle", android: "checkmark-circle-outline" },
    failed: { ios: "exclamationmark.circle", android: "alert-circle-outline" },
    stopped: { ios: "stop.circle", android: "stop-circle-outline" },
    running: { ios: "clock", android: "time-outline" },
    unknown: { ios: "waveform.path.ecg", android: "pulse-outline" },
  } as const;
  return <NativeSymbol {...icon[status]} size={16} color={color} />;
}

const row = {
  flexDirection: "row",
  alignItems: "center",
  minHeight: 44,
  paddingHorizontal: 12,
  paddingVertical: 8,
  gap: 8,
} as const;

function Step({ step, current, allDone }: { step: ToolStep; current: boolean; allDone: boolean }) {
  const { t } = useLingui();
  const [expanded, setExpanded] = useState(false);
  const tokens = mobileTokens();
  const colorScheme = useResolvedAppearance();
  const status = toolStepStatus(step, current);
  const { failed, stopped, succeeded } = step.outcomes ?? {};
  const result =
    status === "running"
      ? t`Running`
      : status === "done"
        ? t`Done`
        : failed === step.count
          ? t`Failed`
          : stopped === step.count
            ? t`Stopped`
            : undefined;
  const resultStyle = { ...typeScale.secondary, color: tone(status) };
  const content = (
    <>
      <ToolSymbol label={step.label} />
      <Text style={{ ...typeScale.body, color: tokens.foreground, flex: 1 }}>
        {step.label}
        {step.count > 1 ? ` ×${step.count}` : null}
      </Text>
      {status === "running" ? <ActivitySymbol status={status} /> : null}
      {allDone ? null : result ? (
        <Text style={{ ...resultStyle, maxWidth: "42%" }}>{result}</Text>
      ) : failed || stopped || succeeded ? (
        <View style={{ alignItems: "flex-end", maxWidth: "42%" }}>
          {failed ? (
            <Text style={{ ...resultStyle, color: tokens.destructive }}>{t`${failed} failed`}</Text>
          ) : null}
          {stopped ? (
            <Text
              style={{ ...resultStyle, color: tokens.mutedForeground }}
            >{t`${stopped} stopped`}</Text>
          ) : null}
          {succeeded ? (
            <Text style={{ ...resultStyle, color: tokens.success }}>{t`${succeeded} done`}</Text>
          ) : null}
        </View>
      ) : null}
    </>
  );
  return (
    <View style={{ borderTopWidth: 1, borderColor: tokens.border }}>
      {step.note ? (
        <>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded }}
            onPress={() => setExpanded(!expanded)}
            style={dimOnPress(row)}
          >
            {content}
            <NativeSymbol
              ios={expanded ? "chevron.up" : "chevron.down"}
              android={expanded ? "chevron-up" : "chevron-down"}
              size={14}
              color={tokens.mutedForeground}
            />
          </Pressable>
          {expanded ? (
            <View
              style={{
                ...shape.option,
                backgroundColor: tokens.surfaceHeader,
                marginHorizontal: 12,
                marginBottom: 12,
                padding: 12,
              }}
            >
              <ChatMarkdown palette={tokens} colorScheme={colorScheme}>
                {step.note}
              </ChatMarkdown>
            </View>
          ) : null}
        </>
      ) : (
        <View style={row}>{content}</View>
      )}
    </View>
  );
}

export function ToolActivity({
  block,
  live,
  activityLabel,
}: {
  block: Extract<MessageBlock, { kind: "steps" }>;
  live: boolean;
  activityLabel?: string;
}) {
  const { t } = useLingui();
  const tokens = mobileTokens();
  const [expanded, setExpanded] = useState(live);
  const [showEarlier, setShowEarlier] = useState(false);
  const { steps, durationMs } = block;
  const { count, status, failed, stopped } = toolActivity(steps, live);
  if (!count) return null;
  const statusInHeading = live && expanded ? "unknown" : status;
  const label =
    live && !expanded
      ? t`Working…`
      : live
        ? t`Activity`
        : failed
          ? t`${failed} failed`
          : stopped
            ? t`${stopped} stopped`
            : status === "done"
              ? t`Done`
              : t`Activity`;
  const earlier = live && !showEarlier ? Math.max(0, steps.length - LIVE_TOOL_STEP_WINDOW) : 0;
  const duration = !live && formatCompactDuration(durationMs);
  return (
    <View
      style={{
        ...shape.field,
        borderColor: status === "failed" ? tokens.dangerEdge : tokens.border,
        borderWidth: 1,
        backgroundColor: tokens.card,
        maxWidth: 352,
        alignSelf: "stretch",
      }}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded, busy: live }}
        accessibilityLiveRegion="polite"
        onPress={() => setExpanded(!expanded)}
        style={dimOnPress(row)}
      >
        <ActivitySymbol status={statusInHeading} />
        <View
          style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, alignItems: "center", flex: 1 }}
        >
          <Text
            style={{
              ...typeScale.body,
              fontWeight: fontWeight.medium,
              color: statusInHeading === "unknown" ? tokens.foreground : tone(status),
            }}
          >
            {label}
          </Text>
          <Text
            style={{ ...typeScale.secondary, color: tokens.mutedForeground }}
          >{t`${plural(count, { one: "# tool", other: "# tools" })}`}</Text>
          {duration ? (
            <Text style={{ ...typeScale.secondary, color: tokens.mutedForeground }}>
              {duration}
            </Text>
          ) : null}
        </View>
        <NativeSymbol
          ios={expanded ? "chevron.up" : "chevron.down"}
          android={expanded ? "chevron-up" : "chevron-down"}
          size={14}
          color={tokens.mutedForeground}
        />
      </Pressable>
      {expanded ? (
        <>
          {earlier ? (
            <Pressable
              accessibilityRole="button"
              style={dimOnPress(row)}
              onPress={() => setShowEarlier(true)}
            >
              <Text
                style={{ ...typeScale.secondary, color: tokens.link }}
              >{t`${plural(earlier, { one: "+# earlier step", other: "+# earlier steps" })}`}</Text>
            </Pressable>
          ) : null}
          {steps.slice(earlier).map((step, index) => (
            <Step
              key={index + earlier}
              step={step}
              allDone={status === "done"}
              current={live && index + earlier === steps.length - 1}
            />
          ))}
          {activityLabel ? (
            <Text
              accessibilityLiveRegion="polite"
              style={{
                ...typeScale.secondary,
                color: tokens.mutedForeground,
                paddingHorizontal: 12,
                paddingVertical: 8,
                borderTopWidth: 1,
                borderColor: tokens.border,
              }}
            >
              {activityLabel}
            </Text>
          ) : null}
        </>
      ) : null}
    </View>
  );
}
