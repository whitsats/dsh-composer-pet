/**
 * dsh-composer-pet — 宿主半边
 *
 * 这只宠物的全部功能都在客户端半边（`lib/client.js`）。宿主半边的职责只有两件：
 *
 *   1. **让这个包成为 cordis 树上的一行** —— `dsh.client` 的前端产物是靠
 *      「宿主 Loader 的条目里有这个包」被 `dsh-client-modules` 扫出来、编进
 *      `window.__DSH_BOOT__` 的。没有宿主条目，前端产物永远不会被加载。
 *
 *   2. **接一条路由** `/composer-pet/request` —— 「＋ 新增一只」把描述与参考图
 *      发到这里，落成 `requests/<时间戳>.json`。浏览器里没有生成能力，所以
 *      这一步只是把需求**交给 agent**：它读文件、生成素材、重建插件。
 *
 * 三条纪律（沿用生态里被事故验证过的形状）：
 *   1. `apply()` 绝不抛错 —— 同步抛错会让该条目的 fiber 失败，启动审计会把它
 *      报成「Failed to load plugins」。这里全程 try/catch，失败只告警一次。
 *   2. `inject` 只声明确定存在的服务 —— 声明一个从未被 provide 的服务会让
 *      fiber 停在 PENDING，从而拖累整棵插件树。这里只要 `webServer`。
 *   3. 不打日志噪音 —— 加载成功不值得写一行日志。
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

export const name = "dsh-composer-pet";
export const inject = ["webServer"];

const REQUEST_PATH = "/composer-pet/request";
const MAX_BODY = 12 * 1024 * 1024; // 参考图按 data URL 传，给足余量

function packageRoot() {
  return dirname(fileURLToPath(import.meta.url));
}

function readBody(request) {
  return new Promise((resolve) => {
    const chunks = [];
    let bytes = 0;
    request.on("data", (chunk) => {
      bytes += chunk.length;
      if (bytes > MAX_BODY) {
        request.destroy();
        resolve(null);
        return;
      }
      chunks.push(chunk);
    });
    request.on("end", () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch {
        resolve(null);
      }
    });
    request.on("error", () => resolve(null));
  });
}

function sendJson(response, status, value) {
  const body = JSON.stringify(value);
  response.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store"
  });
  response.end(body);
}

export function apply(ctx) {
  const log = (message) => {
    try {
      ctx.logger?.warn?.(`composer-pet: ${message}`);
    } catch {
      /* 日志本身出问题也不该影响启动 */
    }
  };

  try {
    const web = ctx.get ? ctx.get("webServer") : ctx.webServer;
    if (!web || typeof web.register !== "function") return;

    const handler = async (request, response) => {
      try {
        if (request.method !== "POST") {
          sendJson(response, 405, { ok: false, error: "use POST" });
          return;
        }
        const body = await readBody(request);
        if (body === null) {
          sendJson(response, 400, { ok: false, error: "bad json or too large" });
          return;
        }

        /*
         * 诊断通道：前端把"它实际看到的 DOM 结构"发过来，落成 diag/<时间戳>.json。
         *
         * 这是被逼出来的 —— 队列条那种宿主布局问题，光看打包产物里的 JSX/CSS
         * 猜不出来（属性名、层级、相对位置都可能和想象的不同）。让插件在**真界面**
         * 里量一次，比来回猜快得多。
         */
        if (body.kind === "diag") {
          const id = new Date().toISOString().replace(/[:.]/g, "-");
          const dir = join(packageRoot(), "diag");
          mkdirSync(dir, { recursive: true });
          writeFileSync(
            join(dir, `${id}.json`),
            JSON.stringify({ id, at: new Date().toISOString(), dump: body.dump ?? null }, null, 2),
            "utf8"
          );
          sendJson(response, 200, { ok: true, id });
          return;
        }

        const description = typeof body.description === "string" ? body.description.slice(0, 4000) : "";
        const image = typeof body.image === "string" && body.image.startsWith("data:image/")
          ? body.image
          : null;
        if (!description.trim() && image === null) {
          sendJson(response, 400, { ok: false, error: "empty request" });
          return;
        }
        const id = new Date().toISOString().replace(/[:.]/g, "-");
        const dir = join(packageRoot(), "requests");
        mkdirSync(dir, { recursive: true });
        writeFileSync(
          join(dir, `${id}.json`),
          JSON.stringify({ id, at: new Date().toISOString(), description, image }, null, 2),
          "utf8"
        );
        sendJson(response, 200, { ok: true, id });
      } catch (error) {
        try {
          sendJson(response, 500, { ok: false, error: String(error?.message ?? error) });
        } catch {
          /* 响应已经发出去就算了 */
        }
      }
    };

    ctx.effect(() => web.register({ kind: "exact", path: REQUEST_PATH, handler }));
  } catch (error) {
    log(`request route skipped: ${String(error?.message ?? error)}`);
  }
}
