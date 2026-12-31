#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Epic 免费游戏领取链接生成器（PC + iOS + Android）

原理（链接构成）：
  https://store.epicgames.com/purchase?offers=1-{namespace}-{offerId}
  - 1          = 数量
  - namespace  = 游戏的 sandbox / namespace（移动端叫 sandboxId）
  - offerId    = 该版本（PC / iOS / Android 各自独立）的 offer id
  多款拼一个链接：?offers=1-aaa-bbb&offers=1-ccc-ddd

数据来源（Epic 官方接口，无需登录）：
  PC:      store-site-backend-static-ipv4.ak.epicgames.com/freeGamesPromotions
           取 promotions.promotionalOffers 里 discountPercentage == 0
           （Epic 用 0 表示付原价的 0%，即免费）且在活动窗口内的条目
  iOS/安卓: egs-platform-service.store.epicgames.com/api/v2/public/discover/home
           ?platform=ios / android，取 type == "freeGame" 的条目，
           读 content.purchase[].purchasePayload 的 sandboxId / offerId
           注意：该接口可能被 Cloudflare 拦（403），直连失败时请用配套的
           油猴脚本 epic_mobile_links.user.js 在商店页面内生成。

用法：
  python3 epic_free_claim.py              # 生成 PC+iOS+安卓 合并链接并打开浏览器
  python3 epic_free_claim.py --no-open    # 只打印链接，不打开
  python3 epic_free_claim.py --each       # 每款单独一个链接，逐个打开
  python3 epic_free_claim.py --platforms pc,android
  python3 epic_free_claim.py --country US --locale en-US
  python3 epic_free_claim.py --upcoming   # 只列下周预告（不打开）

