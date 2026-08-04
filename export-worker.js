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
  const CACHE_GET = '__beespy_photo_cache_get__';
  const CACHE_PUT = '__beespy_photo_cache_put__';
  const CACHE_WARM = '__beespy_photo_cache_warm__';
  const CACHE_STATS = '__beespy_photo_cache_stats__';
  const CACHE_CLEAR = '__beespy_photo_cache_clear__';
  const TRUSTED_CLICK_REQUEST = '__beespy_trusted_click_request__';
  const MAX_PHOTO_BYTES = 20 * 1024 * 1024;
  const DB_NAME = 'beespy-photo-cache';
  const DB_VERSION = 1;
  const STORE_NAME = 'photos';
  const memoryFallback = new Map();

  function openCache() {
    if (typeof indexedDB === 'undefined') return Promise.resolve(null);
    return new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE_NAME))
          db.createObjectStore(STORE_NAME, { keyPath: 'key' });
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error('Photo cache failed to open'));
    });
  }

  async function cacheGet(key) {
    if (!key) return null;
    const db = await openCache();
    if (!db) return memoryFallback.get(key) || null;
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(STORE_NAME, 'readonly');
      const request = transaction.objectStore(STORE_NAME).get(key);
      request.onsuccess = () => resolve(request.result || null);
      request.onerror = () => reject(request.error || new Error('Photo cache read failed'));
      transaction.oncomplete = () => db.close();
      transaction.onabort = () => db.close();
    });
  }

  async function cachePut(record) {
    if (!record?.key || !record?.data?.byteLength) return false;
    const value = {
      key: record.key,
      data: record.data,
      contentType: record.contentType || 'image/jpeg',
      byteLength: record.data.byteLength,
      sourceUrl: record.sourceUrl || '',
      updatedAt: Date.now(),
    };
    const db = await openCache();
    if (!db) {
      memoryFallback.set(value.key, value);
      return true;
    }
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(STORE_NAME, 'readwrite');
      transaction.objectStore(STORE_NAME).put(value);
      transaction.oncomplete = () => {
        db.close();
        resolve(true);
      };
      transaction.onerror = () => {
        db.close();
        reject(transaction.error || new Error('Photo cache write failed'));
      };
    });
  }

  async function cacheStats() {
    const db = await openCache();
    if (!db) {
      const values = Array.from(memoryFallback.values());
      return {
        count: values.length,
        bytes: values.reduce((sum, item) => sum + Number(item.byteLength || 0), 0),
      };
    }
    return new Promise((resolve, reject) => {
      let count = 0;
      let bytes = 0;
      const transaction = db.transaction(STORE_NAME, 'readonly');
      const request = transaction.objectStore(STORE_NAME).openCursor();
      request.onsuccess = () => {
        const cursor = request.result;
        if (!cursor) return;
        count++;
        bytes += Number(cursor.value?.byteLength || 0);
        cursor.continue();
      };
      request.onerror = () => reject(request.error || new Error('Photo cache scan failed'));
      transaction.oncomplete = () => {
        db.close();
        resolve({ count, bytes });
      };
      transaction.onabort = () => db.close();
    });
  }

  async function cacheClear() {
    const db = await openCache();
    if (!db) {
      memoryFallback.clear();
      return true;
    }
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(STORE_NAME, 'readwrite');
      transaction.objectStore(STORE_NAME).clear();
      transaction.oncomplete = () => {
        db.close();
        resolve(true);
      };
      transaction.onerror = () => {
        db.close();
        reject(transaction.error || new Error('Photo cache clear failed'));
      };
    });
  }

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

  function fromBase64(value) {
    const binary = atob(String(value || ''));
    const data = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) data[i] = binary.charCodeAt(i);
    return data.buffer;
  }

  function cachedResponse(record, cached = true) {
    return {
      ok: true,
      cached,
      contentType: record.contentType || 'image/jpeg',
      byteLength: record.byteLength || record.data.byteLength,
      dataBase64: toBase64(record.data),
    };
  }

  async function fetchPhoto(url, key = '', includeData = true) {
    if (key) {
      const cached = await cacheGet(key);
      if (cached)
        return includeData
          ? cachedResponse(cached, true)
          : { ok: true, cached: true };
    }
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

      if (key)
        await cachePut({ key, data, contentType, sourceUrl: url });
      return includeData
        ? cachedResponse({ data, contentType, byteLength: data.byteLength }, false)
        : { ok: true, cached: false };
    } catch (err) {
      return {
        ok: false,
        kind: 'network',
        message: err?.message || 'Background network request failed',
      };
    }
  }

  async function warmCache(jobs) {
    let cached = 0;
    let fetched = 0;
    let failed = 0;
    for (const job of Array.isArray(jobs) ? jobs : []) {
      const result = await fetchPhoto(job?.url, job?.key, false);
      if (result.ok) {
        if (result.cached) cached++;
        else fetched++;
      } else {
        failed++;
      }
    }
    return { ok: true, cached, fetched, failed };
  }

  function debuggerOperation(operation) {
    return new Promise((resolve, reject) => {
      operation(result => {
        const error = chrome.runtime.lastError;
        if (error) reject(new Error(error.message || 'Debugger operation failed'));
        else resolve(result);
      });
    });
  }

  function allowedBumbleTab(sender) {
    try {
      const host = new URL(sender?.tab?.url || '').hostname.toLowerCase();
      return host === 'bumble.com' || host.endsWith('.bumble.com');
    } catch (_) {
      return false;
    }
  }

  async function trustedClick(message, sender) {
    const tabId = Number(sender?.tab?.id);
    const x = Number(message?.x);
    const y = Number(message?.y);
    if (
      !Number.isInteger(tabId) ||
      !allowedBumbleTab(sender) ||
      !Number.isFinite(x) ||
      !Number.isFinite(y) ||
      x < 0 ||
      y < 0
    ) {
      return { ok: false, message: 'Trusted click request was rejected' };
    }

    const target = { tabId };
    let attached = false;
    try {
      await debuggerOperation(done => chrome.debugger.attach(target, '1.3', done));
      attached = true;
      await debuggerOperation(done =>
        chrome.debugger.sendCommand(target, 'Page.bringToFront', {}, done),
      );
      await debuggerOperation(done =>
        chrome.debugger.sendCommand(
          target,
          'Input.dispatchMouseEvent',
          { type: 'mouseMoved', x, y, button: 'none', buttons: 0 },
          done,
        ),
      );
      await debuggerOperation(done =>
        chrome.debugger.sendCommand(
          target,
          'Input.dispatchMouseEvent',
          { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 },
          done,
        ),
      );
      await debuggerOperation(done =>
        chrome.debugger.sendCommand(
          target,
          'Input.dispatchMouseEvent',
          { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1 },
          done,
        ),
      );
      return { ok: true };
    } catch (error) {
      return {
        ok: false,
        message: error?.message || 'Trusted Bumble click failed',
      };
    } finally {
      if (attached) {
        try {
          await debuggerOperation(done => chrome.debugger.detach(target, done));
        } catch (_) {}
      }
    }
  }

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message?.type === TRUSTED_CLICK_REQUEST) {
      trustedClick(message, sender).then(sendResponse).catch(error =>
        sendResponse({
          ok: false,
          message: error?.message || 'Trusted Bumble click failed',
        }),
      );
      return true;
    }
    if (message?.type === FETCH_PHOTO) {
      fetchPhoto(message.url, message.key)
        .then(sendResponse)
        .catch(err =>
          sendResponse({
            ok: false,
            kind: 'worker',
            message: err?.message || 'Background photo fetch failed',
          }),
        );
      return true;
    }
    if (message?.type === CACHE_GET) {
      cacheGet(message.key)
        .then(record =>
          sendResponse(
            record
              ? cachedResponse(record, true)
              : { ok: false, kind: 'cache-miss', message: 'Picture is not cached' },
          ),
        )
        .catch(err => sendResponse({ ok: false, message: err?.message || 'Cache read failed' }));
      return true;
    }
    if (message?.type === CACHE_PUT) {
      const data = fromBase64(message.dataBase64);
      cachePut({
        key: message.key,
        data,
        contentType: message.contentType,
        sourceUrl: message.sourceUrl,
      })
        .then(() => sendResponse({ ok: true, byteLength: data.byteLength }))
        .catch(err => sendResponse({ ok: false, message: err?.message || 'Cache write failed' }));
      return true;
    }
    if (message?.type === CACHE_WARM) {
      warmCache(message.jobs).then(sendResponse).catch(err =>
        sendResponse({ ok: false, message: err?.message || 'Cache warm failed' }));
      return true;
    }
    if (message?.type === CACHE_STATS) {
      cacheStats().then(stats => sendResponse({ ok: true, ...stats })).catch(err =>
        sendResponse({ ok: false, message: err?.message || 'Cache stats failed' }));
      return true;
    }
    if (message?.type === CACHE_CLEAR) {
      cacheClear().then(() => sendResponse({ ok: true })).catch(err =>
        sendResponse({ ok: false, message: err?.message || 'Cache clear failed' }));
      return true;
    }
    return false;
  });
})();
