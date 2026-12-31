import { createContext } from 'react';
import { editorNodeIdentity } from '../../graph-editor/model/types';
import { useEditorStore } from '../../graph-editor/store/editorStore';
import { executionKey } from '../../runtime-session/model/stream-identity';
import { useContext, useLayoutEffect, useMemo, useRef } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { BlockParameterMeta } from '../../../lib/api/block-details';
import { getSession } from '../../../lib/api/sessionsApi';
import { publishDisplaySettingsAccepted } from '../../application/runtime/display-application-launch';
import { DisplaySession } from '../../control-panels/display-session';
import { settingsExecutionId, useRuntimeSessionStore } from '../../runtime-session/store/runtimeSessionStore';
import { writeManualSettings } from '../../runtime-session/model/propagate-runtime-settings';
import { runtimeWriteRestriction } from '../runtime-settings-model';
import {
  getBlockSettings,
  setBlockSettings,
  type RuntimeSettingsMode,
  type RuntimeSettingsObject,
} from '../../../lib/api/block-settings';

function editorExecutionId(state: ReturnType<typeof useRuntimeSessionStore.getState>, sessionId?: string) {
  const tabId = sessionId && state.findTabIdBySessionId(sessionId);
  return tabId ? settingsExecutionId(state.contextsByTabId[tabId]) : undefined;
}

async function verifyEditorExecution(sessionId: string, executionId: string) {
  const session = await getSession(sessionId);
  return session.id === sessionId && session.state === 'running' && session.executionId === executionId;
}

export function useRuntimeBlockSettings(
  sessionId: string | undefined,
  uniqueName: string | undefined,
  enabled: boolean,
  parameterFor: (name: string) => BlockParameterMeta | undefined,
  bindingName?: string,
) {
  const display = useContext(DisplaySession);
  const editorId = useRuntimeSessionStore(state => editorExecutionId(state, display ? undefined : sessionId));
  const executionId = display ? (display.runningId === sessionId ? display.executionId : undefined) : editorId;
  const queryClient = useQueryClient();
  const queryKey = ['runtime-block-settings', sessionId, uniqueName, executionId] as const;
  const query = useQuery({
    queryKey,
    queryFn: () => getBlockSettings(sessionId as string, uniqueName as string),
    enabled: enabled && Boolean(sessionId && uniqueName && executionId),
    staleTime: 0,
  });

  // Capture this object in the mutation variables at enqueue time. React Query
  // can replace a mutation's callback while the previous write is in flight.
  const writable = enabled && query.isSuccess &&
    (bindingName === undefined || !runtimeWriteRestriction(parameterFor(bindingName)));
  const target = useMemo(() => writable && sessionId && executionId && uniqueName
    ? { sessionId, executionId, uniqueName, bindingName } : undefined,
  [writable, sessionId, executionId, uniqueName, bindingName]);
  const current = useRef({ target, parameterFor });
  useLayoutEffect(() => {
    current.current = { target, parameterFor };
    return () => { current.current.target = undefined; };
  }, [target, parameterFor]);

  const refresh = () => queryClient.invalidateQueries({ queryKey });
  const mutation = useMutation({
    mutationFn: async ({ target: intended, patch, mode = 'staged' }: {
      target: typeof target; patch: RuntimeSettingsObject; mode?: RuntimeSettingsMode;
    }) => {
      if (!intended || current.current.target !== intended) throw new Error('No active runtime target.');
      const { sessionId, executionId, uniqueName } = intended;
      const store = useRuntimeSessionStore.getState();
      const tabId = !display && store.findTabIdBySessionId(sessionId);
      const submission = tabId ? store.contextsByTabId[tabId].submittedNodeIdentities : null;
      await writeManualSettings(store.expressionHistory, submission, intended, Object.keys(patch), async () => {
        const verify = display?.verify ?? verifyEditorExecution;
        const verified = await verify(sessionId, executionId);
        // Check the store synchronously too. A restart can begin during the GET,
        // before React commits the disabled controls.
        if (!verified || current.current.target !== intended ||
            (!display && editorExecutionId(useRuntimeSessionStore.getState(), sessionId) !== executionId)) {
          throw new Error('The runtime target changed before the settings could be sent.');
        }
        for (const name of Object.keys(patch)) {
          const restriction = runtimeWriteRestriction(current.current.parameterFor(name));
          if (restriction) throw new Error(restriction);
        }
        const response = await setBlockSettings(sessionId, uniqueName, patch, mode);
        if (!response.accepted) throw new Error('The runtime refused the settings change.');
        if (display) {
          publishDisplaySettingsAccepted({
            sourceTabId: display.sourceTabId, sessionId, executionId, uniqueName, names: Object.keys(patch),
          });
        }
      });
    },
    // Acceptance can precede application. Only a GET can supply the current value.
    onSuccess: refresh,
  });

  return { query, mutation, refresh, target, executionId };
}

export const DetachedSettings = createContext<{
  execution?: string;
  submitted: Record<string, string>;
} | null>(null);

export function editorExecution(sessionId?: string, nodeId?: string, typeId?: string) {
  if (!sessionId || !nodeId || !typeId) return;
  const store = useRuntimeSessionStore.getState();
  const ctx = store.contextsByTabId[store.activeTabId ?? ''];
  const node = useEditorStore.getState().nodes.find(candidate => candidate.instanceId === nodeId);
  if (ctx?.session?.state !== 'running' || ctx.busy || ctx.session.id !== sessionId ||
      node?.blockTypeId !== typeId || !node[editorNodeIdentity] ||
      ctx.submittedNodeIdentities?.get(nodeId) !== node[editorNodeIdentity]) return;
  return executionKey(ctx.session);
}
