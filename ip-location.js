// IP属地查询：iPhone UA 访问小红书/网易云主页，提取 IP 属地
const VERSION = "v1";
const UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";

function log(step, msg) { console.log("[IP属地][" + step + "] " + msg); }

async function getText(ctx, url) {
  const resp = await ctx.http.get(url, {
    timeout: 20000,
    headers: { "User-Agent": UA, "Accept-Language": "zh-CN,zh;q=0.9", "Accept": "text/html,application/xhtml+xml" }
  });
  log("请求", url + " -> " + resp.status);
  return await resp.text();
}

function pick(html, patterns) {
  for (const p of patterns) {
    const m = html.match(p);
    if (m && m[1]) return m[1].trim();
  }
  return "";
}

async function xhs(ctx, url) {
  const html = await getText(ctx, url);
  const name = pick(html, [/"nickname"\s*:\s*"([^"]+)"/, /<title>@?([^<'"]+?)(?:'s profile page| 的个人主页)/]);
  const ip = pick(html, [/"ipLocation"\s*:\s*"([^"]+)"/, /IP属地[:：]?\s*([^\s<"]+)/, /IP[:：]\s*([^\s<"]+)/]);
  log("小红书", name + " IP属地=" + (ip || "未找到") + " html长度=" + html.length);
  return { platform: "小红书", name: name || "未知", ip: ip, url: url };
}

async function ncm(ctx, url) {
  const html = await getText(ctx, url);
  const name = pick(html, [/<title>([^<]+?)的个人主页/, /"nickname"\s*:\s*"([^"]+)"/]);
  let ip = pick(html, [
    /"ipLocation"\s*:\s*"([^"]+)"/,
    /"ip_location"\s*:\s*"([^"]+)"/,
    /IP属地[:：]?\s*([^\s<"]+)/,
    /IP[:：]\s*([\u4e00-\u9fa5]+)/
  ]);
  if (!ip) {
    // 兜底：用户详情接口里找属地类字段
    const idm = url.match(/[?&]id=(\d+)/);
    if (idm) {
      try {
        const resp = await ctx.http.get("https://music.163.com/api/v1/user/detail/" + idm[1], {
          timeout: 15000, headers: { "User-Agent": UA, "Referer": "https://y.music.163.com/" }
        });
        const text = await resp.text();
        ip = pick(text, [/"ipLocation"\s*:\s*"([^"]+)"/, /"location"\s*:\s*"([^"]+)"/]);
        log("网易云接口", "status=" + resp.status + " ip=" + (ip || "未找到"));
      } catch (e) { log("网易云接口失败", e.message); }
    }
  }
  log("网易云", name + " IP属地=" + (ip || "未找到") + " html长度=" + html.length);
  if (!ip) {
    const idx = html.indexOf("IP");
    if (idx !== -1) log("网易云IP上下文", html.slice(Math.max(0, idx - 80), idx + 120).replace(/\s+/g, " "));
  }
  return { platform: "网易云", name: name || "未知", ip: ip, url: url };
}

export default async function (ctx) {
  log("开始", "版本=" + VERSION + " 脚本=" + (ctx.script && ctx.script.name));
  const env = ctx.env || {};
  const xhsUrl = env.XHS_URL || "https://xhslink.com/o/4R5ccKljW7Q";
  const ncmUrl = env.NCM_URL || "https://y.music.163.com/m/user?id=502308835";
  const results = [];
  if (env.XHS !== "false") { try { results.push(await xhs(ctx, xhsUrl)); } catch (e) { log("小红书失败", e.message); results.push({ platform: "小红书", name: "", ip: "", url: xhsUrl, error: e.message }); } }
  if (env.NCM !== "false") { try { results.push(await ncm(ctx, ncmUrl)); } catch (e) { log("网易云失败", e.message); results.push({ platform: "网易云", name: "", ip: "", url: ncmUrl, error: e.message }); } }

  const lines = results.map(r => "[" + r.platform + "] " + (r.name || "") + " IP属地：" + (r.ip || "未找到"));
  ctx.notify({
    title: "IP属地查询",
    subtitle: lines.join("；"),
    body: "点开查看小红书主页",
    sound: true,
    action: { type: "openUrl", url: xhsUrl }
  });
  log("通知", lines.join("；"));

  const children = [{ type: "text", text: "IP属地查询 " + VERSION, font: { size: "headline", weight: "bold" } }];
  for (const r of results) {
    children.push({
      type: "stack", direction: "row", spacing: 8, url: r.url,
      children: [
        { type: "text", text: "[" + r.platform + "] " + (r.name || ""), font: { size: "subheadline", weight: "semibold" } },
        { type: "text", text: "IP属地：" + (r.ip || "未找到"), font: { size: "subheadline" } }
      ]
    });
  }
  log("完成", "小组件已返回");
  return { type: "widget", children: children };
}
