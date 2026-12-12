import { useLingui } from "@lingui/react/macro";
import type { PageVisibility } from "@rakazo/contracts";
import { accountDisplay } from "@rakazo/core";
import { typeScale } from "@rakazo/ui-tokens";
import * as Clipboard from "expo-clipboard";
import { useLocalSearchParams } from "expo-router";
import * as WebBrowser from "expo-web-browser";
import { useContext, useState } from "react";
import { Alert, Platform, ScrollView, Share, StyleSheet, Text, View } from "react-native";
import { NativeSymbol } from "../components/native/native-symbol";
import {
  SettingsGroup,
  SettingsInputRow,
  SettingsRow,
} from "../components/settings/settings-group";
import { RowIcon } from "../components/ui/row-accessories";
import { SkeletonList } from "../components/ui/screen-state";
import { errorText } from "../lib/api/user-error";
import { fonts } from "../lib/appearance/fonts";
import { CallKeyboardContext } from "../lib/calls/call-keyboard-context";
import { useSideInsets } from "../lib/layout/side-insets";
import { useMobileTokens } from "../lib/native/native";
import { useScreenHeader } from "../lib/navigation/screen-header";
import { PageLoadFailure } from "../lib/pages/page-load-failure";
import { usePageReviewSignals } from "../lib/pages/page-review-reads";
import { pageLoadProblem } from "../lib/pages/pages";
import { rpcQuery, useSave } from "../lib/query/query";
import { useScreenQuery } from "../lib/query/screen-query";

type ShareAction =
  | { kind: "visibility"; value: PageVisibility }
  | { kind: "add" | "revoke"; value: string };

