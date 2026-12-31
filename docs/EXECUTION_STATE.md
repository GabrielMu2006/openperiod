# Execution State

```md
Round: R1
Current phase: P6（完成）
Current task: 无（Round 1 交接完成）
Status: done  # P1–P6 done；生产已迁移 0014 并部署
Last commit: 78e5f19（已 push，CI 门禁 + 自动部署成功）
Tests: pnpm typecheck ✅ / pnpm test ✅ 51 files 251 tests / pnpm build ✅（2026-12-31，本地与 CI 门禁均通过）
Blockers: 无
Decisions used: D1–D4 固定；U1–U9 按 owner 2026-10-17 批准执行
Next: 推迟的审阅项 OP-01/07/14/15/16/18/21
Updated: 2026-12-31T13:45:00+08:00
```

## 阶段日志

- 2026-10-17：P0 Discovery 完成（U1–U9 报告 + 生产只读核验），Gate 0 获 owner 批准。
- 2026-10-17/18：P1 完成（T1.1–T1.9，Gate 1 全绿 213 tests）。
- 2026-10-18：P2 完成（ADR 0001 + 0014 迁移 + 快照读写 + 群组设置 + 转让不变性；生产执行留待 P6）；P3 完成（历史只读视图 + 自定义作息 409 保护）；P4 完成（/api/health、CI、deploy 门禁、服务器备份 cron + 恢复演练通过）；P5 完成（全量验证 + EXECUTION_REPORT.md）。
- 2026-12-31：owner 授权代为执行 P6。备份 + 恢复演练 → 在恢复出的临时库预演 0014 → 生产单事务执行 0014 并登记（迁移记录 15）→ push `3924a90`，CI 门禁 + 自动部署成功 → HTTPS 清单与自建测试账号冒烟通过（群组列表/创建、时间轴写入、共同空闲），测试账号已清理 → 两条已通过的学校候选完成迁移（中北大学→`nuc` 16 门课、山东医药大学→`sdmu` 117 门课）。服务器保留回滚镜像 `openperiod-app:rollback-28bbda7`。
- 2026-12-31（续）：新候选「澳门科技大学」简单核验后收录为预设 `must`（`78e5f19`，3 个大时段；学校官网只有持续管理学院在职课程的夜间时间表，日间时段未能对照官方来源核实），发版后已通过并完成迁移（提交者名下 0 门课）。

## 关键事实（新会话恢复必读）

1. 生产在迁移 **0014**（2026-12-31 执行）。新代码在 0013 schema 上**不可**运行（`GET/POST /api/groups` 500：`column groups.start_date does not exist`），迁移必须先于部署；此后凡有依赖新列的代码，照「先迁移、后部署」执行。
2. 生产自动备份已建立：cron 每天 03:30 → `/opt/openperiod/backups/`（保留 14 份），恢复演练 2026-10-18、2026-12-31 通过。
3. P6 执行顺序（2026-12-31 已按此完成）：备份确认 → 服务器 psql 执行 0014 → 核对迁移计数=15 与新列 → push main（CI 门禁已生效）→ 测试账号验收。
4. `drizzle-kit generate` 仍不可用（snapshot 缺 0004–0013）；后续迁移继续手写 SQL + journal entry，并在服务器上按 `register.sql` 的约定登记（哈希 = 文件 SHA-256，created_at = journal when）。
5. 生产规模（2026-12-31）：52 用户 / 21 群 / 402 课程 / 库 ~9MB。
