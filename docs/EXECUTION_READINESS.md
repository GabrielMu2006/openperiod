# Execution Readiness — Round 1

> 生成：2026-10-17（Discovery / P0）。对应计划：[OPENPERIOD_EXECUTION_PLAN.md](./OPENPERIOD_EXECUTION_PLAN.md) v3.0。
> 结论先行：**P1/P3 可立即执行（待 Gate 0 批准）；P2 技术就绪，待 U2+U8 批准；P6 待 U1 备份基线 + 单独授权。** 计划本身无不可行项；发现 5 处需要修正/补充的实现细节，见“计划修正”。

## 1. 基线

| 项 | 值 |
| --- | --- |
| 分支 / commit | `main @ 28bbda7`（工作树干净，仅 `docs/` 未跟踪） |
| Node / pnpm | v24.19.0 / 11.22.0 |
| `pnpm typecheck` | ✅ 通过（exit 0） |
| `pnpm test` | ✅ 36 文件 / 182 用例全绿（~10s） |
| 迁移 journal | 0000–0013（14 条）；snapshot 仅 0000–0003（详见 UNCERTAINTY_REPORT U8） |
| 生产（只读核验） | 迁移已到 0013；无自动备份（唯一 9/21 手工 dump）；服务健康；规模 38 用户 / 13 群（详见 UNCERTAINTY_REPORT U1） |
| 数据库 | 本地 compose postgres 可用（测试用 PGlite，不依赖外部 DB） |

## 2. P1 逐项判定

