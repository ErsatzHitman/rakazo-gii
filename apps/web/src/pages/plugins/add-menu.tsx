import { Trans, useLingui } from "@lingui/react/macro";
import type { McpSourcePreset } from "@rakazo/contracts";
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@rakazo/ui-web";
import {
  Braces,
  GitBranch,
  Globe,
  Network,
  Plug,
  Plus,
  Search,
  Server,
  Settings2,
} from "@rakazo/ui-web/icons";
import type { SourceKind } from "./source-form";

/** The + menu: a plugin from GitHub, a custom connector, or the MCP and domain catalogs. */
export function AddMenu({
  presets,
  onGithub,
  onSource,
  onBrowseMcp,
  onDomainSearch,
  onOpenMcp,
}: {
  presets: McpSourcePreset[];
  onGithub: () => void;
  onSource: (kind: SourceKind, preset?: McpSourcePreset) => void;
  onBrowseMcp: () => void;
  /** Only where the deployment offers the domain catalog. */
  onDomainSearch?: () => void;
  onOpenMcp?: () => void;
}) {
  const { t } = useLingui();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={<Button variant="ghost" size="icon-sm" aria-label={t`Add custom`} />}
      >
        <Plus />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onClick={onGithub}>
          <GitBranch />
          <Trans>From GitHub</Trans>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={() => onSource("mcp")}>
          <Server />
          <Trans>MCP server</Trans>
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => onSource("api")}>
          <Braces />
          OpenAPI
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => onSource("graphql")}>
          <Network />
          GraphQL
        </DropdownMenuItem>
        {presets.map((preset) => (
          <DropdownMenuItem key={preset.id} onClick={() => onSource("mcp", preset)}>
            <Plug />
            {preset.name}
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={onBrowseMcp}>
          <Search />
          <Trans>Browse MCP servers</Trans>
        </DropdownMenuItem>
        {onDomainSearch ? (
          <DropdownMenuItem onClick={onDomainSearch}>
            <Globe />
            <Trans>Search by domain</Trans>
          </DropdownMenuItem>
        ) : null}
        {onOpenMcp ? (
          <DropdownMenuItem onClick={onOpenMcp}>
            <Settings2 />
            <Trans>Manage MCP servers</Trans>
          </DropdownMenuItem>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
