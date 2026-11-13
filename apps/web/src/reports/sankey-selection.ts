import type { SankeyReport, SankeyGraphNode } from "@essential-budget/platform";

/** Selection follows downstream paths; income stops before its account boundary. */
export function sankeyHighlights(report: SankeyReport, key: string | null) {
  const selected = report.nodes.find((node) => node.key === key);
  if (!selected || selected.kind === "junction") return null;
  const income =
    selected.group.kind !== "account" &&
    selected.events[0]!.direction === "income";
  const byKey = new Map(report.nodes.map((node) => [node.key, node]));
  const outgoing = new Map<string, SankeyReport["links"][number][]>();
  for (const link of report.links) {
    const links = outgoing.get(link.source) ?? [];
    links.push(link);
    outgoing.set(link.source, links);
  }
  const nodes = new Set([selected.key]),
    links = new Set<string>();
  const pending = [selected.key];
  while (pending.length > 0) {
    for (const link of outgoing.get(pending.pop()!) ?? []) {
      links.add(link.key);
      const target = byKey.get(link.target)!;
      if (
        income &&
        (target.kind === "junction" || target.group.kind === "account")
      )
        continue;
      nodes.add(target.key);
      pending.push(target.key);
    }
  }
  return Object.freeze({ nodes, links });
}

export function sankeyHistoryNode(node: SankeyGraphNode) {
  return (
    node.kind === "entity" &&
    node.group.kind === "event" &&
    node.events[0]!.kind === "history"
  );
}
