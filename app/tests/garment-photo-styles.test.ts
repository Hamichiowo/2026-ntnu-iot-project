import { describe, expect, it } from 'bun:test';
import { parseGarment } from '../src/services/clothes/drying.validation';
import { STYLES } from '../src/services/clothes/prediction';
describe('photo recognition garment styles', () => {
  it('accepts new and existing styles without changing material', () => {
    for (const style of STYLES) {
      const garment = parseGarment({ name: '測試衣物', style, color: '#ffffff', material: '棉' });
      expect(garment.style).toBe(style);
      expect(garment.material).toBe('棉');
    }
  });
  it('does not persist the model rejection class or raw classifier IDs', () => {
    for (const style of ['other', 'face_towel', 'light_jacket']) {
      expect(() => parseGarment({ name: '測試衣物', style, color: '#ffffff', material: '棉' })).toThrow();
    }
  });
});
