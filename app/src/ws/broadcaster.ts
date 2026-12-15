// ==============================================================================
// /ws realtime stream: every event on the bus goes to every connected browser tab.
// The page loads its data over REST and keeps it current from these events; after a reconnect
// it reloads over REST (events sent while it was disconnected are not replayed).
// Message format: docs/REALTIME.md.
// ==============================================================================

import { createBunWebSocket } from 'hono/bun';
import type { ServerWebSocket } from 'bun';
import { globalEventBus, type EventBus } from '../lib/event-bus';

export const { websocket } = createBunWebSocket<ServerWebSocket>();
export { upgradeWebSocket } from './upgrade';

// What the broadcaster needs from a connection (hono's WSContext; tests pass a stand-in).
export interface WsClient {
  send(data: string): void;
  readyState?: number;
  close?(code?: number, reason?: string): void;
}

const OPEN = 1;
const activeClients = new Set<WsClient>();

export function registerClient(ws: WsClient): void {
  activeClients.add(ws);
}

export function unregisterClient(ws: WsClient): void {
  activeClients.delete(ws);
}

export const clientCount = () => activeClients.size;

// A connection that is no longer open, or whose send throws, is dropped (and closed if it can be)
// so one broken tab never stops the others from getting the message.
export function broadcast(message: Record<string, unknown>): void {
  const json = JSON.stringify(message);
  for (const client of activeClients) {
    if (client.readyState !== undefined && client.readyState !== OPEN) {
      activeClients.delete(client);
      continue;
    }
    try {
      client.send(json);
    } catch {
      activeClients.delete(client);
      try { client.close?.(1011, 'send failed'); } catch { /* already gone */ }
    }
  }
}

// Subscribes to the bus; returns a function that stops broadcasting (used by tests).
export function initWebSocketBroadcaster(bus: EventBus = globalEventBus): () => void {
  const unbind = [
    // ===== Air boxes (MAPS) =====
    bus.on('sensor', (payload) => broadcast({
      type: 'sensor', device_id: payload.device_id, timestamp: payload.timestamp, sensor: payload.sensor,
    })),
    bus.on('status', (payload) => broadcast({
      type: 'status', device_id: payload.device_id, version: payload.version, uptime_sec: payload.uptime_sec,
      network: payload.network, modules: payload.modules,
    })),
    bus.on('online', ({ device_id, timestamp }) => broadcast({ type: 'online', device_id, online: true, timestamp })),
    bus.on('offline', ({ device_id, timestamp }) => broadcast({ type: 'online', device_id, online: false, timestamp })),
    bus.on('command_ack', (data) => broadcast({
      type: 'command_ack', device_id: data.device_id, action: data.action, success: data.success, timestamp: data.timestamp,
    })),
    // ===== Clips =====
    bus.on('clothes_raw', (reading) => broadcast({ type: 'clothes_raw', ...reading })),
    bus.on('firmware_update', (update) => broadcast({ type: 'firmware_update', ...update })),
    bus.on('drying_changed', (change) => broadcast({ type: 'drying_changed', ...change })),
    bus.on('prediction_changed', (change) => broadcast({ type: 'prediction_changed', ...change })),
  ];
  return () => unbind.forEach((off) => off());
}
