export type WsMessageHandler = (msg: Record<string, unknown>) => void;

class RealtimeClient {
  private ws: WebSocket | null = null;
  private listeners = new Set<WsMessageHandler>();
  private openListeners = new Set<() => void>();
  private reconnectTimer: number | null = null;
  private retryDelay = 3000;
  private authPayload: { uid: string; name: string; visible: boolean } | null = null;
  private manualClose = false;

  connect(uid: string, name: string, visible: boolean) {
    this.authPayload = { uid, name, visible };
    this.manualClose = false;
    this.retryDelay = 3000;
    this.openSocket();
  }

  private openSocket() {
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      return;
    }
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const url = `${protocol}//${window.location.host}/ws`;
    let socket: WebSocket;
    try {
      socket = new WebSocket(url);
    } catch {
      this.scheduleReconnect();
      return;
    }
    this.ws = socket;

    socket.onopen = () => {
      this.retryDelay = 3000;
      if (this.authPayload) {
        try {
          socket.send(JSON.stringify({ type: 'auth', ...this.authPayload }));
        } catch {
          // ignore send errors on closing socket
        }
      }
      this.openListeners.forEach((cb) => cb());
    };

    socket.onmessage = (event) => {
      try {
        const parsed = JSON.parse(event.data) as Record<string, unknown>;
        this.listeners.forEach((handler) => handler(parsed));
      } catch {
        // Ignore malformed packets
      }
    };

    socket.onclose = () => {
      this.ws = null;
      this.scheduleReconnect();
    };

    socket.onerror = () => {
      // onclose handles retry
    };
  }

  private scheduleReconnect() {
    if (!this.manualClose && this.authPayload) {
      if (this.reconnectTimer) window.clearTimeout(this.reconnectTimer);
      const delay = this.retryDelay;
      this.retryDelay = Math.min(this.retryDelay * 2, 30000);
      this.reconnectTimer = window.setTimeout(() => this.openSocket(), delay);
    }
  }

  isOpen(): boolean {
    return Boolean(this.ws && this.ws.readyState === WebSocket.OPEN);
  }

  send(payload: Record<string, unknown>) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(payload));
    }
  }

  updateVisibility(visible: boolean) {
    if (this.authPayload) {
      this.authPayload.visible = visible;
    }
    this.send({ type: 'presence:visibility', visible });
  }

  subscribe(handler: WsMessageHandler): () => void {
    this.listeners.add(handler);
    return () => {
      this.listeners.delete(handler);
    };
  }

  subscribeOpen(handler: () => void): () => void {
    this.openListeners.add(handler);
    return () => {
      this.openListeners.delete(handler);
    };
  }

  disconnect() {
    this.manualClose = true;
    this.authPayload = null;
    if (this.reconnectTimer) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
  }
}

export const realtimeClient = new RealtimeClient();
