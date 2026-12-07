# LabSeat API

This service handles reservations, attendance verification, trusted observations, reviews, and isolated replay. Use `npm ci --ignore-scripts`, then `npm test` or `npm run dev`. See [deployment and custom layouts](../DEPLOY.md) for English setup instructions.

本地课程项目的预约、签到、检测与复核服务。SQLite 在启动时创建或迁移，演示登录只接受学号和姓名，真实部署需接入校方身份认证。

## 本地启动与复现

```bash
npm ci --ignore-scripts
npm run dev
npm test
npm run build
```

默认端口为 8787。测试创建临时 SQLite 数据库，直接向运行中的本地 HTTP 服务发送请求，并用受控时钟瞬时走完 10 分钟与 15 分钟的业务条件。测试不会连接已有预览或校园服务。

Docker 构建和运行使用 Node 22 Bookworm slim。锁定的 `better-sqlite3` 包提供 Linux arm64 与 x64 的预编译模块。构建使用 `npm ci --ignore-scripts`，并实际查询内存数据库以核对原生模块。

| 配置 | 用途 |
| --- | --- |
| `PORT` / `LABSEAT_HOST` | HTTP 端口与绑定地址，默认 `8787` / `0.0.0.0` |
| `LABSEAT_DATA_DIR` | 持久化数据库目录，默认本项目的 `data` |
| `LABSEAT_LAYOUT_DIR` | 获授权的自定义布局目录，未设置时使用公开合成数据 |
| `LABSEAT_SENSOR_KEY` | 可信摄像头桥接密钥，未设置时关闭检测接收 |
| `LABSEAT_SENSOR_BINDINGS` | 可选 JSON 对象，从来源 ID 映射到允许上报的座位 ID 数组 |
| `LABSEAT_REVIEW_KEY` | 复核及查验清座权限，未设置时关闭管理员入口 |
| `LABSEAT_DEMO_ENABLED=1` | 开启显式演示释放入口，演示释放不计正式罚分 |
| `LABSEAT_REPLAY_ENABLED=1` | 仅与演示开关及单独的数据目录一起使用 |

回放库带有持久化模式标记。普通模式不能打开回放库，回放也不能接入已有普通预约数据。每次复现使用新的空目录。

## 预约、签到与复核

学生端接口使用 `Authorization: Bearer <token>`。座位编号填写该座位的 `spaceCode`。匹配编号表示用户声明已到这一特定座位，只有当前预约窗口内同时取得可信在座证据，系统才核实到场。

| 方法和路径 | 正文或结果 |
| --- | --- |
| `POST /api/auth/login` | `{studentId,name}`，返回本地会话 |
| `GET /api/me` | 个人预约额度、有效处罚和限制解除时间 |
| `GET /api/operations` | 当前检测、演示及回放入口的启用状态，以及布局来源 `demo` 或 `custom` |
| `GET /api/seats?floor=4F&area=ALL` | 布局预览。附 `date,startTime,endTime` 查询该时段的预约冲突及可用状态 |
| `POST /api/bookings` | `{seatId,date,startTime,endTime}` |
| `GET /api/bookings/mine` / `GET /api/bookings/:id` | 预约、实际座位名称与座位码、核验状态、复核结果和服务端可用操作 |
| `POST /api/bookings/:id/check-in` / `POST /api/bookings/:id/return` | `{seatCode}` |
| `POST /api/bookings/:id/leave` / `POST /api/bookings/:id/cancel` | `{}` |
| `POST /api/bookings/:id/review` | `{message?}`，针对已核实缺席提交复核 |
| `GET /api/reviews/pending` | 按管理员密钥查看待办，区分缺席申诉与矛盾签到 |
| `POST /api/reviews/:id/resolve` | 管理员提交 `{decision:"upheld"或"overturned", note}` |
| `POST /api/reviews/seats/:seatId/clear` | 管理员现场复核已清空后提交 `{note}`，留下记录并中断旧观测 |

