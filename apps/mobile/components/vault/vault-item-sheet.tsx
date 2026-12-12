import { ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import type { BotSecretMetadata, ContactFields, VaultUse } from "@rakazo/contracts";
import {
  cardExpiry,
  commandVariableName,
  hasVaultAccess,
  otherSitesText,
  vaultKind,
} from "@rakazo/contracts";
import { siteHost } from "@rakazo/core";
import { vaultBotsLine } from "@rakazo/i18n/vault";
import { typeScale } from "@rakazo/ui-tokens";
import { useState } from "react";
import { Modal, ScrollView, StyleSheet, Text, View } from "react-native";
import { mobileTokens } from "../../lib/appearance/appearance";
import { iconSize, shape } from "../../lib/appearance/shape";
import { formatActivityRelativeTime } from "../../lib/i18n/relative-time";
import { useSheetPadding } from "../../lib/layout/side-insets";
import { native, useThemedStyles } from "../../lib/native/native";
import { useCopyFeedback } from "../../lib/native/use-copy-feedback";
import { readableItem, vaultKindLabel, vaultKindSymbol } from "../../lib/vault/vault";
import { NativeActionButton } from "../native/native-action-button";
import { NativeSymbol } from "../native/native-symbol";
import { SheetBar, SheetBarBack, SheetBarClose } from "../native/sheet-bar";
import { SettingsGroup, SettingsRow } from "../settings/settings-group";
import { VaultTile } from "./vault-tile";

type DetailRow = { label: string; value: string; hidden?: boolean };

/**
 * One saved item: what it shows without a reveal, each with copy, and its protected values as dots
 * that Show reveals once the person confirms it's them. The revealed values never enter this sheet.
 */
export function VaultItemSheet({
  item,
  ownVault = false,
  billingTitle,
  uses,
  notice,
  busy,
  onClose,
  onShow,
  onEdit,
  onRemove,
}: {
  item: BotSecretMetadata;
  /** An account item seen from a Space that keeps its own vault, whose bots never use it. */
  ownVault?: boolean;
  /** The title of the contact a card is billed to. */
  billingTitle?: string;
  uses: VaultUse[];
  notice?: string;
  busy: boolean;
  onClose: () => void;
  onShow: () => void;
  onEdit: () => void;
  onRemove: () => void;
}) {
  const { t } = useLingui();
  const styles = useThemedStyles(createStyles);
  const sheetPadding = useSheetPadding();
  const readable = readableItem(item);
  const kind = readable ? vaultKind(readable.auth.type) : undefined;
  const symbol = kind ? vaultKindSymbol(kind) : { ios: "questionmark", android: "help" };
  const rows = readable ? detailRows(readable, billingTitle) : [];
  const { copiedKey, copy } = useCopyFeedback();
  const [usesOpen, setUsesOpen] = useState(false);
  const latest = uses[0];

  function detailRows(entry: NonNullable<typeof readable>, billing?: string): DetailRow[] {
    const { preview } = entry;
    const hidden = { value: "••••••••", hidden: true };
    const list: DetailRow[] = [];
    const add = (label: string, value: string | undefined) => {
      if (value) list.push({ label, value });
    };
    if (entry.auth.type === "login") {
      add(t`Site`, siteHost(entry.origin));
      add(t`Also on`, otherSitesText(entry.alsoOn ?? []));
      add(t`Username`, preview?.username);
      list.push({ label: t`Password`, ...hidden });
      if (preview?.otp) list.push({ label: t`Authenticator key`, ...hidden });
    } else if (entry.auth.type === "card") {
      const card = preview?.card;
      list.push({
        label: t`Card number`,
        value: card ? `•••• ${card.last4}` : "••••",
        hidden: true,
      });
      add(t`Expires`, card ? cardExpiry(card) : undefined);
      add(t`Name on card`, card?.name);
      add(t`Billing address`, billing);
    } else if (entry.auth.type === "contact") {
      const contact: Partial<ContactFields> = preview?.contact ?? {};
      add(t`Full name`, contact.name);
      add(t`Address`, [contact.line1, contact.line2].filter(Boolean).join("\n"));
      add(t`City`, [contact.city, contact.region, contact.postalCode].filter(Boolean).join(", "));
      add(t`Country`, contact.country);
      add(t`Phone`, contact.phone);
      add(t`Email`, contact.email);
    } else if (entry.auth.type === "command") {
      add(t`Variable`, `$${commandVariableName(entry.name)}`);
      list.push({ label: t`Value`, ...hidden });
    } else {
      add(t`Site`, entry.origin);
      add(
        t`Type`,
        entry.auth.type === "header"
          ? t`Header ${ph({ name: entry.auth.name })}`
          : entry.auth.type === "basic"
            ? t`Basic auth (${ph({ username: entry.auth.username })})`
            : t`Bearer token`,
      );
      list.push({ label: t`Value`, ...hidden });
    }
    add(t`When to use`, entry.note);
    add(
      t`Bots`,
      vaultBotsLine({
        blockable: hasVaultAccess(vaultKind(entry.auth.type)),
        policy: entry.policy,
        allBots: entry.allBots,
        botIds: entry.botIds,
        unusedHere: ownVault,
      }),
    );
    return list;
  }

  return (
    <Modal
      visible
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={usesOpen ? () => setUsesOpen(false) : onClose}
    >
      <View accessibilityViewIsModal style={[styles.sheet, sheetPadding]}>
        <SheetBar
          leading={
            usesOpen ? (
              <SheetBarBack label={t`Back`} onPress={() => setUsesOpen(false)} />
            ) : (
              <SheetBarClose label={t`Done`} onPress={onClose} />
            )
          }
          title={usesOpen ? t`Activity` : undefined}
          trailing={
            readable && !usesOpen ? (
              <NativeActionButton
                disabled={busy}
                fill={false}
                label={t`Edit`}
                onPress={onEdit}
                prominence="secondary"
                size="bar"
              />
            ) : null
          }
        />
        <ScrollView key={usesOpen ? "activity" : "item"} contentContainerStyle={styles.content}>
          <View style={styles.hero}>
            <VaultTile origin={kind === "login" ? item.origin : undefined} style={styles.tile}>
              <NativeSymbol
                ios={symbol.ios}
                android={symbol.android as never}
                color={styles.glyph.color}
                size={28}
              />
            </VaultTile>
            <Text accessibilityRole="header" style={styles.title}>
              {item.title}
            </Text>
            {kind && !usesOpen ? <Text style={styles.kind}>{vaultKindLabel(kind)}</Text> : null}
          </View>
          {usesOpen ? (
            // Every use on its own page; Back returns to the item.
            <SettingsGroup>
              {uses.map((use, index) => (
                <SettingsRow
                  key={`${use.at}-${index}`}
                  title={use.botName}
                  detail={[
                    use.chat && use.chat.title !== use.botName ? use.chat.title : "",
                    use.site ? siteHost(use.site) : "",
                  ]
                    .filter(Boolean)
                    .join("\n")}
                  value={formatActivityRelativeTime(use.at)}
                />
              ))}
            </SettingsGroup>
          ) : (
            <>
              {notice ? <Text style={styles.notice}>{notice}</Text> : null}
              {readable ? null : (
                <Text style={styles.notice}>
                  {t`These saved settings can't be read. Remove it and add it again.`}
                </Text>
              )}
              <SettingsGroup>
                {rows.map((row) => (
                  <SettingsRow
                    key={row.label}
                    accessibilityRole="button"
                    accessibilityHint={
                      row.hidden ? t`Show` : copiedKey === row.label ? t`Copied` : t`Copy`
                    }
                    disabled={busy}
                    title={row.label}
                    value={row.value}
                    onPress={row.hidden ? onShow : () => void copy(row.label, row.value)}
                    fixedTrailing
                    trailing={
                      <NativeSymbol
                        ios={
                          row.hidden ? "eye" : copiedKey === row.label ? "checkmark" : "doc.on.doc"
                        }
                        android={
                          row.hidden
                            ? "eye-outline"
                            : copiedKey === row.label
                              ? "checkmark"
                              : "copy-outline"
                        }
                        color={copiedKey === row.label ? styles.glyph.color : native.secondaryLabel}
                        size={17}
                      />
                    }
                  />
                ))}
              </SettingsGroup>
              {latest ? (
                <SettingsGroup>
                  <SettingsRow
                    accessibilityRole="button"
                    title={t`Used ${ph({ when: formatActivityRelativeTime(latest.at) })} by ${ph({ bot: latest.botName })}`}
                    chevron="right"
                    leading={
                      <NativeSymbol
                        ios="clock"
                        android="time-outline"
                        color={styles.glyph.color}
                        size={iconSize.row}
                      />
                    }
                    onPress={() => setUsesOpen(true)}
                  />
                </SettingsGroup>
              ) : null}
              <SettingsGroup>
                <SettingsRow
                  key="remove"
                  accessibilityRole="button"
                  disabled={busy}
                  leading={
                    <NativeSymbol
                      ios="trash"
                      android="trash-outline"
                      color={native.secondaryLabel}
                      size={iconSize.row}
                    />
                  }
                  onPress={onRemove}
                  title={t`Remove`}
                />
              </SettingsGroup>
            </>
          )}
        </ScrollView>
      </View>
    </Modal>
  );
}

function createStyles() {
  const tokens = mobileTokens();
  return StyleSheet.create({
    sheet: { flex: 1, backgroundColor: tokens.dialog },
    content: {
      paddingHorizontal: shape.row.paddingHorizontal,
      paddingTop: 8,
      paddingBottom: 40,
      gap: 20,
    },
    hero: { alignItems: "center", gap: 6, paddingHorizontal: 8, paddingBottom: 4 },
    tile: {
      width: 64,
      height: 64,
      borderRadius: 18,
      borderCurve: shape.tile.borderCurve,
      alignItems: "center",
      justifyContent: "center",
      overflow: "hidden",
      backgroundColor: tokens.card,
      marginBottom: 6,
    },
    glyph: { color: tokens.foreground },
    title: { ...typeScale.title, color: native.label, textAlign: "center" },
    kind: { ...typeScale.secondary, color: native.secondaryLabel, textAlign: "center" },
    notice: { ...typeScale.secondary, color: native.secondaryLabel, paddingHorizontal: 4 },
  });
}
