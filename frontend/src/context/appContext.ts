import { createContext, useContext } from 'react';
import type { DataScope, LoginRequest, Session } from '../types/contract';
import type {
  EcoClassApiAdapter,
  MockAckBehavior,
  MockEnergyJobMode,
  MockScenarioId,
} from '../services';

export type AuthStatus = 'checking' | 'authenticated' | 'unauthenticated' | 'expired';

export interface AppContextValue {
  adapter: EcoClassApiAdapter;
  scope: DataScope;
  setScope: (scope: DataScope) => void;
  availableScopes: DataScope[];
  registerDemoScope: (demoScope: DataScope) => void;
  // Session & Auth
  session: Session | null;
  authStatus: AuthStatus;
  login: (credentials: LoginRequest) => Promise<Session>;
  logout: () => Promise<void>;
  refreshSession: () => Promise<Session | null>;
  handleAuthError: (error: unknown) => boolean;
  simulateSessionExpiry: () => void;
  // Mock-only controls
  mockScenario: MockScenarioId;
  setMockScenario: (scenario: MockScenarioId) => void;
  mockAckBehavior: MockAckBehavior;
  setMockAckBehavior: (behavior: MockAckBehavior) => void;
  mockEnergyJobMode: MockEnergyJobMode;
  setMockEnergyJobMode: (mode: MockEnergyJobMode) => void;
}

export const AppContext = createContext<AppContextValue | null>(null);

export function useAppContext(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) {
    throw new Error('useAppContext phải được gọi bên trong AppProvider');
  }
  return ctx;
}
