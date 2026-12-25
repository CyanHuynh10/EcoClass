import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { APP_DEFAULTS } from '../config/env';
import {
  AdapterError,
  createApiAdapter,
  type EcoClassApiAdapter,
  type MockAckBehavior,
  type MockEnergyJobMode,
  type MockScenarioId,
} from '../services';
import { rememberSimulationRunId } from '../services/simulationSession';
import type { DataScope, LoginRequest, Session } from '../types/contract';
import { AppContext, type AuthStatus } from './appContext';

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
  const [extraDemoScopes, setExtraDemoScopes] = useState<DataScope[]>([]);
  const [session, setSession] = useState<Session | null>(null);
  const [authStatus, setAuthStatus] = useState<AuthStatus>('checking');

  const [mockScenario, setMockScenarioState] = useState<MockScenarioId>(
    adapter.getMockScenario?.() ?? 'operating_complete',
  );
  const [mockAckBehavior, setMockAckBehaviorState] = useState<MockAckBehavior>(
    adapter.getMockAckBehavior?.() ?? 'ack',
  );
  const [mockEnergyJobMode, setMockEnergyJobModeState] = useState<MockEnergyJobMode>(
    adapter.getMockEnergyJobMode?.() ?? 'complete',
  );

  const registerDemoScope = useCallback((demoScope: DataScope) => {
    if (!demoScope.startsWith('DEMO:')) return;
    setExtraDemoScopes((prev) => (prev.includes(demoScope) ? prev : [...prev, demoScope]));
  }, []);

  const refreshSession = useCallback(async (): Promise<Session | null> => {
    try {
      const current = await adapter.getSession();
      setSession(current);
      setAuthStatus('authenticated');
      return current;
    } catch (err) {
      setSession(null);
      if (err instanceof AdapterError && err.code === 'SESSION_EXPIRED') {
        setAuthStatus('expired');
      } else {
        setAuthStatus('unauthenticated');
      }
      return null;
    }
  }, [adapter]);

  useEffect(() => {
    let active = true;
    adapter
      .getSession()
      .then((current) => {
        if (!active) return;
        setSession(current);
        setAuthStatus('authenticated');
      })
      .catch((err: unknown) => {
        if (!active) return;
        setSession(null);
        if (err instanceof AdapterError && err.code === 'SESSION_EXPIRED') {
          setAuthStatus('expired');
        } else {
          setAuthStatus('unauthenticated');
        }
      });
    return () => {
      active = false;
    };
  }, [adapter]);

  const login = useCallback(
    async (credentials: LoginRequest): Promise<Session> => {
      const nextSession = await adapter.login(credentials);
      setSession(nextSession);
      setAuthStatus('authenticated');
      return nextSession;
    },
    [adapter],
  );

  const logout = useCallback(async (): Promise<void> => {
    try {
      await adapter.logout();
    } finally {
      setSession(null);
      setAuthStatus('unauthenticated');
      setScope(APP_DEFAULTS.DEFAULT_SCOPE);
    }
  }, [adapter]);

  const handleAuthError = useCallback((error: unknown): boolean => {
    if (error instanceof AdapterError && error.status === 401) {
      setSession(null);
      setAuthStatus(error.code === 'SESSION_EXPIRED' ? 'expired' : 'unauthenticated');
      return true;
    }
    return false;
  }, []);

  const simulateSessionExpiry = useCallback(() => {
    adapter.expireMockSession?.();
    setSession(null);
    setAuthStatus('expired');
  }, [adapter]);

  useEffect(() => {
    if (adapter.mode === 'aws' && (authStatus === 'unauthenticated' || authStatus === 'expired')) {
      rememberSimulationRunId(null);
    }
  }, [adapter.mode, authStatus]);

  const availableScopes = useMemo(() => {
    const base: DataScope[] = [APP_DEFAULTS.DEFAULT_SCOPE];
    if (adapter.mode === 'mock') base.push(APP_DEFAULTS.DEMO_SAMPLE_SCOPE);
    for (const s of extraDemoScopes) {
      if (!base.includes(s)) base.push(s);
    }
    if (!base.includes(scope)) base.push(scope);
    return base;
  }, [adapter.mode, extraDemoScopes, scope]);

  const value = useMemo(
    () => ({
      adapter,
      scope,
      setScope,
      availableScopes,
      registerDemoScope,
      session,
      authStatus,
      login,
      logout,
      refreshSession,
      handleAuthError,
      simulateSessionExpiry,
      mockScenario,
      setMockScenario: (scenario: MockScenarioId) => {
        adapter.setMockScenario?.(scenario);
        setMockScenarioState(scenario);
      },
      mockAckBehavior,
      setMockAckBehavior: (behavior: MockAckBehavior) => {
        adapter.setMockAckBehavior?.(behavior);
        setMockAckBehaviorState(behavior);
      },
      mockEnergyJobMode,
      setMockEnergyJobMode: (mode: MockEnergyJobMode) => {
        adapter.setMockEnergyJobMode?.(mode);
        setMockEnergyJobModeState(mode);
      },
    }),
    [
      adapter,
      scope,
      availableScopes,
      registerDemoScope,
      session,
      authStatus,
      login,
      logout,
      refreshSession,
      handleAuthError,
      simulateSessionExpiry,
      mockScenario,
      mockAckBehavior,
      mockEnergyJobMode,
    ],
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}
