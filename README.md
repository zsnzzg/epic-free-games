# Epic 免费游戏领取

每周自动生成 Epic 本周免费游戏（PC + iOS + Android）的合并领取链接，点开确认总价为 0 再下单。

领取链接构成：

```
https://store.epicgames.com/purchase?offers=1-{namespace}-{offerId}
```

多款游戏重复 `&offers=1-...-...` 拼成一个链接，一页领全部。

## Loon / Egern 插件（推荐）

模块链接（Loon / Egern 导入这个）：

```
https://raw.githubusercontent.com/zsnzzg/epic-free-games/main/Epic%E5%85%8D%E8%B4%B9%E6%B8%B8%E6%88%8F.lpx
```

脚本链接（插件内已指向这里）：

```
https://raw.githubusercontent.com/zsnzzg/epic-free-games/main/epic-free-games.js
```

插件参数：

| 参数 | 说明 |
| --- | --- |
| PC端 / iOS端 / 安卓端 | 分别开关三端 |
| PC商店区域 | 账号是哪个区选哪个，默认 CN |
| PC商店语言 | 默认 zh-CN |
| 移动端目录区域 | 默认 DE；iOS 商店只在欧盟等地区开放，查目录别改 CN |
| 链接方式 | combined 一页领全部 / each 每款一条通知 |
| 仅名单变化时通知 | 默认开，定时检查不重复骚扰 |
| 附带下周预告 | 通知里附 PC 下周名单 |
| 定时检查时间 | cron 表达式，默认每天 23:10 |

定时脚本名单变化时弹通知，点通知打开合并领取链接（同时复制到剪贴板）；手动脚本随时可跑，每次都通知。

注意：合并单里某款已入库可能整单失败，删掉对应 `offers=` 段再试，或把链接方式改成 each。移动端接口可能被 Cloudflare 拦，通知里会标注哪端失败，PC 端不受影响。

## 电脑版脚本

```bash
python3 epic_free_claim.py            # 生成合并链接并打开浏览器
python3 epic_free_claim.py --no-open  # 只打印
python3 epic_free_claim.py --each     # 每款单独链接
python3 epic_free_claim.py --country US --locale en-US
python3 epic_free_claim.py --upcoming # PC 下周预告
```

## 油猴脚本（移动端兜底）

移动端接口直连被拦时，装 `epic_mobile_links.user.js`，在 Epic 商店页点右下角按钮，页面内请求生成 iOS + 安卓合并链接。

## 数据来源

- PC：`store-site-backend-static-ipv4.ak.epicgames.com/freeGamesPromotions`，取 `discountPercentage === 0` 且在活动窗口内的条目
- iOS / Android：`egs-platform-service.store.epicgames.com/api/v2/public/discover/home?platform=ios|android`，取 `type === "freeGame"` 条目的 `purchasePayload`

脚本只生成链接，不碰账号密码；领取需自己登录 Epic 并确认下单。
