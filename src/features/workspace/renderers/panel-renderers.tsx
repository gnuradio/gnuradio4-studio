import type { RendererId } from '../model/visualization-registry';
import type { WorkspaceLiveRendererContext } from './live-renderer-contract';
import { AudioLiveRenderer } from './audio-live-renderer';
import { ScalarStatusLiveRenderer } from './scalar-status-live-renderer';

export type WorkspacePanelRendererProps = {
  rendererId: Exclude<RendererId, 'plot'>;
  liveContext: WorkspaceLiveRendererContext;
};

export function WorkspacePanelRenderer({ rendererId, liveContext }: WorkspacePanelRendererProps) {
  if (rendererId === 'image') return <p role="status">No image renderer is installed. The saved panel is preserved.</p>;
  if (rendererId === 'audio') return <AudioLiveRenderer liveContext={liveContext} />;
  return <ScalarStatusLiveRenderer liveContext={liveContext} presentation={rendererId} />;
}
