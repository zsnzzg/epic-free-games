// Epic 免费游戏领取链接（Egern 原生脚本）
// PC + iOS + Android 本周免费游戏 -> 合并 purchase 链接 -> 通知点开领取
// 链接构成：https://store.epicgames.com/purchase?offers=1-{namespace}-{offerId}
// 多款重复 &offers=1-...-... 拼一个链接。

// ===== 配置：模块 env_schema 参数，ctx.env 读取，未设置用默认值 =====
const VERSION = "v32";
let CTX = null;
let CONFIG = null;
function envBool(env, key, fallback) {
  const v = env[key];
  if (v === undefined || v === null || v === "") return fallback;
  return v === true || v === "true" || v === 1 || v === "1";
}
function envText(env, key, fallback) {
  const v = env[key];
  return v === undefined || v === null || v === "" ? fallback : String(v);
}
function loadConfig(env) {
  return {
    country: envText(env, "COUNTRY", "CN"),
    locale: envText(env, "LOCALE", "zh-CN"),
    mobileCountry: envText(env, "MOBILE_COUNTRY", "DE"),
    linkMode: envText(env, "LINK_MODE", "combined"),
    notifyOnlyNew: envBool(env, "NOTIFY_ONLY_NEW", true),
    showUpcoming: envBool(env, "SHOW_UPCOMING", false),
    platforms: [
      envBool(env, "PC", true) ? "pc" : null,
      // iOS+安卓合并为移动端一个开关；兼容旧版 IOS/ANDROID 参数
      envBool(env, "MOBILE", envBool(env, "IOS", true) || envBool(env, "ANDROID", true)) ? "ios" : null,
      envBool(env, "MOBILE", envBool(env, "IOS", true) || envBool(env, "ANDROID", true)) ? "android" : null,
    ].filter(Boolean),
  };
}

var PC_HOSTS = [
  "https://store-site-backend-static-ipv4.ak.epicgames.com/freeGamesPromotions",
  "https://store-site-backend-static.ak.epicgames.com/freeGamesPromotions",
];
var MOBILE_API = "https://egs-platform-service.store.epicgames.com/api/v2/public/discover/home";
var STORE_KEY = "epic_free_games_last_offers_v2";

async function getJSON(url) {
  const resp = await CTX.http.get(url, {
    timeout: 8000,
    headers: {
      Accept: "application/json",
      "User-Agent":
        "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1",
    },
  });
  if (!resp || resp.status < 200 || resp.status >= 300) {
    throw new Error("HTTP " + (resp && resp.status));
  }
  return await resp.json();
}

function parseTime(text) {
  if (!text) return null;
  var t = Date.parse(text);
  return isNaN(t) ? null : t;
}

function purchaseUrl(games) {
  return (
    "https://store.epicgames.com/purchase?" +
    games.map(function (g) { return "offers=1-" + g.namespace + "-" + g.offerId; }).join("&")
  );
}


// ---------- 游戏封面图（通知图片推送） ----------
function pickImageFromKeyImages(keyImages) {
  if (!Array.isArray(keyImages)) return null;
  var prefer = ["OfferImageWide", "DieselStoreFrontWide", "OfferImageTall", "DieselGameBoxTall", "Thumbnail", "DieselGameBox"];
  for (var i = 0; i < prefer.length; i++) {
    for (var j = 0; j < keyImages.length; j++) {
      if (keyImages[j] && keyImages[j].type === prefer[i] && keyImages[j].url) return keyImages[j].url;
    }
  }
  for (var k = 0; k < keyImages.length; k++) {
    if (keyImages[k] && keyImages[k].url) return keyImages[k].url;
  }
  return null;
}

