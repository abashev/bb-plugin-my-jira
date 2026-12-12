// Settings → Jira Board → Project links: which BB project a ticket's Send to agent opens in, by Jira
// project, for the Jira site the list shows. Saved on every change.
import { useCallback, useEffect, useState } from "react";
import { experimental_PluginRpcCallError, useRealtime, useRpc } from "@get-bb/plugin-sdk/app";
import type { rpcContract } from "./server";
import { PROJECT_KEY } from "./agent";
import { MenuCheck, message, useMenu, type Rpc } from "./parts";
import { SettingsList, SettingsListItem, SettingsListMessage } from "@/components/ui/settings-section";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";

interface Row {
  bbProjectId: string;
  name: string;
  jiraProjectKeys: string[];
}

const option =
  "flex w-full cursor-pointer items-center gap-2.5 rounded-xl px-3 py-1.5 text-left text-sm transition-colors duration-[120ms] hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

export function ProjectLinks() {
  const rpc = useRpc<typeof rpcContract>();
  const [site, setSite] = useState<string | null>(null);
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState("");

  const load = useCallback(() => {
    rpc.call("links_list", null).then(
      (r) => {
        setSite(r.site.name);
        setRows(r.rows);
        setError(null);
      },
      (c: unknown) => {
        setRows(null);
        setError(c instanceof experimental_PluginRpcCallError && c.code === "forbidden" ? "Connect Jira on the My Tickets page to link projects." : message(c));
      },
    );
  }, [rpc]);
  useEffect(load, [load]);
  useRealtime("links-changed", load); // Send to agent's "Link", or this page in another window
  useRealtime("auth-changed", load); // connect, disconnect or a site switch

  const save = (row: Row, jiraProjectKeys: string[]) => {
    setRows((current) => current?.map((r) => (r.bbProjectId === row.bbProjectId ? { ...r, jiraProjectKeys } : r)) ?? null);
    rpc.call("link_set", { bbProjectId: row.bbProjectId, jiraProjectKeys }).catch((c: unknown) => {
      setError(message(c));
      load();
    });
  };

  const needle = filter.trim().toLowerCase();
  const shown = (rows ?? []).filter((r) => !needle || r.name.toLowerCase().includes(needle) || r.jiraProjectKeys.some((k) => k.toLowerCase().includes(needle)));

  return (
    <div className="space-y-3">
      {rows && rows.length > 8 ? (
        <input
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          placeholder="Filter BB projects"
          aria-label="Filter BB projects"
          maxLength={100}
          className="h-8 w-full max-w-xs rounded-md border border-border bg-background px-3 text-sm outline-none placeholder:text-muted-foreground focus-visible:ring-1 focus-visible:ring-ring"
        />
      ) : null}
      <SettingsList description={site ? `Jira projects on ${site}. Switch sites from the site menu on My Tickets.` : undefined}>
        {error ? <SettingsListMessage tone="error">{error}</SettingsListMessage> : null}
        {rows === null ? (
          error ? null : <SettingsListMessage>Loading projects…</SettingsListMessage>
        ) : shown.length === 0 ? (
          <SettingsListMessage>{rows.length === 0 ? "No BB projects yet." : "No BB project matches."}</SettingsListMessage>
        ) : (
          shown.map((row) => (
            <SettingsListItem
              key={row.bbProjectId}
              title={row.name}
              control={<JiraProjectPicker rpc={rpc} row={row} onChange={(keys) => save(row, keys)} />}
            />
          ))
        )}
      </SettingsList>
    </div>
  );
}

/** One BB project's Jira projects: a search over the site's projects, several at once. */
function JiraProjectPicker({ rpc, row, onChange }: { rpc: Rpc; row: Row; onChange: (keys: string[]) => void }) {
  const menu = useMenu();
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<{ key: string; name: string }[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const chosen = new Set(row.jiraProjectKeys);

  useEffect(() => {
    if (!menu.open) return;
    let live = true; // drops replies to an older query
    const timer = setTimeout(() => {
      rpc.call("jira_projects", { query }).then(
        (r) => {
          if (!live) return;
          setFound(r.projects);
          setError(null);
        },
        (c: unknown) => live && setError(message(c)),
      );
    }, 250);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [rpc, menu.open, query]);

  const toggle = (key: string) => onChange(chosen.has(key) ? row.jiraProjectKeys.filter((k) => k !== key) : [...row.jiraProjectKeys, key]);
  // A key typed in full still links when the search finds nothing (or Atlassian offers no project list).
  const typed = query.trim().toUpperCase();
  const canAdd = PROJECT_KEY.test(typed) && !chosen.has(typed) && (error !== null || found?.length === 0);
  // Linked projects first, so unticking one never means scrolling for it.
  const list = [
    ...row.jiraProjectKeys.map((key) => found?.find((p) => p.key === key) ?? { key, name: "" }),
    ...(found ?? []).filter((p) => !chosen.has(p.key)),
  ];

  return (
    <div ref={menu.ref} className="relative">
      <Button
        variant={row.jiraProjectKeys.length > 0 ? "secondary" : "outline"}
        size="sm"
        className="max-w-60"
        aria-haspopup="menu"
        aria-expanded={menu.open}
        aria-label={`Jira projects for ${row.name}`}
        onClick={(e) => {
          if (!menu.open) {
            setQuery("");
            setFound(null);
          }
          menu.toggle(e);
        }}
      >
        {row.jiraProjectKeys.length === 0 ? <span className="text-muted-foreground">Not linked</span> : <span className="truncate font-mono text-xs">{row.jiraProjectKeys.join(", ")}</span>}
        <Icon name="ChevronDown" className={cn("size-3.5 text-muted-foreground transition-transform duration-[120ms] motion-reduce:transition-none", menu.open && "rotate-180")} aria-hidden />
      </Button>
      {menu.open ? (
        <div role="menu" className={cn(menu.panelClass, "left-auto right-0 w-72")}>
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search Jira projects"
            aria-label="Search Jira projects"
            maxLength={100}
            className="mb-1 h-8 w-full rounded-full border border-border bg-background px-3 text-sm outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring"
          />
          {error ? <p className="px-3 py-1.5 text-xs text-destructive">{error}</p> : null}
          <ul className="max-h-64 overflow-y-auto">
            {list.map((p) => (
              <li key={p.key}>
                <button type="button" role="menuitemcheckbox" aria-checked={chosen.has(p.key)} onClick={() => toggle(p.key)} className={option}>
                  <MenuCheck on={chosen.has(p.key)} />
                  <span className="min-w-0 flex-1 truncate">{p.name || p.key}</span>
                  <span className="shrink-0 font-mono text-xs text-muted-foreground">{p.key}</span>
                </button>
              </li>
            ))}
            {canAdd ? (
              <li>
                <button type="button" onClick={() => toggle(typed)} className={option}>
                  <Icon name="Plus" className="size-4 text-muted-foreground" aria-hidden />
                  <span className="min-w-0 flex-1 truncate">Link {typed}</span>
                </button>
              </li>
            ) : null}
            {found === null && !error ? <li className="px-3 py-1.5 text-xs text-muted-foreground">Loading Jira projects…</li> : null}
            {found !== null && list.length === 0 && !canAdd ? <li className="px-3 py-1.5 text-xs text-muted-foreground">No Jira project matches.</li> : null}
          </ul>
          {row.jiraProjectKeys.length > 0 ? (
            <button type="button" onClick={() => onChange([])} className={cn(option, "mt-1 text-muted-foreground")}>
              Unlink all
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
