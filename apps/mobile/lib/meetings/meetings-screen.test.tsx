import { deferred } from "@rakazo/core/test-async";
import { QueryClient, QueryObserver } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";
import MeetingCalendarScreen from "../../app/meeting-calendar";
import MeetingsScreen from "../../app/meetings";

// Static markup cannot be pressed, so the failure's retry is recorded like the other actions.
vi.mock("../../components/ui/screen-state", async () => {
  const states = await import("../../components/ui/screen-state.test-support");
  return {
    ...states,
    ErrorState: (props: Parameters<typeof states.ErrorState>[0]) => {
      if (props.onRetry) mocks.actions.set("Retry", props.onRetry);
      return <states.ErrorState {...props} />;
    },
  };
});

type Meetings = {
  enabled: boolean;
  meetings: {
    id: string;
    platform: string;
    status: string;
    transcriptAvailable: boolean;
    createdAt: string;
  }[];
};

const mocks = vi.hoisted(() => ({
  botId: "bot-1",
  list: {
    data: undefined as Meetings | undefined,
    error: null as Error | null,
    isFetching: false,
    refetch: vi.fn(),
  },
  calendar: { isFetching: false, isError: false, refetch: vi.fn() },
  upcoming: {
    error: null as Error | null,
    data: undefined as typeof scheduledCalendar | undefined,
    refetch: vi.fn(),
  },
  joinError: null as Error | null,
  leaveError: null as Error | null,
  actions: new Map<string, () => void>(),
}));

vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({ t: (text: TemplateStringsArray) => text[0] }),
}));
vi.mock("@rakazo/i18n/meeting", () => ({
  meetingCalendarStatusLabel: () => "Joining",
  meetingCaptureNotice: () => "Recording notice",
  meetingPlatformLabel: () => "Example meeting",
  meetingStatusLabel: () => "Finished",
  meetingTime: () => "10:00",
}));
vi.mock("expo-router", () => ({
  useIsFocused: () => true,
  useLocalSearchParams: () => ({ botId: mocks.botId }),
  useRouter: () => ({ push: vi.fn() }),
}));
vi.mock("react-native", () => {
  const View = ({ children }: { children?: ReactNode }) => <div>{children}</div>;
  return {
    ActivityIndicator: ({ accessibilityLabel }: { accessibilityLabel: string }) => (
      <div role="progressbar" aria-label={accessibilityLabel} />
    ),
    ScrollView: View,
    StyleSheet: { create: (styles: unknown) => styles },
    Text: ({
      children,
      accessibilityRole,
    }: {
      children?: ReactNode;
      accessibilityRole?: string;
    }) => <span role={accessibilityRole}>{children}</span>,
    View,
  };
});
vi.mock("../../components/native/native-action-button", () => ({
  NativeActionButton: ({ label, onPress }: { label: string; onPress: () => void }) => {
    mocks.actions.set(label, onPress);
    return <button type="button">{label}</button>;
  },
}));
vi.mock("../../components/settings/settings-group", () => ({
  SettingsGroup: ({
    children,
    accessibilityLabel,
  }: {
    children?: ReactNode;
    accessibilityLabel?: string;
  }) => <section aria-label={accessibilityLabel}>{children}</section>,
  SettingsInputRow: () => null,
  SettingsRow: ({
    title,
    value,
    disabled,
    onPress,
  }: {
    title: string;
    value?: string;
    disabled?: boolean;
    onPress?: () => void;
  }) => {
    if (onPress && !disabled) mocks.actions.set(title, onPress);
    return <div>{value ? `${title} ${value}` : title}</div>;
  },
}));
vi.mock("../../components/ui/row-accessories", () => ({
  RowIcon: () => null,
  RowTile: () => null,
}));
vi.mock("../api/roster-signals", () => ({ useSpaceChanges: () => undefined }));
vi.mock("../api/user-error", () => ({ errorText: (error: Error) => error.message }));
vi.mock("../appearance/appearance", () => ({ mobileTokens: () => ({}) }));
vi.mock("../i18n/i18n", () => ({ useDateLocale: () => "en-US" }));
vi.mock("../layout/side-insets", () => ({ useSideInsets: () => ({}) }));
vi.mock("../native/native", () => ({
  native: {},
  useThemedStyles: <T,>(factory: () => T) => factory(),
}));
vi.mock("../navigation/screen-header", () => ({ useScreenHeader: () => undefined }));
vi.mock("../query/query", () => ({
  rpcQuery: (method: string) => ({ queryKey: [method] }),
  useSave: ({ onSaved }: { onSaved?: () => void }) => ({
    error: onSaved ? mocks.joinError : mocks.leaveError,
  }),
}));
vi.mock("../query/screen-query", () => ({
  useScreenQuery: ({ queryKey: [method] }: { queryKey: string[] }) =>
    method === "meetings/list"
      ? mocks.list
      : method === "meetingCalendar/upcoming"
        ? mocks.upcoming
        : mocks.calendar,
}));

function render(screen = <MeetingsScreen />) {
  mocks.actions.clear();
  return renderToStaticMarkup(screen);
}

