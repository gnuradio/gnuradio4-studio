import { createContext } from 'react';
import type { BindingGraph } from '../application/runtime/named-bindings';

// Kept out of persisted widgets and detached application snapshots.
export const DesignGraph = createContext<Pick<BindingGraph, 'nodes' | 'draft'> | undefined>(undefined);
