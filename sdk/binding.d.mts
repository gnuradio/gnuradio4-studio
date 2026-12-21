// SPDX-License-Identifier: MIT
type Tuple = { transport: string; wire: string; payloadFormat: string };
export function bindingProblem(
  manifest: { id: string; schemaVersion: number; bindings: unknown[]; visualizations?: { id: string }[] },
  binding: { id: string; visualization: string; contracts: Tuple[] },
  published?: readonly Tuple[],
): string | undefined;
