# OpenPeriod 执行计划 v3.0（Round 1）

> 状态：**待 Discovery 批准**。D1–D4 已确认；U1–U9 待 agent 评估并汇报；D5 属于 U1。  
> 适用：本轮所有代码修改、迁移准备、测试和交接。  
> 证据与背景：[OPENPERIOD_REMEDIATION_PLAN.md](./OPENPERIOD_REMEDIATION_PLAN.md)（v1.1，保留逐条复核和证据）。  
> 数据安全：生产环境有真实用户。任何生产写操作必须先备份、展示 SQL、取得明确授权；默认只做只读核验。

---

## 0. 这份计划解决什么

这份计划把上一轮审查和你的产品决策，收敛成**一个“先自主评估不确定项 → 一次批准 → 连续执行 → 危险操作前停下”的执行队列**。

它保证的是：

- D1–D4 已固定，不需要你临时拍板产品语义。
- 对目前不确定的事项（U1–U9），agent 会自主寻找评估方法、形成证据和选项，写成 `docs/UNCERTAINTY_REPORT.md`，向你汇报；**你批准后才执行**。
- 每个任务都有文件范围、步骤、验收和测试，不需要 agent 猜“做到哪算完”。
- 批准后按 P1–P5 连续执行；生产迁移/部署/备份/密钥等仍有单独硬门禁。
- agent 会在 `docs/EXECUTION_STATE.md` 记录进度；上下文丢失、换 agent、隔天继续都能恢复。
- 本轮有明确的“完成”定义；不会无限扩展成全站重构。

它不能保证的是：

- **不能保证无需批准。** 不确定项的评估报告需要你批准一次；未批准前不会执行 U 相关改动。
- **不能保证生产迁移/部署无需授权。** 生产数据库迁移、部署、备份恢复、服务器/密钥访问是硬门禁；没有授权，agent 只能完成代码、测试、迁移脚本和交接，不能宣称“已上线”。
- **不能保证一次对话内完成所有代码。** 计划用状态文件和分阶段提交支持跨会话续跑。

---

## 1. 本轮范围与完成定义

### 1.1 本轮做什么（Round 1）

| 阶段 | 内容 | 是否改 schema | 是否需生产授权 |
| --- | --- | --- | --- |
| P0 | 只读复核、基线测试、U1–U9 评估、写 `UNCERTAINTY_REPORT.md` | 否 | 只读需要 |
| P1 | 代码级正确性/安全修复（最后一节、节次校验、D2、D4、过去星期、网格外忙碌、回跳、限流、CSP） | 否 | 否（本地/预发布） |
| P2 | 群组自有时间轴（D1）：字段、回填、群组设置、转让不变性 | 是 | 迁移需要 |
| P3 | 旧数据保留与历史课表（D3）；自定义作息变更保护 | 否（R1 用现有 semesters/courses） | 否 |
| P4 | 健康检查、CI、文档与运维基线 | 否 | 部署需要 |
| P5 | 全量验证、交接报告 | 否 | 否 |
| P6 | 生产迁移/部署/验收 | 是（应用 P2 迁移） | 是 |

> P0 不写业务代码；P1–P5 在 owner 批准 `UNCERTAINTY_REPORT.md` 后执行。P2/P6 的生产写操作仍有单独 Gate。

### 1.2 本轮不做什么

以下明确不在 Round 1，避免范围膨胀：

- 完整 `terms` 表/新学期切换器（D3 的历史视图先用现有 `semesters` 实现；完整学期模型放 Round 2）。
- 全面 RSC 重写、全面 N+1 重构、`next/link` 全量替换（只做低风险局部，若时间允许）。
- 管理后台分页/审计日志/2FA（Round 2）。
- 数据导出、账号注销、隐私政策页面（Round 2，取决于运营范围）。
- 109 套预设迁数据库、预设审核工作台。
- 通知/ICS/二维码/分享卡片等增长功能。
- 删除死表、删除历史列、清空任何用户数据。
- 修改生产数据以“清理疑似测试数据”。

### 1.3 本轮完成定义（Definition of Done）

全部满足才算 Round 1 完成：

