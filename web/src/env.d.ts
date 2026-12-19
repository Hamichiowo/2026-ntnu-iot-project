/// <reference types="vite/client" />
import type { ClothespinNotificationsBridge } from './composables/usePushNotifications';

declare global {
  interface Window {
    ClothespinNotifications?: ClothespinNotificationsBridge;
  }
}

export {};