export default function PageShareScreen() {
  const { pageId } = useLocalSearchParams<{ pageId: string }>();
  const { t } = useLingui();
  const tokens = useMobileTokens();
  const sideInsets = useSideInsets();
  const rootAvoidsKeyboard = useContext(CallKeyboardContext);
  const centerPadding = {
    paddingLeft: 24 + sideInsets.paddingLeft,
    paddingRight: 24 + sideInsets.paddingRight,
  };
  const pageRead = rpcQuery("pages/get", { pageId, link: true });
  const page = useScreenQuery(pageRead);
  const grantsRead = rpcQuery("pageReviews/grants", { pageId });
  const grants = useScreenQuery(grantsRead, {
    enabled: !page.isError && page.data?.visibility === "people",
  });
  usePageReviewSignals();
  useScreenHeader({ title: t`Share` });
  const [email, setEmail] = useState("");
  const [copied, setCopied] = useState(false);
  const [linkProblem, setLinkProblem] = useState<string | null>(null);
  const save = useSave({
    save: async (action: ShareAction, send) => {
      if (action.kind === "visibility")
        await send("pages/setVisibility", { pageId, visibility: action.value });
      else if (action.kind === "add")
        await send("pageReviews/grant", { pageId, email: action.value });
      else await send("pageReviews/revoke", { pageId, grantId: action.value });
    },
    stale: [pageRead.queryKey, grantsRead.queryKey, rpcQuery("pages/get", { pageId }).queryKey],
    onSaved: (_, action) => {
      if (action.kind === "add") setEmail("");
    },
    onFailed: () => {
      void page.refetch();
      void grants.refetch();
    },
  });
  if (page.isPending) {
    return (
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        style={sideInsets}
        contentContainerStyle={styles.content}
      >
        <SkeletonList rows={4} leading />
      </ScrollView>
    );
  }
  if (!page.data || (page.isError && pageLoadProblem(page.error) === "gone")) {
    return (
      <View style={[styles.center, centerPadding]}>
        <PageLoadFailure
          error={page.error}
          fallback={t`Could not load this page.`}
          gone={t`This page isn't available`}
          onRetry={() => void page.refetch()}
        />
      </View>
    );
  }
  const shown = page.isError || (save.error && page.isFetching) ? null : page.data.visibility;
  const grantsError = shown === "people" ? grants.error : null;
  const link = !save.pending && shown ? page.data.shareUrl : null;
  const owner = accountDisplay(page.data.owner, t`You`);
  const options = [
    {
      value: "private",
      title: t`Only you`,
      ios: "lock",
      android: "lock-closed-outline",
      detail:
        shown === "people"
          ? t`Removes everyone you added`
          : shown === "link"
            ? t`The shared link stops working`
            : undefined,
    },
    {
      value: "people",
      title: t`Specific people`,
      ios: "person.2",
      android: "people-outline",
      detail: shown === "link" ? t`The shared link stops working` : undefined,
    },
    {
      value: "link",
      title: t`Anyone with the link`,
      ios: "globe",
      android: "globe-outline",
      detail:
        shown === "people" ? t`Anyone can view. Removes people you added.` : t`No sign-in needed`,
    },
  ] as const;
  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      automaticallyAdjustKeyboardInsets={!rootAvoidsKeyboard}
      keyboardShouldPersistTaps="handled"
      style={sideInsets}
      contentContainerStyle={styles.content}
    >
      {page.data.title ? (
        <Text accessibilityRole="header" style={[styles.pageTitle, { color: tokens.foreground }]}>
          {page.data.title}
        </Text>
      ) : null}
      <SettingsGroup label={t`Who can view`}>
        {options.map(({ value, title, ios, android, detail }) => (
          <SettingsRow
            key={value}
            title={title}
            detail={detail}
            accessibilityRole="radio"
            accessibilityState={{ checked: shown === value }}
            prominent={shown === value}
            disabled={save.pending}
            leading={<RowIcon ios={ios} android={android} />}
            trailing={
              shown === value ? (
                <NativeSymbol
                  ios="checkmark"
                  android="checkmark"
                  size={17}
                  weight="semibold"
                  color={tokens.foreground}
                />
              ) : null
            }
            onPress={() => {
              if (shown === value) return;
              setCopied(false);
              save.run({ kind: "visibility", value });
            }}
          />
        ))}
      </SettingsGroup>
      {page.isError ? (
        <PageLoadFailure
          error={page.error}
          fallback={t`Could not load this page.`}
          onRetry={() => void page.refetch()}
        />
      ) : null}
      {shown === "people" ? (
        <SettingsGroup>
          <SettingsInputRow
            key="email"
            accessibilityLabel={t`Account email`}
            placeholder={t`Account email`}
            keyboardType="email-address"
            autoCapitalize="none"
            autoCorrect={false}
            maxLength={254}
            editable={!save.pending}
            value={email}
            onChangeText={setEmail}
          />
          <SettingsRow
            key="add"
            prominent
            title={t`Add`}
            leading={<RowIcon ios="plus" android="add" />}
            disabled={!email.trim() || save.pending}
            onPress={() => save.run({ kind: "add", value: email.trim() })}
          />
          {grants.isError
            ? null
            : grants.data?.map((person) => (
                <SettingsRow
                  key={person.id}
                  title={person.email}
                  leading={<RowIcon ios="person" android="person-outline" />}
                  disabled={save.pending}
                  onPress={() =>
                    Alert.alert(t`Remove access?`, person.email, [
                      { text: t`Cancel`, style: "cancel" },
                      {
                        text: t`Remove access`,
                        style: "destructive",
                        onPress: () => save.run({ kind: "revoke", value: person.id }),
                      },
                    ])
                  }
                />
              ))}
        </SettingsGroup>
      ) : null}
      {save.error || linkProblem || grantsError ? (
        <Text
          accessibilityRole="alert"
          style={[styles.error, typeScale.secondary, { color: tokens.destructive }]}
        >
          {linkProblem ??
            (save.error && save.input?.kind === "visibility"
              ? t`Could not change who can view this page. Try again.`
              : errorText(save.error ?? grantsError))}
        </Text>
      ) : null}
      {link &&
      (shown === "link" || (shown === "people" && !grants.isError && grants.data?.length)) ? (
        <SettingsGroup>
          <SettingsRow
            key="copy"
            title={shown === "people" ? t`Copy review link` : t`Copy link`}
            leading={
              <RowIcon
                ios={copied ? "checkmark" : "doc.on.doc"}
                android={copied ? "checkmark" : "copy-outline"}
              />
            }
            onPress={() => {
              setLinkProblem(null);
              void Clipboard.setStringAsync(link).then(
                (ok) => {
                  if (ok === false) setLinkProblem(t`Could not copy the link.`);
                  else setCopied(true);
                },
                () => setLinkProblem(t`Could not copy the link.`),
              );
            }}
          />
          <SettingsRow
            key="share"
            title={t`Share`}
            leading={<RowIcon ios="square.and.arrow.up" android="share-outline" />}
            onPress={() => {
              setLinkProblem(null);
              void Share.share(Platform.OS === "ios" ? { url: link } : { message: link }).catch(
                () => setLinkProblem(t`Something went wrong. Try again.`),
              );
            }}
          />
          {shown === "link" ? (
            <SettingsRow
              key="open"
              title={t`Open in browser`}
              leading={<RowIcon ios="arrow.up.right" android="open-outline" />}
              onPress={() => {
                setLinkProblem(null);
                void WebBrowser.openBrowserAsync(link).catch(() =>
                  setLinkProblem(t`Something went wrong. Try again.`),
                );
              }}
            />
          ) : null}
        </SettingsGroup>
      ) : null}
      <SettingsGroup>
        <SettingsRow
          title={owner.label}
          value={t`Owner`}
          leading={<RowIcon ios="person.crop.circle" android="person-circle-outline" />}
        />
      </SettingsGroup>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: "center", justifyContent: "center", padding: 24 },
  content: { paddingHorizontal: 16, paddingTop: 12, paddingBottom: 40, gap: 24 },
  pageTitle: { ...typeScale.headline, fontFamily: fonts.title, paddingHorizontal: 16 },
  error: { paddingHorizontal: 16 },
});