| 任务 | 判定 | 证据与说明 |
| --- | --- | --- |
| T1.1 最后一节忙碌 + 服务端节次校验 | **成立** | 客户端：`components/my-schedule.tsx:245-248` 对最后一节空白格预填 `endPeriod: period + 1`（网格只渲染 `schedulePeriodCount` 行，最后一行必越界）。服务端：`src/server/schedule/validation.ts:13-14` 静态上限 16；`src/server/schedule/data.ts` 各写入函数只校验周次不校验节数；`availability/data.ts:91-93,103-105` 对越界节次 `if (!start || !end) continue` 静默跳过。**注意**：DB 层 CHECK 是静态 1..16（`schema.ts:245,283`），无法按用户作息行数约束，只能在应用层校验 `rows.length`。测试：新增 10/12/16 节用例；`validation.test.ts` 可扩展。 |
| T1.2 D2 日历代数化 | **成立，范围需修正**（见计划修正 #1） | 三处独立实现且都假设“开学日=第 1 周周一”：`common-availability.tsx:70-84`、`my-schedule.tsx:81-86`、服务端 `availability/data.ts:76-86`（`buildMemberRanges` 的 `base`/`memberBase` 直接用 startDate，非周一开学日会错位周次）。`src/config/semester.ts:15-21` `getTeachingWeek` 同样按 startDate 直减，非周一开学日在开学次周起算错周。`src/domain/calendar.ts` 必须同时服务这四处 + 提供“未开学”判定。现有测试基线：开学日均为周一（如 2026-09-07），改造后需全绿。 |
| T1.3 D4 未录入=空闲 | **成立** | `availability/data.ts:402`（`knownMembers` 过滤）、`:415`/`:492`（`commonFree` 要求 `unknownCount === 0`）、`:429-433`（`freeIntervals` 忙碌并集只取已录入成员——未录入成员本无 ranges，改法是并集覆盖全部所选成员）、`:467-469`（详情未录入返回 `free:false`）。UI：`common-availability.tsx:493,502,527,551` 四处文案。测试：`group-availability.test.ts:138-161`（AV-03 两个用例必须改写）、`:186`；组件测试 `common-availability.test.tsx` 需同步。`unknownCount` 字段保留（供标注）。 |
| T1.4 过去星期 + 网格外忙碌 | **成立** | `common-availability.tsx:378-383` 只过滤“今天已结束的区间”，当前周更早的星期仍进推荐；`:331-336` `periodIsPast` 也只标今天。网格外忙碌：`availability/data.ts:122-154` 只在**末节之后**追加钟点行（≤4 行）；**网格中间间隙**（如午间 12:10–12:50）的忙碌没有可见行——`freeIntervals` 已正确切开（AV-02），但矩阵/详情无提示。方案：过去星期=过滤+置灰；间隙忙碌=新增“间隙忙碌”提示行（实现细节属可自主决定项）。测试基建已备好：`group-availability.test.ts` 已构造午间忙碌成员（AV-02 场景）。 |
| T1.5 自定义学校事务 + 无课确认清理 | **成立** | `school-submissions/data.ts:14-48` 三段写入无事务（saveUserCustomSchedule → users.update → submission upsert）；`app/api/schedule/custom-rows/route.ts:35-41` 同样无事务。确认残留：`schedule/data.ts` 的 `createCourse`(:122-138)/`createBusyBlock`(:231-241) 不清 `semesterConfirmations`（`setSemesterConfirmedEmpty` :218-229）。取“新增课程/忙碌/导入确认时自动清除本人该学期确认”方案。导入确认路径（`src/server/imports/`）在实现时一并核查。 |
| T1.6 登录 `next` 回跳 | **成立，触点多于计划列出** | 根因：`identity-form.tsx:40` `enter()` 固定回 `/`；`app/login/page.tsx` 不读 `next`。客户端 401→`/login` 共 10 处（`import-upload.tsx:66,108`、`my-schedule.tsx:190`、`settings-panel.tsx:46,99`、`groups-dashboard.tsx:42`、`import-preview-editor.tsx:52`、`group-form.tsx:42`、`app-shell.tsx:41,74`、`common-availability.tsx:173`）；服务端 `redirect("/login")` 在 `custom-school/page.tsx:15`。**现成白名单模式可复用**：`custom-school/page.tsx:13-16` 的 `RETURN_TARGETS`。方案：新增 `src/domain` 级 `safeNext()` 白名单（仅允许站内路径），login 页 `searchParams.next` → IdentityForm prop → 各 401 处带上 `next`。测试：`login-routes.test.ts`（35 用例）+ 组件测试扩展。 |
| T1.7 安全快速项 | **成立** | 邀请码：`src/domain/groups.ts:3-7` `Math.random` 6 位（字母表 31）；改 `node:crypto` 随机、长度 10（`groups.invite_code` varchar(12) 容纳无忧，`schema.ts:178`）。加入限流：`groups/data.ts:177-204` `joinGroup` 无限流。反馈限流：`app/api/feedback/route.ts:14-25` 进程内 Map（重启失效、10k 清空）——**无需新表**：复用现有 `auth_rate_limits` 表（`schema.ts:96-100`，key/count/resetAt 通用结构，key 加 `feedback:` 前缀），零 schema 变更。CSP：`proxy.ts:4-13` 仅 HSTS/nosniff/Referrer-Policy；R1 加 `frame-ancestors 'none'`（或 XFO DENY）+ `Permissions-Policy`，并加 CSP Report-Only 观察报告（不 enforce script-src，避免 `unsafe-inline`）。 |
| T1.8 文档同步 | **成立，矛盾已实证** | README:11 / DEPLOY:5 写“0000–0010 已执行”——生产实测已到 **0013**（U1）；IMPLEMENTATION:32 写“32 套预设”（实际 109，commit c89a3d7）；IMPLEMENTATION:56 “0007–0010 尚未用于生产”已失效。按实际核验结果改写，不虚构。 |
| T1.9 测试补强 | **成立** | 上述各项均先写失败测试；PGlite 模式照 `group-availability.test.ts:28-36`（按 journal 执行全部迁移 SQL）。 |

## 3. P2 逐项判定（依赖 U2 + U8 批准）

| 任务 | 判定 | 说明 |
| --- | --- | --- |
| T2.1 ADR | 成立 | 按 U2 方案 A 落稿 `docs/adr/0001-group-time-axis.md`。 |
| T2.2 迁移 | **成立（禁用 generate，U8 已实证）** | 手写 `drizzle/0014_group_time_axis.sql`（4 个可空列）+ `_journal.json` 追加 idx=14；PGlite 全迁移测试自动覆盖；回填语句：历史群=创建者当前生效值（owner override ?? semester 行；custom 行取 owner 当前 custom 行快照）。回滚=列保留、读路径回退。 |
| T2.3 创建与读取 | 成立 | 写入点：`groups/data.ts:146-175`（createGroup 复制创建者当前设置）；读取点：`availability/data.ts:204-219`、`groups/data.ts:60-76,97-103` 改为群组字段优先、空值回落旧逻辑（仅一个版本）。 |
| T2.4 群组设置 UI/API | 成立 | 新增群主专用设置端点（非群主 403，参照 `regenerateInviteCode` 的 owner 校验模式 `groups/data.ts:238-263`）+ 变更影响预览 + 二次确认。 |
| T2.5 转让不变性 | 成立，**附带清理**（计划修正 #2） | D1 后转让天然不影响群组字段；`groups/data.ts:394-409` “自定义作息群只能转让给作息完全相同的成员”限制失去存在意义（快照已固化），按 D1 语义移除并留回归测试。 |
| T2.6 迁移演练 | 成立 | PGlite 空库+有数据两套；生产执行属 P6，单独授权。 |