beforeEach(() => {
  mocks.botId = "bot-1";
  mocks.list.data = undefined;
  mocks.list.error = null;
  mocks.list.isFetching = false;
  mocks.list.refetch.mockReset();
  mocks.calendar.refetch.mockReset();
  mocks.upcoming.data = undefined;
  mocks.upcoming.error = null;
  mocks.upcoming.refetch.mockReset();
  mocks.calendar.isError = false;
  mocks.joinError = null;
  mocks.leaveError = null;
});

it("shows that Auto-join is unavailable for a link without a bot", () => {
  mocks.botId = "";
  expect(render(<MeetingCalendarScreen />)).toContain("Calendar scheduling is unavailable.");
});

const scheduledCalendar = {
  available: true,
  connected: true,
  events: [{ title: "Weekly check-in", id: "event", startsAt: 0 }],
};

it("hides old calendar events after access is refused", () => {
  mocks.upcoming.data = scheduledCalendar;
  mocks.upcoming.error = Object.assign(new Error("Unavailable"), { status: 403 });
  const result = render(<MeetingCalendarScreen />);
  expect(result).toContain("Could not load calendar");
  expect(result).not.toContain("Weekly check-in");
});

it("keeps cached calendar events read-only after an interrupted refresh until retry succeeds", () => {
  mocks.upcoming.data = scheduledCalendar;
  mocks.upcoming.error = new TypeError("Network request failed");
  const stale = render(<MeetingCalendarScreen />);
  expect(stale).toContain("Weekly check-in");
  expect(stale).toContain("Could not refresh calendar");
  expect(mocks.actions.has("Weekly check-in")).toBe(false);
  expect(mocks.actions.has("Disconnect calendar")).toBe(false);
  mocks.actions.get("Retry")?.();
  expect(mocks.upcoming.refetch).toHaveBeenCalledTimes(1);

  mocks.upcoming.error = null;
  expect(render(<MeetingCalendarScreen />)).not.toContain("Retry");
  expect(mocks.actions.has("Weekly check-in")).toBe(true);
});

it("offers Retry after a failed first read and recovers when it succeeds", async () => {
  const retry = deferred<Meetings>();
  const read = vi
    .fn<() => Promise<Meetings>>()
    .mockRejectedValueOnce(new Error("Could not reach the server"))
    .mockImplementationOnce(() => retry.promise);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const observer = new QueryObserver(client, {
    queryKey: ["meetings/list"],
    queryFn: read,
    enabled: false,
  });
  const unsubscribe = observer.subscribe(({ data, error, isFetching }) =>
    Object.assign(mocks.list, { data, error, isFetching }),
  );
  mocks.list.refetch.mockImplementation((options) => observer.refetch(options));

  try {
    await observer.refetch();
    expect(render()).toContain('role="alert">Could not reach the server');
    mocks.actions.get("Retry")?.();
    expect(mocks.list.refetch).toHaveBeenCalledWith({ cancelRefetch: false });

    const loading = render();
    expect(loading).toContain('role="progressbar"');
    expect(loading).not.toContain("Retry");
    expect(loading).not.toContain('role="alert"');
    expect(mocks.calendar.refetch).not.toHaveBeenCalled();

    retry.resolve({ enabled: true, meetings: [] });
    await mocks.list.refetch.mock.results[0]?.value;
    const recovered = render();
    expect(recovered).toContain("Join meeting");
    expect(recovered).not.toContain("Recent meetings");
    expect(recovered).not.toContain("Retry");
    expect(read).toHaveBeenCalledTimes(2);
  } finally {
    unsubscribe();
    client.clear();
  }
});

it("does not offer first-read retry for cached data or a join failure", () => {
  mocks.list.data = { enabled: true, meetings: [] };
  mocks.list.error = new Error("Refresh failed");
  expect(render()).toContain('role="alert">Refresh failed');
  expect(mocks.actions.has("Retry")).toBe(false);

  mocks.joinError = new Error("Join failed");
  expect(render()).toContain('role="alert">Join failed');
  expect(mocks.actions.has("Retry")).toBe(false);
  mocks.joinError = null;
  mocks.leaveError = new Error("Leave failed");
  expect(render()).toContain('role="alert">Leave failed');
  expect(mocks.actions.has("Retry")).toBe(false);
});

it("keeps a cached transcript available after a refresh fails", () => {
  mocks.list.data = {
    enabled: true,
    meetings: [
      {
        id: "meeting-1",
        platform: "zoom",
        status: "completed",
        transcriptAvailable: true,
        createdAt: "2026-01-01T10:00:00Z",
      },
    ],
  };
  mocks.list.error = new Error("Refresh failed");

  expect(render()).toContain("Refresh failed");
  expect(mocks.actions.has("Example meeting")).toBe(true);
});

it("keeps unavailable state and calendar retry separate from the meetings retry", () => {
  mocks.botId = "";
  expect(render()).toContain("Meeting joins are unavailable.");
  expect(mocks.actions.has("Retry")).toBe(false);

  mocks.botId = "bot-1";
  mocks.list.data = { enabled: true, meetings: [] };
  mocks.calendar.isError = true;
  expect(render()).toContain("Could not load calendar Try again");
  expect(mocks.actions.has("Retry")).toBe(false);
  mocks.actions.get("Could not load calendar")?.();
  expect(mocks.calendar.refetch).toHaveBeenCalledTimes(1);
  expect(mocks.list.refetch).not.toHaveBeenCalled();
});
