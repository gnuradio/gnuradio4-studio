import { useMemo } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { publishDisplaySettingsAccepted } from '../../application/runtime/display-application-launch';
import { DisplaySession } from '../../control-panels/display-session';
import { writeManualSettings } from '../../runtime-session/model/propagate-runtime-settings';
import { createContext, useContext, useLayoutEffect, useReducer, useRef } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import type { RuntimeSettingsObject } from '../../../lib/api/block-settings';
import type { BlockParameterMeta } from '../../../lib/api/block-details';
import { editorNodeIdentity } from '../../graph-editor/model/types';
import { useEditorStore } from '../../graph-editor/store/editorStore';
import { useRuntimeSessionStore } from '../../runtime-session/store/runtimeSessionStore';
import { executionKey } from '../../runtime-session/model/stream-identity';
import { blockChannel } from '../../runtime-session/model/control-service';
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
  if (ctx?.session?.state !== 'running' || !ctx.session.executionId || ctx.disconnected || ctx.busy || ctx.lastActionStatus === 'error' || ctx.session.id !== sessionId ||
      node?.blockTypeId !== typeId || !node[editorNodeIdentity] ||
      ctx.submittedNodeIdentities?.get(nodeId) !== node[editorNodeIdentity]) return;
  return executionKey(ctx.session);
}

export function useRuntimeBlockSettings(
  sessionId: string | undefined, nodeId: string | undefined, enabled: boolean,
  typeId?: string, parameters: readonly BlockParameterMeta[] = [],
) {
  const display = useContext(DisplaySession);
  const queryClient = useQueryClient();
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

  const [, redraw] = useReducer((version: number) => version + 1, 0);
  const query = useQuery({
    queryKey: ['runtime-block-settings', execution, nodeId, typeId],
    queryFn: ({ signal }) => access(signal).read(),
    enabled: Boolean(execution), refetchInterval: 1000, retry: false, staleTime: 0, gcTime: 0,
  });
  // A staged patch can take several scheduler cycles to become visible.
  // Detached windows share readback through the server, each with its own queue.
  useLayoutEffect(() => {
    if (!execution || !nodeId) return;
    const channel = blockChannel(execution, nodeId);
    let revision = channel.revision;
    return channel.observe(() => {
      redraw();
      if (channel.revision === revision) return;
      revision = channel.revision;
      if (revision) void query.refetch({ cancelRefetch: false });
    });
  }, [execution, nodeId]);
  const executionId = execution && (display ? display.executionId : useRuntimeSessionStore.getState()
    .contextsByTabId[useRuntimeSessionStore.getState().activeTabId ?? '']?.session?.executionId);
  const target = useMemo(() => executionId && sessionId && nodeId && query.isSuccess
    ? { sessionId, executionId, uniqueName: nodeId, execution } : undefined,
    [sessionId, nodeId, execution, executionId, query.isSuccess]);
  const refresh = () => query.refetch({ cancelRefetch: false });
  const mutation = useMutation({
    networkMode: 'always', retry: false,
    mutationFn: async ({ target: intended, patch }: {
      target: typeof target; patch: RuntimeSettingsObject; mode?: 'staged';
    }) => {
      if (!intended || intended !== target) throw new Error('No verified running block.');
      const bound = access();
      const store = useRuntimeSessionStore.getState();
      const submission = !display ? store.contextsByTabId[store.activeTabId ?? '']?.submittedNodeIdentities : null;
      const names = Object.keys(patch);
      await writeManualSettings(store.expressionHistory, submission, intended, names, async () => {
        await bound.stage(patch);
        if (display) publishDisplaySettingsAccepted({
          sourceTabId: display.sourceTabId, sessionId: intended.sessionId, executionId: intended.executionId,
          uniqueName: intended.uniqueName, names,
        });
      });
      await refresh();
      if (!bound.current()) throw new DOMException('Settings binding changed.', 'AbortError');
      await queryClient.invalidateQueries({
        queryKey: ['runtime-block-settings', intended.sessionId, nodeId, executionId, 'plot'],
      });
    },
  });
  function fieldStatus(name: string) {
    if (!execution || !nodeId) return;
    const state = blockChannel(execution, nodeId).snapshot(name);
    if (state.saturated) return 'Block busy · settings queue full';
    if (state.error) return state.error;
    if (state.pending) return 'Pending · ' + String(state.requested);
    if (state.stale) return 'Stale';
    if (state.unconfirmed) return 'Awaiting readback · ' + String(state.accepted);
  }
  return { query, mutation, fieldStatus, target, executionId, refresh };
}