- [ ] P1 全部任务完成，`pnpm typecheck`、`pnpm test` 通过。
- [ ] P2 迁移已写、在 PGlite/预发布演练通过；如获授权，已在生产应用并验证；未获授权则明确标记“待生产执行”。
- [ ] 群组时间轴只由群组设置改变；群主个人设置/转让不影响群组，有回归测试。
- [ ] D2：任意 weekday 开学日都能正确显示日期；开学日前标“未开学”。
- [ ] D4：未录入成员在 `freeCount`/`commonFree`/`freeIntervals`/详情中都按空闲；旧 AV-03 测试已更新；UI 标注“含 N 位未录入”。
- [ ] D3：换学校后旧课程仍可在历史视图查看，不自动重映射、不删除。
- [ ] 最后一节忙碌、服务端节次越界、过去星期、网格外忙碌有回归测试。
- [ ] 登录 `next` 回跳 `/join/CODE`、`/import`、`/settings` 有测试。
- [ ] CSP/frame headers、邀请码随机/限流、反馈持久限流有测试。
- [ ] `docs/UNCERTAINTY_REPORT.md` 已提交并经 owner 批准；`docs/EXECUTION_STATE.md`、`docs/EXECUTION_REPORT.md` 完整；所有未完成项/风险有记录。
- [ ] 没有未隔离的生产写操作；没有删除用户数据。

如果 P6 未获授权，完成定义自动降级为“代码、迁移脚本、预发布验证、交接完成”，不能写“已上线”。

---

## 2. 已固定决策、可自主决定项与不确定项

### 2.1 已固定（D1–D4）

| 编号 | 决策 | 固定值 |
| --- | --- | --- |
| D1 | 群组时间轴 | 群组自有 `start_date/week_count/timezone/schedule_snapshot`；创建时复制创建者当前设置；只有群主可显式修改群组设置；群主个人设置/转让不影响群组 |
| D2 | 开学日 | 不强制周一；第 1 周 = 包含开学日的自然周（周一–周日）；开学日前标“未开学” |
| D3 | 换学校/自定义作息 | 保留旧数据，不自动重映射；历史课表/学期只读查看；新学校只影响新导入/新课程 |
| D4 | 未录入成员 | 视为空闲；UI 标注“含 N 位未录入”；严格模式放到 U5 评估 |

### 2.2 可自主决定（不需要批准）

这些不改变数据/产品语义，agent 可以直接做并记录：

- 文件/模块划分、测试组织、状态/报告文件格式。
- 历史视图、群组设置入口在现有页面内的具体位置（不改变信息架构）。
- 不改变语义的文案措辞、日志、注释。
- 已明确 out-of-scope 的事项不做；记录到 Round 2。
- 符合 D1–D4 的实现细节（字段名、函数名、内部 DTO）。
- 不影响布局/测试的视觉微调；影响布局的视觉问题记录，不阻塞。

### 2.3 不确定项（U1–U9：必须评估 + 汇报 + 批准）

以下事项**不能**由 agent 直接按默认值执行。agent 要自主寻找评估方法，写成报告，向 owner 汇报；owner 批准后才执行。

