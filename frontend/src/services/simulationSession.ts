const runKey = 'ecoclass.aws.simulationRun';

export function readSimulationRunId(): string | null {
  try {
    const id = window.sessionStorage.getItem(runKey);
    return id && /^[a-zA-Z0-9_-]{1,128}$/.test(id) ? id : null;
  } catch {
    return null;
  }
}

export function rememberSimulationRunId(id: string | null): void {
  try {
    if (id === null) {
      window.sessionStorage.removeItem(runKey);
    } else {
      window.sessionStorage.setItem(runKey, id);
    }
  } catch {
    // Khi trình duyệt chặn sessionStorage, trang vẫn dùng trạng thái trong bộ nhớ.
  }
}
