/** One source of text for both LINE and data-only Android FCM. */
export function notificationText(kind: string, weatherVerdict?: string): string {
  if (kind === 'dry') return '衣物已乾，可以收衣服了！';
  if (kind === 'suitable' || (kind === 'weather' && weatherVerdict !== 'unsuitable')) {
    return '目前天氣適合晾衣服：觀測乾燥，未來 3 小時降雨機率低。請留意後續天氣變化。';
  }
  if (kind === 'unsuitable') return '目前天氣不適合戶外晾衣服：有雨、未來 3 小時降雨機率較高，或乾燥條件不足。建議改在通風室內晾衣。';
  if (kind === 'weather' && weatherVerdict === 'unsuitable') return notificationText('unsuitable');
  return '智慧衣夾測試通知：你的帳號通知已啟用。';
}
