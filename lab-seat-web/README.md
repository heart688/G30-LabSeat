# LabSeat web

The React app provides the bilingual floor guide, seat map, bookings and check-in. See the [project README](../README.md) for the integrated application and [deployment](../DEPLOY.md) for local setup, replay, and authorized layouts.

## Local development / 本地开发

```sh
npm ci
npm run dev
npm run build
```

Vite forwards `/api` and `/health` to localhost port 8787. Set `VITE_API_BASE` at build time to use a separate API origin. Docker serves both via the same origin through nginx.

Vite 默认把 `/api` 和 `/health` 转发至本机 8787 端口。可在构建时用 `VITE_API_BASE` 指向独立 API。Docker 版通过 nginx 同源转发。

## Layout and optional media / 布局与可选素材

The default displays the original LabSeat drawing and generated test coordinates. To use the coordinates of an authorized venue, configure the [API's layout directory](../DEPLOY.md). The web app renders the effective seat positions and zones from that API. Add a venue photo or a separate facility guide if you have redistribution permission for the intended deployment.

默认展示 LabSeat 原创示意图和生成的测试座位。部署到已获授权的场地时，配置 [API 的布局目录](../DEPLOY.md)，前端按实际配置的座位坐标和区域绘图。照片与设施导览可作为独立素材，按部署范围取得授权后再使用。

For local development, put authorized images in `public/local-media/` and use the corresponding `/local-media/…` paths in `.env.local`. Restart Vite after editing that file. Git and Docker exclude this directory. A local `npm run build` copies it into `dist`, so keep that build within the intended audience.

本地开发时，把授权图片放进 `public/local-media/`，在 `.env.local` 使用对应的 `/local-media/…` 路径，并重启 Vite。Git 和 Docker 排除该目录；本地执行 `npm run build` 时，Vite 会将其复制到 `dist`，请按图片授权范围部署。

```dotenv
VITE_LABSEAT_SITE_NAME_ZH=我的学习空间
VITE_LABSEAT_SITE_NAME_EN=My Study Space
VITE_LABSEAT_PHOTO_URL=/local-media/venue.webp
VITE_LABSEAT_PHOTO_CREDIT=场地方提供 / Venue photo
VITE_LABSEAT_GUIDE_4F_URL=/local-media/floor4.webp
VITE_LABSEAT_GUIDE_5F_URL=/local-media/floor5.webp
```

For Docker, pass the same options through `build.args` on the `web` service and serve the files at the configured URLs, for example via an approved web host or a read-only mount at `/usr/share/nginx/html/local-media`. The guide images are shown when the API is using a custom layout. Empty or unavailable images leave the original artwork and coordinate map available. Vite build variables are public application configuration.

Docker 可在 `web` 服务的 `build.args` 传入相同配置，素材可由获准的网站提供，或只读挂载到 `/usr/share/nginx/html/local-media`。API 使用自定义布局时显示设施导览；未配置或加载失败时，原创插画与座位坐标图仍可用。Vite 构建变量会写入公开的前端资源。

## Public assets / 公开素材

- `public/labseat-icon.png` and the CSS study-space illustration are original LabSeat branding. / 图标和 CSS 自习空间插画为 LabSeat 原创。
- `src/data/demo/` contains generated samples. Run `node scripts/generate-demo-seats.mjs` to reproduce them. The API and the web app use matching fixtures. / 合成数据可用脚本复现；前后端采用相同座位。
- The sample guide SVG is authored in React and drawn from the synthetic coordinates. See [third-party notices](../THIRD_PARTY_NOTICES.md) for provenance and dependencies. / 示意采用 React，根据合成坐标绘制。依赖与素材来源见[第三方声明](../THIRD_PARTY_NOTICES.md)。