| ID | 不确定事项 | 为什么不确定 | 建议的评估方法 | 影响 |
| --- | --- | --- | --- | --- |
| U1 | 生产迁移/备份/健康状态（D5） | 所有者不清楚；仓库文档只到 0010，代码到 0013 | 只读 DB 查询 `drizzle.__drizzle_migrations`/关键表；服务器 `docker compose ps`、cron、备份目录、云控制台；查部署记录 | P2/P6 是否能执行；是否需要先补迁移/备份 |
| U2 | 群组时间轴的实现方案 | 快照列、作息版本表、持久化真实钟点各有成本/风险 | 代码审计 + PGlite 小原型 + 迁移/查询/回滚成本对比 | P2 的数据模型和迁移风险 |
| U3 | D3 自定义作息的历史/版本策略 | R1 直接拒绝修改，还是现在就做版本表 | 评估用户影响、数据风险、实现成本；PGlite 原型 | P3 的行为和范围 |
| U4 | 学期模型的范围/时点 | 完整 `terms` 表可能超出 R1 | 代码审计、依赖图、工作量/风险评估 | Round 1 是否扩展、Round 2 计划 |
| U5 | D4 严格模式是否现在做 | 未录入=空闲会降低确定性 | 评估 UI/数据/测试成本，给出“现在做/Round 2 做”建议 | P1/P3 的范围 |
| U6 | 生产上线/回滚方案 | 需要备份、迁移窗口、部署路径 | 结合 U1 评估维护窗口、备份、回滚、验收清单 | P6 是否可执行 |
| U7 | N+1/RSC/管理后台等优先级 | 当前没有规模和性能数据 | 只读聚合群组规模；本地基准/查询计数；bundle 分析 | Round 2 优先级，不进入 R1 |
| U8 | Drizzle snapshot 缺失的迁移流程 | 0004–0006 无 snapshot，不能盲目 generate | 审计 journal/snapshot；在临时分支尝试 generate；设计人工 SQL + journal 流程 | P2 迁移是否安全 |
| U9 | 运营范围与合规 | 不清楚公开注册还是小范围使用 | 评估隐私政策、导出、注销、内容合规的必要性/成本 | Round 2 范围，不进入 R1 |

> U1、U2、U3、U6 是 P2/P6 的前置；U4/U5/U7/U8/U9 可以先评估，不阻塞 P1，但会影响后续范围。

### 2.4 评估与批准协议

**Discovery 阶段规则：**

- agent 可以：只读查生产、在临时 worktree/分支做 PGlite 原型、跑基准/查询计数、读代码和文档、做成本/风险对比。
- agent 不可以：写生产、改主工作树业务代码、执行迁移、部署、删除数据。
- 评估完成后写 `docs/UNCERTAINTY_REPORT.md`，然后**停止，向 owner 汇报，等待批准**。
- 批准可以是“全部按推荐执行”，也可以逐项选择；agent 只执行被批准的部分。
- 未批准前，不实现 U 相关改动；可以完成不依赖 U 的只读/文档工作。
- 如果 owner 不回复，保持停止；不要用默认值偷偷执行 U。

**`UNCERTAINTY_REPORT.md` 模板：**

```md
# Uncertainty Report — Round 1

## U1 生产迁移/备份/健康
- 问题：
- 我尝试的评估方法：
- 证据（命令/查询结果/截图，不含密钥）：
- 选项 A/B/C（成本、风险、收益）：
- 推荐：
- 需要 owner 批准/提供什么：

## U2 群组时间轴实现
...

## 汇总
| ID | 推荐 | 是否阻塞 P1/P2/P3/P6 | 需要 owner 做什么 |
| --- | --- | --- | --- |
```

### 2.5 批准后的硬门禁（仍必须停）

即使 U 已批准，以下操作仍需单独停下：

1. 生产数据库写入/迁移/备份恢复，但没有明确授权或没有可恢复备份。
2. 生产部署/密钥/服务器访问，但没有授权。
3. 发现会导致不可逆数据丢失的冲突。
4. 发现 D1–D4 在实现上不可行，必须改变产品语义。
5. 测试基线失败且无法判断是否是环境问题。

---

## 3. 执行协议

### 3.1 状态文件

每个任务开始/结束时更新 `docs/EXECUTION_STATE.md`：

```md
# Execution State
Round: R1
Current phase: P1
Current task: T1.2
Status: in_progress | done | blocked
Last commit: <sha or none>
Tests: <command + result>
Blockers: <none or exact>
Decisions used: <D1-D4 / defaults>
Next: <next task id>
Updated: <ISO timestamp>
```

### 3.2 提交策略

- 允许在**当前分支**做本地 commit；不要 push、不要部署、不要重写历史。
- 每个任务或每个阶段至少一个 commit；commit message 用 `fix:`/`feat:`/`docs:`/`test:` 前缀。
- 不把 `.env`、密钥、生产数据、构建产物提交。
- 不因为“提交历史不好看”而 rebase/squash 已存在的用户提交。

### 3.3 测试策略

- 先写失败测试，再改代码。
- 数据层改动用 PGlite + 全部迁移；参考 `src/server/availability/group-availability.test.ts` 的模式。
- 每阶段结束运行：`pnpm typecheck`、`pnpm test`；涉及构建时 `pnpm build`。
- 不跳过失败测试、不删除测试、不放宽断言来“通过”。
- 生产/预发布验证只读或经授权。

