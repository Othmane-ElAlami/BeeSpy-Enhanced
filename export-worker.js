/**
 * BeeSpy — background photo fetcher
 *
 * Content scripts inherit the page's CORS restrictions. The extension service
 * worker has its own origin and may fetch explicitly permitted Bumble hosts,
 * which is the correct context for building an offline photo archive.
 */
(function () {
  'use strict';

  const FETCH_PHOTO = '__beespy_fetch_photo__';
  const MAX_PHOTO_BYTES = 20 * 1024 * 1024;

  function allowedUrl(value) {
    try {
      const url = new URL(String(value || ''));
      const host = url.hostname.toLowerCase();
      return (
        url.protocol === 'https:' &&
        (host === 'bumbcdn.com' ||
          host.endsWith('.bumbcdn.com') ||
          host === 'bumble.com' ||
          host.endsWith('.bumble.com'))
      );
    } catch (_) {
      return false;
    }
  }

  function toBase64(data) {
    const bytes = new Uint8Array(data);
    const chunks = [];
    const size = 0x8000;
    for (let i = 0; i < bytes.length; i += size) {
      chunks.push(String.fromCharCode(...bytes.subarray(i, i + size)));
    }
    return btoa(chunks.join(''));
  }

  async function fetchPhoto(url) {
    if (!allowedUrl(url)) {
      return { ok: false, kind: 'blocked-host', message: 'Photo host is not permitted' };
    }

    try {
      const response = await fetch(url, {
        cache: 'no-store',
        credentials: 'include',
        redirect: 'follow',
      });
      if (!response.ok) {
        return {
          ok: false,
          kind: 'http',
          status: response.status,
          message: `HTTP ${response.status}`,
        };
      }

      const contentType = String(
        response.headers.get('content-type') || '',
      ).toLowerCase();
      if (
        contentType &&
        !contentType.startsWith('image/') &&
        !contentType.startsWith('application/octet-stream')
      ) {
        return {
          ok: false,
          kind: 'content-type',
          message: `Unexpected ${contentType.split(';')[0]} response`,
        };
      }

      const data = await response.arrayBuffer();
      if (!data.byteLength) {
        return { ok: false, kind: 'empty', message: 'Empty image response' };
      }
      if (data.byteLength > MAX_PHOTO_BYTES) {
        return {
          ok: false,
          kind: 'too-large',
          message: `Image exceeds ${MAX_PHOTO_BYTES / 1048576} MB`,
        };
      }

      return {
        ok: true,
        contentType,
        byteLength: data.byteLength,
        dataBase64: toBase64(data),
      };
    } catch (err) {
      return {
        ok: false,
        kind: 'network',
        message: err?.message || 'Background network request failed',
      };
    }
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type !== FETCH_PHOTO) return false;
    fetchPhoto(message.url)
      .then(sendResponse)
      .catch(err =>
        sendResponse({
          ok: false,
          kind: 'worker',
          message: err?.message || 'Background photo fetch failed',
        }),
      );
    return true;
  });
})();