打开链接后需在 Epic 页面登录并点 Place Order / 下单确认（总价应为 0）。
合并链接里只要有一款已入库，整单可能失败；这时用 --each 逐个领，
或用脚本打印的单款链接跳过已领的。
"""

import argparse
import json
import sys
import urllib.error
import urllib.parse
import urllib.request
import webbrowser
from datetime import datetime, timezone

PC_API_HOSTS = [
    "https://store-site-backend-static-ipv4.ak.epicgames.com/freeGamesPromotions",
    "https://store-site-backend-static.ak.epicgames.com/freeGamesPromotions",
]
MOBILE_API = "https://egs-platform-service.store.epicgames.com/api/v2/public/discover/home"
PURCHASE_BASE = "https://store.epicgames.com/purchase"
HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
        "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
    ),
    "Accept": "application/json",
}


def fetch_json(url):
    req = urllib.request.Request(url, headers=HEADERS)
    with urllib.request.urlopen(req, timeout=25) as resp:
        return json.loads(resp.read().decode("utf-8"))


def parse_time(text):
    if not text:
        return None
    try:
        return datetime.fromisoformat(text.replace("Z", "+00:00"))
    except ValueError:
        return None


def purchase_url(offers):
    """offers: [(namespace, offer_id), ...] -> 合并领取链接"""
    query = "&".join(f"offers=1-{ns}-{oid}" for ns, oid in offers)
    return f"{PURCHASE_BASE}?{query}"


# ---------- PC ----------

def pc_free_games(country, locale, upcoming=False):
    params = urllib.parse.urlencode(
        {"locale": locale, "country": country, "allowCountries": country}
    )
    data, last_err = None, None
    for host in PC_API_HOSTS:
        try:
            data = fetch_json(f"{host}?{params}")
            break
        except Exception as exc:  # noqa: BLE001 - 换下一个镜像域名
            last_err = exc
    if data is None:
        raise RuntimeError(f"PC 接口请求失败：{last_err}")

    elements = (
        data.get("data", {}).get("Catalog", {}).get("searchStore", {}).get("elements", [])
    )
    now = datetime.now(timezone.utc)
    games = []
    for el in elements:
        promos = el.get("promotions") or {}
        groups = (
            promos.get("upcomingPromotionalOffers")
            if upcoming
            else promos.get("promotionalOffers")
        ) or []
        window = None
        for group in groups:
            for offer in group.get("promotionalOffers", []):
                if (offer.get("discountSetting") or {}).get("discountPercentage") != 0:
                    continue
                start, end = parse_time(offer.get("startDate")), parse_time(offer.get("endDate"))
                if upcoming:
                    if start and start > now:
                        window = (start, end)
                elif (not start or start <= now) and (not end or now < end):
                    window = (start, end)
                if window:
                    break
            if window:
                break
        if not window:
            continue
        if not upcoming:
            price = ((el.get("price") or {}).get("totalPrice") or {})
            if price.get("discountPrice") not in (0, None):
                continue
        namespace, offer_id = el.get("namespace"), el.get("id")
        if not namespace or not offer_id:
            continue
        slug = None
        mappings = (el.get("catalogNs") or {}).get("mappings") or el.get("offerMappings") or []
        if mappings:
            slug = mappings[0].get("pageSlug")
        games.append(
            {
                "platform": "PC",
                "title": el.get("title") or slug or offer_id,
                "namespace": namespace,
                "offer_id": offer_id,
                "end": window[1],
                "store_url": f"https://store.epicgames.com/{locale}/p/{slug}" if slug else None,
            }
        )
    return games


# ---------- iOS / Android ----------

def _walk(node):
    if isinstance(node, dict):
        yield node
        for value in node.values():
            yield from _walk(value)
    elif isinstance(node, list):
        for item in node:
            yield from _walk(item)


def mobile_free_games(platform, country, locale):
    # count 不能大于 10，否则接口直接 400
    params = urllib.parse.urlencode(
        {
            "count": 10,
            "start": 0,
            "country": country,
            "locale": locale,
            "store": "EGS",
            "platform": platform,
        }
    )
    data = fetch_json(f"{MOBILE_API}?{params}")
    games, seen = [], set()
    for node in _walk(data):
        if node.get("type") != "freeGame":
            continue
        content = node.get("content") or {}
        payload = None
        for purchase in content.get("purchase") or []:
            candidate = purchase.get("purchasePayload") or {}
            if candidate.get("sandboxId") and candidate.get("offerId"):
                payload = candidate
                break
        if not payload:
            continue
        key = (payload["sandboxId"], payload["offerId"])
        if key in seen:
            continue
        seen.add(key)
        games.append(
            {
                "platform": "iOS" if platform == "ios" else "Android",
                "title": content.get("title") or node.get("title") or payload["offerId"],
                "namespace": payload["sandboxId"],
                "offer_id": payload["offerId"],
                "end": parse_time(content.get("endDate") or node.get("endDate")),
                "store_url": None,
            }
        )
    return games


# ---------- 主流程 ----------

def main():
    parser = argparse.ArgumentParser(description="生成 Epic 本周免费游戏（PC+iOS+安卓）领取链接")
    parser.add_argument("--country", default="CN", help="PC 商店区域，默认 CN（账号是哪个区就填哪个）")
    parser.add_argument("--locale", default="zh-CN", help="PC 商店语言，默认 zh-CN")
    parser.add_argument(
        "--mobile-country",
        default="DE",
        help="移动端目录查询区域，默认 DE（iOS 商店只在欧盟等地区开放，用 DE 才能查到 iOS 版）",
    )
    parser.add_argument("--platforms", default="pc,ios,android", help="逗号分隔：pc,ios,android")
    parser.add_argument("--each", action="store_true", help="每款单独链接逐个打开（合并链接因已入库失败时用）")
    parser.add_argument("--no-open", action="store_true", help="只打印，不打开浏览器")
    parser.add_argument("--upcoming", action="store_true", help="只列 PC 下周预告，不生成领取链接")
    args = parser.parse_args()

    platforms = [p.strip().lower() for p in args.platforms.split(",") if p.strip()]
    games, errors = [], []

    if "pc" in platforms:
        try:
            games += pc_free_games(args.country, args.locale, upcoming=args.upcoming)
        except Exception as exc:  # noqa: BLE001
            errors.append(str(exc))

    if not args.upcoming:
        for platform in ("ios", "android"):
            if platform not in platforms:
                continue
            try:
                games += mobile_free_games(platform, args.mobile_country, "en-US")
            except urllib.error.HTTPError as exc:
                errors.append(
                    f"{platform} 接口被拦（HTTP {exc.code}，多为 Cloudflare）。"
                    "请改用配套油猴脚本 epic_mobile_links.user.js，"
                    "在 store.epicgames.com 页面内点按钮生成 iOS+安卓链接。"
                )
            except Exception as exc:  # noqa: BLE001
                errors.append(f"{platform} 接口请求失败：{exc}")

    # 同一 offer 去重（PC 与移动端偶尔同 id）
    unique, seen = [], set()
    for game in games:
        key = (game["namespace"], game["offer_id"])
        if key not in seen:
            seen.add(key)
            unique.append(game)
    games = unique

    for err in errors:
        print(f"[!] {err}", file=sys.stderr)

    if not games:
        print("没有找到当前可领取的免费游戏（或接口被拦，见上方提示）。")
        return 1

    print(f"本期免费游戏共 {len(games)} 款：")
    for game in games:
        end = game["end"].astimezone().strftime("%m-%d %H:%M") if game["end"] else "未知"
        single = purchase_url([(game["namespace"], game["offer_id"])])
        print(f"  [{game['platform']}] {game['title']}（截止 {end}）")
        print(f"      {single}")

    if args.upcoming:
        print("\n以上为下周预告，到期前链接领不了。")
        return 0

    if args.each:
        urls = [purchase_url([(g["namespace"], g["offer_id"])]) for g in games]
    else:
        urls = [purchase_url([(g["namespace"], g["offer_id"]) for g in games])]
        print(f"\n合并领取链接（一页领全部 {len(games)} 款）：\n  {urls[0]}")
        print("若整单失败（多半某款已入库），改用上面的单款链接，或加 --each 重跑。")

    if not args.no_open:
        for url in urls:
            webbrowser.open(url)
        print("\n已在浏览器打开，登录后确认总价为 0 再点下单。")
    return 0


if __name__ == "__main__":
    sys.exit(main())
