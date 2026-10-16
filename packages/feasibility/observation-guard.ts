import { assessObservation } from "./src/observation-window.js";

try {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(Buffer.from(chunk));
  const input: unknown = JSON.parse(Buffer.concat(chunks).toString());
  console.log(assessObservation(input));
} catch {
  console.error("Observation evidence rejected");
  process.exitCode = 1;
}
