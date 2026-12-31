// Epic 免费游戏领取链接（Loon / Egern 兼容 Loon 插件脚本）
// PC + iOS + Android 本周免费游戏 -> 合并 purchase 链接 -> 通知点开领取
// 链接构成：https://store.epicgames.com/purchase?offers=1-{namespace}-{offerId}
// 多款重复 &offers=1-...-... 拼一个链接。

// ===== 配置：优先读插件参数 $argument，没传时用默认值 =====
var ARG = {};
(function () {
  var raw = typeof $argument !== "undefined" ? $argument : null;
  if (raw && typeof raw === "object") ARG = raw;
  else if (typeof raw === "string" && raw) {
    try { ARG = JSON.parse(raw); } catch (e) {
      raw.split("&").forEach(function (pair) {
        var i = pair.indexOf("=");
        if (i > 0) ARG[decodeURIComponent(pair.slice(0, i))] = decodeURIComponent(pair.slice(i + 1));
      });
    }
  }
  // Egern 把插件参数转成环境变量时从 ctx.env 兜底读取
  try {
    var env = (typeof ctx !== "undefined" && ctx && ctx.env) || {};
    Object.keys(env).forEach(function (k) { if (ARG[k] === undefined) ARG[k] = env[k]; });
  } catch (e) {}
})();
function argBool(value, fallback) {
  if (value === undefined || value === null || value === "") return fallback;
  return value === true || value === "true" || value === 1 || value === "1";
}
function argText(value, fallback) {
  return value === undefined || value === null || value === "" ? fallback : String(value);
}
var CONFIG = {
  country: argText(ARG.country, "CN"),
  locale: argText(ARG.locale, "zh-CN"),
  mobileCountry: argText(ARG.mobileCountry, "DE"),
  linkMode: argText(ARG.linkMode, "combined"), // combined | each
  notifyOnlyNew: argBool(ARG.notifyOnlyNew, true),
  showUpcoming: argBool(ARG.showUpcoming, false),
  platforms: [
    argBool(ARG.pc, true) ? "pc" : null,
    argBool(ARG.ios, true) ? "ios" : null,
    argBool(ARG.android, true) ? "android" : null,
  ].filter(Boolean),
};
// ====================

var PC_HOSTS = [
  "https://store-site-backend-static-ipv4.ak.epicgames.com/freeGamesPromotions",
  "https://store-site-backend-static.ak.epicgames.com/freeGamesPromotions",
];
var MOBILE_API = "https://egs-platform-service.store.epicgames.com/api/v2/public/discover/home";
var STORE_KEY = "epic_free_games_last_offers_v2";

function getJSON(url) {
  return new Promise(function (resolve, reject) {
    $httpClient.get(
      {
        url: url,
        timeout: 20000,
        headers: {
          Accept: "application/json",
          "User-Agent":
            "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1",
        },
      },
      function (error, response, data) {
        if (error) return reject(new Error(String(error)));
        if (!response || response.status < 200 || response.status >= 300) {
          return reject(new Error("HTTP " + (response && response.status)));
        }
        try {
          resolve(JSON.parse(data));
        } catch (e) {
          reject(new Error("返回不是 JSON"));
        }
      }
    );
  });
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
      (((data || {}).data || {}).Catalog || {}).searchStore?.elements || [];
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
        platform: "PC",
        title: el.title || el.id,
        namespace: el.namespace,
        offerId: el.id,
        end: end,
        image: pickImageFromKeyImages(el.keyImages),
      });
    });
    return games;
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
  // Egern 原生通知：attachment.url 自动下载为图片附件，action 点开链接
  try {
    if (typeof ctx !== "undefined" && ctx && typeof ctx.notify === "function") {
      var opts = { title: title, subtitle: subtitle, body: body, sound: true };
      if (attach.mediaUrl) opts.attachment = { url: attach.mediaUrl };
      if (attach.openUrl) opts.action = { type: "openUrl", url: attach.openUrl };
      ctx.notify(opts);
      return;
    }
  } catch (e) { console.log("ctx.notify 失败，改用 $notification: " + e); }
  $notification.post(title, subtitle, body, attach);
}

function fmtEnd(end) {
  if (!end) return "";
  var d = new Date(end);
  var pad = function (n) { return (n < 10 ? "0" : "") + n; };
  return "（截止 " + (d.getMonth() + 1) + "-" + pad(d.getDate()) + " " + pad(d.getHours()) + ":" + pad(d.getMinutes()) + "）";
}

