# 718 Cayman GT4 RS Clubsport 驾驶物理核对

## 车型与练习设定

游戏模拟赛车版 718 Cayman GT4 RS Clubsport。保时捷给出的基础规格为 3,996 cm³ 自然吸气水平对置六缸、465 N·m（6,000 rpm）、368 kW（8,300 rpm）、9,000 rpm 红线、七速 PDK 和后轮驱动。赛车技术单列有赛事 BoP 进气限制映射，未给出统一的静止起步时间或极速。作为型号参照，厂方标注的**公路版** Cayman GT4 PDK 为破百 3.9 秒、极速 302 km/h，GT4 RS 为 3.4 秒、315 km/h。[保时捷赛车技术单](https://assets.ctfassets.net/r1mi7scjbdxh/1aVul0OqY4Xd5QnntUa7Bw/d56da29d70c9831d82879dde8c708039/718_Cayman_GT4_RS_CS_ENUS.pdf) · [赛车发动机](https://newsroom.porsche.com/en/2021/products/porsche-718-cayman-gt4-rs-clubsport-la-auto-show-26461.html) · [公路版数据](https://newsroom.porsche.com/en/2021/products/porsche-718-cayman-gt4-rs-la-auto-show-26459.html)

2025 年 GT4 欧洲系列斯帕站的配重公报列出九辆同款保时捷，整车基础 BoP 质量均为 **1,375 kg**。游戏采用这个基准，加上标准车手 **85 kg**，总质量 **1,460 kg**，全圈固定。该设定对应称重口径，未另加存油质量。保时捷公布的认证空载质量为 1,330 kg。赛事公报列出配重并指明当站 BoP 文件，未附 ECU 输出曲线。[斯帕配重公报](https://www.gt4europeanseries.com/documents/notice/2702/49+STW+Bulletin+n%C2%BA07.pdf) · [斯帕 BoP 公报](https://www.gt4europeanseries.com/documents/notice/2665/01+STW+Bulletin+n%C2%BA01.pdf) · [赛事称重口径 §26.13、§28.7](https://www.gt4europeanseries.com/images/2024%20-%20GT4%20European%20Series%20-%20Sporting%20Regulations%20-%20S02.pdf)

本作练习车在高转区采用 **315 kW 的估算曲轴功率上限**。从厂方全负荷扭矩曲线出发，按转速求该功率对应的可用扭矩。低转仍可输出基础曲线上的扭矩。选择这个估值时，交叉检查了两个既有的斯帕滚动加速区间。它与齿比、传动效率和气动系数共同决定游戏表现，公开资料不足以还原某一场实车的完整设定。[车辆模型](../src/vehicle-spec.js)

## 游戏实测

使用正常踏板和自动换挡，120 Hz，干燥沥青、ABS 开、TCS 和 ESC 关。静止起步直接给全油。独立制动和滑行工况先稳速五秒，再一次性切换踏板。停车距离测到仪表首次显示零的 0.5 km/h。长直道测量一直跑到最后十秒速度变化小于 0.1 km/h。[复测程序](../tools/gt4-dynamics-audit.mjs)

| 水平直道工况 | 旧版 | 当前练习车 |
| --- | ---: | ---: |
| 静止至 100 km/h | 4.13 s | **4.26 s** |
| 100→200 km/h | 7.52 s | **8.85 s** |
| 长直道稳定极速 | 297 km/h | **282 km/h，七挡，约 7,800 rpm** |
| 100 km/h 稳速后全刹 | 33.5 m | **31.9 m，2.47 s** |
| 60 km/h 稳速后全刹 | 14.4 m | **12.9 m，1.64 s** |
| 20 km/h 稳速后全刹 | 1.85 m | **1.66 m，0.64 s** |
| 四挡松油 160→120 km/h | 405 m，10.5 s | **305 m，7.9 s** |

**加速和极速。** 发动机和离合器把扭矩传到后轮，轮胎接地力推动车身。起步时后轮可以打滑，高速时留给加速的牵引力逐渐减少。当前设置在代表性下坡（−5.76%）从 120 加到 200 km/h 用 6.48 秒，在上坡（+4.53%）从 217 加到 239 km/h 用 7.59 秒。既有斯帕记录的这两个区间约为 6.6 和 7.8 秒，测试坡度是相应路段的平均值。282 km/h 来自单独的长水平直道，在约 7 km 处由驱动力和行驶阻力自然平衡。[传动与轮胎接地实现](../src/physics.js)

**制动。** 原来已被卡钳固定的轮子仍按能自由转动的车轮求解，车速低时计算出的制动力会人为变小。旧 ABS 还会在轮速恢复后长期维持偏低的压力。现在分别求解滚动车轮和卡钳能保持抱死的车轮，ABS 在每个物理步以纵向滑移调压，停车时由静止接地承力。一次连续全刹中，200→100、100→60、60→20、20→仪表归零，平均减速度依次约为 **1.46、1.32、1.15、0.90 g**。高速有较高气动轮载和行驶阻力，末段仍有明确制动力。[车轮求解](../src/wheel-contact.js) · [ABS 调压](../src/driver-assists.js)

**赛用 Clubsport 制动对照。** Patrick Kolb 驾驶 Sorg-Rennsport 的 718 Cayman GT4 RS Clubsport 在斯帕 Les Combes 前从约 244 km/h 开始减速。车载仪表从 46.633 秒的 201 km/h 降到 47.967 秒的 134 km/h，用时 **1.33 秒**，平均减速度 **1.42 g**。逐个读取这段的 11 个连续速度样本，用相邻读数的平均速度乘以间隔再求和，得到约 **62 m**。游戏在干燥水平直道同样从 244 km/h 开始全刹，在 201→134 km/h 之间测得 **58.7 m、1.27 秒、1.50 g**。两次距离相差约 3 m。实车数字由整数仪表估算，一次约 0.13 秒的采样间隔内赛车可驶过 5–7 m。路段坡度、轮胎状况和车手施压也会影响比较。[车队原始车载](https://www.youtube.com/watch?v=x3n11lEGNQk&t=46s) · [样本与复测程序](../tools/gt4-dynamics-audit.mjs)

**从玩家输入到停车。** 以下各次测试独立稳速五秒。开始计距时按下 S，或松开稳速用的 RT 并将 LT 推满，保持到车速低于 0.01 km/h。模拟手柄经过游戏的扳机采样、滤波和 120 Hz 车辆更新。按键或杆位变化在测试起点即被采到，硬件上报时间和驾驶员反应时间另计。

| 起始速度 | 原手柄 LT | 当前手柄 LT | 当前键盘 S |
| ---: | ---: | ---: | ---: |
| 100 km/h | 32.9 m | 31.9 m | 31.9 m |
| 160 km/h | 77.1 m | 75.4 m | 75.4 m |
| 200 km/h | 114.8 m | 112.7 m | 112.7 m |

保时捷公布的赛车制动系统采用双回路、可调制动力分配、赛车 ABS 和 380 mm 钢盘。可核实的赛用资料未给出上述三档起始速度的标准停车距离。另有德国《auto motor und sport》实测**公路版** 718 Cayman GT4 RS，使用 Michelin Pilot Sport Cup 2 和碳陶刹车，从 100 km/h 到完全静止为 **32.1 m**。[保时捷赛车制动系统](https://newsroom.porsche.com/en/2021/products/porsche-718-cayman-gt4-rs-clubsport-la-auto-show-26461.html) · [北美 Sprint Challenge 赛车技术规则 §2.5](https://www.porschesprint.com/wp-content/uploads/2024/02/2024-PSCNA-PSCUW-Regulations-Part-2.3-GT4RS-CS-Technical-v4.pdf) · [公路版实测](https://www.auto-motor-und-sport.de/test/porsche-718-cayman-gt4-rs/)

**松油滑行。** 旧版在 6,000 rpm 的闭气门反拖只有约 35 N·m。现按排量、行程和平均活塞速度估算泵气与机械损失，3,000 和 6,000 rpm 时分别约为 **47 和 70 N·m**。估值参考美国 EPA 四款自然吸气汽油机的零踏板台架数据。挡位差异可直接复测，同样从 100 滑到 80 km/h，二挡约 **86 m**，三挡约 **121 m**。自动降挡时离合分离并补油，接近怠速时离合打开。实际 Clubsport 的闭气门扭矩曲线和同工况滑行距离仍缺公开测量。[EPA 发动机台架数据](https://www.epa.gov/vehicle-and-fuel-emissions-testing/combining-data-complete-engine-alpha-maps) · [反拖扭矩模型](../src/vehicle-spec.js)

**直道重刹的方向稳定性。** 干燥水平测试道，ABS 开启、ESC 关闭，在约 220 km/h 将模拟手柄向一侧拨到 30% 并保持 50 毫秒，回中 150 毫秒后踩刹。刹车期间，逐步记录到的原始摇杆、请求转角和实际前轮角均为零。下表是从踩刹到车速低于 5 km/h 前，车头相对制动起点的最大方向变化。左右镜像结果一致。[手柄重刹回归](../tests/braking-audit.test.js)

| 左扳机行程 | 修正前 | 修正后 |
| --- | ---: | ---: |
| 65% | 40.86° | 0.19° |
| 85% | 27.26° | 0.35° |
| 100% | 14.17° | 0.16° |

原轮胎曲线把小侧偏角下的侧向力斜率与峰值抓地近似按同一比例缩放。重刹把法向载荷转移到前轴后，前后轴侧向力会产生继续放大横摆的力矩。这个力矩在左右 ABS 压力仍相同时就已出现。现在每条轮胎按实际轮载计算小侧偏刚度，随轮载增长逐渐趋缓，再平滑接入已标定的过弯轮胎曲线。载荷曲线参考 Pac02，载荷和侧偏角系数是游戏标定值。Kemmel 直道约 200 km/h 的同态回放中，前轮轻打 0.1° 并回正后全刹，一秒时的横摆角速度从 8.48°/s 降至 0.02°/s，四轮全程行驶在干沥青上。[Pac02 侧偏刚度方程](https://github.com/projectchrono/chrono/blob/73dac122ecc46d01931890fa952dc23c13b7e64d/src/chrono_vehicle/wheeled_vehicle/tire/ChPac02Tire.cpp#L173-L179) · [Kemmel 回归](../tests/track-physics.test.js)

**重刹中转向。** 每个车轮根据自己的轮速和接地侧偏调节制动压力。直线制动的纵向滑移目标为 10%。全力制动且侧偏增大时，目标可降至 3.5%，为侧向力留出抓地。轻拖刹时按踏板请求减弱这项调整。两个滑移率都是本作轮胎模型的标定值。博世公布了赛车 ABS 的轮速测量、横向加速度传感器及可调滑移控制。[博世 ABS M5](https://www.bosch-motorsport.com/technology-and-innovation/product-highlights/abs-m5-kit/) · [阀控和整车回归](../tests/braking-audit.test.js)

在干燥水平路面从 160 km/h 全力制动，0.45 秒后车速为 138.6 km/h。从此刻起用 0.10 秒逐渐打入等效前轮角并保持，测量转入后 0.65 秒内速度方向的变化和平均减速度。

| 等效前轮角 | 原 ABS 行进方向变化 | 当前 ABS 行进方向变化 | 当前平均减速度 |
| ---: | ---: | ---: | ---: |
| 0° | 0.0° | 0.0° | 1.39 g |
| 3° | 9.4° | 9.9° | 1.12 g |
| 8° | 9.9° | 11.4° | 1.02 g |
| 36° | 3.3° | 7.8° | 1.26 g |

**松刹入弯。** 平地从约 67 km/h 带刹转弯的同一状态分支。松刹的第一个 8.3 ms，前轴仍有约 8.6 kN 载荷，两前轮的纵向制动力从继续全刹时的 4.5 kN 降到 1.7 kN，侧向力从 10.5 kN 增至 11.4 kN。0.2 秒后，松刹组前轴载荷回落到约 7.3 kN。60 km/h 稳速、等效前轮角 5° 和 9° 时，实际轨迹半径约为 30 m 和 22 m。打到机械满舵 36° 时，前胎侧偏超过峰值，半径约为 31 m。键盘和手柄都向这套全圈统一的轮胎和悬架模型提交踏板和方向指令。[整车回归](../tests/vehicle.test.js) · [斯帕五弯和全圈结果](spa-gt4-validation.md)

在项目目录运行以下命令可复测。

```sh
node tools/gt4-dynamics-audit.mjs
npm test
```
