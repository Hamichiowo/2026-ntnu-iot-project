import { HttpError } from '../../lib/errors';
import { encryptSecret } from '../../lib/secret-storage';
import { storeLineBotToken } from '../../db/repositories/line-bot.repo';
export { lineBotMetadata, deleteLineBotToken } from '../../db/repositories/line-bot.repo';

export function parseLineBotToken(body: unknown): string {
  if (!body || typeof body !== 'object' || Array.isArray(body)
      || Object.keys(body).length !== 1 || !('token' in body) || typeof body.token !== 'string') {
    throw new HttpError(400, '請只提供 token 欄位，帳號由登入狀態決定');
  }
  const token = body.token.trim();
  if (!/^[\x21-\x7e]{20,4096}$/.test(token)) {
    throw new HttpError(400, 'Token 需為 20–4096 個可列印英數符號，不含空白或 Bearer 前綴');
  }
  return token;
}

export function encryptLineBotToken(userId: number, token: string): Buffer {
  return encryptSecret(token, 'LINE_BOT_TOKEN_ENCRYPTION_KEY', `line-bot-token:user:${userId}`);
}

export async function saveLineBotToken(userId: number, token: string) {
  return storeLineBotToken(userId, encryptLineBotToken(userId, token));
}
