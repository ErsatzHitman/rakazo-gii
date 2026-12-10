import type { NativeSegmentedControlProps } from "../../lib/native/native-controls";
import { SegmentedTrack } from "./segmented-track";

/**
 * The custom segmented control, kept for Android, four or more options, and an empty selection.
 * On iOS and Android `segmented-pills.native.tsx` slides the selected pill between segments;
 * here (web, and Vitest, which cannot load Reanimated) the selected segment carries it.
 */
export function SegmentedPills<T extends string>(props: NativeSegmentedControlProps<T>) {
  return <SegmentedTrack {...props} />;
}
