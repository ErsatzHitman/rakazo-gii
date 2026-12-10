import { lazy, Suspense } from "react";
import { Platform, useWindowDimensions } from "react-native";
import { stacksAtTextScale } from "../../lib/appearance/text-scale";
import { isComposeViewAvailable } from "../../lib/native/compose-available";
import { selectionChangeHandler } from "../../lib/native/native-control-actions";
import type { NativeSegmentedControlProps } from "../../lib/native/native-controls";
import type ComposeSegmentedControlComponent from "./native-segmented-control-compose";
import { SegmentedPills } from "./segmented-pills";

// Loading the adapters is safe only after checking the running binary's views.
const ComposeSegmentedControl = lazy(
  () => import("./native-segmented-control-compose"),
) as typeof ComposeSegmentedControlComponent;
const requiredViews = [
  "HostView",
  "SingleChoiceSegmentedButtonRowView",
  "SegmentedButtonView",
  "SlotView",
  "TextView",
];

/** Android segmented control. iOS uses a SwiftUI segmented picker. */
export function NativeSegmentedControl<T extends string>(props: NativeSegmentedControlProps<T>) {
  const select = selectionChangeHandler(props.value, props.disabled, props.onChange);
  const stacked = stacksAtTextScale(useWindowDimensions().fontScale);
  const fallback = <SegmentedPills {...props} onChange={select} stacked={stacked} />;
  if (
    stacked ||
    props.options.length >= 4 ||
    Platform.OS !== "android" ||
    !requiredViews.every(isComposeViewAvailable)
  )
    return fallback;
  return (
    <Suspense fallback={fallback}>
      <ComposeSegmentedControl {...props} onChange={select} />
    </Suspense>
  );
}
