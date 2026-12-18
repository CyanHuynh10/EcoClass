import { createContext, useContext } from 'react';
import type { DataScope } from '../types/contract';
import type { EcoClassApiAdapter, MockScenarioId } from '../services';

export interface AppContextValue {
  adapter: EcoClassApiAdapter;
  scope: DataScope;
  setScope: (scope: DataScope) => void;
  mockScenario: MockScenarioId;
  setMockScenario: (scenario: MockScenarioId) => void;
}

export const AppContext = createContext<AppContextValue | null>(null);

export function useAppContext(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) {
    throw new Error('useAppContext phải được gọi bên trong AppProvider');
  }
  return ctx;
}
