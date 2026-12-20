/**
 * dsh-composer-pet — 宿主半边
 *
 * 这只宠物的全部功能都在客户端半边（`lib/client.js`）。宿主半边只负责让这个包
 * 成为 cordis 树上的一行，以便 `dsh-client-modules` 扫出并加载前端产物。
 * 不注册路由、不写本地存储、不声明额外服务依赖。
 */
export const name = "dsh-composer-pet";

export function apply() {}
