import { z } from "zod";

const workspaceSchema = z.object({
  name: z.string(),
  dependencies: z.array(z.string()),
  allowed: z.array(z.string()),
});
const graphSchema = z.array(workspaceSchema);

export function dependencyIssues(input: unknown): string[] {
  const graph = graphSchema.parse(input);
  const nodes = new Map(graph.map((node) => [node.name, node]));
  const issues: string[] = [];
  if (nodes.size !== graph.length) issues.push("Duplicate workspace name");
  for (const node of graph) {
    for (const dependency of node.dependencies) {
      if (!nodes.has(dependency))
        issues.push(`Unknown workspace: ${dependency}`);
      if (!node.allowed.includes(dependency))
        issues.push(`Forbidden dependency: ${node.name} -> ${dependency}`);
    }
    const visited = new Set<string>();
    const pending = [...node.dependencies];
    while (pending.length) {
      const next = pending.pop()!;
      if (next === node.name) {
        issues.push(`Dependency cycle: ${node.name}`);
        break;
      }
      if (visited.has(next)) continue;
      visited.add(next);
      const target = nodes.get(next);
      if (target) pending.push(...target.dependencies);
    }
  }
  return issues;
}