### 3.4 阶段 Gate

每个阶段结束必须：

- 更新 `EXECUTION_STATE.md`；
- 写阶段小结（改了什么、测试结果、风险、未做项）；
- 通过该阶段 Acceptance；
- **Gate 0 是批准门**：报告未获 owner 批准前，不进入 P1；
- 如果是 P2/P6，先过数据 Gate（备份、SQL 审阅、授权）。

---

## 4. 阶段与任务

### P0：只读复核、不确定项评估与批准（不改业务代码）

| ID | 任务 | 步骤 | 验收 |
| --- | --- | --- | --- |
| T0.1 | 读取与基线 | 读 AGENTS/README/IMPLEMENTATION/DEPLOY/本计划；`git status`；`git log -5`；记录 Node/pnpm | 状态文件有基线 |
| T0.2 | 技术复核 | 对 P1/P2 任务逐条对照代码，确认前提仍成立；把不成立/需调整写入 `EXECUTION_READINESS.md` | 每个任务有“成立/需调整/不可行” |
| T0.3 | 基线测试 | `pnpm typecheck`、`pnpm test`；记录失败项 | 失败项有归因，不修代码 |
| T0.4 | 生产只读核验（U1） | 如获授权，按 `OPENPERIOD_REMEDIATION_PLAN.md` 附录 C 查迁移/备份/健康；否则列出需要 owner 提供的最小访问方式 | 有记录；无写操作 |
| T0.5 | 不确定项评估（U1–U9） | 按 2.3 的方法逐项评估：只读查询、PGlite/临时 worktree 原型、基准、代码审计、成本/风险对比；写 `UNCERTAINTY_REPORT.md` | 每项有证据、选项、推荐；不改主工作树业务代码 |
| T0.6 | 报告与批准请求 | 更新 `EXECUTION_READINESS.md`、`EXECUTION_STATE.md`；把报告发给 owner，列出需要批准/提供的项 | 报告完整；明确“等待批准” |

**Gate 0：** `UNCERTAINTY_REPORT.md` + `EXECUTION_READINESS.md` 完成；**停止，等待 owner 批准 U 项**。批准前不进入 P1；如果 owner 只批准部分 U，只执行被批准且不依赖未批准项的 P1 任务。

### P1：代码级正确性与安全（不改 schema）

**前提：** Gate 0 已获 owner 批准；如果只批准部分 U，只执行被批准且不依赖未批准项的 P1 任务。

| ID | 任务 | 主要文件 | 验收 |
| --- | --- | --- | --- |
| T1.1 | 最后一节忙碌 + 服务端节次校验 | `components/my-schedule.tsx`、`src/server/schedule/data.ts`、`validation.ts`、测试 | 最后一节不越界；越界请求 400；10/12/16 节测试 |
| T1.2 | D2 日历代数化 | 新建 `src/domain/calendar.ts`；`src/config/semester.ts`、`common-availability.tsx`、`my-schedule.tsx`、`availability/data.ts`、测试 | 任意 weekday 开学日日期正确；第 1 周自然周；开学日前“未开学”；群组/个人共用函数 |
| T1.3 | D4 未录入=空闲 | `src/server/availability/data.ts`、`components/common-availability.tsx`、`group-availability.test.ts`、文档 | `freeCount`/`commonFree`/`freeIntervals`/详情一致；UI 标注；旧 AV-03 测试更新 |
| T1.4 | 过去星期 + 网格外忙碌 | `common-availability.tsx`、`availability/data.ts`、测试 | 周三不推荐周一；12:10–12:50 忙碌在矩阵/详情可见或明确提示 |
| T1.5 | 自定义学校事务 + 无课确认清理 | `school-submissions/data.ts`、`api/schedule/custom-rows/route.ts`、`schedule/data.ts`、测试 | 提交原子；新增课程/导入自动清确认或阻止冲突 |
| T1.6 | 登录 `next` 回跳 | `identity-form.tsx`、`login/page.tsx`、`join/[code]/page.tsx`、`custom-school/page.tsx`、测试 | `/join/CODE`、`/import`、`/settings` 登录后回原页；白名单防开放重定向 |
| T1.7 | 安全快速项 | `src/domain/groups.ts`、`api/groups/join/route.ts`、`api/feedback/route.ts`、`proxy.ts`、测试 | 邀请码加密随机 + 8–10 位 + 限流；反馈持久限流；CSP frame-ancestors/XFO；不破坏页面 |
| T1.8 | 文档同步 | `README.md`、`IMPLEMENTATION.md`、`DEPLOY.md` | 迁移号/预设数/AV-03 语义/生产状态描述一致；不虚构已执行 |
| T1.9 | 测试补强 | 相关测试文件 | 上述每项有回归；`pnpm test` 全绿 |

