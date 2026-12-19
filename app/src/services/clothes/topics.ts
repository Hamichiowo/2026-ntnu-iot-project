// Every clip has its own topics, named after its device id (the ESP32's Wi-Fi MAC, 12 hex digits):
//   clothes/<id>/raw  readings        clothes/<id>/ota  update command        clothes/<id>/fw  firmware report
// The server subscribes with a wildcard, so a new clip needs no setting here: its first message lists
// it as unclaimed, and it is added by scanning its QR sticker (services/clothes/claims.service.ts).
export const isDeviceId = (value: unknown): value is string => typeof value === 'string' && /^[0-9A-F]{12}$/.test(value);
export const clipTopic = (deviceId: string, kind: 'raw' | 'ota' | 'fw') => `clothes/${deviceId}/${kind}`;
export const CLIP_TOPICS = ['clothes/+/raw', 'clothes/+/fw'];
export function parseClipTopic(topic: string): { deviceId: string; kind: 'raw' | 'fw' } | null {
  const match = /^clothes\/([0-9A-F]{12})\/(raw|fw)$/.exec(topic);
  return match ? { deviceId: match[1], kind: match[2] as 'raw' | 'fw' } : null;
}
// Firmware before 0.5.0 shares one topic for all clips. Set CLOTHES_MQTT_TOPIC to that topic only
// while such a clip still has to be reached (to update it); its readings go to the first real clip.
export const LEGACY_TOPIC = process.env.CLOTHES_MQTT_TOPIC?.trim() || null;
// The clip reports once a minute (every 10 s while handled) and sleeps in between,
// so data counts as interrupted only after three missed reports.
export const CLIP_STALE_MS = 3 * 60000;
