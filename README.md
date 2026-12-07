# G30 LabSeat

LabSeat is a bilingual seat booking and attendance demo. It includes a React map and reservation UI, an Express/SQLite API, and a Python computer-vision adapter. The default dataset uses original, synthetic seat coordinates for a classroom demonstration. The app can load a layout you have permission to use.

LabSeat 是中英双语的座位预约与到场核验演示。项目包括 React 楼层选座界面、Express/SQLite 后端和 Python 视觉检测接入。公开版默认使用原创合成座位坐标，也支持部署者加载已获授权的现场数据。


Students saw every seat marked as reserved in a campus mini program, then found empty chairs and desks with belongings when they arrived. G30 built LabSeat to distinguish a reservation from observed seat availability and make releases traceable.

学生在小程序里看到座位约满，到场时却看到了空椅和只留书包的座位。G30 以此为设计起点，让预约状态、现场信号和释放记录能够互相核对。

**楼层 → 分区 → 座位 → 预约 → 签到 → 暂离／回座 → 释放**

Floor → zone → seat → booking → check-in → leave/return → release.

G30 designed the product and implemented the web app and API. The computer-vision module was contributed by Qiye Chen ([yjcxyOrg](https://github.com/yjcxyOrg)). See [G30-LabSeat on GitHub](https://github.com/heart688/G30-LabSeat).

G30 负责产品设计、前后端与预约 API，陈棋烨（[yjcxyOrg](https://github.com/yjcxyOrg)）负责 CV 模块。

![Public demo seat map showing a synthetic layout and reservation controls](docs/public-seat-map.png)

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

## License / 许可

G30 project source is licensed under [GNU AGPL-3.0](LICENSE). See [third-party notices](THIRD_PARTY_NOTICES.md) and [source provenance](PROVENANCE.md).
