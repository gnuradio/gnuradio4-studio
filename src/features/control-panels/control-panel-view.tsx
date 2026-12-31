import { DesignGraph } from './design-graph';
import { displayNumber, widgetRange } from './control-range';
import { InstrumentTools } from '../../components/instrument-pane';
import { isWideInteger, matchingParameterChoice, parameterHint } from '../block-properties/parameter-presentation';
import { DisplaySession } from './display-session';
import { createControlWriteQueue } from './control-write-queue';
import { createPortal } from 'react-dom';
import { useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import type { RuntimeSettingsValue } from '../../lib/api/block-settings';
import { useRuntimeBlockSettings } from '../inspector/hooks/use-runtime-block-settings';
import { isCollectionParameter } from '../../lib/api/block-details';
import { parseRuntimeSettingsArray, prepareRuntimeSetting, runtimeWriteRestriction, toRuntimeSettingsErrorMessage } from '../inspector/runtime-settings-model';
import { getCompatibleControlWidgetInputKinds, getControlWidgetTargetLabel } from './control-panel-authoring';
import type { ResolvedControlWidget } from './control-panel-binding-resolution';
import type { ExpressionBinding } from '../variables/model/types';
import type { StudioControlWidgetSliderConfig, StudioLayoutSpec } from '../graph-document/model/studio-workspace';
import { ControlWidgetLayout } from './control-widget-layout';
import {
  applyLocalVariableControlValues,
  expressionBindingToLocalValue,
  type LocalVariableControlValues,
} from './local-variable-state';

function stateLabel(state: ResolvedControlWidget['state']): string {
  if (state === 'missing_node') {
    return 'missing node';
  }
  if (state === 'missing_parameter') {
    return 'missing parameter';
  }
  if (state === 'missing_variable') {
    return 'missing variable';
  }
  if (state === 'incompatible_widget') {
    return 'incompatible';
  }
  return state;
}

function isTruthyBoolean(value: string): boolean {
  const normalized = value.trim().toLowerCase();
  return normalized === 'true' || normalized === '1' || normalized === 'yes' || normalized === 'on';
}

function runtimeValueToString(value: RuntimeSettingsValue | undefined): string {
  if (value === null || value === undefined) {
    return '';
  }

  if (typeof value === 'string') {
    return value;
  }

  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }

  return JSON.stringify(value);
}

function runtimeValueToBoolean(value: RuntimeSettingsValue | undefined): boolean {
  if (typeof value === 'boolean') {
    return value;
  }

  if (typeof value === 'number') {
    return value !== 0;
  }

  if (typeof value === 'string') {
    return isTruthyBoolean(value);
  }

  return false;
}

function widgetValueLabel(widget: ResolvedControlWidget, value: string): string {
  if (widget.inputKind === 'boolean') {
    return value ? 'On' : 'Off';
  }

  if (widget.inputKind === 'enum') {
    return widget.enumLabels?.[value] ?? value;
  }

  return value;
}

function isNumericWidget(widget: ResolvedControlWidget): boolean {
  return widget.inputKind === 'number' || widget.inputKind === 'slider';
}

type ControlPanelTargetOption = {
  id: string;
  title?: string;
  widgetCount: number;
};

type ControlWidgetFieldProps = {
  widget: ResolvedControlWidget;
  panelId: string;
  isEditable: boolean;
  isTiled: boolean;
  dragHandleProps?: Record<string, unknown>;
  isPanelSelected: boolean;
  controlPanelOptions: readonly ControlPanelTargetOption[];
  onUpdateVariableValue?: (variableName: string, binding: ExpressionBinding) => void;
  onUpdateWidgetLabel?: (panelId: string, widgetId: string, label: string) => void;
  onUpdateWidgetInputKind?: (
    panelId: string,
    widgetId: string,
    inputKind: 'text' | 'number' | 'slider' | 'boolean' | 'enum',
  ) => void;
  onUpdateWidgetSliderConfig?: (
    panelId: string,
    widgetId: string,
    slider: StudioControlWidgetSliderConfig,
  ) => void;
  onMoveWidget?: (panelId: string, widgetId: string, direction: 'up' | 'down') => void;
  onRemoveWidget?: (panelId: string, widgetId: string) => void;
  onMoveWidgetToPanel?: (panelId: string, widgetId: string, targetPanelId: string) => void;
};