function findImageUrl(value, depth) {
  if (!value || depth > 6) return null;
  if (typeof value === "string") {
    return /^https?:\/\/.+\.(png|jpe?g|webp)(\?|$)/i.test(value) ? value : null;
  }
  if (typeof value !== "object") return null;
  if (Array.isArray(value.keyImages)) {
    var fromKey = pickImageFromKeyImages(value.keyImages);
    if (fromKey) return fromKey;
  }
  var fields = ["image", "images", "media", "thumbnail", "icon", "cover", "banner", "artwork", "poster", "url"];
  for (var i = 0; i < fields.length; i++) {
    if (value[fields[i]] !== undefined) {
      var found = findImageUrl(value[fields[i]], depth + 1);
      if (found) return found;
    }
  }
  var keys = Object.keys(value);
  for (var j = 0; j < keys.length; j++) {
    if (fields.indexOf(keys[j]) !== -1) continue;
    var nested = findImageUrl(value[keys[j]], depth + 1);
    if (nested) return nested;
  }
  return null;
}


// 神秘游戏占位 offer（offerType=OTHERS / vaulted）结账页没封面，
// 用 productSlug 查产品页，换成本体 offer（pages[0].offer）；
// 同时读 offer.regionRestrictions 判断是否锁区（免费接口本身没有锁区字段）。
function regionLocked(restrictions, country) {
  if (!restrictions || typeof restrictions !== "object") return false;
  var lists = { blacklist: [], whitelist: [] };
  (function walk(v, key) {
    if (Array.isArray(v)) {
      v.forEach(function (item) {
        if (typeof item === "string" && /^[A-Z]{2}$/.test(item)) {
          if (/black|block|deny|exclud/i.test(key)) lists.blacklist.push(item);
          else if (/white|allow|includ/i.test(key)) lists.whitelist.push(item);
        } else walk(item, key);
      });
    } else if (v && typeof v === "object") {
      Object.keys(v).forEach(function (k) { walk(v[k], k); });
    }
  })(restrictions, "");
  if (lists.blacklist.indexOf(country) !== -1) return true;
  if (lists.whitelist.length && lists.whitelist.indexOf(country) === -1) return true;
  return false;
}

