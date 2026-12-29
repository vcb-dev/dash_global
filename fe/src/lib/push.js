import { useEffect } from 'react';
import { deleteJson, getJson, postJson } from './api';

/** Service worker chỉ nhận thông báo, không cache (public/push-sw.js). */
const SW_URL = '/push-sw.js';
/** Tài khoản đã bật thông báo trên thiết bị này. Đăng xuất rồi đăng nhập lại đúng tài khoản đó thì tự bật lại. */
const ENABLED_BY_KEY = 'dash.push.enabledBy';

const isIos = () =>
  /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isStandalone = () => window.matchMedia('(display-mode: standalone)').matches || !!navigator.standalone;

/** 'ok' | 'insecure' (mở bằng http, trừ localhost) | 'ios-install' (iPhone phải thêm web vào màn hình chính trước) | 'unsupported' */
function pushSupport() {
  if (!window.isSecureContext) return 'insecure';
  if (isIos() && !isStandalone()) return 'ios-install';
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
    return 'unsupported';
  }
  return 'ok';
}

function readEnabledBy() {
  try {
    return localStorage.getItem(ENABLED_BY_KEY);
  } catch {
    return null;
  }
}

function writeEnabledBy(username) {
  try {
    if (username) localStorage.setItem(ENABLED_BY_KEY, username);
    else localStorage.removeItem(ENABLED_BY_KEY);
  } catch { /* bộ nhớ trình duyệt đầy */ }
}

function keyBytes(base64Url) {
  const base64 = (base64Url + '='.repeat((4 - (base64Url.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/');
  return Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
}

function hasKey(sub, key) {
  const current = sub.options.applicationServerKey ? new Uint8Array(sub.options.applicationServerKey) : null;
  return !!current && current.length === key.length && current.every((v, i) => v === key[i]);
}

async function currentSubscription() {
  const reg = await navigator.serviceWorker.getRegistration('/');
  return reg ? reg.pushManager.getSubscription() : null;
}

/** Đăng ký thiết bị với đúng khóa của máy chủ (khóa đổi thì đăng ký lại) rồi báo cho máy chủ. */
async function registerDevice() {
  const { publicKey } = await getJson('/api/notifications/push-config');
  const key = keyBytes(publicKey);
  const reg = await navigator.serviceWorker.register(SW_URL, { scope: '/' });
  await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (sub && !hasKey(sub, key)) {
    await sub.unsubscribe();
    sub = null;
  }
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  const { keys } = sub.toJSON();
  await postJson('/api/notifications/push-subscriptions', { endpoint: sub.endpoint, keys: { p256dh: keys.p256dh, auth: keys.auth } });
}

/** Gỡ thiết bị. Không báo được cho máy chủ thì máy chủ tự xóa ở lần gửi sau (dịch vụ push trả về đã gỡ). */
async function removeDevice() {
  const sub = await currentSubscription();
  if (!sub) return;
  await sub.unsubscribe();
  await deleteJson(`/api/notifications/push-subscriptions?endpoint=${encodeURIComponent(sub.endpoint)}`).catch((e) =>
    console.warn('Chưa báo được máy chủ gỡ thiết bị:', e?.message || e)
  );
}

let syncing = Promise.resolve();

/**
 * Mỗi lần mở web: tài khoản đã bật thông báo trên thiết bị này thì đăng ký lại (khóa máy chủ hoặc địa chỉ thiết bị có thể đã đổi);
 * thiết bị đang nhận cho tài khoản khác thì gỡ, người mới muốn nhận thì tự bật.
 */
export function usePushSync(user) {
  const username = user ? user.username || user.email : null;
  useEffect(() => {
    if (!username || pushSupport() !== 'ok') return;
    syncing = (async () => {
      if (readEnabledBy() !== username) await removeDevice();
      else if (Notification.permission === 'granted') await registerDevice();
    })().catch((e) => console.warn('Không đồng bộ được thông báo:', e?.message || e));
  }, [username]);
}

/** 'on' | 'off' | 'blocked' (trình duyệt đang chặn) | 'insecure' | 'ios-install' | 'unsupported' */
export async function getPushStatus(username) {
  const support = pushSupport();
  if (support !== 'ok') return support;
  if (Notification.permission === 'denied') return 'blocked';
  await syncing;
  const on = Notification.permission === 'granted' && readEnabledBy() === username && (await currentSubscription());
  return on ? 'on' : 'off';
}

/** Gọi ngay trong lúc người dùng bấm nút: iPhone chỉ cho hỏi quyền thông báo trong lúc đó. */
export async function turnOnPush(username) {
  const permission = await Notification.requestPermission();
  if (permission === 'granted') {
    await registerDevice();
    writeEnabledBy(username);
  }
  return getPushStatus(username);
}

export async function turnOffPush(username) {
  writeEnabledBy(null);
  await removeDevice();
  return getPushStatus(username);
}

/** Đăng xuất: thiết bị thôi nhận số liệu. Mạng chậm thì không giữ người dùng quá 3 giây. */
export async function detachPushOnLogout() {
  if (pushSupport() !== 'ok') return;
  await Promise.race([
    removeDevice().catch((e) => console.warn('Không gỡ được thông báo:', e?.message || e)),
    new Promise((r) => setTimeout(r, 3000)),
  ]);
}
