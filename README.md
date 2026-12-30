# DotA v6.78c AI 1.4e 地图编辑器

网页在浏览器里改图并导出，不需要后端。`/api/*` 是同一套导出代码的云函数版本，给脚本或其他程序用。

“打开地图”可以读回本编辑器导出的 `.w3x` 继续修改，旧版本导出的也行。没有装备的自定义商店不会写进地图，所以读不回来。只支持本编辑器导出的地图；如果之后又用其他工具改过，那些改动会列出来，但不会保留。这个功能只在网页里有，API 没有。

## 部署到 EdgeOne Makers

### 直接上传

1. 运行 `build-upload.cmd`，生成 `dist/edgeone-upload.zip`。
2. 控制台 → 创建项目 → 直接上传，把这个 ZIP 拖进去。
3. 以后更新：重新打包，在项目里点“新建部署”再拖一次。

直接上传的项目不能改成 Git 自动部署，要自动部署得另建项目。

### 从 GitHub 导入

1. 把项目传到 GitHub 仓库（`samples/` 不用传）。
2. EdgeOne Makers 控制台 → 创建项目 → 导入 Git 仓库，选中这个仓库。
3. 根目录填 `./`（填成 `public` 的话 API 不会部署），构建命令留空，其余设置由 `edgeone.json` 提供，直接部署。以后每次推送都会自动重新部署。
4. 可选：在项目的环境变量里加 `API_KEY`，加了之后调用 API 必须带密钥。网页不受影响。

默认域名在大陆网络下只能用控制台生成的预览链接，3 小时失效。长期使用要绑定自己的域名；加速区域包含大陆时，域名要先备案。

## API

| 接口 | 作用 |
|---|---|
| `GET /api/catalog` | 可用的装备、技能、单位、商店、图标、模型，以及各项上限 |
| `POST /api/check` | 只检查，不生成地图。返回补全默认值后的 `workspace` |
| `POST /api/export` | 生成地图，返回 `size`、`sha256`、分段数 `parts` 和每段字节数 `partSize` |
| `POST /api/export?part=1` | 下载第 1 段。请求内容要和上一步完全相同 |

- EdgeOne 的云函数每个请求只有约 140 KB/s，30 秒左右会直接断开，所以地图按 1 MB 分段，按顺序拼起来就是完整地图。
- 最多同时下载 2 段，再多云函数可能返回 502。断开时状态码仍是 200，所以每段都要核对长度，不对就重试；拼完再核对 `sha256`。
- 设置了 `API_KEY` 时，请求头加 `Authorization: Bearer 你的密钥`。
- 出错时返回 `{"ok": false, "errors": ["原因"]}`。状态码 400 表示请求内容要改；500 表示生成的地图脚本没通过检查，是编辑器的问题，不会给出打不开的地图。

请求内容和网页“工作区 → 存为文件”得到的 JSON 是同一种格式，可以直接拿来用。手写时只需要写要改的部分：

```json
{
  "names": { "list": "我的DotA v1.0" },
  "units": { "n00L": { "hp": 10000 } },
  "upgrades": { "R00F": { "hp": 1000, "atk": 50 } },
  "items": {
    "I04K": { "price": 150, "desc": "auto", "build": { "orbs": [{ "base": "A09P", "params": [30] }], "active": "AIbk" } }
  },
  "newItems": [
    { "key": "sword", "name": "刷新剑", "price": 100, "build": { "stats": { "dmg": 50 }, "orbs": ["AIcb"], "active": "A02W" } },
    { "name": "终极剑", "build": { "stats": { "dmg": 200 } }, "recipe": { "parts": ["sword", "I04K"], "scroll": 300 } }
  ]
}
```

- `build` 是整体替换：没写的属性、法球、被动、主动和点数都算没有。要在原版基础上改，先从 `catalog` 里取那件装备的 `build`。
- `desc` 写 `"auto"` 会按属性生成说明。新装备不写 `desc` 也会自动生成；改原版装备不写则保留原说明。
- 新装备不写 `shop` 时，API 会自动在双方泉水旁新建一个自定义商店来卖它。网页不会自动建店，要自己在“商店”页新增并选位置。
- 自己指定商店：`"shops": [{ "key": "s1", "name": "河道商店", "spots": [[-448, -320]] }]`，新装备里写 `"shop": "s1"`。`spots` 是 1 到 8 个 `[x, y]` 坐标，不写就放在双方泉水旁；坐标范围见 `catalog` 的 `limits.bounds`。

下载脚本（Node 18 以上，存成 `get-map.mjs`，运行 `node get-map.mjs`）：

```js
import { readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";

const site = "https://你的域名", key = "";
const options = { method: "POST", body: readFileSync("dota-workspace.json"), headers: key ? { Authorization: "Bearer " + key } : {} };
const info = await (await fetch(site + "/api/export", options)).json();
if (!info.ok) throw Error(info.errors.join("\n"));
const chunks = [];
let next = 0;
async function worker() {
  while (next < info.parts) {
    const i = next++, want = Math.min(info.partSize, info.size - i * info.partSize);
    for (let tries = 1; !chunks[i]; tries++) {
      try {
        const r = await fetch(`${site}/api/export?part=${i + 1}`, options), b = Buffer.from(await r.arrayBuffer());
        if (r.ok && b.length === want) chunks[i] = b;
      } catch {}
      if (!chunks[i] && tries === 5) throw Error(`第 ${i + 1} 段下载失败`);
    }
  }
}
await Promise.all([worker(), worker()]);
const map = Buffer.concat(chunks);
if (createHash("sha256").update(map).digest("hex") !== info.sha256) throw Error("下载不完整，请重试");
writeFileSync("map.w3x", map);
```

## 本地运行

双击 `start.cmd`，打开 http://127.0.0.1:5178/ ，网页和 API 都可用。