async function resolveBaseOffer(game, el) {
  var cats = (el.categories || []).map(function (c) { return c.path; });
  var mystery = el.offerType === "OTHERS" || cats.indexOf("freegames/vaulted") !== -1 ||
    (el.urlSlug && el.urlSlug.indexOf("mysterygame") !== -1);
  if (!el.productSlug) return game;
  if (CTX && CTX.widgetFamily && !mystery) return game;
  var slug = String(el.productSlug).replace(/^\//, "").split("/")[0];
  try {
    var data = await getJSON("https://store-content-ipv4.ak.epicgames.com/api/" +
      encodeURIComponent(CONFIG.locale) + "/content/products/" + encodeURIComponent(slug));
    var page = (data.pages || []).filter(function (pg) { return pg.type === "productHome"; })[0] || (data.pages || [])[0];
    var offer = page && page.offer;
    if (mystery && offer && offer.namespace && offer.id && offer.hasOffer !== false) {
      log("换本体", game.title + " " + game.namespace + "-" + game.offerId + " -> " + offer.namespace + "-" + offer.id);
      game.namespace = offer.namespace;
      game.offerId = offer.id;
    } else if (mystery) {
      log("换本体", game.title + " 产品页没找到本体 offer，保留原链接");
    }
    if (offer && regionLocked(offer.regionRestrictions, CONFIG.country)) {
      game.regionLocked = true;
      log("锁区", game.title + " 对账号区 " + CONFIG.country + " 锁区");
    }
  } catch (e) {
    log(mystery ? "换本体失败" : "锁区检查失败", game.title + "：" + e.message + "，保留原链接");
  }
  return game;
}

function lockTag(g) {
  if (g.regionLocked) return "🔒锁区 ";
  if (g.platform !== "PC" && CONFIG.mobileCountry !== CONFIG.country) return "⚠️目录区" + CONFIG.mobileCountry + "≠账号区" + CONFIG.country + "可能锁区 ";
  return "";
}

// ---------- PC ----------
function pcFreeGames(upcoming) {
  var query =
    "?locale=" + encodeURIComponent(CONFIG.locale) +
    "&country=" + encodeURIComponent(CONFIG.country) +
    "&allowCountries=" + encodeURIComponent(CONFIG.country);
  var attempt = function (i) {
    return getJSON(PC_HOSTS[i] + query).catch(function (err) {
      if (i + 1 < PC_HOSTS.length) return attempt(i + 1);
      throw err;
    });
  };
  return attempt(0).then(function (data) {
    var elements =
      ((((data || {}).data || {}).Catalog || {}).searchStore || {}).elements || [];
    var now = Date.now();
  var games = [];
    elements.forEach(function (el) {
      var groups = (el.promotions && (upcoming ? el.promotions.upcomingPromotionalOffers : el.promotions.promotionalOffers)) || [];
      var end = null;
      var matched = false;
      groups.forEach(function (group) {
        (group.promotionalOffers || []).forEach(function (offer) {
          // Epic 用 discountPercentage === 0 表示免费（付原价的 0%）
          if (!offer.discountSetting || offer.discountSetting.discountPercentage !== 0) return;
          var start = parseTime(offer.startDate);
          var finish = parseTime(offer.endDate);
          if (upcoming ? (start !== null && start > now) : ((start === null || start <= now) && (finish === null || now < finish))) {
            matched = true;
            end = finish;
          }
        });
      });
      if (!matched) return;
      var price = el.price && el.price.totalPrice;
      if (!upcoming && price && price.discountPrice !== 0 && price.discountPrice != null) return;
      if (!el.namespace || !el.id) return;
      games.push({
        game: {
          platform: "PC",
          title: el.title || el.id,
          namespace: el.namespace,
          offerId: el.id,
          end: end,
          image: pickImageFromKeyImages(el.keyImages),
        },
        el: el,
      });
    });
    return Promise.all(games.map(function (item) { return resolveBaseOffer(item.game, item.el); }));
  });
}

// ---------- iOS / Android ----------
function mobileFreeGames(platform) {
  // count 不能大于 10，否则接口直接 400
  var url =
    MOBILE_API +
    "?count=10&start=0&country=" + encodeURIComponent(CONFIG.mobileCountry) +
    "&locale=en-US&store=EGS&platform=" + platform;
  return getJSON(url).then(function (data) {
  var games = [];
    var seen = {};
    (function visit(value) {
      if (!value || typeof value !== "object") return;
      if (value.type === "freeGame") {
        var content = value.content || {};
        var payload = null;
        (content.purchase || []).forEach(function (p) {
          if (!payload && p && p.purchasePayload && p.purchasePayload.sandboxId && p.purchasePayload.offerId) {
            payload = p.purchasePayload;
          }
        });
        if (payload) {
          var key = payload.sandboxId + ":" + payload.offerId;
          if (!seen[key]) {
            seen[key] = true;
            games.push({
              platform: platform === "ios" ? "iOS" : "Android",
              title: content.title || value.title || payload.offerId,
              namespace: payload.sandboxId,
              offerId: payload.offerId,
              end: parseTime(content.endDate || value.endDate),
              image: findImageUrl(content, 0) || findImageUrl(value, 0),
            });
          }
        }
      }
      Object.keys(value).forEach(function (k) { visit(value[k]); });
    })(data);
    return games;
  });
}


function notify(title, subtitle, body, attach) {
  attach = attach || {};
  const opts = { title: title, subtitle: subtitle, body: body, sound: true };
  if (attach.mediaUrl) opts.attachment = { url: attach.mediaUrl };
  if (attach.openUrl) opts.action = { type: "openUrl", url: attach.openUrl };
  CTX.notify(opts);
}

function log(step, detail) {
  console.log("[Epic][" + step + "]" + (detail ? " " + detail : ""));
}

function fmtEnd(end) {
  if (!end) return "";
  var d = new Date(end);
  var pad = function (n) { return (n < 10 ? "0" : "") + n; };
  return "（截止 " + (d.getMonth() + 1) + "-" + pad(d.getDate()) + " " + pad(d.getHours()) + ":" + pad(d.getMinutes()) + "）";
}

function toBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

async function fetchImageDataURI(url) {
  if (!url) return null;
  try {
    const small = url + (url.indexOf("?") === -1 ? "?" : "&") + "w=256&quality=medium&resize=1";
    const resp = await CTX.http.get(small, { timeout: 8000 });
    if (!resp || resp.status < 200 || resp.status >= 300) throw new Error("HTTP " + (resp && resp.status));
    const buffer = await resp.arrayBuffer();
    log("小组件图", Math.round(buffer.byteLength / 1024) + "KB " + url);
    if (buffer.byteLength > 900 * 1024) { log("小组件图", "图太大，跳过内嵌"); return null; }
    const mime = /\.png(\?|$)/i.test(url) ? "image/png" : "image/jpeg";
    return "data:" + mime + ";base64," + toBase64(buffer);
  } catch (e) {
    log("小组件图失败", e.message + " " + url);
    return null;
  }
}

async function gamesWidget(games, url, upcoming) {
  const children = [
    { type: "stack", direction: "row", alignItems: "center", gap: 6, children: [
      { type: "text", text: "Epic 本周免费游戏", font: { size: "headline", weight: "bold" }, textColor: "#FFFFFF", maxLines: 1 },
      { type: "spacer" },
      { type: "text", text: VERSION, font: { size: "caption2" }, textColor: "#FFFFFF99" },
    ]},
  ];
  for (const g of games.slice(0, 3)) {
    let img = g.imgData || null;
    if (!img) { img = await fetchImageDataURI(g.image); if (img) g.imgData = img; }
    const row = {
      type: "stack", direction: "row", alignItems: "center", gap: 10,
      padding: [8, 10, 8, 10], borderRadius: 16, backgroundColor: "#FFFFFF2E", borderWidth: 1, borderColor: "#FFFFFF59",
      url: purchaseUrl([g]),
      children: [],
    };
    if (img) row.children.push({ type: "image", url: purchaseUrl([g]), src: img, width: 72, height: 40, resizeMode: "cover", borderRadius: 10 });
    row.children.push({
      type: "stack", direction: "column", alignItems: "start", gap: 2,
      children: [
        { type: "text", url: purchaseUrl([g]), text: g.title, font: { size: "subheadline", weight: "semibold" }, textColor: "#FFFFFF", maxLines: 1 },
        { type: "text", text: lockTag(g) + "[" + g.platform + "]" + fmtEnd(g.end) + " · 点图领取", font: { size: "caption1" }, textColor: "#7EE787", maxLines: 1 },
      ],
    });
    children.push(row);
  }
  if (upcoming && upcoming.length) {
    children.push({ type: "text", text: "下周预告：" + upcoming.map(function (g) { return g.title; }).join("、"),
      font: { size: "caption1" }, textColor: "#FFFFFFAA", maxLines: 2 });
  }
  const result = {
    type: "widget", children: children, gap: 8, padding: 14,
    backgroundColor: "#1A1A2E",
    refreshAfter: new Date(Date.now() + 6 * 3600 * 1000).toISOString(),
  };
  if (url) result.url = url;
  return result;
}

function widgetResult(title, lines, url) {
  const children = [
    { type: "text", text: title, font: { size: "headline", weight: "bold" }, textColor: "#FFFFFF", maxLines: 2 },
  ];
  (lines || []).forEach(function (line) {
    children.push({ type: "text", text: line, font: { size: "subheadline" }, textColor: "#FFFFFFCC", maxLines: 2 });
  });
  const result = {
    type: "widget", children: children, gap: 6, padding: 16,
    backgroundColor: "#1A1A2E",
    refreshAfter: new Date(Date.now() + 6 * 3600 * 1000).toISOString(),
  };
  if (url) result.url = url;
  return result;
}

async function main(ctx) {
  CTX = ctx;
  CONFIG = loadConfig(ctx.env || {});
  var isWidget = !!ctx.widgetFamily || (ctx.script && ctx.script.name && ctx.script.name.indexOf("小组件") !== -1);
  var manual = !ctx.cron && !isWidget;
  log("开始", "版本=" + VERSION + " 脚本=" + ((ctx.script && ctx.script.name) || "?") + " manual=" + manual + " widget=" + isWidget + " cron=" + (ctx.cron || "-"));
  log("配置", "platforms=" + CONFIG.platforms.join(",") + " country=" + CONFIG.country +
    " locale=" + CONFIG.locale + " mobileCountry=" + CONFIG.mobileCountry +
    " linkMode=" + CONFIG.linkMode + " notifyOnlyNew=" + CONFIG.notifyOnlyNew +
    " showUpcoming=" + CONFIG.showUpcoming);
  log("env", JSON.stringify(ctx.env || {}));
  if (ctx.widgetFamily) { try { var cached = JSON.parse(ctx.storage.get("epic_widget_cache") || "[]"); if (cached.length) { log("小组件缓存", cached.length + " 款"); return await gamesWidget(cached, purchaseUrl(cached), []); } } catch(e) {} }
  if (isWidget && (ctx.env || {}).WIDGET === "false") { log("跳过", "小组件显示开关关"); return widgetResult("Epic 免费游戏 " + VERSION, ["小组件已关闭，在模块参数里打开「小组件显示」"], null); }
  var games = [];
  var upcoming = [];
  var errors = [];

  if (!CONFIG.platforms.length) {
    if (!isWidget) notify("Epic 免费游戏", "三端开关都关了", "在模块参数里至少打开 PC / 移动端中的一个");
    return widgetResult("Epic 免费游戏", ["开关都关了，在模块参数里至少打开 PC / 移动端中的一个"], null);
  }

  var jobs = [];
  if (CONFIG.platforms.indexOf("pc") !== -1) {
    log("请求", "PC freeGamesPromotions country=" + CONFIG.country);
    jobs.push(pcFreeGames().then(function (g) {
        log("结果", "PC " + g.length + " 款：" + g.map(function (x) { return x.title; }).join("、"));
        games = games.concat(g);
      })
      .catch(function (e) { log("失败", "PC：" + e.message); errors.push("PC：" + e.message); }));
  }
  (ctx.widgetFamily ? [] : ["ios", "android"]).forEach(function (platform) {
    if (CONFIG.platforms.indexOf(platform) === -1) return;
    log("请求", platform + " discover country=" + CONFIG.mobileCountry);
    jobs.push(mobileFreeGames(platform).then(function (g) {
        log("结果", platform + " " + g.length + " 款：" + g.map(function (x) { return x.title; }).join("、"));
        games = games.concat(g);
      })
      .catch(function (e) {
        log("失败", platform + "：" + e.message);
        errors.push((platform === "ios" ? "iOS" : "安卓") + "：" + e.message + "（接口可能被 Cloudflare 拦）");
      }));
  });
  if (CONFIG.showUpcoming && CONFIG.platforms.indexOf("pc") !== -1) {
    jobs.push(pcFreeGames(true).then(function (g) {
        upcoming = g;
        log("预告", g.length + " 款：" + g.map(function (x) { return x.title; }).join("、"));
      })
      .catch(function (e) { log("预告失败", e.message); }));
  }
  await Promise.all(jobs);
  log("汇总", "去重前 " + games.length + " 款，错误 " + errors.length + " 条" + (errors.length ? "：" + errors.join("；") : ""));

  // 去重
  var seen = {};
  games = games.filter(function (g) {
    var key = g.namespace + ":" + g.offerId;
    if (seen[key]) return false;
    seen[key] = true;
    return true;
  });

  var order = { PC: 0, iOS: 1, Android: 2 };
  games.sort(function (a, b) { return order[a.platform] - order[b.platform]; });
  games.forEach(function (g) {
    log("游戏", lockTag(g) + "[" + g.platform + "] " + g.title + fmtEnd(g.end) +
      " ns=" + g.namespace + " offer=" + g.offerId + " image=" + (g.image || "无"));
  });

  if (!games.length) {
    if (!isWidget) notify("Epic 免费游戏", "没找到可领取的", errors.join("\n") || "本期列表为空");
    return widgetResult("Epic 免费游戏", ["没找到可领取的"].concat(errors), null);
  }

  
  var url = purchaseUrl(games);
  var fingerprint = [CONFIG.platforms.join(","), CONFIG.country, CONFIG.linkMode, CONFIG.showUpcoming].join("|") + "#" + games.map(function (g) { return g.namespace + ":" + g.offerId; }).sort().join("|");

  // 定时运行只在本期名单变化时通知，手动运行每次都通知
  if (isWidget || (!manual && CONFIG.notifyOnlyNew && ctx.storage.get(STORE_KEY) === fingerprint)) {
    log("跳过", isWidget ? "小组件运行不通知" : "本期名单未变化（notifyOnlyNew 开、定时运行），不发通知");
    log("链接", url);
    var _w = await gamesWidget(games, url, upcoming); try { ctx.storage.set("epic_widget_cache", JSON.stringify(games.slice(0,3))); } catch(e) {} return _w;
  }
  ctx.storage.set(STORE_KEY, fingerprint);

  var body = games
    .map(function (g) { return lockTag(g) + "[" + g.platform + "] " + g.title + fmtEnd(g.end); })
    .join("\n");
  if (upcoming.length) {
    body += "\n下周预告（PC）：" + upcoming.map(function (g) { return g.title; }).join("、");
  }
  if (errors.length) body += "\n⚠️ " + errors.join("；");

  if (CONFIG.linkMode === "each") {
    // PC 每款一条；iOS + 安卓合并成一条链接一个弹窗
    var mobileGames = games.filter(function (g) { return g.platform !== "PC"; });
    games.filter(function (g) { return g.platform === "PC"; }).forEach(function (g) {
      var single = purchaseUrl([g]);
      var attach = { openUrl: single, clipboard: single };
      if (g.image) attach.mediaUrl = g.image;
      log("通知", "[" + g.platform + "] " + g.title + " image=" + (g.image || "无") + " url=" + single);
      notify(
        "Epic 本周免费游戏",
        lockTag(g) + "[" + g.platform + "] " + g.title + fmtEnd(g.end),
        "点弹窗一键领取，确认总价为 0 再下单" + (errors.length ? "\n⚠️ " + errors.join("；") : ""),
        attach
      );
    });
    if (mobileGames.length) {
      var mobileUrl = purchaseUrl(mobileGames);
      var mobileCover = null;
      mobileGames.forEach(function (g) { if (!mobileCover && g.image) mobileCover = g.image; });
      var mobileAttach = { openUrl: mobileUrl, clipboard: mobileUrl };
      if (mobileCover) mobileAttach.mediaUrl = mobileCover;
      log("通知", "移动端合并 " + mobileGames.length + " 款 image=" + (mobileCover || "无") + " url=" + mobileUrl);
      notify(
        "Epic 本周免费游戏",
        "iOS+安卓共 " + mobileGames.length + " 款，点弹窗一键领取",
        mobileGames.map(function (g) { return lockTag(g) + "[" + g.platform + "] " + g.title + fmtEnd(g.end); }).join("\n") +
          "\n确认总价为 0 再下单；整单失败多半某款已入库。" +
          (errors.length ? "\n⚠️ " + errors.join("；") : ""),
        mobileAttach
      );
    }
  } else {
    body += "\n点弹窗一键领取全部，确认总价为 0 再下单；整单失败多半某款已入库。";
    var cover = null;
    games.forEach(function (g) { if (!cover && g.image) cover = g.image; });
    var attach = { openUrl: url, clipboard: url };
    if (cover) attach.mediaUrl = cover;
    log("通知", "合并 " + games.length + " 款 image=" + (cover || "无") + " url=" + url);
    notify("Epic 本周免费游戏", "共 " + games.length + " 款，点弹窗一键领取", body, attach);
  }
  log("链接", url);
  log("完成", "通知已发，小组件已返回");
  var _w = await gamesWidget(games, url, upcoming); try { ctx.storage.set("epic_widget_cache", JSON.stringify(games.slice(0,3))); } catch(e) {} return _w;
}

export default async function (ctx) {
  try { return await main(ctx); }
  catch (e) {
    return { type: "widget", backgroundColor: "#1A1A2E", padding: 16, gap: 8, children: [
      { type: "text", text: "Epic 免费游戏 " + VERSION, font: { size: "headline", weight: "bold" }, textColor: "#FFFFFF" },
      { type: "text", text: "加载失败：" + (e && e.message || e), font: { size: "caption1" }, textColor: "#FFFFFFAA", maxLines: 3 }
    ]};
  }
}
