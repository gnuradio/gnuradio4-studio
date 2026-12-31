import { createContext } from 'react';
export const OpenDefaults = createContext<(block: string) => void>(() => {});
