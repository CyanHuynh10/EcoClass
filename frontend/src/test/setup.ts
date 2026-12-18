import '@testing-library/jest-dom/vitest';

// Giả lập ResizeObserver cho Recharts ResponsiveContainer trong jsdom
if (typeof globalThis.ResizeObserver === 'undefined') {
  class ResizeObserverMock {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  globalThis.ResizeObserver = ResizeObserverMock;
}
