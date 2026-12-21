import { createContext, useContext, useLayoutEffect, useRef } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import type { RuntimeSettingsObject } from '../../../lib/api/block-settings';
import type { BlockParameterMeta } from '../../../lib/api/block-details';
import { editorNodeIdentity } from '../../graph-editor/model/types';
import { useEditorStore } from '../../graph-editor/store/editorStore';
import { useRuntimeSessionStore } from '../../runtime-session/store/runtimeSessionStore';
import { executionKey } from '../../runtime-session/model/stream-identity';
import { scopedSettings } from '../../runtime-session/model/scoped-settings';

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

export function useRuntimeBlockSettings(
  sessionId: string | undefined, nodeId: string | undefined, enabled: boolean,
  typeId?: string, parameters: readonly BlockParameterMeta[] = [],
) {
  const detached = useContext(DetachedSettings);
  const execution = !enabled ? undefined : detached
    ? nodeId && typeId && detached.submitted[nodeId] === typeId ? detached.execution : undefined
    : editorExecution(sessionId, nodeId, typeId);
  const lifetime = useRef<AbortController | null>(null);
  useLayoutEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    return () => controller.abort();
  }, [execution, nodeId, typeId]);

  function access(signal?: AbortSignal) {
    const controller = lifetime.current;
    if (!execution || !sessionId || !nodeId || !controller) throw new Error('No verified running block.');
    return scopedSettings({
      execution, sessionId, nodeId, parameters,
      signal: signal ? AbortSignal.any([signal, controller.signal]) : controller.signal,
      current: () => detached ? detached.execution === execution : editorExecution(sessionId, nodeId, typeId) === execution,
    });
  }

  const query = useQuery({
    queryKey: ['runtime-block-settings', execution, nodeId, typeId],
    queryFn: ({ signal }) => access(signal).read(),
    enabled: Boolean(execution), retry: false, staleTime: 0, gcTime: 0,
  });
  const mutation = useMutation({
    networkMode: 'always', retry: false,
    mutationFn: async ({ patch }: { patch: RuntimeSettingsObject; mode?: 'staged' }) => {
      const bound = access();
      const acceptance = await bound.stage(patch);
      // Acceptance only means staged. Refresh from the block, never merge the patch into readback.
      await query.refetch();
      if (!bound.current()) throw new DOMException('Settings binding changed.', 'AbortError');
      return acceptance;
    },
  });
  return { query, mutation };
}
