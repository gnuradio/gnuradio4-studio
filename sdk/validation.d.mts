// SPDX-License-Identifier: MIT
import type { ExtensionManifest } from './extension.js';
export const extensionManifest: {
  parse(input: unknown): ExtensionManifest;
  safeParse(input: unknown): { success: true; data: ExtensionManifest } |
    { success: false; error: { issues: readonly { path: (string | number)[]; message: string }[] } };
};
