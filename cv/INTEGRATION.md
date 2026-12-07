# LabSeat 视觉接入 · CS353FZ G30

视觉模块由 G30 成员协作完成，包括 [yjcxyOrg](https://github.com/yjcxyOrg)，Git 署名为「有机层析液」。本版与课程 CV 提交 `296640bfaad9d9dc33e8a37e425e2233bf72d09e` 对齐，并增加传感桥接、合成回放和回归测试。原接口见 [CV README](README.md)。

## 课堂演示

回放只依赖 Python 3.10+ 标准库。在仓库根目录用独立 Compose 项目启动网页与 API。换一个项目名即可为下一次演示创建独立数据卷。

```bash
export LABSEAT_SENSOR_KEY="$(openssl rand -hex 24)"
export LABSEAT_SENSOR_BINDINGS='{"cv-replay-course-demo":["seat-422"]}'
export LABSEAT_DEMO_ENABLED=1
export LABSEAT_REPLAY_ENABLED=1
export LABSEAT_API_PORT=18787
export LABSEAT_WEB_PORT=18080
docker compose -p labseat-g30-replay up -d --build
python3 cv/scripts/replay_labseat.py --demo-api http://127.0.0.1:18787 \
  --walkthrough --web-base http://127.0.0.1:18080
```

命令会创建 A、B 两个课程演示账号，并打印登录学号及对应的 Web 订单链接。虚拟时钟默认从次日北京时间 09:00 开始，也可通过 `--base-time` 指定起点。数据卷与时钟属于独立演示实例。请用输出对应的演示学号在指定网页查看订单。

回放向上游状态机输入[人工标注式模拟检测框](examples/occupancy_replay.json)。A 预约公开合成布局中的 4F K 区 1 号座位并签到，短离后返回，随后经历信号中断。再次离开后，连续 15 分钟只有物品，预约在 `+949s` 释放，座位仍显示待清理，B 的预约请求被拒。确认物品移走后，B 在 `+955s` 预约成功。CV 演示配置的 15 秒占座标签与预约规则的 15 分钟离席阈值分别生效。课堂回放的两个订单均标记为演示。

```bash
python3 cv/scripts/replay_labseat.py > /tmp/labseat-replay.jsonl
```

此命令仅运行状态机并输出 JSONL。需要核对 API 的四态和释放时，运行前述 `--walkthrough` 命令。

## 复现真实模型推理

在 `cv/` 下安装依赖并下载公开 COCO 样图到临时目录。样图版权与使用条件由其资料来源决定。此项目附带可选下载链接、素材标识和跑法。[COCO 使用条款](https://cocodataset.org/dataset/termsofuse.htm)

```bash
cd cv
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements-dev.txt
python scripts/download_weights.py
curl -fL http://images.cocodataset.org/val2017/000000089648.jpg \
  -o /tmp/labseat-coco-089648.jpg
printf '%s  %s\n' 4fca67aaad67e1d0edbe7ccf837c019c774c7bf43204d7fe54abc1c28af4b953 \
  /tmp/labseat-coco-089648.jpg | shasum -a 256 -c
OMP_NUM_THREADS=4 python scripts/run_labseat_sensor.py image \
  --image /tmp/labseat-coco-089648.jpg --mode full --device cpu
python -m pytest -q
```

复现输入为 COCO val2017 图像 `000000089648.jpg`，分辨率 640×427，实测下载文件和课程工作区副本一致。在 Apple arm64 CPU、Python 3.12.16、Ultralytics 8.4.229 上，最新三路模型输出 37 个显示用检测框。其中 person 12、laptop 17、handbag 4、book 3、backpack 1，最高 person 置信度 0.9308。进程首张图计时 2276.6 ms。另一次重复测试的热帧为 316.7 和 314.0 ms，快速单路热帧约 44.5 ms。三路由 YOLO11s@960 全帧、YOLO11l@640 全帧物品、YOLO11s@960 桌面裁剪物品组成。此结果覆盖一张公开静态输入。校内视角的连续采样和准确率需要独立验证。

上游也附带 ABODA 7、9、10 三个分辨率为 720×480 的 ROI 配置。获得对应视频后，按原始说明运行 `scripts/run_demo.py`，保持该视频对应的配置和帧尺寸。项目包含 ROI 坐标和自制回放脚本，视频由数据集渠道提供。[ABODA 作者论文及下载说明](https://www.iis.sinica.edu.tw/papers/song/18968-F.pdf#page=8)

## 固定相机与预约 API

操作前在固定画面内校准每个座位和桌面 ROI。配置使用 `profile: production`、真实 `seat-…` ID，以及唯一的 `camera_id`。为正常部署设置 `LABSEAT_SENSOR_BINDINGS`，把每个可信来源限定到它实际覆盖的座位。桥接只有在指定 API 地址且设置同一个 `LABSEAT_SENSOR_KEY` 时才发送检测状态。

```bash
cd cv
python scripts/run_labseat_sensor.py camera --camera 0 \
  --config /path/to/local-calibrated-seats.json --mode fast \
  --api-base http://127.0.0.1:8787
```

`fast` 对 YOLO11s 做一次 640 输入推理，`full` 使用上游三路模型。命令采集本地 OpenCV 相机帧，每 10 秒或状态变化时发送 `{eventId, sourceId, seatId, state, timestamp}` 到 `/api/detections`。启动首帧、失联、时钟跳变和疑似低置信人员会产生 `unknown`。低亮度或低纹理的座位、桌面区域也单独进入未知，恢复后重新累积证据。普通可见遮挡仍可能影响检测，现场验证需覆盖座位与桌面完整视角。原始图片仅用于本地推理，API 接收逐席状态与采集时间。

`OCCUPIED` 同时有当前帧人物支持时产生 `person_present`，`AWAY` 和 `SEAT_HOGGING` 产生 `items_only`，连续可信的 `VACANT` 产生 `vacant`。预约规则和物品待清理状态由后端管理。课堂演示另用 `/api/demo/detections`。

## 来源与许可

G30 自有代码以 AGPL-3.0 发布。下载脚本取得的两份 Ultralytics 官方权重也遵循 AGPL-3.0，全文见 [AGPL-3.0.txt](licenses/AGPL-3.0.txt)。[Ultralytics 模型许可](https://www.ultralytics.com/license) · [v8.4.0 权重发布及校验值](https://github.com/ultralytics/assets/releases/expanded_assets/v8.4.0)

```text
85a76fe86dd8afe384648546b56a7a78580c7cb7b404fc595f97969322d502d5  weights/yolo11s.pt
9ebd0e09d59811db4b1d61e2bc6730649608b1ac47f8dd01e2da6bca7c20023f  weights/yolo11l.pt
```

在 `cv/` 下执行 `shasum -a 256 weights/*.pt` 可核对。COCO、ABODA 的图片和视频由各自数据来源提供，课堂回放附带 G30 自制的结构化检测样例。
