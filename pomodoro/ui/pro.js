'use strict';
/* Flowmato Pro：一次買斷的加值功能。
   不做訂閱——離線的計時器收月費說不過去，訂閱的審查也嚴得多。

   驗證走 StoreKit 2 的裝置端驗證（Android 走 Play Billing），
   所以不需要帳號、不需要伺服器，「零網路」的定位維持不變。

   注意：解鎖狀態快取在 localStorage，改得掉。對一支四塊美金的本機工具
   這是刻意的取捨——真要防，得架伺服器收據驗證，那會先毀掉零網路這件事。
   每次啟動都會再跟 StoreKit 問一次，快取只是避免開場閃一下鎖。 */
(function () {
  const PRODUCT_ID = 'tw.yunching.flowmato.pro';
  const TYPE = 'inapp'; // 非消耗型，買一次永久
  const CACHE = 'pomo.pro.v1';

  const invoke = window.__TAURI__?.core?.invoke || null;
  const call = (cmd, payload) => invoke(`plugin:iap|${cmd}`, payload ? { payload } : undefined);

  let active = readCache();
  let price = null;
  let mode = 'unknown';      // 'store' 有內購可用｜'none' 沒有（網頁版、直接下載的桌面版）
  let lastError = null;

  function readCache() {
    try { return localStorage.getItem(CACHE) === '1'; } catch { return false; }
  }
  function writeCache(v) {
    try { v ? localStorage.setItem(CACHE, '1') : localStorage.removeItem(CACHE); } catch { /* 私密模式 */ }
  }
  function setActive(v) {
    if (active === v) return;
    active = v;
    writeCache(v);
    document.dispatchEvent(new CustomEvent('pomo:pro-changed'));
  }

  /* 開場：問 StoreKit 真正的狀態，順便拿在地化價格 */
  const ready = (async () => {
    if (!invoke) { mode = 'none'; return; }
    try {
      const status = await call('get_product_status', { productId: PRODUCT_ID, productType: TYPE });
      mode = 'store';
      setActive(!!status?.isOwned);
    } catch (e) {
      /* 外掛不在、或這個平台沒有商店（例如直接下載的桌面版）*/
      mode = 'none';
      lastError = String(e);
      return;
    }
    try {
      const res = await call('get_products', { productIds: [PRODUCT_ID], productType: TYPE });
      const p = (res?.products || res || []).find((x) => x.productId === PRODUCT_ID);
      if (p?.formattedPrice) price = p.formattedPrice;
    } catch { /* 價格拿不到就顯示「查詢中」，不影響購買 */ }
    document.dispatchEvent(new CustomEvent('pomo:pro-changed'));
  })();

  async function buy() {
    if (mode !== 'store') throw new Error('no-store');
    lastError = null;
    const r = await call('purchase', { productId: PRODUCT_ID, productType: TYPE });
    /* PurchaseState: 0 已購買、1 取消、2 等待中（家長同意之類）*/
    if (r?.purchaseState === 1) return 'cancelled';
    if (r?.purchaseState === 2) return 'pending';
    setActive(true);
    return 'ok';
  }

  /* Apple 規定付費 App 一定要有「回復購買」，換機或重裝才拿得回來 */
  async function restore() {
    if (mode !== 'store') throw new Error('no-store');
    lastError = null;
    const res = await call('restore_purchases', { productType: TYPE });
    const list = res?.purchases || res || [];
    const got = list.some((p) => p.productId === PRODUCT_ID);
    if (got) { setActive(true); return 'ok'; }
    /* 保險：有些平台 restore 不回已擁有的清單，再問一次狀態 */
    try {
      const status = await call('get_product_status', { productId: PRODUCT_ID, productType: TYPE });
      if (status?.isOwned) { setActive(true); return 'ok'; }
    } catch { /* 問不到就當作沒有 */ }
    return 'none';
  }

  /* 購買可能在 App 外完成（家庭共享、等待中的交易事後通過），要聽後續更新。
     外掛的事件走 Tauri 的 plugin listener，不是全域 event；行動版由原生端 trigger。 */
  (async () => {
    const core = window.__TAURI__?.core;
    if (!core?.addPluginListener) return;
    try {
      await core.addPluginListener('iap', 'purchaseUpdated', (p) => {
        if (p?.productId === PRODUCT_ID && p?.purchaseState === 0) setActive(true);
      });
    } catch { /* 註冊不了就算了，每次啟動還是會問一次狀態 */ }
  })();

  window.PRO = {
    PRODUCT_ID,
    ready,
    get active() { return active; },
    get price() { return price; },
    get mode() { return mode; },
    get lastError() { return lastError; },
    buy,
    restore,
    /* 測試用：不寫進快取，重新整理就回到真實狀態 */
    __setForTest(v) { active = !!v; document.dispatchEvent(new CustomEvent('pomo:pro-changed')); },
  };
})();