## 4. P3 逐项判定（依赖 U3 批准）

| 任务 | 判定 | 说明 |
| --- | --- | --- |
| T3.1 历史 API | 成立 | 零迁移：`courses`/`busyBlocks` 按 `semesterId` 挂载，`semesters` 有 school/academicYear/semester 可分组；只读返回本人数据。 |
| T3.2 历史 UI | 成立 | “我的课表”页加只读历史区块（位置属可自主决定项）。 |
| T3.3 自定义作息保护 | 成立（按 U3 推荐 A） | `custom-rows/route.ts:22-44` 与 `school-submissions/data.ts:14-48` 在自定义学期有课程/忙碌时返回 409；注意 `submitSchoolCandidate` 是同一入口（首设向导通常无数据，不受影响）。`releaseSchoolSubmission`（SCH-03）是等义迁移、与 D3 不冲突，保留。 |
| T3.4 换学校行为 | 成立 | `updateProfile` 只改 `users.scheduleId`，从不删数据（已有语义即“保留旧数据”）；补历史入口提示与测试即可。 |

## 5. 计划修正（实现细节层面，不改变产品语义）

1. **T1.2 范围扩大**：除计划列出的文件外，`src/config/semester.ts` 的 `getTeachingWeek` 与 `availability/data.ts` 的 `buildMemberRanges`（成员周次对齐）也必须改用 `weekOneMonday` 口径，否则非周一开学日服务端算错周。验收里“任意 weekday 开学日日期正确”应同时覆盖服务端周次与前端标签。
2. **T2.5 附带移除转让限制**：`transferGroupOwnership` 中“custom 群只能转让给作息完全相同的成员”（`groups/data.ts:394-409`）在 D1 下无意义，移除之（保留测试证明转让不改时间轴）。
3. **T1.7 反馈限流复用 `auth_rate_limits` 表**：不新增表（避免 P1 触碰 schema），key 用 `feedback:<userId|hash>` 前缀。
4. **T1.5 确认清理采用“自动清除”**（而非“阻止冲突”）：新增课程/忙碌/导入确认成功时删除本人该学期 confirm 行，语义最直白、UI 无需新交互。
5. **T1.1 的 DB CHECK 无法按用户收紧**：静态 1..16 约束保留，应用层校验 `schedule.rows.length` 是唯一防线；该校验应放在数据层（`createCourse/updateCourse/createBusyBlock/updateBusyBlock` 及导入确认），而非仅 zod schema（zod 拿不到用户作息）。

## 6. 硬门禁确认

- 生产数据库写入/迁移/备份脚本安装：**无授权不执行**（P6 前单独停下，展示 SQL）。
- 生产部署：push `main` 会自动部署（CI 已核验）——**在获得 P6 授权前，所有工作只本地 commit、不 push**。
- 不可逆数据操作：本轮无删除类任务；D4 语义变更不改数据只改计算。
- 测试基线：当前全绿；若后续失败先归因再动手。

## 7. 结论

- 计划 v3.0 与当前代码吻合，无失效前提、无顺序错误；P1（T1.1–T1.9）与 P3（按 U3 推荐 A）可批准后立即执行。
- P2 技术路径清晰（U2 方案 A + U8 手写迁移），批准后执行；生产应用迁移留待 P6。
- 唯一基础设施级缺口是**生产无自动备份**（U1），它是 P6 的硬前提，建议尽早批准备份基线。
- 依赖关系：P1 不依赖任何 U 批准（Gate 0 整体批准即可）；P2 依赖 U2+U8；P3 依赖 U3；P6 依赖 U1+U6+单独授权。
