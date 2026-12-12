// Run: node --test agent.test.ts   (Node 22.18+ strips the types itself)
import assert from "node:assert/strict";
import { test } from "node:test";
import { buildPrompt, linkRows, projectKeyOf, readLinks, sendTargets, toProjects, withLink } from "./agent.ts";
import type { TicketDetail } from "./jira.ts";

const node = (key: string, summary: string, level: number) => ({ key, summary, type: "Epic", level, status: "To Do", category: "new" });

function detail(over: Partial<TicketDetail> = {}): TicketDetail {
  return {
    key: "PROJ-12",
    summary: "Fix login redirect loop",
    url: "https://acme.atlassian.net/browse/PROJ-12",
    status: "In Progress",
    category: "indeterminate",
    type: "Bug",
    priority: "High",
    project: "Payments",
    updated: "2026-12-10T09:00:00.000Z",
    level: 0,
    ancestors: [],
    epic: null,
    initiative: null,
    description: "Users bounce between /login and /home.",
    assignee: "Jane Doe",
    reporter: "John Roe",
    created: "2026-12-01T09:00:00.000Z",
    labels: [],
    children: [],
    comments: [],
    ...over,
  };
}

test("prompt opens with the ticket line and its link, then the facts and description", () => {
  const p = buildPrompt(detail());
  const lines = p.split("\n");
  assert.equal(lines[0], "Work on Jira ticket PROJ-12: Fix login redirect loop");
  assert.equal(lines[1], "https://acme.atlassian.net/browse/PROJ-12");
  assert.match(p, /Type: Bug · Project: Payments · Status: In Progress · Priority: High/);
  assert.match(p, /Assignee: Jane Doe · Reporter: John Roe/);
  assert.match(p, /Created: 2026-12-01 · Updated: 2026-12-10/);
  assert.match(p, /Description:\nUsers bounce between \/login and \/home\./);
  assert.ok(p.endsWith("```\n\n"), "a blank line after the block, for the user's own instructions");
});

test("prompt leaves out sections with nothing in them, and says when the description is empty", () => {
  const p = buildPrompt(detail({ description: "  ", priority: null, assignee: null }));
  assert.match(p, /Description:\n\(empty\)/);
  assert.match(p, /Priority: None/);
  assert.match(p, /Assignee: Unassigned/);
  for (const absent of ["Labels:", "Parent:", "Children", "Comments"]) assert.ok(!p.includes(absent), absent);
});

test("prompt lists labels, the parent chain from the top down, children and comments oldest first", () => {
  const p = buildPrompt(
    detail({
      labels: ["auth", "regression"],
      ancestors: [node("PROJ-5", "Auth hardening", 1), node("PROJ-1", "Q4 Reliability", 2)],
      children: [{ ...detail({ key: "PROJ-13", summary: "Add regression test", status: "To Do" }) }],
      comments: [
        { author: "B", created: "2026-12-09T10:00:00.000Z", body: "second" },
        { author: "A", created: "2026-12-08T10:00:00.000Z", body: "first" },
      ],
    }),
  );
  assert.match(p, /Labels: auth, regression/);
  assert.match(p, /Parent: PROJ-1 Q4 Reliability › PROJ-5 Auth hardening/);
  assert.match(p, /Children \(1\):\n- PROJ-13 \[To Do\] Add regression test/);
  assert.match(p, /Comments \(2\):\n--- A, 2026-12-08\nfirst\n--- B, 2026-12-09\nsecond/);
});

test("backticks in the ticket cannot close the block early", () => {
  const p = buildPrompt(detail({ description: "run:\n```sh\nnpm test\n```" }));
  assert.ok(p.includes("````text\n"), "the fence grows past the longest backtick run");
  assert.ok(p.trimEnd().endsWith("````"));
});