**Gate 1：** `typecheck`/`test` 全绿；无 schema 变更；`git diff` 只含本阶段文件；阶段小结。

### P2：群组自有时间轴（D1，schema 变更）

**前提：** U2（实现方案）、U8（迁移流程）已获批准；生产写操作仍需 Gate 2 单独授权。

| ID | 任务 | 步骤 | 验收 |
| --- | --- | --- | --- |
| T2.1 | ADR | 写 `docs/adr/0001-group-time-axis.md`：字段、回填、读取、回滚 | 方案与 D1 一致；无未决产品问题 |
| T2.2 | 迁移 | 新增 `groups.start_date/week_count/timezone/schedule_snapshot`（先 nullable）；写回填策略；手写 `drizzle/0014_group_time_axis.sql` 并在 `drizzle/meta/_journal.json` 增加 entry；**不要**为了让 `drizzle-kit generate` 通过去改旧 snapshot（0004–0006 缺 snapshot） | PGlite 全迁移通过；回填测试 |
| T2.3 | 创建与读取 | 创建群组复制创建者当前设置；读路径用群组字段；旧行为 fallback 仅一个版本 | 新建/历史群组都可读；群主改个人设置不影响群组 |
| T2.4 | 群组设置 UI/API | 群主可改群组时间轴；影响预览；二次确认 | 只有群组设置能改；非群主 403 |
| T2.5 | 转让不变性 | 转让不改群组字段；测试转让前后同一周结果 | 不变性测试通过 |
| T2.6 | 迁移演练 | 预发布/PGlite 空库 + 有数据；记录 SQL、影响、回滚 | 有演练记录；未获授权不写生产 |

**Gate 2：** 迁移代码/回填/回滚就绪；PGlite/预发布通过；**生产写操作必须单独授权**。没有授权则停在“待生产执行”，继续 P3。

### P3：旧数据保留与历史课表（D3）

**前提：** U3（自定义作息策略）已获批准。

| ID | 任务 | 步骤 | 验收 |
| --- | --- | --- | --- |
| T3.1 | 历史 API | 新增只读 `GET /api/schedule/history`，按 `semesters`/school 分组返回用户课程/忙碌摘要（`{ semesters: [{ id, school, academicYear, semester, startDate, courses, busyBlocks }] }`） | 只返回本人；不泄露他人；测试 |
| T3.2 | 历史 UI | “我的课表”增加“历史学期/学校”只读区块 | 换学校后旧课程可查看；当前课表不混淆 |
| T3.3 | 自定义作息保护 | 有课程/忙碌时修改自定义作息返回 409；提示等待版本化/导出 | 不再静默重解释旧数据；测试 |
| T3.4 | 换学校行为 | `updateProfile` 允许切换，保留旧数据；提示历史入口；不自动重映射 | 旧课程仍在；当前学校只影响新数据 |

**Gate 3：** 历史数据可读；自定义作息保护生效；无数据删除。

### P4：健康检查、CI 与运维基线

| ID | 任务 | 步骤 | 验收 |
| --- | --- | --- | --- |
| T4.1 | `/api/health` | DB `select 1` + version；`no-store`；不暴露敏感信息 | 本地 200/503；测试 |
| T4.2 | CI | 新增/修改 workflow：install、typecheck、test、build（dummy env） | PR 不绿不合并；不自动部署 |
| T4.3 | 运维文档 | DEPLOY 补迁移/备份/健康检查/回滚；明确生产待核验 | 文档可执行 |
| T4.4 | 观察指标 | 记录 query count/bundle 基线（可选，不阻塞） | 有数据或记录“未测” |