(async function () {
  var manual = !!($script && (($script.name && $script.name.indexOf("手动") !== -1) || $script.type === "generic"));
  console.log("Epic配置 platforms=" + CONFIG.platforms.join(",") + " country=" + CONFIG.country +
    " linkMode=" + CONFIG.linkMode + " notifyOnlyNew=" + CONFIG.notifyOnlyNew +
    " showUpcoming=" + CONFIG.showUpcoming + " manual=" + manual);
  var games = [];
  var upcoming = [];
  var errors = [];

  if (!CONFIG.platforms.length) {
    notify("Epic 免费游戏", "三端开关都关了", "在插件参数里至少打开 PC / iOS / 安卓中的一个");
    $done();
    return;
  }

  var jobs = [];
  if (CONFIG.platforms.indexOf("pc") !== -1) {
    jobs.push(pcFreeGames().then(function (g) { games = games.concat(g); })
      .catch(function (e) { errors.push("PC：" + e.message); }));
  }
  ["ios", "android"].forEach(function (platform) {
    if (CONFIG.platforms.indexOf(platform) === -1) return;
    jobs.push(mobileFreeGames(platform).then(function (g) { games = games.concat(g); })
      .catch(function (e) {
        errors.push((platform === "ios" ? "iOS" : "安卓") + "：" + e.message + "（接口可能被 Cloudflare 拦）");
      }));
  });
  if (CONFIG.showUpcoming && CONFIG.platforms.indexOf("pc") !== -1) {
    jobs.push(pcFreeGames(true).then(function (g) { upcoming = g; })
      .catch(function () { /* 预告拿不到不影响领取 */ }));
  }
  await Promise.all(jobs);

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

  if (!games.length) {
    notify("Epic 免费游戏", "没找到可领取的", errors.join("\n") || "本期列表为空");
    $done();
    return;
  }

  var url = purchaseUrl(games);
  var fingerprint = [CONFIG.platforms.join(","), CONFIG.country, CONFIG.linkMode, CONFIG.showUpcoming].join("|") + "#" + games.map(function (g) { return g.namespace + ":" + g.offerId; }).sort().join("|");

  // 定时运行只在本期名单变化时通知，手动运行每次都通知
  if (!manual && CONFIG.notifyOnlyNew && $persistentStore.read(STORE_KEY) === fingerprint) {
    console.log("本期名单未变化，跳过通知：" + url);
    $done();
    return;
  }
  $persistentStore.write(fingerprint, STORE_KEY);

  var body = games
    .map(function (g) { return "[" + g.platform + "] " + g.title + fmtEnd(g.end); })
    .join("\n");
  if (upcoming.length) {
    body += "\n下周预告（PC）：" + upcoming.map(function (g) { return g.title; }).join("、");
  }
  if (errors.length) body += "\n⚠️ " + errors.join("；");

  if (CONFIG.linkMode === "each") {
    games.forEach(function (g) {
      var single = purchaseUrl([g]);
      var attach = { openUrl: single, clipboard: single };
      if (g.image) attach.mediaUrl = g.image;
      console.log("发通知 [" + g.platform + "] " + g.title + " image=" + (g.image || "无"));
      notify(
        "Epic 本周免费游戏",
        "[" + g.platform + "] " + g.title + fmtEnd(g.end),
        "点弹窗一键领取，确认总价为 0 再下单" + (errors.length ? "\n⚠️ " + errors.join("；") : ""),
        attach
      );
    });
  } else {
    body += "\n点弹窗一键领取全部，确认总价为 0 再下单；整单失败多半某款已入库。";
    var cover = null;
    games.forEach(function (g) { if (!cover && g.image) cover = g.image; });
    var attach = { openUrl: url, clipboard: url };
    if (cover) attach.mediaUrl = cover;
    console.log("发通知 合并 " + games.length + " 款 image=" + (cover || "无"));
    notify("Epic 本周免费游戏", "共 " + games.length + " 款，点弹窗一键领取", body, attach);
  }
  console.log(url);
  $done();
})().catch(function (err) {
  notify("Epic 免费游戏", "脚本出错", String(err && err.message || err));
  $done();
});
