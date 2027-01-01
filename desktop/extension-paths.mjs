// Shared pathname grammar for the asset server and approval tool.
export const packagePattern = '[a-z][a-z0-9-]*(?:\\.[a-z][a-z0-9-]*)+';
export const versionPattern = '(?:0|[1-9][0-9]*)(?:\\.(?:0|[1-9][0-9]*)){2}';
export const entryPattern = '[a-zA-Z0-9_-]{1,80}\\.mjs';