**Gate 4：** CI 本地等价命令全绿；文档更新；无生产写操作。

### P5：全量验证与交接

| ID | 任务 | 步骤 | 验收 |
| --- | --- | --- | --- |
| T5.1 | 全量检查 | `pnpm typecheck`、`pnpm test`、`pnpm build`、`git diff --check` | 全绿 |
| T5.2 | 回归清单 | 按第 1.3 节逐项勾选；跑 PGlite 迁移 dry-run | 清单完整 |
| T5.3 | 报告 | 写 `docs/EXECUTION_REPORT.md`：完成/未完成/风险/提交/迁移/回滚/下一步 | 可直接交接 |
| T5.4 | 清理状态 | `EXECUTION_STATE.md` 标记 done/blocked；不删除证据 | 可恢复 |

**Gate 5：** 本轮代码/文档/测试完成；生产状态明确为“已执行/待执行/未授权”。

### P6：生产迁移与部署（仅授权后）

**前提：** U1、U6 已获批准，且有可恢复备份和明确维护窗口。

| ID | 任务 | 步骤 | 验收 |
| --- | --- | --- | --- |
| T6.1 | 备份 | 按 DEPLOY 备份并验证可恢复 | 备份记录 |
| T6.2 | 迁移 | 展示 SQL、影响、回滚；维护窗口执行 | 迁移记录 |
| T6.3 | 部署 | 部署新镜像/commit；Caddy/HTTPS 检查 | 健康检查 |
| T6.4 | 验收 | 自建测试账号走注册/导入/建群/共同空闲；生产只读核验 | 验收记录 |
| T6.5 | 回滚准备 | 保留上一镜像/备份；失败可回滚 | 回滚路径 |

**Gate 6：** 只有生产授权到位才执行；否则在 P5 结束并交接。

---

## 5. 关键验收清单

- [ ] D1：群组时间轴只由群组设置改变；创建时复制；转让不变；历史群组不因群主个人设置漂移。
- [ ] D2：非周一开学日日期正确；第 1 周自然周；开学日前“未开学”；服务端/两个前端共用日历函数。
- [ ] D3：换学校后旧课程可查；不自动重映射；自定义作息在有数据时不被静默改动。
- [ ] D4：未录入=空闲在所有路径一致；UI 标注；旧 AV-03 测试/文档已改。
- [ ] 最后一节忙碌、服务端节次校验、过去星期、网格外忙碌有测试。
- [ ] 登录回跳 `/join/CODE`、`/import`、`/settings`。
- [ ] 邀请码随机/限流、反馈持久限流、CSP frame-ancestors。
- [ ] `pnpm typecheck`、`pnpm test`、`pnpm build` 通过。
- [ ] 迁移在 PGlite/预发布演练；生产未授权时明确标记。
- [ ] `EXECUTION_STATE.md`、`EXECUTION_REPORT.md` 完整。

---

## 6. 失败与回滚

- 测试失败：先判断是否本次改动；能修则修，不能修则停止并记录，不要跳过。
- 迁移失败：保留新增列/表，不删除旧数据；回滚到旧读路径/旧镜像；记录失败 SQL 和时间。
- 生产异常：先恢复服务，再分析；不要在生产上反复试错。
- 上下文丢失：读 `EXECUTION_STATE.md` + `EXECUTION_REPORT.md` + `git log`，从 `Next` 继续。
- 发现计划错误：更新本计划/状态，不要静默偏离；涉及产品语义时停止。

---

## 7. 交接报告模板

```md
# Execution Report — Round 1

## 完成
- P1: ...
- P2: ...
- P3: ...
- P4: ...
- P5: ...

## 未完成 / 阻塞
- 生产迁移：待授权/已执行
- 备份：待核验
- ...

## 测试
- typecheck:
- test:
- build:
- 迁移 dry-run:

## 提交
- <sha> ...

## 风险
- ...

## 回滚
- ...

## 下一步
- ...
```
