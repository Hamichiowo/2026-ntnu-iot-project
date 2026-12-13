import { ref, watch } from 'vue';
import { useAuth } from './useAuth';
import { apiRequest } from '../api/client';
import type { GarmentPrediction } from '../utils/garmentRecognition';
export interface TrainingPhotoDraft {
  file: File; consent: boolean; modelLabel: GarmentPrediction['id'] | null;
  modelScore: number | null; modelVersion: string;
}
export const candidateNotice = ref<{ error: boolean; text: string } | null>(null);
const { user } = useAuth();
let accountGeneration = 0;
watch(() => user.value?.id, () => { accountGeneration++; candidateNotice.value = null; }, { flush: 'sync' });
export async function submitTrainingPhoto(photo: TrainingPhotoDraft | undefined, garmentId: string): Promise<boolean> {
  const generation = accountGeneration;
  candidateNotice.value = null;
  if (!photo?.consent) return false;
  try {
    const body = new FormData();
    body.set('photo', photo.file, 'photo'); body.set('garment_id', garmentId); body.set('consent', 'true');
    body.set('model_version', photo.modelVersion);
    if (photo.modelLabel !== null && photo.modelScore !== null) {
      body.set('model_label', photo.modelLabel); body.set('model_score', String(photo.modelScore));
    }
    const data = await apiRequest<{ candidate: { id: string }; duplicate: boolean }>('/clothes/training-candidates', { method: 'POST', body, timeoutMs: 60000 });
    if (generation !== accountGeneration) return false;
    if (!photo.consent) {
      if (!data.duplicate) {
        const withdrawn = await apiRequest(`/clothes/training-candidates/${encodeURIComponent(data.candidate.id)}`, { method: 'DELETE' }).then(() => true, () => false);
        if (generation !== accountGeneration) return false;
        if (!withdrawn) {
          candidateNotice.value = { error: true, text: '衣物已儲存；照片同意已取消，但自動撤回未確認成功，請到候選庫撤回照片。' };
          return false;
        }
      }
      candidateNotice.value = { error: false, text: '衣物已儲存。本次照片同意已取消，未保留新候選；先前已存在的候選可在候選庫撤回。' };
      return false;
    }
    candidateNotice.value = { error: false, text: data.duplicate
      ? '衣物已儲存。相同照片已有候選紀錄，沒有重複加入；標籤以衣物已儲存的樣式為準。'
      : '衣物已儲存，照片通過安全處理並加入待審核候選；標籤以你的儲存值為準，尚未用來訓練。' };
    return true;
  } catch (error) {
    if (generation !== accountGeneration) return false;
    candidateNotice.value = { error: true, text: `衣物已儲存，但照片候選未確認加入：${(error as Error).message}。可到衣物詳細頁重新選照片後儲存重試。` };
    return false;
  }
}
