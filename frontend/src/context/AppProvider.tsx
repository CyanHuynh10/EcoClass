import { useMemo, useState, type ReactNode } from 'react';
import { APP_DEFAULTS } from '../config/env';
import {
  createApiAdapter,
  type EcoClassApiAdapter,
  type MockScenarioId,
} from '../services';
import type { DataScope } from '../types/contract';
import { AppContext } from './appContext';

export interface AppProviderProps {
  children: ReactNode;
  /** Cho phép inject adapter trong unit test */
  adapterOverride?: EcoClassApiAdapter;
  initialScope?: DataScope;
}

export function AppProvider({
  children,
  adapterOverride,
  initialScope = APP_DEFAULTS.DEFAULT_SCOPE,
}: AppProviderProps) {
  const adapter = useMemo(
    () => adapterOverride ?? createApiAdapter(),
    [adapterOverride],
  );
  const [scope, setScope] = useState<DataScope>(initialScope);
  const [mockScenario, setMockScenarioState] = useState<MockScenarioId>(
    adapter.getMockScenario?.() ?? 'operating_complete',
  );

  const value = useMemo(
    () => ({
      adapter,
      scope,
      setScope,
      mockScenario,
      setMockScenario: (scenario: MockScenarioId) => {
        adapter.setMockScenario?.(scenario);
        setMockScenarioState(scenario);
      },
    }),
    [adapter, scope, mockScenario],
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}
