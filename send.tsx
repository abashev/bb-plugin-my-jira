// Send to agent: a ticket becomes BB's New thread screen in the BB project linked to its Jira project,
// with the ticket's link and text already in the composer. Model, Claude profile, machine and worktree
// stay BB's own choices on that screen; this only picks the project and writes the first message.
import { useCallback, useEffect, useState } from "react";
import { useBbNavigate } from "@get-bb/plugin-sdk/app";
import type { BbProject } from "./agent";
import { ENTER, MenuCheck, message, useOverlay, type Rpc } from "./parts";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";

/** A ticket to send as soon as its pane mounts: A on a list row opens the ticket and sends it in one go. */
export const pendingSend = { key: null as string | null };

interface Choice {
  prompt: string;
  jiraProjectKey: string;
  linked: BbProject[];
  others: BbProject[];
}

const option =
  "flex w-full cursor-pointer items-center gap-2 rounded-xl px-3 py-1.5 text-left text-sm transition-colors duration-[120ms] hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50";

/**
 * The Send to agent button and, when the ticket's Jira project is linked to no BB project or to
 * several, the panel to pick one. Returned separately, like useStatusChanger, so the panel sits
 * under the header.
 */
export function useSendToAgent(rpc: Rpc, issueKey: string) {
  const navigate = useBbNavigate();
  const [busy, setBusy] = useState(false);
  const [choice, setChoice] = useState<Choice | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [link, setLink] = useState(true);
  const [filter, setFilter] = useState("");
  const open = choice !== null || error !== null;
  const close = useCallback(() => {
    setChoice(null);
    setError(null);
  }, []);
  useOverlay(open, close);
  useEffect(close, [issueKey]);

  const compose = (bbProjectId: string, prompt: string) => {
    close();
    // An explicit send replaces whatever draft the New thread screen had, as BB's own "Create via chat" does.
    navigate.toCompose({ projectId: bbProjectId, initialPrompt: prompt, experimental_replacePrompt: true, focusPrompt: true });
  };

  const start = () => {
    if (busy) return;
    if (open) return close();
    setBusy(true);
    setError(null);
    rpc
      .call("agent_prompt", { key: issueKey })
      .then((r) => {
        const only = r.linked.length === 1 ? r.linked[0] : undefined;
        if (only) return compose(only.bbProjectId, r.prompt);
        setLink(true);
        setFilter("");
        setChoice(r);
      }, (c: unknown) => setError(message(c)))
      .finally(() => setBusy(false));
  };

  useEffect(() => {
    if (pendingSend.key !== issueKey) return;
    pendingSend.key = null;
    start();
  }, [issueKey]); // only when the pane opens for this ticket

  const pick = (project: BbProject) => {
    if (!choice) return;
    if (choice.linked.length > 0 || !link) return compose(project.bbProjectId, choice.prompt);
    setBusy(true);
    rpc
      .call("link_add", { bbProjectId: project.bbProjectId, jiraProjectKey: choice.jiraProjectKey })
      .then(() => compose(project.bbProjectId, choice.prompt), (c: unknown) => setError(message(c)))
      .finally(() => setBusy(false));
  };

  const button = (
    <Button variant="outline" size="sm" className="rounded-full" data-send aria-expanded={open} disabled={busy} onClick={start}>
      <Icon name="Bot" className="size-3.5" aria-hidden />
      {busy ? "Preparing…" : "Send to agent"}
    </Button>
  );

  let panel = null;
  if (open) {
    const needle = filter.trim().toLowerCase();
    const others = (choice?.others ?? []).filter((p) => !needle || p.name.toLowerCase().includes(needle));
    const jk = choice?.jiraProjectKey ?? "";
    const row = (p: BbProject) => (
      <li key={p.bbProjectId}>
        <button type="button" disabled={busy} onClick={() => pick(p)} className={option}>
          <Icon name="Folder" className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
          <span className="min-w-0 flex-1 truncate">{p.name}</span>
        </button>
      </li>
    );
    panel = (
      <div className={cn("space-y-1 rounded-xl bg-muted/50 p-2 motion-safe:slide-in-from-top-1", ENTER)}>
        {error ? <p className="px-1 text-xs text-destructive">{error}</p> : null}
        {choice ? (
          <>
            <p className="px-1 text-xs text-muted-foreground">
              {choice.linked.length > 1 ? `${choice.linked.length} BB projects are linked to ${jk}. Start in:` : `No BB project is linked to ${jk} yet. Start in:`}
            </p>
            {choice.linked.length === 0 ? (
              <button type="button" role="checkbox" aria-checked={link} onClick={() => setLink(!link)} className={cn(option, "text-muted-foreground")}>
                <MenuCheck on={link} />
                Link {jk} to the project I pick
              </button>
            ) : null}
            {choice.others.length > 8 ? (
              <input
                autoFocus
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                placeholder="Filter BB projects"
                aria-label="Filter BB projects"
                maxLength={100}
                className="h-8 w-full rounded-full border border-border bg-background px-3 text-sm outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring"
              />
            ) : null}
            <ul className="max-h-64 overflow-y-auto">
              {choice.linked.length > 0 ? <li className="px-3 pb-0.5 pt-1 text-xs font-medium text-muted-foreground">Linked to {jk}</li> : null}
              {choice.linked.map(row)}
              {choice.linked.length > 0 && others.length > 0 ? <li className="px-3 pb-0.5 pt-2 text-xs font-medium text-muted-foreground">Other projects</li> : null}
              {others.map(row)}
              {choice.others.length > 0 && others.length === 0 ? <li className="px-3 py-1.5 text-xs text-muted-foreground">No BB project matches.</li> : null}
            </ul>
            <button
              type="button"
              onClick={() => navigate.experimental_toSettings()}
              className="px-1 text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
            >
              Change project links in Settings
            </button>
          </>
        ) : null}
      </div>
    );
  }
  return { button, panel };
}
