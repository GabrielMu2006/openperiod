# Execution State

```md
Round: R1
Current phase: P0 (Discovery)
Current task: T0.6 报告与批准请求
Status: blocked  # blocked on: Gate 0 — 等待 owner 批准 UNCERTAINTY_REPORT（U1–U9）
Last commit: 3615ca2 (docs: discovery reports — Gate 0)
Tests: pnpm typecheck ✅ (2026-10-17) / pnpm test ✅ 36 files 182 tests (2026-10-17)
Blockers: Gate 0 owner 批准；P6 另需：备份基线（U1-B）+ 迁移/部署单独授权
Decisions used: D1–D4 已固定；U1–U9 见 docs/UNCERTAINTY_REPORT.md（推荐已给出，待批）
Next: owner 批准后进入 P1，顺序 T1.1 → T1.2 → T1.3 → T1.4 → T1.5 → T1.6 → T1.7 → T1.8 → T1.9（Gate 1）→ P2（需 U2+U8 批准）→ P3（需 U3 批准）→ P4 → P5
Updated: 2026-10-17T23:59:00+08:00
```

## 关键事实（新会话恢复必读）

1. **生产已在迁移 0013**（14 条 journal 全部应用，2026-09-20/21 执行）；README/DEPLOY 写“0010”已过期（T1.8 修）。
2. **生产无自动备份**（无 cron/timer，仅 2026-09-21 一份手工 dump）——P6 前必须先建备份基线。
3. **push main = 自动部署生产**（.github/workflows/deploy.yml），且镜像无历史保留（`docker image prune`）→ 未获 P6 授权前**绝不 push**，只本地 commit。
4. **应用启动不跑迁移**（CMD `pnpm start`）；生产迁移历来是服务器手工执行。
5. **`drizzle-kit generate` 不可用**：snapshot 缺 0004–0013，实验证实 generate 会重复生成全部旧表（U8）；0014 必须手写 SQL + journal entry（现有 PGlite 测试按 journal 自动执行全部 `drizzle/*.sql`，模式见 `src/server/availability/group-availability.test.ts:28-36`）。
6. 生产只读核验可用本机 `~/.ssh/openperiod_deploy` 密钥 SSH 服务器（域名见 README，附录 C 清单已跑过一轮，结果在 UNCERTAINTY_REPORT U1）。**服务器上任何写操作仍需单独授权。**
7. 生产规模（2026-10-17 只读聚合）：38 用户 / 13 群 / 最大群 3 人 / 91 课程 / 0 忙碌块 / 库 ~9MB。

## 阶段日志

- 2026-10-17：P0 完成——基线（typecheck/test 全绿）、P1/P2/P3 技术复核（EXECUTION_READINESS.md）、U1–U9 评估（UNCERTAINTY_REPORT.md）。只读核验生产（SSH + 容器内 psql 只读查询 + 公开 HTTPS 探测）；U8 在临时 worktree 做了 generate 实验（产物已删，未入库）。未改任何业务代码，未写生产。**停止，等待 Gate 0 批准。**