function ControlWidgetField({
  widget,
  panelId,
  isEditable,
  isTiled,
  dragHandleProps,
  isPanelSelected,
  controlPanelOptions,
  onUpdateVariableValue,
  onUpdateWidgetLabel,
  onUpdateWidgetInputKind,
  onUpdateWidgetSliderConfig,
  onMoveWidget,
  onRemoveWidget,
  onMoveWidgetToPanel,
}: ControlWidgetFieldProps) {
  const parameter = widget.binding.kind === 'parameter' ? widget.binding : undefined;
  const sessionId = parameter ? widget.runtimeSessionId ?? undefined : undefined;
  const display = useContext(DisplaySession);
  const canRead = widget.state === 'ready' || widget.state === 'restricted';
  const restriction = parameter ? runtimeWriteRestriction(widget.parameterMeta) : undefined;
  const { query, mutation, target, executionId, fieldStatus } = useRuntimeBlockSettings(
    sessionId, parameter?.nodeId, canRead,
    widget.nodeBlockTypeId, widget.parameterMeta ? [widget.parameterMeta] : [],
  );
  const verified = parameter ? Boolean(executionId) : !display || Boolean(display.runningId && display.executionId);
  const graph = useContext(DesignGraph);
  const author = parameter && graph?.nodes.find(node => node.id === parameter.nodeId);
  const draft = author && !graph?.draft?.readOnly && !widget.expression && widget.parameterMeta?.mutable &&
    !widget.parameterMeta.readOnly && (widget.state === 'offline' || widget.state === 'stopped') ? graph?.draft : undefined;
  const canWrite = Boolean(draft) || !graph?.draft?.readOnly && verified && !restriction && widget.state === 'ready' && (!parameter || Boolean(target));
  const runtimeValue =
    widget.binding.kind === 'parameter' ? query.data?.[widget.binding.parameterName] : undefined;
  const committedValue = parameter && canRead ? runtimeValue : widget.currentValue;
  const committedText = typeof committedValue === 'number'
    ? String(displayNumber(committedValue, widget.parameterMeta)) : runtimeValueToString(committedValue);
  const sliderConfig = widgetRange(widget.nodeBlockTypeId, widget.parameterMeta,
    widget.inputKind === 'slider' ? widget.slider : undefined);
  const showSlider = widget.inputKind === 'slider' && sliderConfig.bounded;
  const edit = useRef<'focused' | 'changed' | null>(null);
  const [draftText, setDraftText] = useState<string>(committedText);
  const [checked, setChecked] = useState<boolean>(() => runtimeValueToBoolean(committedValue));
  const [validationError, setValidationError] = useState<string | null>(null);
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const fieldId = useId();
  const [labelDraft, setLabelDraft] = useState(widget.label);
  const [destinationPanelId, setDestinationPanelId] = useState('');
  const [menuStyle, setMenuStyle] = useState<CSSProperties>({});
  // A previous target can still be flushing when the new target accepts edits.
  const queue = useMemo(() => target && canWrite ? createControlWriteQueue() : undefined, [target, canWrite]);
  useLayoutEffect(() => () => queue?.clear(), [queue]);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);

  // Polls may update the readback during an edit. Never carry a draft to a new binding or run.
  const fieldName = widget.binding.kind === 'parameter' ? widget.binding.parameterName : widget.binding.variableName;
  useLayoutEffect(() => {
    edit.current = null;
    setValidationError(null);
  }, [widget.id, widget.inputKind, fieldName, widget.runtimeSessionId, widget.runtimeExecutionId, display?.executionId, canWrite, target]);

  useEffect(() => {
    if (edit.current) return;
    if (widget.inputKind === 'boolean') {
      setChecked(runtimeValueToBoolean(committedValue));
      return;
    }
    setDraftText(committedText);
  }, [committedText, committedValue, query.dataUpdatedAt, widget.id, widget.inputKind, fieldName,
    widget.runtimeSessionId, widget.runtimeExecutionId, display?.executionId, canWrite, target]);

  function finishEdit() {
    const changed = edit.current === 'changed';
    edit.current = null;
    if (!changed || !canWrite) {
      setDraftText(committedText);
      return false;
    }
    return true;
  }

  function editKey(event: ReactKeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing) return;
    if (event.key !== 'Enter' && event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    if (event.key === 'Escape') {
      edit.current = null;
      setValidationError(null);
    }
    event.currentTarget.blur();
  }

  useEffect(() => {
    setLabelDraft(widget.label ?? '');
  }, [widget.id, widget.label]);

  const destinationPanelOptions = controlPanelOptions.filter((option) => option.id !== panelId);

  useEffect(() => {
    if (!isMenuOpen) {
      return;
    }

    setDestinationPanelId((current) => {
      if (current && destinationPanelOptions.some((option) => option.id === current)) {
        return current;
      }
      return destinationPanelOptions[0]?.id ?? '';
    });
  }, [destinationPanelOptions, isMenuOpen]);

  useEffect(() => {
    if (!isMenuOpen) {
      return;
    }

    const viewport = triggerRef.current?.ownerDocument.defaultView ?? window;
    const updateMenuPosition = () => {
      const triggerRect = triggerRef.current?.getBoundingClientRect();
      if (!triggerRect) {
        return;
      }

      const desiredWidth = 320;
      const viewportPadding = 12;
      const gap = 10;
      const left = Math.max(12, Math.min(triggerRect.right - desiredWidth, viewport.innerWidth - desiredWidth - 12));
      const menuHeight = menuRef.current?.offsetHeight ?? 360;
      const maxHeight = Math.max(220, viewport.innerHeight - viewportPadding * 2);
      const renderedHeight = Math.min(menuHeight, maxHeight);
      const spaceBelow = viewport.innerHeight - triggerRect.bottom - viewportPadding;
      const spaceAbove = triggerRect.top - viewportPadding;
      const opensBelow = spaceBelow >= renderedHeight || spaceBelow >= spaceAbove;
      const top = opensBelow
        ? Math.min(triggerRect.bottom + gap, viewport.innerHeight - renderedHeight - viewportPadding)
        : Math.max(viewportPadding, triggerRect.top - renderedHeight - gap);
      setMenuStyle({
        left,
        top,
        maxHeight,
      });
    };

    updateMenuPosition();

    const onPointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof viewport.Node) || !menuRef.current || menuRef.current.contains(target)) {
        return;
      }
      setIsMenuOpen(false);
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setIsMenuOpen(false);
      }
    };

    const onWindowChange = () => {
      updateMenuPosition();
    };

    viewport.addEventListener('pointerdown', onPointerDown);
    viewport.addEventListener('keydown', onKeyDown);
    viewport.addEventListener('resize', onWindowChange);
    viewport.addEventListener('scroll', onWindowChange, true);
    return () => {
      viewport.removeEventListener('pointerdown', onPointerDown);
      viewport.removeEventListener('keydown', onKeyDown);
      viewport.removeEventListener('resize', onWindowChange);
      viewport.removeEventListener('scroll', onWindowChange, true);
    };
  }, [isMenuOpen]);

  const savePatch = async (nextValue: RuntimeSettingsValue) => {
    if (!canWrite) {
      return;
    }

    setValidationError(null);
    if (widget.binding.kind === 'variable') {
      onUpdateVariableValue?.(widget.binding.variableName, {
        kind: 'literal',
        value:
          typeof nextValue === 'number' || typeof nextValue === 'boolean' || typeof nextValue === 'string' || nextValue === null
            ? nextValue
            : String(nextValue),
      });
      return;
    }

    if ((!queue && !draft) || !widget.parameterMeta) return;
    const name = widget.binding.parameterName;
    const next = prepareRuntimeSetting(widget.nodeBlockTypeId ?? '', widget.parameterMeta, nextValue, query.data);
    if ('error' in next) {
      setValidationError(next.error);
      setDraftText(committedText);
      setChecked(runtimeValueToBoolean(committedValue));
      return;
    }
    if (draft && author) {
      try { draft.apply(author, { [name]: next.value }); }
      catch (error) {
        setValidationError(String(error));
        setChecked(runtimeValueToBoolean(committedValue));
        setDraftText(committedText);
      }
      return;
    }
    if (!queue) return;
    try {
      await queue.submit(next.value, (value) => mutation.mutateAsync({ target, patch: { [name]: value } }));
    } catch {
      // The mutation exposes the error with its target. Copying it into local
      // validation state could overwrite an edit made after a restart.
    }
  };

  const status = parameter && (fieldStatus(parameter.parameterName) ??
    (widget.state === 'stale' ? 'Stale · authored' : canRead && query.isError ? 'Readback unavailable' :
      canRead && runtimeValue === undefined ? 'Awaiting readback' : editStatus()));
  function editStatus() {
    if (widget.expression) return committedText === '' ? 'Unresolved expression' : 'Expression · read only';
    if (edit.current === 'changed') return 'Editing';
  }
  const currentMutation = target && mutation.variables?.target === target ? mutation : undefined;
  const isPending = currentMutation?.isPending;
  const errorMessage = validationError ??
    (currentMutation?.isError ? toRuntimeSettingsErrorMessage(currentMutation.error) : null);
  const isDisabled = !canWrite;
  const disabledReason = graph?.draft?.readOnly ? 'Authored preview · choose Edit graph in Design' : verified || !canRead
    ? restriction ?? widget.reason ?? stateLabel(widget.state)
    : 'Waiting for a verified running session.';
  const rowTooltip =
    errorMessage ?? status ??
    (isPending
      ? 'Saving live setting...'
      : isDisabled
        ? disabledReason
        : undefined);
  const rowClass = [
    !isTiled && isEditable ? 'control-editable' : '',
    'control-field group relative grid min-w-0 max-w-2xl items-center gap-1 border-b px-1 py-1 transition-colors',
    isTiled
      ? 'grid-cols-[minmax(0,1fr)_auto] [&>span:first-child]:col-span-2 [&>div:last-child]:absolute [&>div:last-child]:right-2 [&>div:last-child]:top-1.5'
      : isEditable
        ? 'grid-cols-[minmax(0,1.1fr)_minmax(0,1.4fr)_minmax(0,auto)_auto]'
        : 'grid-cols-[minmax(0,1.1fr)_minmax(0,1.4fr)_auto]',
    isTiled && isEditable ? '[&>span:first-child]:pr-8' : '',
    isDisabled
      ? 'border-slate-700/80'
      : 'border-slate-700/70 hover:bg-slate-800/40',
  ].join(' ');
  const displayText = draftText;
  const labelText =
    widget.label ?? (widget.binding.kind === 'parameter' ? widget.binding.parameterName : widget.binding.variableName);
  const unit = widget.parameterMeta?.unit;
  const widgetLabel = (
    <><span className="flex min-w-0 items-center gap-1.5 text-sm font-medium text-slate-100">
      {dragHandleProps ? (
        <button
          type="button"
          {...dragHandleProps}
          aria-label={`Drag ${labelText}`}
          onClick={(event) => event.preventDefault()}
          className="shrink-0 cursor-grab touch-none rounded border border-slate-600 px-1 text-sm text-slate-400 active:cursor-grabbing"
        >
          ::
        </button>
      ) : null}
      <span id={fieldId + '-name'} className={isEditable || isTiled ? 'truncate' : 'break-words min-w-0'}
        title={[parameter ? parameter.nodeId + '.' + parameter.parameterName : fieldName,
          widget.parameterMeta && parameterHint(widget.parameterMeta, widget.enumOptions),
          widget.parameterMeta?.defaultValue !== undefined && 'Default ' + widget.parameterMeta.defaultValue,
          widget.parameterMeta?.declaredType].filter(Boolean).join(' · ')}>
        {labelText}{unit && !/\([^()]+\)\s*$/.test(labelText) && ` (${unit})`}
      </span>
    </span>
    {(errorMessage || status || widget.inputKind === 'slider' && !showSlider ||
      ['restricted','missing_parameter','missing_node','missing_variable','incompatible_widget'].includes(widget.state)) &&
    <span className="field-diagnostic">
      {errorMessage && <small role="alert" className="text-xs text-red-300">{errorMessage}</small>}
      {widget.inputKind === 'slider' && !showSlider &&
        <small className="text-xs">Set valid inclusive limits for a slider.</small>}
      {!widget.expression && ['restricted', 'missing_parameter', 'missing_node', 'missing_variable', 'incompatible_widget'].includes(widget.state) && <small className="text-xs">{widget.reason}</small>}
      {!errorMessage && status && <small role="status" className="text-xs text-amber-300">{status}</small>}
    </span>}</>
  );
  const inputKindOptions = widget.parameterMeta
    ? getCompatibleControlWidgetInputKinds(widget.parameterMeta)
    : ['text', 'number', 'slider', 'boolean', 'enum'];
  const resolvedInputKindOptions = inputKindOptions.includes(widget.inputKind)
    ? inputKindOptions
    : [widget.inputKind, ...inputKindOptions];
  const selectedControlPanelTitle =
    destinationPanelOptions.find((option) => option.id === destinationPanelId)?.title?.trim() || 'Select panel';
  const widgetActionMenu =
    isEditable && isMenuOpen
      ? createPortal(
          <div className="fixed inset-0 z-[120] bg-slate-950/35" onClick={() => setIsMenuOpen(false)}>
            <div
              ref={menuRef}
              role="dialog"
              aria-label="Widget actions"
              aria-modal="true"
              onClick={(event) => event.stopPropagation()}
              className="fixed flex w-80 flex-col overflow-hidden rounded-lg border border-slate-700 bg-slate-950 shadow-2xl ring-1 ring-black/30"
              style={menuStyle}
            >
              <div className="shrink-0 border-b border-slate-700 px-3 py-2">
                <p className="text-xs font-semibold text-slate-100">Widget actions</p>
                <p className="mt-0.5 text-xs text-slate-400">
                  {getControlWidgetTargetLabel(widget)} ·{' '}
                  {widget.binding.kind === 'parameter' ? widget.binding.parameterName : widget.binding.variableName}
                </p>
              </div>
              <div className="min-h-0 space-y-3 overflow-y-auto p-3">
                <div className="space-y-1">
                  <label htmlFor={fieldId + '-label'} className="block text-sm uppercase tracking-wide text-slate-400">Label</label>
                  <input id={fieldId + '-label'}
                    type="text"
                    value={labelDraft}
                    onChange={(event) => setLabelDraft(event.target.value)}
                    onBlur={(event) => onUpdateWidgetLabel?.(panelId, widget.id, event.currentTarget.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') {
                        event.currentTarget.blur();
                      }
                    }}
                    className="w-full rounded border border-slate-600 bg-slate-900 px-2 py-1 text-base text-slate-100 outline-none focus:border-cyan-500"
                  />
                </div>
                {widget.inputKind === 'slider' && (
                  <div className="grid grid-cols-3 gap-2">
                    {(['min', 'max', 'step'] as const).map((key) => (
                      <label key={key} className="space-y-1">
                        <span className="block text-xs uppercase tracking-wide text-slate-400">{key}</span>
                        <input
                          type="number"
                          value={widget.slider?.[key] ?? ''}
                          placeholder={String(sliderConfig[key] ?? 'Unset')}
                          onChange={(event) => {
                            const text = event.target.value.trim();
                            const next = text === '' ? undefined : Number(text);
                            if (text !== '' && !Number.isFinite(next)) {
                              return;
                            }
                            onUpdateWidgetSliderConfig?.(panelId, widget.id, {
                              ...(widget.slider ?? {}),
                              [key]: next,
                            });
                          }}
                          className="w-full rounded border border-slate-600 bg-slate-900 px-2 py-1 text-base text-slate-100 outline-none focus:border-cyan-500"
                        />
                      </label>
                    ))}
                  </div>
                )}
                <div className="space-y-1">
                  <label htmlFor={fieldId + '-type'} className="block text-sm uppercase tracking-wide text-slate-400">Type</label>
                  <select id={fieldId + '-type'}
                    value={widget.inputKind}
                    onChange={(event) =>
                      onUpdateWidgetInputKind?.(
                        panelId,
                        widget.id,
                        event.target.value as 'text' | 'number' | 'slider' | 'boolean' | 'enum',
                      )
                    }
                    className="w-full rounded border border-slate-600 bg-slate-900 px-2 py-1 text-base text-slate-100 outline-none focus:border-cyan-500"
                  >
                    {resolvedInputKindOptions.map((option) => (
                      <option key={option} value={option}>
                        {option}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1">
                  <label htmlFor={fieldId + '-target'} className="block text-sm uppercase tracking-wide text-slate-400">Move to panel</label>
                  <div className="flex gap-2">
                    <select id={fieldId + '-target'}
                      value={destinationPanelId}
                      onChange={(event) => setDestinationPanelId(event.target.value)}
                      disabled={destinationPanelOptions.length === 0}
                      className="min-w-0 flex-1 rounded border border-slate-600 bg-slate-900 px-2 py-1 text-base text-slate-100 outline-none focus:border-cyan-500 disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      {destinationPanelOptions.length === 0 ? (
                        <option value="">No other control panels</option>
                      ) : (
                        destinationPanelOptions.map((option) => (
                          <option key={option.id} value={option.id}>
                            {option.title?.trim() || 'Controls'} ({option.widgetCount})
                          </option>
                        ))
                      )}
                    </select>
                    <button
                      type="button"
                      disabled={!destinationPanelId || destinationPanelOptions.length === 0}
                      onClick={() => {
                        if (!onMoveWidgetToPanel || !destinationPanelId) {
                          return;
                        }
                        onMoveWidgetToPanel(panelId, widget.id, destinationPanelId);
                        setIsMenuOpen(false);
                      }}
                      className="rounded border border-slate-600 bg-slate-800 px-2 py-1 text-sm text-slate-100 hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      Move
                    </button>
                  </div>
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={!onMoveWidget}
                    onClick={() => onMoveWidget?.(panelId, widget.id, 'up')}
                    className="flex-1 rounded border border-slate-600 bg-slate-800 px-2 py-1 text-sm text-slate-100 hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    Move up
                  </button>
                  <button
                    type="button"
                    disabled={!onMoveWidget}
                    onClick={() => onMoveWidget?.(panelId, widget.id, 'down')}
                    className="flex-1 rounded border border-slate-600 bg-slate-800 px-2 py-1 text-sm text-slate-100 hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    Move down
                  </button>
                </div>
                <button
                  type="button"
                  disabled={!onRemoveWidget}
                  onClick={() => {
                    onRemoveWidget?.(panelId, widget.id);
                    setIsMenuOpen(false);
                  }}
                  className="w-full rounded border border-rose-700/70 bg-rose-900/35 px-2 py-1 text-sm text-rose-100 hover:bg-rose-800/45 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  Remove widget
                </button>
                {destinationPanelOptions.length > 0 && (
                  <p className="text-xs text-slate-500">
                    Current target: {selectedControlPanelTitle}
                  </p>
                )}
              </div>
            </div>
          </div>,
          triggerRef.current?.ownerDocument.body ?? document.body,
        )
      : null;

  if (widget.inputKind === 'boolean') {
    return (
      <label htmlFor={fieldId} className={rowClass} title={rowTooltip}>
        {widgetLabel}
        <span className="flex items-center justify-center">
          <input id={fieldId} aria-labelledby={fieldId + '-name'}
            type="checkbox"
            checked={checked}
            disabled={isDisabled}
            onChange={(event) => {
              if (isDisabled) {
                return;
              }
              const next = event.target.checked;
              setChecked(next);
              void savePatch(next);
            }}
            className="h-4 w-4 rounded border-slate-600 bg-slate-900 text-emerald-500 disabled:cursor-not-allowed disabled:opacity-60"
          />
        </span>
        <span className="justify-self-end text-xs tabular-nums text-slate-400">
          {committedText === '' ? '—' : checked ? 'On' : 'Off'}
        </span>
        {isEditable && (
          <div className="relative justify-self-end">
            <button
              ref={triggerRef}
              type="button"
              onClick={(event) => {
                event.preventDefault();
                setIsMenuOpen((current) => !current);
              }}
              title="Widget actions" aria-label={`Widget actions for ${labelText}`}
              className={`inline-flex h-7 w-7 items-center justify-center rounded border border-slate-600 bg-slate-800 text-sm text-slate-100 hover:bg-slate-700 ${
                isMenuOpen || isPanelSelected
                  ? 'opacity-100'
                  : 'opacity-0 group-hover:opacity-100 group-focus-within:opacity-100'
              }`}
            >
              ⚙
            </button>
            {widgetActionMenu}
          </div>
        )}
      </label>
    );
  }

  if (isNumericWidget(widget) && !isWideInteger(widget.parameterMeta)) {
    const numericCommittedValue = committedText === '' ? NaN : Number(committedText);
    const numericDraftValue = Number(draftText);

    const sliderValue =
      Number.isFinite(numericDraftValue) && draftText !== '' ? numericDraftValue : numericCommittedValue;
    return (
      <label htmlFor={fieldId} className={rowClass} title={rowTooltip}>
        {widgetLabel}
        {showSlider ? (
          <input id={fieldId} aria-labelledby={fieldId + '-name'}
            type="range"
            min={sliderConfig.min}
            max={sliderConfig.max}
            step={sliderConfig.step}
            value={Number.isFinite(sliderValue) ? sliderValue : sliderConfig.min}
            disabled={isDisabled}
            onChange={(event) => {
              if (isDisabled) {
                return;
              }
              const nextText = event.target.value;
              setDraftText(nextText);
              void savePatch(Number(nextText));
            }}
            style={{ visibility: !Number.isFinite(sliderValue) && isDisabled ? 'hidden' : 'visible' }}
            className="h-4 w-full cursor-pointer accent-emerald-500 disabled:cursor-not-allowed disabled:opacity-60"
          />
        ) : (
          <input id={fieldId} aria-labelledby={fieldId + '-name'}
            type="number"
            min={sliderConfig.min}
            max={sliderConfig.max}
            step={sliderConfig.step}
            onFocus={() => { edit.current = 'focused'; }}
            value={draftText}
            disabled={isDisabled}
            onChange={(event) => {
              if (isDisabled) {
                return;
              }
              edit.current = 'changed';
              setDraftText(event.target.value);
            }}
            onBlur={event => {
              if (!finishEdit()) return;
              if (event.currentTarget.validity.badInput) {
                setDraftText(committedText);
                setValidationError('Enter a valid number.');
                return;
              }
              const trimmed = draftText.trim();
              if (trimmed === '') {
                setValidationError('Enter a finite number.');
                setDraftText(committedText);
                return;
              }

              if (parameter) {
                if (trimmed !== committedText) void savePatch(trimmed);
                return;
              }
              const nextValue = Number(trimmed);
              if (!Number.isFinite(nextValue)) {
                setValidationError('Enter a valid number.');
                return;
              }

              // The variable already displays the requested value after a
              // failed write. Pass explicit edits through for retry eligibility.
              const liveVariable = widget.binding.kind === 'variable' && (widget.runtimeSessionId || display?.runningId);
              if (String(nextValue) === committedText && !liveVariable) {
                return;
              }

              void savePatch(nextValue);
            }}
            onKeyDown={editKey}
            className="w-full rounded border border-slate-600 bg-slate-900 px-2 py-1 text-base text-slate-100 outline-none focus:border-cyan-500 disabled:cursor-not-allowed disabled:opacity-60"
          />
        )}
        {showSlider ? (
          <span className="justify-self-end text-xs tabular-nums text-slate-400" title={errorMessage ?? displayText}>
            {displayText && Number.isFinite(Number(displayText))
              ? String(Number(displayNumber(Number(displayText), widget.parameterMeta).toPrecision(6))) : displayText || '—'}
          </span>
        ) : (
          <span className="justify-self-end text-xs tabular-nums text-slate-400"
            style={{ visibility: draftText === committedText ? 'hidden' : 'visible' }}
            title={errorMessage ?? 'Current value'}>
            {committedText || '—'}
          </span>
        )}
        {isEditable && (
          <div className="relative justify-self-end">
            <button
              ref={triggerRef}
              type="button"
              onClick={(event) => {
                event.preventDefault();
                setIsMenuOpen((current) => !current);
              }}
              title="Widget actions" aria-label={`Widget actions for ${labelText}`}
              className={`inline-flex h-7 w-7 items-center justify-center rounded border border-slate-600 bg-slate-800 text-sm text-slate-100 hover:bg-slate-700 ${
                isMenuOpen || isPanelSelected
                  ? 'opacity-100'
                  : 'opacity-0 group-hover:opacity-100 group-focus-within:opacity-100'
              }`}
            >
              ⚙
            </button>
            {widgetActionMenu}
          </div>
        )}
      </label>
    );
  }

  if (widget.inputKind === 'enum') {
    const options = widget.enumOptions ?? [];
    const selected = matchingParameterChoice(widget.parameterMeta, options, draftText);
    return (
      <label htmlFor={fieldId} className={rowClass} title={rowTooltip}>
        {widgetLabel}
        <select id={fieldId} aria-labelledby={fieldId + '-name'}
          value={selected ?? draftText}
          disabled={isDisabled}
          onChange={(event) => {
            if (isDisabled) {
              return;
            }
            const next = event.target.value;
            setDraftText(next);
            void savePatch(next);
          }}
          className="w-full rounded border border-slate-600 bg-slate-900 px-2 py-1 text-base text-slate-100 outline-none focus:border-cyan-500 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {selected === undefined && <option disabled value={draftText}>{draftText || 'Choose a value'}</option>}
          {options.map((option) => (
            <option key={option} value={option}>
              {(widget.enumLabels?.[option] ?? option) || 'Select an option'}
            </option>
          ))}
        </select>
        <span className="justify-self-end text-xs tabular-nums text-slate-400" title={errorMessage ?? undefined}>
          {widgetValueLabel(widget, displayText) || '—'}
        </span>
        {isEditable && (
          <div className="relative justify-self-end">
            <button
              ref={triggerRef}
              type="button"
              onClick={(event) => {
                event.preventDefault();
                setIsMenuOpen((current) => !current);
              }}
              title="Widget actions" aria-label={`Widget actions for ${labelText}`}
              className={`inline-flex h-7 w-7 items-center justify-center rounded border border-slate-600 bg-slate-800 text-sm text-slate-100 hover:bg-slate-700 ${
                isMenuOpen || isPanelSelected
                  ? 'opacity-100'
                  : 'opacity-0 group-hover:opacity-100 group-focus-within:opacity-100'
              }`}
            >
              ⚙
            </button>
            {widgetActionMenu}
          </div>
        )}
      </label>
    );
  }

  return (
    <label htmlFor={fieldId} className={rowClass} title={rowTooltip}>
      {widgetLabel}
      <input id={fieldId} aria-labelledby={fieldId + '-name'}
        type="text"
        onFocus={() => { edit.current = 'focused'; }}
        value={draftText}
        disabled={isDisabled}
        onChange={(event) => {
          if (isDisabled) {
            return;
          }
          edit.current = 'changed';
          setDraftText(event.target.value);
        }}
        onBlur={() => {
          if (!finishEdit()) return;
          if (draftText === committedText) {
            return;
          }
          try {
            const isCollection = Array.isArray(committedValue) ||
              (widget.parameterMeta && isCollectionParameter(widget.parameterMeta));
            void savePatch(isCollection ? parseRuntimeSettingsArray(draftText, widget.parameterMeta) : draftText);
          } catch (error) {
            setValidationError(toRuntimeSettingsErrorMessage(error));
          }
        }}
        onKeyDown={editKey}
        className="w-full rounded border border-slate-600 bg-slate-900 px-2 py-1 text-base text-slate-100 outline-none focus:border-cyan-500 disabled:cursor-not-allowed disabled:opacity-60"
      />
      <span className="justify-self-end text-xs tabular-nums text-slate-400" title={errorMessage ?? undefined}>
        {widgetValueLabel(widget, displayText) || '—'}
      </span>
      {isEditable && (
        <div className="relative justify-self-end">
          <button
            type="button"
            onClick={(event) => {
              event.preventDefault();
              setIsMenuOpen((current) => !current);
            }}
            title="Widget actions" aria-label={`Widget actions for ${labelText}`}
            className={`inline-flex h-7 w-7 items-center justify-center rounded border border-slate-600 bg-slate-800 text-sm text-slate-100 hover:bg-slate-700 ${
              isMenuOpen || isPanelSelected
                ? 'opacity-100'
                : 'opacity-0 group-hover:opacity-100 group-focus-within:opacity-100'
            }`}
          >
            ⚙
          </button>
          {widgetActionMenu}
        </div>
      )}
    </label>
  );
}