管理员接口要求 `x-labseat-review-key`。申诉期间，已核实的罚分仍有效；裁定撤销后立即重算。遇到签到声明与持续可信空座矛盾时，先入人工队列。确证缺席可以裁定生效，已核实到场或正常取消的预约不能因此转为缺席。

## 规则与现场状态

- 时间全部按北京时间解释。可预订今天至随后 7 天，同一天最多允许 3 笔待用或进行中的预约，单次最长 240 分钟。同一人在重叠时段只能预约一席，同一座位不能重复预约。08:00 至 22:00 是界面快捷时段，仍可输入合法的自定义时间。
- 预约开始后，如果连续 10 分钟具有可信的无人无物证据且没有签到声明，才自动释放并计一次核实缺席。物品、未知状态、过时观测、过大的采样空档或来源变化会中断这一证据。
- 核实到场后，持续 15 分钟无人在席会释放预约。此类释放、主动取消和正常到期均不计缺席。预约结束后若现场仍有人或留有物品，座位继续锁定，不能立即启用。下一笔预约的时段到来前，可用查询仍展示其未来档期；到场时如果前一占用仍未解除，签到会明确提示待清座。可信空座观测或具备权限的现场确认才能解除留置，断流不会解除。
- 最近 7×24 小时内达到 2 次核实缺席，暂停新预约，到期或复核撤销后自动恢复。旧版演示或无法证明来源的历史释放保留在预约历史中，不继承为正式罚分。

座位字段 `monitoringState` 区分未覆盖、离线和在线。在线画面仍可能处于 `unknown`（例如遮挡）。`observationState`、`observedAt` 和 `holdReason` 分别描述最近可信信号及尚未解除的现场留置。`booking.status` 描述预约流程，`attendanceStatus` 和 `attendanceVerifiedAt` 描述到场核实。

## 可信检测与隔离回放

正常检测向 `POST /api/detections` 发送 `x-labseat-sensor-key` 和以下 JSON。来源与目标座位预先配置，事件 ID 应稳定，以便重试去重。采集时间为带时区的 RFC 3339 时间；正常入口拒绝未来、超过 120 秒或早于该座位最后证据的上报。建议每席每 10 秒提供观测，超过 30 秒的空档会中断连续证据。检测关联由服务根据采集时间和预约窗口确定。

```json
{
  "eventId": "reading-001",
  "sourceId": "lab-camera",
  "seatId": "seat-123",
  "state": "items_only",
  "timestamp": "2027-08-02T01:12:00Z"
}
```

`state` 可为 `person_present`、`items_only`、`vacant` 或 `unknown`。断流或遮挡应发 `unknown` 或停止发帧，不能等同于空座。早期的无密钥布尔接口不再接受。

`POST /api/demo/bookings/:id/release` 用学生会话提交 `{reason:"late"、"empty"或"timeout"}`，用于本地演示预约释放，不会产生正式缺席记录。需要完整演示检测时，用新的数据目录单独启动回放进程：

```bash
labseat_replay_dir=$(mktemp -d)
LABSEAT_DATA_DIR="$labseat_replay_dir" LABSEAT_DEMO_ENABLED=1 LABSEAT_REPLAY_ENABLED=1 \
  LABSEAT_HOST=127.0.0.1 PORT=18877 LABSEAT_SENSOR_KEY=local-replay-only npm start
```

回放使用 `POST /api/demo/bookings` 和 `POST /api/demo/bookings/:id/check-in`，在普通正文中另外提交 `now`。检测走 `POST /api/demo/detections`，可加 `evaluatedAt`，默认使用事件采集时间。虚拟时钟只前进；正常检测入口在该进程关闭。回放使用相同的业务等待长度和状态机，可瞬时提交跨 10 或 15 分钟的连续模拟观测。回放记录标记为演示且不会产生正式罚分。
