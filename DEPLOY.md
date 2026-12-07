# Deployment / 部署与复现

## Local development / 本地开发

Use Node.js 22.12+ or 24. In separate terminals, install and run each app:

使用 Node.js 22.12 以上的 22.x 版本或 Node.js 24。在两个终端分别启动前后端。

```sh
npm --prefix lab-seat-api ci --ignore-scripts
npm --prefix lab-seat-api run dev
npm --prefix lab-seat-web ci
npm --prefix lab-seat-web run dev
```

Open [localhost:5173](http://localhost:5173). Vite forwards API requests to localhost port 8787 by default. Set `LABSEAT_DATA_DIR` for a separate SQLite data directory.

## Authorized layouts / 加载授权楼层数据

The default plans and seat coordinates are synthetic. To replace them, put two authorized files named `4F.json` and `5F.json` in a directory and set `LABSEAT_LAYOUT_DIR` for the API. The web app reads the effective seats and layout source from the API. A different layout should use a fresh SQLite data directory so historical seat IDs retain their original meaning.

默认楼层示意图与坐标为合成数据。把已获授权的两个文件命名为 `4F.json`、`5F.json`，将 API 的 `LABSEAT_LAYOUT_DIR` 指向该目录。Web 端从 API 获取实际配置的坐标与座位。更换布局时建议使用新的 SQLite 目录，避免旧预约的座位 ID 对应到不同位置。

```json
{
  "seats": [
    {
      "spaceId": "422",
      "spaceCode": "4K001",
      "spaceName": "1",
      "position": {"x": 10, "y": 20},
      "blocked": false
    }
  ]
}
```

Seat IDs and codes must be unique across floors. The second character of `spaceCode` determines the displayed zone. With Docker, mount the files read-only using a Compose override and set the path inside the container:

两层座位 ID 和座位码均需唯一。`spaceCode` 第二个字符表示字母区。Docker 部署可加一份 Compose 覆盖文件，把已获授权的布局以只读方式挂载。

```yaml
services:
  api:
    environment:
      LABSEAT_LAYOUT_DIR: /layout
    volumes:
      - ./authorized-layout:/layout:ro
```

The front end also supports optional, authorized media. See [front-end media configuration](lab-seat-web/README.md).

如需增加已获授权的现场素材，见[前端素材与构建配置](lab-seat-web/README.md)。

## Isolated A-to-B walkthrough / 隔离课程回放

The standard-library Python replay script exercises the real API with synthetic observations. In a dedicated local process, enable the demo and replay flags, specify a new database directory, and provide a local test sensor key. These settings must not be applied to a shared production database.

回放脚本使用 Python 标准库，将合成观测送入真实 API。需新建独立数据目录，启用演示与回放模式，并提供本地测试密钥。

```sh
labseat_replay_dir=$(mktemp -d)
export LABSEAT_SENSOR_KEY=local-course-replay
LABSEAT_DATA_DIR="$labseat_replay_dir" LABSEAT_DEMO_ENABLED=1 LABSEAT_REPLAY_ENABLED=1 \
  LABSEAT_HOST=127.0.0.1 PORT=18787 npm --prefix lab-seat-api start
```

In a second terminal:

在另一终端执行：

```sh
LABSEAT_SENSOR_KEY=local-course-replay python3 cv/scripts/replay_labseat.py \
  --demo-api http://127.0.0.1:18787 --walkthrough
```

## Live sensors / 现场设备

See the [CV module](cv/README.md) for model setup and ROI calibration. The API accepts normalized states from an authenticated bridge. Configure `LABSEAT_SENSOR_KEY`, optional `LABSEAT_SENSOR_BINDINGS`, and a separate `LABSEAT_REVIEW_KEY`. Keep the keys on the server.

模型和座位区域校准见[检测模块](cv/README.md)。API 接收可信桥接上报的规范化状态。配置 `LABSEAT_SENSOR_KEY`、可选的 `LABSEAT_SENSOR_BINDINGS` 和独立的 `LABSEAT_REVIEW_KEY`。密钥保存在服务端。
