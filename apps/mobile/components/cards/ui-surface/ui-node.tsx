import type { UiItemScope } from "@rakazo/chat-ui/ui-surface";
import { UI_SURFACE_LIMITS } from "@rakazo/contracts";
import { UiButton } from "./ui-button";
import { UiChart } from "./ui-chart";
import { UiBadge, UiImage, UiKeyValue, UiMarkdown, UiProgress, UiStat, UiText } from "./ui-content";
import { UiChoice, UiNumberField, UiSelect, UiSlider, UiTextField, UiToggle } from "./ui-inputs";
import { UiCard, UiColumn, UiDivider, UiList, UiRow, UiTabs } from "./ui-layout";
import { useUiRender } from "./ui-render-context";
import { UiTable } from "./ui-table";

/**
 * Draws the component with this id, where `scope` is the List item it sits in. A component that
 * is missing, hidden by its `visible`, or nested deeper than a surface may go draws nothing.
 */
export function UiNode({
  id,
  scope,
  depth = 0,
}: {
  id: string;
  scope?: UiItemScope;
  depth?: number;
}) {
  const { state } = useUiRender();
  const component = state.byId.get(id);
  if (!component || depth > UI_SURFACE_LIMITS.depth) return null;
  if (component.visible !== undefined && !state.evaluate(component.visible, scope)) return null;
  const draw = (childId: string, childScope?: UiItemScope) => (
    <UiNode
      key={`${childId}:${childScope?.index ?? ""}`}
      id={childId}
      scope={childScope}
      depth={depth + 1}
    />
  );
  switch (component.type) {
    case "Column":
      return <UiColumn component={component} scope={scope} draw={draw} />;
    case "Row":
      return <UiRow component={component} scope={scope} draw={draw} />;
    case "Card":
      return <UiCard component={component} scope={scope} draw={draw} />;
    case "Tabs":
      return <UiTabs component={component} scope={scope} draw={draw} />;
    case "List":
      return <UiList component={component} scope={scope} draw={draw} />;
    case "Divider":
      return <UiDivider />;
    case "Text":
      return <UiText component={component} scope={scope} />;
    case "Markdown":
      return <UiMarkdown component={component} scope={scope} />;
    case "Badge":
      return <UiBadge component={component} scope={scope} />;
    case "Stat":
      return <UiStat component={component} scope={scope} />;
    case "Progress":
      return <UiProgress component={component} scope={scope} />;
    case "Image":
      return <UiImage component={component} scope={scope} />;
    case "KeyValue":
      return <UiKeyValue component={component} scope={scope} />;
    case "Table":
      return <UiTable component={component} scope={scope} />;
    case "Chart":
      return <UiChart component={component} scope={scope} />;
    case "TextField":
      return <UiTextField component={component} scope={scope} />;
    case "NumberField":
      return <UiNumberField component={component} scope={scope} />;
    case "Select":
      return <UiSelect component={component} scope={scope} />;
    case "Choice":
      return <UiChoice component={component} scope={scope} />;
    case "Toggle":
      return <UiToggle component={component} scope={scope} />;
    case "Slider":
      return <UiSlider component={component} scope={scope} />;
    case "Button":
      return <UiButton component={component} scope={scope} />;
  }
}
