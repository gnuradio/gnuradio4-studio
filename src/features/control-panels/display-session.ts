import { createContext } from 'react';

// A detached display has a serialized widget snapshot. Its session must be
// verified independently of the editor that launched it.
export const DisplaySession = createContext<{
  sourceTabId: string;
  runningId?: string;
  executionId?: string;
  verify: (sessionId: string, executionId: string) => Promise<boolean>;
} | null>(null);
