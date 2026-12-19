import { describe, expect, it } from 'bun:test';
import { parseCandidate } from '../src/services/clothes/training-candidates.service';
const id = '12345678-1234-1234-1234-123456789abc';
function form() {
  const data = new FormData();
  data.set('garment_id', id); data.set('consent', 'true');
  data.set('photo', new File([new Uint8Array([255,216,255])], 'ignored-name.jpg', { type: 'image/jpeg' }));
  data.set('model_label', 'tee'); data.set('model_score', '0.95'); data.set('model_version', 'garment-v1');
  return data;
}
describe('training candidate input boundary', () => {
  it('keeps the model record separate and requires explicit consent', () => {
    const input = parseCandidate(form());
    expect(input.garmentId).toBe(id); expect(input.modelLabel).toBe('tee'); expect(input.modelScore).toBe(.95);
    const noConsent = form(); noConsent.set('consent','false'); expect(() => parseCandidate(noConsent)).toThrow();
  });
  it('does not accept a client-supplied authoritative label or owner', () => {
    for (const key of ['user_style','training_label','submitted_by','status']) {
      const input = form(); input.set(key,'sweater'); expect(() => parseCandidate(input)).toThrow();
    }
  });
  it('rejects duplicate fields, invalid ids, invalid scores and unknown model labels', () => {
    const duplicate = form(); duplicate.append('garment_id',id); expect(() => parseCandidate(duplicate)).toThrow();
    const invalidId = form(); invalidId.set('garment_id',"' OR 1=1"); expect(() => parseCandidate(invalidId)).toThrow();
    for (const value of ['NaN','Infinity','-1','1.1']) { const input=form();input.set('model_score',value);expect(()=>parseCandidate(input)).toThrow(); }
    const unknown=form();unknown.set('model_label','__proto__');expect(()=>parseCandidate(unknown)).toThrow();
  });
  it('accepts manually confirmed labels without pretending a model result exists', () => {
    const input=form();input.delete('model_label');input.delete('model_score');
    expect(parseCandidate(input).modelLabel).toBeNull();expect(parseCandidate(input).modelScore).toBeNull();
  });
  it('rejects empty, oversized and unsupported files', () => {
    for (const photo of [new File([], 'empty.jpg',{type:'image/jpeg'}),new File(['<svg/>'],'image.svg',{type:'image/svg+xml'}),new File([new Uint8Array(8*1024*1024+1)],'large.jpg',{type:'image/jpeg'})]) {
      const input=form();input.set('photo',photo);expect(()=>parseCandidate(input)).toThrow();
    }
  });
});
