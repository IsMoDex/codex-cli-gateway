export class RequestLock {
  private activeRequestId: string | null = null;

  getActiveRequestId() {
    return this.activeRequestId;
  }

  acquire(requestId: string) {
    if (this.activeRequestId) return null;
    this.activeRequestId = requestId;
    return () => {
      if (this.activeRequestId === requestId) {
        this.activeRequestId = null;
      }
    };
  }
}
