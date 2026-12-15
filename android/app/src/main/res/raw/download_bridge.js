(() => {
  if (window.top !== window || !window.ClothespinFiles) return;
  const MAX = 16 * 1024 * 1024;
  const cached = new Map();
  let retained = 0;
  let reading = false;
  const forget = url => {
    const entry = cached.get(url);
    if (entry) retained -= entry.bytes;
    cached.delete(url);
  };
  const notify = kind => window.ClothespinFiles.postMessage(JSON.stringify({ kind }));
  const originalCreate = URL.createObjectURL.bind(URL);
  URL.createObjectURL = value => {
    const url = originalCreate(value);
    if (value instanceof Blob) {
      const bytes = value.size <= MAX ? value.size : 0;
      while (cached.size >= 8 || retained + bytes > 2 * MAX) forget(cached.keys().next().value);
      cached.set(url, { blob: bytes === value.size ? value : null, bytes });
      retained += bytes;
      setTimeout(() => forget(url), 15000);
    }
    return url;
  };
  const trusted = url => {
    try {
      const parsed = new URL(url.startsWith('blob:') ? url.slice(5) : url, location.href);
      return parsed.origin === location.origin && !parsed.username && !parsed.password;
    } catch { return false; }
  };
  async function remoteBlob(url) {
    const response = await fetch(url, { credentials: 'same-origin' });
    if (!response.ok) throw new Error('Download unavailable');
    const reader = response.body.getReader();
    const chunks = [];
    let bytes = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > MAX) { await reader.cancel(); notify('too_large'); return null; }
      chunks.push(value);
    }
    return new Blob(chunks, { type: response.headers.get('Content-Type') || 'application/octet-stream' });
  }
  async function save(url, filename) {
    if (!trusted(url)) return;
    if (reading) { notify('busy'); return; }
    reading = true;
    try {
      const entry = cached.get(url);
      if (entry && !entry.blob) { notify('too_large'); return; }
      const blob = entry ? entry.blob : await remoteBlob(url);
      forget(url);
      if (!blob) return;
      if (blob.size > MAX) { notify('too_large'); return; }
      const encoded = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).split(',', 2)[1]);
        reader.onerror = reject;
        reader.readAsDataURL(blob);
      });
      window.ClothespinFiles.postMessage(JSON.stringify({
        kind: 'download', name: filename || 'download', mime: blob.type, base64: encoded,
      }));
    } catch { notify('failed'); }
    finally { reading = false; }
  }
  const isDownload = anchor => anchor instanceof HTMLAnchorElement
    && anchor.hasAttribute('download') && trusted(anchor.href);
  // The site's CSV/JSON exports click detached anchors and immediately revoke their Blob URL.
  // Keep the Blob itself briefly, and intercept before that URL is revoked. No extra API client.
  const originalClick = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () {
    if (isDownload(this)) { void save(this.href, this.download); return; }
    originalClick.call(this);
  };
  document.addEventListener('click', event => {
    const anchor = event.target instanceof Element ? event.target.closest('a[download]') : null;
    if (!isDownload(anchor)) return;
    event.preventDefault();
    void save(anchor.href, anchor.download);
  }, true);
  window.ClothespinDownloads = Object.freeze({ save });
})();
