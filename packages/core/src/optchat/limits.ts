export const OPTCHAT_LIMITS = {
  lineBytes: 512,
  viewHighBytes: 128_000,
  viewLowBytes: 64_000,
  compactionViewLowBytes: 16_000,
  compactionViewHighBytes: 32_000,
  maxConcurrentCompactions: 8,
  maxLengthAttempts: 5,
  toolOutputClipChars: 30_000,
  unbuiltLinesBeforeLeafStart: 8,
} as const;

export type OptChatLimits = { -readonly [Name in keyof typeof OPTCHAT_LIMITS]: number };

export function optChatLimits(overrides: Partial<OptChatLimits> = {}): OptChatLimits {
  return { ...OPTCHAT_LIMITS, ...overrides };
}
