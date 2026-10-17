# Execution Report — Round 1

> 生成：2026-10-18。基线 `28bbda7` → 最新 `8fff76a`（共 18 个本地 commit，**未 push**）。
> Gate 0：owner 于 2026-10-17 批准 U1–U9 全部按推荐执行。
> **生产状态：代码/迁移/备份基线就绪；生产未执行任何迁移或部署（P6 未授权），不得写“已上线”。**

## 完成

| 阶段 | 状态 | 内容 |
| --- | --- | --- |
| P0 Discovery | ✅ | U1–U9 评估（[UNCERTAINTY_REPORT.md](./UNCERTAINTY_REPORT.md)）、P1–P3 技术复核（[EXECUTION_READINESS.md](./EXECUTION_READINESS.md)）；生产只读核验（迁移=0013、无自动备份、38 用户/13 群、push=自动部署等） |
| P1 正确性与安全 | ✅ | T1.1–T1.9 全部完成，见下“关键改动” |
| P2 群组自有时间轴（D1） | ✅ 代码/迁移就绪 | ADR 0001、手写 `0014_group_time_axis.sql`（可空列 + 历史群回填）+ journal entry、创建复制快照、读取群组列优先（历史群回落一个版本）、群主设置 UI/API（影响预览 + 二次确认 + 非群主 403）、转让不变性（旧“作息相同才能转让”限制按 D1 移除）。**生产应用留待 P6** |
| P3 旧数据保留（D3） | ✅ | 只读 `GET /api/schedule/history`（按学校/学期分组、仅本人数据、标记当前学期）、「我的课表」历史只读区块（懒加载）、自定义作息有数据时 409 拒绝、换学校保留旧数据有回归测试 |
| P4 运维基线 | ✅ | `GET /api/health`（200/503，不泄露细节）、CI workflow（typecheck/test/build，PR 门禁）、deploy.yml 构建前先跑 typecheck/test（push=部署 现在有测试门禁）、备份脚本 + 服务器 cron + 恢复演练 |
| P5 全量验证与交接 | ✅ | 见下“测试”与第 1.3 节清单 |
| P6 生产迁移/部署 | ⛔ 未授权未执行 | 迁移 SQL、部署步骤、回滚路径已写入 [DEPLOY.md](./DEPLOY.md)「备份与恢复运维基线」；执行需 owner 单独授权 + 维护窗口 |

## 关键改动（用户可见行为）

- **D2**：开学日不再约定周一；第 1 周 = 包含开学日的自然周；开学日前标「未开学」。`src/domain/calendar.ts` 服务端/前端共用，`getTeachingWeek`/跨校周次对齐一并修正。
- **D4**：未录入成员按「空闲（推定）」参与 `freeCount/commonFree/freeIntervals/详情`，界面标注「含 N 位未录入（按空闲推定）」；旧 AV-03 测试改写（未删除）。`unknownCount` 继续返回。
- 最后一节标忙碌不再越界；服务端按实际作息行数校验课程/忙碌节次（10/12/16 节有测试）。
- 当前周更早的星期不再进推荐空档且矩阵置灰；网格间隙（午间）忙碌在矩阵中有自己的行、详情可查。
- 登录/注册后回到来源页（`/join/CODE`、`/import`、`/settings`），白名单防开放重定向。
- 邀请码改加密随机 10 位；加入群组与反馈限流落库（重启/多实例有效）；生产响应加 `X-Frame-Options: DENY`、`Content-Security-Policy: frame-ancestors 'none'`、`Permissions-Policy`。
- 换学校/自定义作息不再静默重解释旧数据；历史课表只读可查。
- 群组时间轴归群组所有：群主改个人设置、转让群主都不再影响群组。

## 测试

| 检查 | 结果 |
| --- | --- |
| `pnpm typecheck` | ✅ exit 0 |
| `pnpm test` | ✅ **47 文件 / 229 用例**全绿（基线 36/182；新增/改写含 D1、D2、D4、T1.1/T1.4/T1.5/T1.6/T1.7/health/redirect/time-axis/history） |
| `pnpm build` | ✅ 成功 |
| `git diff --check` | ✅ 干净 |
| 0014 迁移演练 | ✅ PGlite 全 15 个迁移空库通过；回填用真实 SQL 在有数据场景验证（`time-axis.test.ts`） |
| 备份恢复演练 | ✅ 2026-10-18 服务器实弹：当日 dump 恢复到临时库，`users=38/groups=13/courses=91/migrations=14` 与生产一致后删除 |

## 提交（28bbda7..8fff76a）

