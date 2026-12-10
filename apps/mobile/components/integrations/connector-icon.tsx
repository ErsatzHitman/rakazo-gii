import type { ReactNode } from "react";
import { Component, useEffect, useEffectEvent, useMemo, useState } from "react";
import { Image, StyleSheet, Text, View } from "react-native";
import { fetchText, parse, SvgAst } from "react-native-svg";
import { mobileTokens } from "../../lib/appearance/appearance";
import { catalogSvgStyles, MAX_CATALOG_SVG_LENGTH } from "../../lib/integrations/catalog-svg";
import { native, useThemedStyles } from "../../lib/native/native";

/**
 * The catalog artwork on a rounded tile, matching web, with the name's initial for a missing
 * logo. The tile is lifted off the card it sits in; `onCanvas` gives it the card fill instead.
 */
export function ConnectorIcon({
  name,
  logo,
  size = 36,
  onCanvas = false,
}: {
  name: string;
  logo?: string | null;
  size?: number;
  onCanvas?: boolean;
}) {
  const styles = useThemedStyles(createStyles);
  // Catalogs often serve SVG from extensionless URLs, which Image cannot decode,
  // so a failed raster load retries as SVG before falling back to the initial.
  const [failure, setFailure] = useState<{ logo: string; svgFailed: boolean } | null>(null);
  const failed = logo && failure?.logo === logo ? failure : null;
  const svg = Boolean(logo && (/\.svg(?:[?#]|$)/i.test(logo) || failed));
  const uri = logo && !failed?.svgFailed ? logo : null;
  // A row tile keeps its logo to 60%, as an app icon does; small marks fill more of theirs.
  const art = size >= 40 ? Math.round(size * 0.6) : size - 8;
  const initial = (
    <Text style={[styles.letter, { fontSize: Math.round(size * 0.45) }]}>
      {(name.trim()[0] || "?").toUpperCase()}
    </Text>
  );
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[
        styles.frame,
        onCanvas && styles.onCanvas,
        { width: size, height: size, borderRadius: Math.round(size * 0.3) },
      ]}
    >
      {uri ? (
        svg ? (
          <ArtworkBoundary key={uri} onError={() => setFailure({ logo: uri, svgFailed: true })}>
            <CatalogSvg
              uri={uri}
              width={art}
              height={art}
              onError={() => setFailure({ logo: uri, svgFailed: true })}
            />
          </ArtworkBoundary>
        ) : (
          <Image
            source={{ uri }}
            resizeMode="contain"
            onError={() => setFailure({ logo: uri, svgFailed: false })}
            style={{ width: art, height: art }}
          />
        )
      ) : (
        initial
      )}
    </View>
  );
}

/** Read artwork before handing CSS lengths to the native renderer. */
function CatalogSvg({
  uri,
  onError,
  ...size
}: {
  uri: string;
  onError: () => void;
  width: number;
  height: number;
}) {
  const [xml, setXml] = useState<string | null>(null);
  const fail = useEffectEvent(onError);
  useEffect(() => {
    let current = true;
    void fetchText(uri).then(
      (value) => {
        if (!current) return;
        if (!value || value.length > MAX_CATALOG_SVG_LENGTH) fail();
        else setXml(value);
      },
      () => {
        if (current) fail();
      },
    );
    return () => {
      current = false;
    };
  }, [uri]);
  const ast = useMemo(() => (xml === null ? null : parse(xml, catalogSvgStyles)), [xml]);
  return ast ? <SvgAst ast={ast} override={size} /> : null;
}

/** Catalog SVGs are untrusted; one that react-native-svg cannot render, such as a
 * root `transform` its parser rejects, throws during render instead of calling onError. */
class ArtworkBoundary extends Component<
  { children: ReactNode; onError: () => void },
  { failed: boolean }
> {
  override state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  override componentDidCatch() {
    this.props.onError();
  }

  override render() {
    return this.state.failed ? null : this.props.children;
  }
}

function createStyles() {
  const tokens = mobileTokens();
  return StyleSheet.create({
    frame: {
      borderCurve: "continuous",
      backgroundColor: tokens.glassFill,
      alignItems: "center",
      justifyContent: "center",
      overflow: "hidden",
    },
    onCanvas: { backgroundColor: native.groupedCell },
    letter: { color: native.secondaryLabel, fontWeight: "500" },
  });
}
