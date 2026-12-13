# APEXLINE · 斯帕赛车模拟器

在 7.004 公里的 Spa-Francorchamps 赛道驾驶 07 号保时捷 718 Cayman GT4 RS Clubsport，进行自由练习和个人圈速挑战。

[在线驾驶](https://mrchaofan.github.io/apexline/)

## 运行

使用 Node.js 22.12 或更新版本，在项目目录中运行以下命令，然后打开终端显示的本地地址。

```sh
npm install
npm run dev
```

`npm run build` 会生成可静态部署的 `dist/`。使用 `npm run preview` 可在本地运行构建版本。模型、纹理、字体和物理引擎均随项目提供。

## 驾驶

游戏使用一张铺满窗口的画布。首页选「开始驾驶」。比赛中按 **Esc / P**、手柄 **Start / Options**，或点右上角暂停图标可开关菜单。菜单打开时车辆和计时一起暂停。在暂停菜单的任何一页按同一快捷键都能直接回到驾驶。

驾驶界面保留档位、车速、转速、圈时和地图。操作指南、驾驶遥测、圈速记录和设置都在菜单内。关闭「设置 → 驾驶仪表」可以隐藏仪表和地图。

| 操作 | 键盘 | 标准映射手柄 |
| --- | --- | --- |
| 油门 | W | RT / R2 |
| 从首页直接给油起步 | W | RT / R2 |
| 制动，刹停后松开再按住约半秒倒车 | S | LT / L2 |
| 转向 | A / D | 左摇杆 |
| 手刹 | 空格 | A / × |
| 临时观察，松开返回驾驶视角 | ← 看左、→ 看右、↑ 看前、↓ 看后 | 右摇杆 |
| 暂停 / 返回驾驶 | Esc 或 P | Start / Options |
| 切换驾驶视角 | Tab 或 C | RB / R1 或 Y / △ |
| 就近复位（本作） | R | B / ○ |
| 菜单选择 / 调节 | 方向键，Tab / Shift+Tab 切换项目 | 十字键或左摇杆（校准时用十字键） |
| 菜单确认 / 返回上层 | Enter 或空格 / Backspace | A / × 确认，B / ○ 返回 |
| 菜单翻页 | Page Up / Page Down | LB / L1、RB / R1（单页时切换项目） |

**键盘与手柄转向**　A / D 和左摇杆共用一套前轮转角计算。正常抓地时，按住方向键和摇杆推到底的目标转角相同。40 km/h 及以下可用 36° 机械满舵，80、160、220 km/h 的目标转角分别约为 4.8°、2.0°、1.5°。每次都从当前轮角响应最新输入，松键或收杆就开始回轮。驾驶遥测会分别显示原始输入、请求转角和实际轮角。

**键盘点按**　默认「点按渐进」。轻点 A / D 修线，按住逐渐加深，趁前轮还在回正时同向再点可以接着加深。两键同时按住时，后按的方向优先，前轮先回正再转向另一侧。设置中的「快速响应」可缩短打方向和回轮的时间，两档共用相同的目标转角。

W、S 和空格分别控制油门、制动和手刹，可以组合按下。每个 120 Hz 物理步按事件时间计算输入，跨步的点按也会按实际持续时间执行。

WASD 与空格沿用《极限竞速：地平线 5》和《极品飞车：不羁》的常用驾驶键位，驾驶中两作各自的换镜头键 Tab、C 都可用。转向时间来自本作 Cayman 的驾驶测试，两款游戏的公开按键资料没有给出逐毫秒的键盘响应曲线。[地平线 5 按键](https://www.gamepressure.com/forza-horizon-5/controls-keybinds/zcf1b3) · [不羁按键](https://www.gamepressure.com/need-for-speed-unbound/controls/zf10707)

**手柄校准**　在「设置 → 手柄设置」中可对照摇杆和扳机的原始读数与校准行程，用十字键调整端点。摇杆中心死区默认 10%（可调 0–25%），满舵位置默认 100%（可调 80–100%）。默认设置下，原始摇杆推到 55% 对应一半有效行程。双扳机独立线性控制油门与制动，可同时使用。扳机起始死区默认 2%（可调 0–10%）。

**手柄转向**　左摇杆的中间行程可通过「设置 → 手柄设置 → 转向灵敏度」调整，默认 50%。校准页可预览当前杆位对应的目标前轮角。保持车速、从中位直接推到底，在 40、160、220 km/h 分别约需 0.15、0.25、0.28 秒达到目标。减小杆位会在采到变化的物理步开始回轮。

**漂移回正辅助**　在「设置」中切换，默认开启。40 km/h 及以下，键盘和手柄都可以打满方向。40–72 km/h 逐渐引入反打辅助，车尾甩出时，朝实际滑行方向按 A / D 或拨杆可更快取得额外前轮转角。关闭后，转角和响应速度仍随车速变化，侧滑和横摆退出输入计算。原地画圈可在 TCS、ESC 关闭时先打满方向，再持续给满油。[车辆侧偏与漂移运动学](https://ddl.stanford.edu/publications/conference-proceeding/controller-automated-drifting-along-complex-trajectories) · [键盘与手柄同场对照](tests/keyboard-handling.test.js) · [输入回归](tests/input.test.js)

Forza 公开介绍了手柄输入滤波，微软也以赛车为例说明如何用非线性摇杆曲线提高中心精度。本作的响应时间和角度来自 Cayman 游戏车辆的测试。[Forza 手柄滤波说明](https://support.forza.net/hc/en-us/articles/21423900676371-Forza-Motorsport-Advanced-Wheel-Tuning) · [微软 XInput 指南](https://learn.microsoft.com/en-us/windows/win32/xinput/getting-started-with-xinput#dead-zone)

左扳机按实际行程同步增加或释放刹车，右扳机从零加到全油门约需 110 毫秒，收油立即生效。一个物理步内的短按只占实际按住的那段时间。[输入回归](tests/input.test.js)

手柄回到中立再操作即可接管。暂停、复位和窗口失焦会清除待执行输入，驾驶中正在给油或转向的手柄具有优先权。支持振动的手柄与浏览器会按实际路肩接触、后轮滑移、ABS 调压和碰撞反馈，振动可以在手柄设置里关闭。

**停车和倒车**　刹停后仪表会点亮驻车图标，这时可以松开制动，坡道也一样。按 W 或踩右扳机向前起步。要倒车，刹停后松开制动，再按住 S 或左扳机约半秒。倒车时按 W 或踩右扳机可刹停，松开后再踩即可向前起步。

**带刹入弯**　在直线段重刹，开始打方向时逐渐松开手柄左扳机。键盘可在转入弯心时松开 S，跨越松键时刻的物理步只计算松键前的制动。此时前轴仍带着制动产生的额外载荷，前轮可以把更多抓地用于转向。继续滑行时，悬架回弹，前轴载荷逐步回落。

**高转起步**　在停车时同时按住 S 和 W，或按住手柄的制动与油门扳机。观察转速表，转速升高后保持油门、松开制动。自动离合接合时，后轮扭矩超过抓地极限就会空转。减小油门可帮助后轮恢复抓地。触屏也支持两个踏板同时按下。

**动力甩尾**　默认关闭 TCS 和 ESC，ABS 独立开启。运动模式在低速、大油门过弯时允许更多后轮滑转。短拉手刹可以先让车尾转起来，松手刹后用油门和反打控制滑移。设置中可分别将牵引力控制（TCS）和车身稳定控制（ESC）设为标准、运动或关闭。关闭 TCS 后，系统停止通过限扭控制后轮滑转。关闭 ESC 后，系统停止通过前轮差动制动修正横摆。ABS 有独立开关，默认开启。

## 核对转向与延迟

打开暂停菜单中的「驾驶遥测」，可查看刚才物理步的踏板、原始输入、请求与执行转向、左右前轮角、车身横摆角速度和处理延迟。面板也保留最近一次打方向的起点里程和峰值轮角，松键后仍能核对短按。例如，方向已回中时，侧滑中的车身仍可能以每秒数度继续旋转。

键盘和触屏从浏览器输入事件开始计时。对已接管的手柄，浏览器给出有效上报时间时，游戏把最新变化放回对应的物理步。缺少有效时间戳时使用首次读到变化的时间。遥测计时到该状态实际执行为止，显示器扫描另计。

「驾驶遥测」显示赛道里程、横向位置、四个轮胎各自接触的路面、沿车头朝向的局部纵坡、前后轴法向载荷，以及沿车身纵横轴分解的前轮制动力和侧向力。还可查看 ABS 正在调压的车轮、稳定控制制动、牵引力限扭、发动机扭矩与离合负载，以及左右后轮的胎面滑移速度。前进挡加速时，正的滑移速度表示胎面转得比接地点的行驶速度快。

## 车辆、赛道与视角

车辆采用 718 Cayman GT4 RS Clubsport 的公开规格。保时捷认证空载质量为 1,330 kg。练习设定采用 2025 年斯帕 GT4 欧洲系列的 1,375 kg 基础车重，加 85 kg 标准车手，以固定 1,460 kg、120 Hz 求解。四轮分别计算弹簧、压缩与回弹阻尼、防倾杆载荷转移、轮胎侧偏和纵横向联合抓地。低速转向与漂移反打都通过轮胎力改变车身运动。[斯帕配重公报](https://www.gt4europeanseries.com/documents/notice/2702/49+STW+Bulletin+n%C2%BA07.pdf)

- 轴距、车身尺寸、后轮驱动和七个前进挡取自保时捷赛车技术单。4.0 升自然吸气水平对置六缸在 6,000 rpm 输出 465 N·m，基础发动机在 8,300 rpm 输出 368 kW，最高 9,000 rpm。赛车可按赛事调整进气限制。本作练习车采用 315 kW 的估算高转功率上限，各挡齿比和传动损失也为模拟设定。静止全油门约 4.3 秒破百，100–200 km/h 约 8.8 秒，足够长的水平直道约 282 km/h。[保时捷赛车技术单](https://assets.ctfassets.net/r1mi7scjbdxh/1aVul0OqY4Xd5QnntUa7Bw/d56da29d70c9831d82879dde8c708039/718_Cayman_GT4_RS_CS_ENUS.pdf) · [保时捷发动机资料](https://newsroom.porsche.com/en/2021/products/porsche-718-cayman-gt4-rs-clubsport-la-auto-show-26461.html)
- 轮胎力作用在各自的接地点，质心静态离地约 0.45 m，轴距 2.476 m。地面对轮胎的制动力使车身俯仰，悬架运动改变每个轮胎的法向载荷。支柱速度和支撑力按当下接地法向投影，防倾杆在左右支柱之间传递等大反向的力。平路直线稳定制动时，可用「地面制动力 × 质心高度 ÷ 轴距」估算前轴增加的载荷。悬架固有频率为 2.05 Hz，压缩与回弹阻尼比分别为 0.78、0.92，前后轴防倾刚度分别为 12、8.5 kN/m。[NVIDIA 车辆建模文档](https://docs.nvidia.com/gameworks/content/gameworkslibrary/physx/guide/Manual/Vehicles.html) · [Gran Turismo 7 调校手册](https://www.gran-turismo.com/us/gt7/manual/carsettings/02)
- 干胎参考 2024 年 Porsche Sprint Challenge GT4 RS 组横滨 ADVAN A005 技术通告。前胎外径 650 mm、断面宽 273 mm、胎面宽 269 mm，后胎分别为 682、299、284 mm。滚动半径用于每个车轮的转速、滑移和扭矩计算，胎面宽用于路肩覆盖采样。练习设定采用 29 psi 热胎压，以轮载除以压力估算接地面积。[横滨轮胎技术通告](https://www.porschesprint.com/wp-content/uploads/2024/02/Yokohama-Tire-Technical-Specs-PSC-GT4-RS-Class-010124.pdf)
- 每个轮胎按路面和瞬时载荷计算抓地上限。载荷越大，可用力越大，但增幅逐渐减小。制动力和侧向力共用摩擦椭圆，滚动轮胎经过一段距离后建立侧向力。车轮抱死时，滑动摩擦沿胎面相对地面运动的反方向。轮胎侧向力曲线和悬架轮端参数为游戏标定。[Project Chrono 轮胎模型文档](https://api.projectchrono.org/wheeled_tire.html)
- 前后轴分别承受与前进空速平方成正比的下压力，再经悬架传给轮胎。在 200 km/h 时，前轴的气动下压力为 2.35 kN，后轴为 2.59 kN。上坡顶时竖向曲率会卸载，谷底会压缩悬架。前后轴气动系数是模拟估值，实际赛用翼角和车高会影响下压力。[TUM 分轴气动建模参考](https://github.com/TUMFTM/global_racetrajectory_optimization/blob/master/params/racecar.ini)
- 引擎声按 Cayman GT4 RS Clubsport 的四冲程 4.0 升水平对置六缸合成。进气和双列排气各有独立声部，音高跟随曲轴转速，负荷、升挡断扭和降挡补油跟随传动模型。[保时捷发动机资料](https://newsroom.porsche.com/en/2021/products/porsche-718-cayman-gt4-rs-clubsport-la-auto-show-26461.html)
- 发动机和飞轮共同具有转动惯量。自动离合按转速差传递扭矩，经变速箱和限滑差速器驱动后轮。车身加速度来自接地力、重力与空气动力。即使保持满油，离合吸收的扭矩暂时超过发动机输出时，转速也会下降。自动降挡时，变速箱请求补油，让发动机在离合分离期间追上新挡输入轴的转速。松油滑至怠速附近时离合分离，车辆在平地可自然滑停。
- ABS 根据每个车轮的纵向滑移和接地侧偏独立调压。全力制动入弯时，侧偏较大的轮胎更早减压，给转向留出抓地。恢复滚动后再逐步加压。手刹单独作用在后轮。[重刹入弯对比测量](docs/gt4-dynamics.md)
- Turn 10 公开说明了单点接触越过路肩时可能引起的悬架力突变，以及《Forza Motorsport》采用的多点接触。本作在路面交界处对轮胎接地区作四点采样，并按覆盖面积混合不同路面的抓地力。[Turn 10 轮胎物理说明](https://forza.net/news/forza-motorsport-drivatars-tire-physics)
- 全圈采用同一套中心线拟合规则和周期纵断面，平面来自公开测绘，高程依据控制点平滑重建，整圈高差约 104 米。WebGL、Canvas 2D 与 Rapier 使用相同的沥青、路肩、涂色区和草地三角网格。悬架射线在该网格上寻找支撑，轮胎从生成网格的连续路面求接地高度、切平面和覆盖比例。[斯帕赛道资料](https://www.spa-francorchamps.be/en/the-circuit) · [TUM 公开赛道几何对照](https://github.com/TUMFTM/racetrack-database)
- 默认追尾相机离路面 1.68 米，后距 5.90 米。纵向加速度不改变后距或视场角，镜头按车辆实际位置的路面法向和观察方向俯仰。车身和镜头使用同一插值姿态。

## 计时与赛道边界

依次通过沿线检查点并越过终点即可完成计时圈。任一轮胎仍压在白线上就算在界内。四轮全部越线后，计时器用该段实际白线、曲率、坡度和车速估算合法通过时间。有入段速度相近的干净分段时，也会比较分段用时及回场速度。

通常在回场行驶至少 25 米且满 1 秒后结算，期间减速让回的时间会计入比较。净获利超过 0.2 秒时，按估计收益四舍五入到 0.1 秒加罚。跨终点时按计时线拆分，罚时归入对应圈。驾驶画面显示含罚圈速，「圈速记录」保留实跑时间和罚时，个人最佳也按含罚成绩计算。

手动或自动复位后继续当前圈，保留用时、已通过的检查点和罚时。若复位前有尚未结算的出界，按复位前实际驶过的路段结算。复位后仍需依次驶过剩余检查点，再正向越过终点。

圈速记录与设置保存在当前浏览器中。WebGL 2 和 Canvas 2D 两种画面模式使用相同的车辆物理。

运行 `npm test` 可复测急刹、漂移反打、低速转弯、压路肩、输入设备接管、回中和镜头稳定性。

运行 `node tools/gt4-dynamics-audit.mjs` 可测加速、平路极速、连续制动曲线、不同挡位的滑行距离和定圆半径。[游戏实测、保时捷与赛事书面资料](docs/gt4-dynamics.md)

运行 `node tools/spa-corner-benchmark.mjs --strict` 可用同款保时捷的斯帕车载复测五个弯的通过速度。命令会打印每段入口、最低和出口车速，以及车身离白线最近的距离。[实车时间戳、赛道测量与验证结果](docs/spa-gt4-validation.md)

## 素材

- 赛车使用独立的 Blender 模型，按保时捷 718 Cayman GT4 RS Clubsport 的尺寸制作，以轮心对齐官方侧视图和赛道实拍，校准后窗、尾灯和后包围的外轮廓。WebGL 载入导出的 GLB。Canvas 2D 的三个驾驶视角也取自该模型，近、远追尾相机各使用 48 个实车模型朝向绘制绕车观察，保留同一套涂装、刹车灯和倒车灯。白色主体保留 07 号，开始新练习时随机组合后视镜、侧裙和尾翼饰件的颜色。可打开 Blender 源文件编辑，或在项目根目录运行 `blender -b -P tools/cayman718/build.py` 从曲面定义重新生成源文件和 GLB。[可编辑模型](models/718-cayman-gt4.blend) · [保时捷官方侧视图](https://res.cloudinary.com/dmwcbhehi/image/upload/v1/Porsche_GT4RSCS_Side_R_24109_ssof7m.png) · [实车侧面照片](https://res.cloudinary.com/dmwcbhehi/image/upload/v1/718-cayman-gt4-rs-gallery-6_tzx7kx.jpg)
- 赛道中心线源自 Tomislav Bacinger 的 f1-circuits 项目，使用 MIT 许可。[项目与原始数据](https://github.com/bacinger/f1-circuits)
- 全圈左右白线根据瓦隆公共服务部 2023 年夏季正射影像量测，并用 2025 年春季影像复核。纹理和碰撞带按这套边界生成。[测量方法与原始影像](docs/spa-gt4-validation.md) · [署名和 CC BY 4.0 许可](public/assets/track/widths-license.txt)
- 晴天空景与车身环境反射使用 Greg Zaal、Jarod Guest 的日间全景 Kloofendal 48d Partly Cloudy (Pure Sky)，由 Poly Haven 以 CC0 发布。[天空素材](https://polyhaven.com/a/kloofendal_48d_partly_cloudy_puresky)
- 地表与林木使用 Poly Haven 的 CC0 素材，包括 Niederwihl Forest、Asphalt Track、Asphalt 04、Leafy Grass、Fir Tree 01 和 Tree Small 02。[Poly Haven](https://polyhaven.com/)
- Barlow、Barlow Condensed 和 IBM Plex Mono 使用 SIL Open Font License，许可文本随字体保存在 `public/fonts/`。
