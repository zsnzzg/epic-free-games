// ==UserScript==
// @name         Epic 免费游戏 iOS+安卓领取链接
// @namespace    local.epic-free-games
// @version      1.0.0
// @description  在 Epic 商店页内请求移动端接口，生成本周 iOS + Android 免费游戏的合并领取链接（页面内请求可绕开直连的 Cloudflare 403）
// @match        https://store.epicgames.com/*
// @run-at       document-idle
// @grant        GM_xmlhttpRequest
// @grant        GM_setClipboard
// @connect      egs-platform-service.store.epicgames.com
// ==/UserScript==

(() => {
  'use strict';

  // iOS 商店只在欧盟等地区开放，用 DE 查目录才能拿到 iOS 版条目；
  // 安卓全球开放，同一区域查询即可。领取时以你账号区域结算为准。
  const COUNTRY = 'DE';
  const LOCALE = 'en-US';
  const API = 'https://egs-platform-service.store.epicgames.com/api/v2/public/discover/home';

  const button = document.createElement('button');
  button.textContent = '生成 iOS+安卓免费领取链接';
  Object.assign(button.style, {
    position: 'fixed', right: '22px', bottom: '22px', zIndex: '2147483647',
    padding: '12px 16px', border: '0', borderRadius: '9px',
    background: '#0078f2', color: '#fff', fontSize: '14px', fontWeight: '700',
    boxShadow: '0 3px 14px #0005', cursor: 'pointer',
  });
  document.body.appendChild(button);

  const panel = document.createElement('div');
  Object.assign(panel.style, {
    position: 'fixed', right: '22px', bottom: '76px', zIndex: '2147483647',
    display: 'none', boxSizing: 'border-box', width: 'min(580px, calc(100vw - 32px))',
    padding: '14px', borderRadius: '9px', background: '#171717', color: '#fff',
    font: '13px/1.5 system-ui, sans-serif', boxShadow: '0 3px 18px #0007',
    overflowWrap: 'anywhere', whiteSpace: 'pre-wrap',
  });
  document.body.appendChild(panel);

  function show(text, url) {
    panel.replaceChildren();
    const div = document.createElement('div');
    div.textContent = text;
    panel.appendChild(div);
    if (url) {
      const a = document.createElement('a');
      a.href = url;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.textContent = url;
      Object.assign(a.style, { display: 'block', marginTop: '8px', color: '#8cc8ff' });
      panel.appendChild(a);
    }
    panel.style.display = 'block';
  }

  function requestJson(url) {
    return new Promise((resolve, reject) => {
      GM_xmlhttpRequest({
        method: 'GET', url, timeout: 25000,
        headers: { Accept: 'application/json' },
        onload: (r) => {
          if (r.status < 200 || r.status >= 300) {
            reject(new Error(`接口返回 HTTP ${r.status}`));
            return;
          }
          try { resolve(JSON.parse(r.responseText)); }
          catch { reject(new Error('接口返回的不是 JSON')); }
        },
        onerror: () => reject(new Error('请求失败，检查网络')),
        ontimeout: () => reject(new Error('请求超时')),
      });
    });
  }

  // 递归找 type === "freeGame" 的条目，读 purchasePayload
  function extractFreeGames(root, platform) {
    const found = [];
    const seen = new Set();
    (function visit(value) {
      if (!value || typeof value !== 'object' || seen.has(value)) return;
      seen.add(value);
      if (value.type === 'freeGame') {
        const content = value.content || {};
        const purchase = (content.purchase || []).find(
          (p) => p?.purchasePayload?.sandboxId && p?.purchasePayload?.offerId,
        );
        if (purchase) {
          found.push({
            platform,
            title: content.title || value.title || purchase.purchasePayload.offerId,
            sandboxId: purchase.purchasePayload.sandboxId,
            offerId: purchase.purchasePayload.offerId,
          });
        }
      }
      for (const child of Object.values(value)) visit(child);
    })(root);
    return found;
  }

  async function fetchPlatform(platform) {
    // count 不能大于 10，否则接口直接 400
    const query = new URLSearchParams({
      count: '10', start: '0', country: COUNTRY, locale: LOCALE,
      store: 'EGS', platform,
    });
    const json = await requestJson(`${API}?${query}`);
    return extractFreeGames(json, platform);
  }

  button.addEventListener('click', async () => {
    button.disabled = true;
    button.textContent = '查询中…';
    try {
      const [ios, android] = await Promise.all([
        fetchPlatform('ios').catch((e) => { throw new Error(`iOS：${e.message}`); }),
        fetchPlatform('android').catch((e) => { throw new Error(`安卓：${e.message}`); }),
      ]);
      const games = [...ios, ...android];
      if (!games.length) {
        show('移动端接口里没找到本周免费游戏（type=freeGame 条目为空）。');
        return;
      }
      const url = 'https://store.epicgames.com/purchase?' + games
        .map((g) => `offers=1-${g.sandboxId}-${g.offerId}`)
        .join('&');
      GM_setClipboard(url);
      const list = games
        .map((g) => `[${g.platform === 'ios' ? 'iOS' : 'Android'}] ${g.title}`)
        .join('\n');
      show(`已复制合并领取链接，本周移动端免费共 ${games.length} 款：\n${list}\n\n点下面链接打开，确认总价为 0 再下单；整单失败多半某款已入库，删掉对应 offers= 参数再试。`, url);
    } catch (error) {
      show(`生成失败：${error.message}`);
    } finally {
      button.disabled = false;
      button.textContent = '生成 iOS+安卓免费领取链接';
    }
  });
})();
