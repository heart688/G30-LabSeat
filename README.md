# G30 LabSeat

LabSeat is a bilingual seat booking and attendance demo. It includes a React map and reservation UI, an Express/SQLite API, and a Python computer-vision adapter. The default dataset uses original, synthetic seat coordinates for a classroom demonstration. The app can load a layout you have permission to use.

LabSeat 是中英双语的座位预约与到场核验演示。项目包括 React 楼层选座界面、Express/SQLite 后端和 Python 视觉检测接入。公开版默认使用原创合成座位坐标，也支持部署者加载已获授权的现场数据。

Students saw every seat marked as reserved in a campus mini program, then found empty chairs and desks with belongings when they arrived. G30 built LabSeat to distinguish a reservation from observed seat availability and make releases traceable.

学生在小程序里看到座位约满，到场时却看到了空椅和只留书包的座位。G30 以此为设计起点，让预约状态、现场信号和释放记录能够互相核对。

**楼层 → 分区 → 座位 → 预约 → 签到 → 暂离／回座 → 释放**

Floor → zone → seat → booking → check-in → leave/return → release.

G30 designed the product and implemented the web app and API. The computer-vision module was contributed by Qiye Chen ([yjcxyOrg](https://github.com/yjcxyOrg)). See [G30-LabSeat on GitHub](https://github.com/heart688/G30-LabSeat).

G30 负责产品设计、前后端与预约 API，陈棋烨（[yjcxyOrg](https://github.com/yjcxyOrg)）负责 CV 模块。

[Run / 启动](#run--启动) · [Verify / 验收](#verify--验收) · [Interim report figures / 中期报告图](#interim-report-figures--中期报告图)

![Public demo seat map showing a synthetic layout and reservation controls](docs/public-seat-map.png)

*Current public demo with a synthetic seat map / 当前公开演示版的合成座位图。*

## Run / 启动

With Docker Compose installed, run the following and open [localhost](http://localhost). The API health endpoint is at [localhost/health](http://localhost/health).

安装 Docker Compose 后执行以下命令，再打开上述网页。应用启动时创建本地 SQLite 数据库。

```sh
docker compose up --build -d
```

See [deployment, custom layouts and the isolated walkthrough](DEPLOY.md), the [API reference](lab-seat-api/README.md), the [CV module](cv/README.md), and [CV integration and inference verification](cv/INTEGRATION.md).

部署、自定义授权数据和独立复现见[部署文档](DEPLOY.md)，接口与业务规则见[后端说明](lab-seat-api/README.md)，相机与模型依赖见[检测模块](cv/README.md)，配置桥接和跑推理见[视觉接入说明](cv/INTEGRATION.md)。

## Verify / 验收

```sh
npm --prefix lab-seat-api ci --ignore-scripts
npm --prefix lab-seat-api test
npm --prefix lab-seat-web ci
npm --prefix lab-seat-web run build
```

The tests use isolated SQLite databases and a controlled clock. An absence is confirmed only after continuous trusted vacancy with no check-in. After verified attendance, continuous absence can release the reservation without a no-show penalty. A seat stays unavailable for immediate use if a person or belongings remain after release.

测试使用独立 SQLite 数据库与受控时钟。只有连续可信的无人无物证据且没有签到时才核定缺席。已核验到场后持续离席可释放预约，并且不计缺席。预约结束后若仍有人或保留物品，该座位需清空后才能立即使用。

The local sign-in and fixed seat-code flow are for coursework demonstration. Production use requires an approved identity provider, authorized layouts and calibrated sensors.

课程版提供本地登录和静态座位码。正式部署需接入经批准的身份认证，并取得楼层布局与设备机位的授权。

## Interim report figures / 中期报告图

The gallery follows the figure order and numbering in the course repository’s original README.

图集沿用课程仓库中期报告原图的顺序和编号。

### Figure 2 · Visual occupancy and booking workflow / 图 2 · 视觉占用检测与预约流程

![Interim report Figure 2 showing visual evidence, seat-region matching, and booking decisions](docs/figures/Fig2_Occupancy_Pipeline-public.png)

The interim workflow uses visual observations of seat regions to inform booking decisions. The public figure uses synthetic occupancy frames and a campus schematic. The current CV engine reports `VACANT`, `OCCUPIED`, `AWAY`, and `SEAT_HOGGING`.

中期流程把检测结果关联到对应座位区域，再用于预约决策。公开图采用合成的座位观测画面与校园示意图。当前 CV 引擎输出空座 `VACANT`、有人 `OCCUPIED`、暂离 `AWAY` 和占座 `SEAT_HOGGING` 四态。

The strike in panel (c) is part of the interim design. The Figure 4 caption describes the current rule following verified check-in. 图 (c) 的缺席计次属于中期设计，期末版核实到场后的释放规则见图 4 图注。[Figure 4 / 图 4](#figure-4--identity-and-reservation-design--图-4--身份关联与预约设计)

Taiyo FUJII’s laptop photo is cropped and annotated. 笔记本照片由 Taiyo FUJII 拍摄，图中已裁剪并标注。[satellite office（COCO 000000248314）](https://www.flickr.com/photos/t_trace/428244913/) · [CC BY 2.0](https://creativecommons.org/licenses/by/2.0/)

### Figure 1 · Floor coverage and student workflow / 图 1 · 楼层覆盖与学生操作流程

![Interim report Figure 1 showing floor layouts, seat inventory, and the student booking workflow](docs/figures/Fig1_LabSeat_Overview-public.png)

The report’s floor coverage, seat counts, and student booking, tracking, and release screens. This public version uses the project’s synthetic floor schematics.

中期报告中的楼层覆盖、座位统计及预约、跟踪、释放记录界面。公开图采用项目自制的合成楼层示意。

### Figure 4 · Identity and reservation design / 图 4 · 身份关联与预约设计

![Interim report Figure 4 showing a seat observation, an example identity and reservation record, the reservation lifecycle, and the backend update interface](docs/figures/Fig4_Identity_Association.png)

The interim design proposed linking an observed seat, an identity record, and a reservation. The association panel uses a synthetic example. Current attendance verification pairs a matching seat code with a recent, trusted person-present observation for the booked seat. The CV engine reports seat occupancy alone. After verified check-in, 15 minutes of continuous absence releases the booking with zero no-show strikes.

中期设计提出将座位观察、身份记录和预约单关联。关联面板采用合成示例。当前到场核验使用预约对应的座位码，以及同一座位近期可信的有人观测。视觉模块只报告座位占用情况。签到并核实到场后，连续离席满 15 分钟会释放预约，本次不记缺席。

### Figure 3 · YOLO11n detection observations / 图 3 · YOLO11n 检测观察

![Interim report Figure 3 showing YOLO11n class AP, evaluation summaries, and COCO references for the qualitative examples](docs/figures/Fig3_Detection_Results.png)

The interim report evaluated YOLO11n on a COCO subset of indoor-related categories. The raw, merged, and weighted results use three evaluation protocols for the same model. The error bars are illustrative.

中期报告在 COCO 的室内相关类别子集上评估了 YOLO11n。原始、合并和加权结果对应同一模型的三种评估口径，误差线为示意。

Panel (d) lists the original examples and their COCO source IDs. 图 (d) 保留原检测示例的标签并标注 COCO 原图编号。[089648（person, laptop, chair, backpack）](https://s3.amazonaws.com/images.cocodataset.org/val2017/000000089648.jpg) · [455937（book）](https://s3.amazonaws.com/images.cocodataset.org/val2017/000000455937.jpg) · [224807（missed bag）](https://s3.amazonaws.com/images.cocodataset.org/val2017/000000224807.jpg)

[Original figures and captions for course members / 课程成员可查看的原始四图与图注](https://github.com/heart688/CS353FZ-17group-/blob/55d46f5dc25f7d4f8a02968532ed1aae07322f7d/README.md)

## License / 许可

G30 project source is licensed under [GNU AGPL-3.0](LICENSE). See [third-party notices](THIRD_PARTY_NOTICES.md) and [source provenance](PROVENANCE.md).
