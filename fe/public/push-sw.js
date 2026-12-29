/*
 * Service worker chỉ để nhận thông báo đẩy (báo cáo ngày, báo cáo tuần lúc 9h sáng). Cố ý KHÔNG có fetch handler và không cache gì,
 * để web không bao giờ bị kẹt bản cũ. Nội dung do BE gửi: { title, body, url, tag } (be/src/notifications/push.service.ts).
 */
self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

/** Báo các tab đang mở tải lại chuông thông báo. */
async function notifyTabs() {
  const tabs = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  for (const tab of tabs) tab.postMessage({ type: 'notification' });
}

self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { body: event.data ? event.data.text() : '' };
  }
  const shown = self.registration.showNotification(data.title || 'VCB BI', {
    body: data.body || '',
    icon: '/pwa-192.png',
    badge: '/pwa-192.png',
    tag: data.tag || undefined,
    data: { url: data.url || '/' },
  });
  event.waitUntil(Promise.all([shown, notifyTabs()]));
});

async function openApp(url) {
  const tabs = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  const tab = tabs.find((t) => new URL(t.url).origin === self.location.origin);
  if (!tab) {
    await self.clients.openWindow(url);
    return;
  }
  await tab.focus();
  try {
    await tab.navigate(url);
  } catch {
    // Tab chưa do service worker này điều khiển thì không chuyển trang được, đã đưa lên trước là đủ.
  }
}

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = new URL((event.notification.data && event.notification.data.url) || '/', self.location.origin).href;
  event.waitUntil(openApp(url));
});