export function ControlPanelView({
  panelId,
  widgets,
  widgetLayout,
  onWidgetLayoutChange,
  onAddControls,
  isEditable = false,
  isPanelSelected = false,
  controlPanelOptions = [],
  onUpdateVariableValue,
  onUpdateWidgetLabel,
  onUpdateWidgetInputKind,
  onUpdateWidgetSliderConfig,
  onMoveWidget,
  onRemoveWidget,
  onMoveWidgetToPanel,
}: {
  panelId?: string;
  widgets: readonly ResolvedControlWidget[];
  widgetLayout?: StudioLayoutSpec;
  onAddControls?: () => void;
  onWidgetLayoutChange?: (layout: StudioLayoutSpec) => void;
  isEditable?: boolean;
  isPanelSelected?: boolean;
  controlPanelOptions?: readonly ControlPanelTargetOption[];
  onUpdateVariableValue?: (variableName: string, binding: ExpressionBinding) => void;
  onUpdateWidgetLabel?: (panelId: string, widgetId: string, label: string) => void;
  onUpdateWidgetInputKind?: (
    panelId: string,
    widgetId: string,
    inputKind: 'text' | 'number' | 'slider' | 'boolean' | 'enum',
  ) => void;
  onUpdateWidgetSliderConfig?: (
    panelId: string,
    widgetId: string,
    slider: StudioControlWidgetSliderConfig,
  ) => void;
  onMoveWidget?: (panelId: string, widgetId: string, direction: 'up' | 'down') => void;
  onRemoveWidget?: (panelId: string, widgetId: string) => void;
  onMoveWidgetToPanel?: (panelId: string, widgetId: string, targetPanelId: string) => void;
}) {
  const tools = useContext(InstrumentTools);
  const [localVariableValues, setLocalVariableValues] = useState<LocalVariableControlValues>({});
  const effectiveWidgets = useMemo(
    () => applyLocalVariableControlValues(widgets, localVariableValues),
    [localVariableValues, widgets],
  );
  const updateVariableValue = (variableName: string, binding: ExpressionBinding) => {
    if (onUpdateVariableValue) {
      onUpdateVariableValue(variableName, binding);
      return;
    }
    setLocalVariableValues((current) => ({
      ...current,
      [variableName]: expressionBindingToLocalValue(binding),
    }));
  };

  return (
    <div className="control-fields h-full min-h-0 overflow-y-auto pr-1">
      {tools && isEditable && onAddControls && createPortal(
        <button type="button" className="whitespace-nowrap px-2 py-1 text-xs" onClick={onAddControls}>Add controls…</button>,
        tools,
      )}
      {effectiveWidgets.length === 0 ? (
        <div className="rounded border border-dashed border-slate-700 bg-slate-950/40 px-3 py-2 text-xs text-slate-400">
          No widgets defined.
        </div>
      ) : (
        <ControlWidgetLayout
          widgetIds={effectiveWidgets.map((widget) => widget.id)}
          layout={widgetLayout}
          onLayoutChange={isEditable ? onWidgetLayoutChange : undefined}
          renderWidget={(id, isTiled, dragHandleProps) => {
            const widget = effectiveWidgets.find((entry) => entry.id === id);
            if (!widget) return null;
            return (
              <ControlWidgetField
                key={widget.id}
                widget={widget}
                panelId={panelId ?? ''}
                isEditable={isEditable && Boolean(panelId)}
                isTiled={isTiled}
                dragHandleProps={dragHandleProps}
                isPanelSelected={isPanelSelected}
                controlPanelOptions={controlPanelOptions}
                onUpdateVariableValue={updateVariableValue}
                onUpdateWidgetLabel={onUpdateWidgetLabel}
                onUpdateWidgetInputKind={onUpdateWidgetInputKind}
                onUpdateWidgetSliderConfig={onUpdateWidgetSliderConfig}
                onMoveWidget={onMoveWidget}
                onRemoveWidget={onRemoveWidget}
                onMoveWidgetToPanel={onMoveWidgetToPanel}
              />
            );
          }}
        />
      )}
    </div>
  );
}