```
ed070a6 docs: discovery reports (Gate 0)          1912990 docs: record Gate 0 sha
895f8de fix: last-period clamp + period validation (T1.1)
27b6cd1 feat: natural-week calendar (D2, T1.2)    f626a5d feat: unrecorded = presumed free (D4, T1.3)
dba6480 feat: past-weekday filter + gap busy rows (T1.4)
e9ffbdb fix: atomic custom-school writes + confirm cleanup (T1.5)
6955196 feat: login next redirect whitelist (T1.6)
6f07d02 feat: invite code / rate limits / headers (T1.7)
71f0c7d docs: sync production status (T1.8)       928b62d docs: P2 → P3
c0c2518 feat: group time axis schema + 0014 (T2.1/T2.2)
d75638f feat: group-owned time axis (T2.3–T2.5)
990bd3b feat: history view + custom-grid protection (T3.1–T3.4)
98c6db8 docs: P3 → P4
a0cd0bf feat: health/CI/backup script (T4.1/T4.2) 9a3a217 fix: health rows access
8fff76a docs: ops baseline + drill record (T4.3)
```

## 服务器侧已执行（U1-B 授权范围内，全部可复核）

1. `/opt/openperiod/backup-db.sh`（与 `scripts/backup-db.sh` 相同）已安装并试运行成功（产出 `openperiod-20261018-010029.dump`，87KB）。
2. cron 已装：`30 3 * * * /opt/openperiod/backup-db.sh >> /var/log/openperiod-backup.log 2>&1`，保留 14 份。
3. 恢复演练一次（临时库建→恢复→核对→删），未触碰任何生产表。

## 风险与未覆盖

- **未 push**：push `main` 会触发自动部署；本地代码依赖 0014 迁移（读路径对 null 列有 fallback，旧 schema + 新代码可跑，但新群组字段写入需要迁移先行）。**部署顺序必须是：迁移 0014 → 部署代码**（见 DEPLOY.md）。
- CSP 只 enforce `frame-ancestors`；完整 script-src CSP 需 nonce 化改造（Round 2）。
- 查询计数/p95 与 bundle 基线未测（T4.4 记录为未测）；生产聚合规模（最大群 3 人）表明 N+1 不紧急。
- 历史视图/群组时间轴设置 UI 未做真实浏览器截图验收（组件与数据层有测试）；移动端视觉未回归。
- 备份与数据库同机，整机故障不可抵御——建议尽快加 OSS 异机副本（DEPLOY.md 已写明）。
- `.env.production` 中 `DATABASE_URL` 的用户段解析在 Discovery 时出现过一次与容器实况不一致的读数（应用实况正常，备份脚本改用容器环境变量规避）；建议 owner 有空核对该文件里的连接串拼写是否有历史笔误。

## 回滚

- 代码：检出上一 commit 重新构建镜像（服务器无历史镜像保留）；schema 无需逆向（0014 纯增量可空）。
- 迁移失败：按 DEPLOY.md 恢复最近备份（已演练）；迁移执行前必须再备份一次。

## 下一步（P6，需 owner 授权）

1. 选维护窗口；确认已有一份迁移后备份（当前自动备份已完成）。
2. 展示 0014 SQL 与影响（已写于 DEPLOY.md）→ owner 明确授权 → 服务器执行迁移 → 核对迁移计数=15、四个新列存在、`/api/health` 200。
3. push `main` 部署（CI 门禁已生效）→ 自建 `*-test@example.com` 账号走注册/导入/建群/共同空闲验收。
4. 失败回滚：重新部署上一 commit 镜像；数据无需回滚。

## Round 1 完成定义核对（计划 §1.3）

- [x] P1 全部完成，typecheck/test 通过
- [x] P2 迁移已写、PGlite 演练通过；未获授权，标记「待生产执行」
- [x] 群组时间轴只由群组设置改变；个人设置/转让不影响；有回归测试
- [x] D2 任意 weekday 正确；开学日前「未开学」
- [x] D4 所有路径一致；旧 AV-03 测试已更新；UI 标注
- [x] D3 历史可查、不自动重映射、不删除
- [x] 最后一节/节次校验/过去星期/网格外忙碌有测试
- [x] 登录回跳 `/join/CODE`、`/import`、`/settings` 有测试
- [x] CSP frame 头、邀请码随机/限流、反馈持久限流有测试
- [x] UNCERTAINTY_REPORT 已提交并获批准；EXECUTION_STATE/REPORT 完整
- [x] 无未隔离的生产写操作（备份脚本/cron/临时库属 U1-B 授权范围，应用数据零改动）；未删除任何用户数据

**结论：Round 1 完成（按“未获 P6 授权”降级口径：代码、迁移脚本、预发布验证、交接全部完成，生产未执行）。**