test("over the limit the oldest comments go first, and the link always stays", () => {
  const comments = Array.from({ length: 10 }, (_, i) => ({
    author: `U${i}`,
    created: `2026-12-${String(i + 1).padStart(2, "0")}T00:00:00.000Z`,
    body: `c${i} ${"x".repeat(400)}`,
  }));
  const p = buildPrompt(detail({ comments }), 3_000);
  assert.ok(p.length <= 3_000, `length ${p.length}`);
  assert.ok(p.startsWith("Work on Jira ticket PROJ-12"));
  assert.ok(p.includes("https://acme.atlassian.net/browse/PROJ-12"));
  assert.ok(p.includes("c9 "), "the newest comment survives");
  assert.ok(!p.includes("c0 "), "the oldest comment is dropped");
  assert.match(p, /Comments \(latest \d of 10; older ones omitted\):/);
  assert.ok(p.includes("Users bounce"), "the description is untouched while comments can still go");
});

test("a description too long on its own is cut with a pointer to the link", () => {
  const p = buildPrompt(detail({ description: "y".repeat(50_000) }), 20_000);
  assert.ok(p.length <= 20_000, `length ${p.length}`);
  assert.ok(p.includes("(truncated — open the link for the rest)"));
  assert.ok(p.length > 19_000, "it uses the room it has");
});

test("a huge children list is shortened after everything else", () => {
  const children = Array.from({ length: 100 }, (_, i) => detail({ key: `PROJ-${100 + i}`, summary: "z".repeat(200) }));
  const p = buildPrompt(detail({ description: "", children }), 5_000);
  assert.ok(p.length <= 5_000, `length ${p.length}`);
  assert.match(p, /Children \(100\):/);
  assert.match(p, /- … \d+ more/);
});

test("projectKeyOf takes everything before the last dash", () => {
  assert.equal(projectKeyOf("PROJ-12"), "PROJ");
  assert.equal(projectKeyOf("AB_1-23"), "AB_1");
});

test("withLink dedupes, upper-cases, drops junk, and an empty list unlinks", () => {
  assert.deepEqual(withLink({}, "p1", ["proj", "PROJ", " web ", "not a key"]), { p1: ["PROJ", "WEB"] });
  assert.deepEqual(withLink({ p1: ["PROJ"], p2: ["WEB"] }, "p1", []), { p2: ["WEB"] });
});

test("readLinks trusts nothing it reads back from storage", () => {
  assert.deepEqual(readLinks(null), {});
  assert.deepEqual(readLinks(["PROJ"]), {});
  assert.deepEqual(readLinks({ p1: ["PROJ", "PROJ", 7, "bad key"], p2: "WEB", p3: [] }), { p1: ["PROJ"] });
});

const projects = [
  { bbProjectId: "p3", name: "zeta" },
  { bbProjectId: "p1", name: "dice" },
  { bbProjectId: "p2", name: "alpha" },
];

test("sendTargets splits linked projects from the rest, each by name", () => {
  const links = { p3: ["PROJ"], p2: ["PROJ", "WEB"], p1: ["WEB"] };
  const t = sendTargets(projects, links, "PROJ");
  assert.deepEqual(t.linked.map((p) => p.name), ["alpha", "zeta"]);
  assert.deepEqual(t.others.map((p) => p.name), ["dice"]);
  assert.deepEqual(sendTargets(projects, {}, "PROJ").linked, []);
});

test("linkRows puts linked projects first and forgets links to deleted projects", () => {
  const rows = linkRows(projects, { p3: ["PROJ"], gone: ["WEB"] });
  assert.deepEqual(rows.map((r) => [r.name, r.jiraProjectKeys]), [["zeta", ["PROJ"]], ["alpha", []], ["dice", []]]);
});

test("toProjects reads a bare array, { values } and { projects }, and skips bad keys", () => {
  assert.deepEqual(toProjects([{ key: "PROJ", name: "Payments" }, { key: "bad" }]), [{ key: "PROJ", name: "Payments" }]);
  assert.deepEqual(toProjects({ values: [{ key: "WEB" }] }), [{ key: "WEB", name: "WEB" }]);
  assert.deepEqual(toProjects({ projects: [{ key: "OPS", name: "Ops" }] }), [{ key: "OPS", name: "Ops" }]);
  assert.deepEqual(toProjects(null), []);
});
