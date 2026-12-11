import type { UiItemScope } from "@rakazo/chat-ui/ui-surface";
import type { UiComponent } from "@rakazo/contracts";
import { isUiInput, UI_SURFACE_LIMITS } from "@rakazo/contracts";
import { Button, cn, SectionHeading, Spinner } from "@rakazo/ui-web";
import { Separator } from "@rakazo/ui-web/components/ui/separator";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@rakazo/ui-web/components/ui/tabs";
import { UiContent } from "./UiContent";
import { UiInput } from "./UiInputs";
import { useUiText, useUiView } from "./ui-view";

type Scope = UiItemScope | undefined;
type Of<T extends UiComponent["type"]> = Extract<UiComponent, { type: T }>;

const GAPS = { none: "gap-0", sm: "gap-1.5", md: "gap-3", lg: "gap-5" } as const;
const COLUMN_ALIGN = {
  start: "items-start",
  center: "items-center",
  end: "items-end",
  stretch: "items-stretch",
} as const;
const ROW_ALIGN = { start: "items-start", center: "items-center", end: "items-end" } as const;
const ROW_JUSTIFY = {
  start: "justify-start",
  center: "justify-center",
  end: "justify-end",
  between: "justify-between",
} as const;
const BUTTON_VARIANTS = {
  primary: "default",
  secondary: "secondary",
  destructive: "destructive-secondary",
  ghost: "ghost",
} as const;

/** One component of the surface and everything under it, or nothing when it is hidden. */
export function UiComponentView({
  id,
  scope,
  depth,
}: {
  id: string;
  scope?: Scope;
  depth: number;
}) {
  const { state } = useUiView();
  const component = state.byId.get(id);
  if (!component || depth > UI_SURFACE_LIMITS.depth) return null;
  if (component.visible !== undefined && !state.evaluate(component.visible, scope)) return null;
  const below = depth + 1;
  switch (component.type) {
    case "Column":
      return (
        <div
          className={cn(
            "flex min-w-0 flex-col",
            GAPS[component.gap ?? "md"],
            COLUMN_ALIGN[component.align ?? "stretch"],
          )}
        >
          <Children ids={component.children} scope={scope} depth={below} />
        </div>
      );
    case "Row":
      return (
        <div
          className={cn(
            "flex min-w-0",
            GAPS[component.gap ?? "md"],
            ROW_ALIGN[component.align ?? "center"],
            ROW_JUSTIFY[component.justify ?? "start"],
            component.wrap && "flex-wrap",
          )}
        >
          <Children ids={component.children} scope={scope} depth={below} />
        </div>
      );
    case "Card":
      return <UiCard component={component} scope={scope} depth={below} />;
    case "Tabs":
      return <UiTabs component={component} scope={scope} depth={below} />;
    case "List":
      return <UiList component={component} scope={scope} depth={below} />;
    case "Divider":
      return <Separator />;
    case "Button":
      return <UiButton component={component} scope={scope} />;
    default:
      return isUiInput(component) ? (
        <UiInput component={component} scope={scope} />
      ) : (
        <UiContent component={component} scope={scope} />
      );
  }
}

function Children({ ids, scope, depth }: { ids: string[]; scope: Scope; depth: number }) {
  return ids.map((child) => <UiComponentView key={child} id={child} scope={scope} depth={depth} />);
}

function UiCard({
  component,
  scope,
  depth,
}: {
  component: Of<"Card">;
  scope: Scope;
  depth: number;
}) {
  const text = useUiText();
  const title = component.title === undefined ? "" : text(component.title, scope);
  return (
    <div className="flex min-w-0 flex-col gap-3 rounded-xl bg-muted/50 p-3.5">
      {title ? (
        <SectionHeading as="h4" variant="label" dir="auto">
          {title}
        </SectionHeading>
      ) : null}
      <Children ids={component.children} scope={scope} depth={depth} />
    </div>
  );
}

function UiTabs({
  component,
  scope,
  depth,
}: {
  component: Of<"Tabs">;
  scope: Scope;
  depth: number;
}) {
  const text = useUiText();
  return (
    <Tabs defaultValue="0" className="min-w-0">
      <TabsList className="max-w-full overflow-x-auto">
        {component.tabs.map((tab, index) => (
          <TabsTrigger key={tab.child} value={String(index)}>
            {text(tab.label, scope)}
          </TabsTrigger>
        ))}
      </TabsList>
      {component.tabs.map((tab, index) => (
        <TabsContent key={tab.child} value={String(index)} className="min-w-0">
          <UiComponentView id={tab.child} scope={scope} depth={depth} />
        </TabsContent>
      ))}
    </Tabs>
  );
}

function UiList({
  component,
  scope,
  depth,
}: {
  component: Of<"List">;
  scope: Scope;
  depth: number;
}) {
  const { state } = useUiView();
  const text = useUiText();
  const items = state.evaluate(component.items, scope);
  const shown = Array.isArray(items) ? items.slice(0, UI_SURFACE_LIMITS.itemsShown) : [];
  if (shown.length === 0) {
    const empty = component.empty === undefined ? "" : text(component.empty, scope);
    return empty ? <p className="text-body text-muted-foreground">{empty}</p> : null;
  }
  return (
    <div className={cn("flex min-w-0 flex-col", GAPS[component.gap ?? "md"])}>
      {shown.map((item, index) => (
        <UiComponentView
          // Rows have no identity of their own, so a row is its place in the list.
          key={index}
          id={component.template}
          scope={{ item, index }}
          depth={depth}
        />
      ))}
    </div>
  );
}

function UiButton({ component, scope }: { component: Of<"Button">; scope: Scope }) {
  const { state, locked, sendingAction } = useUiView();
  const text = useUiText();
  const ids = Array.isArray(component.action) ? component.action : [component.action];
  const submits = ids.some((id) => state.surface.actions?.[id]?.type === "submit");
  const variant = component.variant
    ? BUTTON_VARIANTS[component.variant]
    : submits
      ? "default"
      : "secondary";
  const disabled =
    component.disabled !== undefined && Boolean(state.evaluate(component.disabled, scope));
  return (
    <Button
      type="button"
      variant={variant}
      disabled={locked || disabled}
      onClick={() => state.run(component, scope)}
    >
      {sendingAction !== undefined && ids.includes(sendingAction) ? (
        <Spinner data-icon="inline-start" />
      ) : null}
      {text(component.label, scope)}
    </Button>
  );
}
