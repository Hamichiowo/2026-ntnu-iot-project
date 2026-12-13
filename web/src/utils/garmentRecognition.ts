import type { StyleKey } from '../constants/garments';
import type { LayersModel } from '@tensorflow/tfjs';

export const GARMENT_MODEL_VERSION = 'garment-v1';
const MODEL_ROOT = '/models/' + GARMENT_MODEL_VERSION + '/';
const IDS = ['sweater', 'tee', 'face_towel', 'light_jacket', 'long_sleeve', 'other'] as const;
type LabelId = typeof IDS[number];
const STYLES: Record<LabelId, StyleKey | null> = {
  sweater: 'sweater', tee: 'tee', face_towel: 'towel', light_jacket: 'jacket', long_sleeve: 'long_sleeve', other: null,
};
const LABELS: Record<LabelId, string> = {
  sweater: '毛衣', tee: '短 T', face_towel: '洗臉毛巾', light_jacket: '薄外套', long_sleeve: '長袖上衣', other: '其他／無法確定',
};
const ALIASES: Record<string, LabelId> = {
  sweater: 'sweater', '毛衣': 'sweater', tee: 'tee', 't-shirt': 'tee', '短t': 'tee', '短 t': 'tee', '短袖t恤': 'tee',
  face_towel: 'face_towel', '毛巾': 'face_towel', '洗臉毛巾': 'face_towel',
  light_jacket: 'light_jacket', '薄外套': 'light_jacket', '外套(薄)': 'light_jacket',
  long_sleeve: 'long_sleeve', '長袖': 'long_sleeve', '長袖上衣': 'long_sleeve',
  other: 'other', '其他': 'other', '其他／無法確定': 'other', '不確定': 'other',
};
export interface GarmentPrediction { id: LabelId; label: string; style: StyleKey | null; score: number }
interface LoadedModel {
  tf: typeof import('@tensorflow/tfjs'); model: LayersModel; ids: LabelId[]; letterbox: boolean;
}
let loading: Promise<LoadedModel> | null = null;

function modelIds(value: unknown): LabelId[] {
  if (!Array.isArray(value)) throw new Error('辨識模型缺少分類資訊');
  const ids = value.map((label: unknown) => {
    if (typeof label !== 'string' || !Object.prototype.hasOwnProperty.call(ALIASES, label.trim().toLowerCase())) {
      throw new Error('辨識模型的衣物分類不相容');
    }
    return ALIASES[label.trim().toLowerCase()];
  });
  if (![5, 6].includes(ids.length) || new Set(ids).size !== ids.length || !IDS.slice(0, 5).every(id => ids.includes(id))) {
    throw new Error('辨識模型的衣物分類不完整');
  }
  return ids;
}

async function load(): Promise<LoadedModel> {
  const [tf, response] = await Promise.all([import('@tensorflow/tfjs'), fetch(`${MODEL_ROOT}metadata.json`)]);
  if (!response.ok) throw new Error('辨識模型暫時無法載入，請先手動選擇樣式');
  const metadata = await response.json();
  const ids = modelIds(metadata?.labelIds ?? metadata?.labels);
  if (metadata.imageSize !== undefined && metadata.imageSize !== 224) throw new Error('辨識模型的圖片尺寸不相容');
  await tf.ready();
  const model = await tf.loadLayersModel(`${MODEL_ROOT}model.json`);
  if (model.outputs.length !== 1 || model.outputs[0].shape.at(-1) !== ids.length) {
    model.dispose(); throw new Error('辨識模型的輸出與分類不一致');
  }
  return { tf, model, ids, letterbox: metadata.preprocessing === 'letterbox-white-v1' };
}

export async function recognizeGarment(image: ImageBitmap): Promise<GarmentPrediction[]> {
  loading ??= load().catch(error => { loading = null; throw error; });
  const { tf, model, ids, letterbox } = await loading;
  const canvas = document.createElement('canvas'); canvas.width = 224; canvas.height = 224;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('此瀏覽器無法處理照片，請手動選擇樣式');
  if (letterbox) {
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, 224, 224);
    const scale = Math.min(224 / image.width, 224 / image.height), w = image.width * scale, h = image.height * scale;
    ctx.drawImage(image, (224 - w) / 2, (224 - h) / 2, w, h);
  } else {
    // Standard Teachable Machine exports use a centered square crop.
    const side = Math.min(image.width, image.height);
    ctx.drawImage(image, (image.width - side) / 2, (image.height - side) / 2, side, side, 0, 0, 224, 224);
  }
  const output = tf.tidy(() => {
    const input = tf.browser.fromPixels(canvas).toFloat().div(127.5).sub(1).expandDims(0);
    const prediction = model.predict(input);
    if (Array.isArray(prediction)) throw new Error('辨識模型輸出格式不相容');
    return prediction;
  });
  try {
    const values = Array.from(await output.data());
    if (values.length !== ids.length || values.some(value => !Number.isFinite(value) || value < 0 || value > 1)) {
      throw new Error('辨識結果無效，請手動選擇樣式');
    }
    return ids.map((id, i) => ({ id, label: LABELS[id], style: STYLES[id], score: values[i] })).sort((a, b) => b.score - a.score);
  } finally { output.dispose(); }
}
