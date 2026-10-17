# Uncertainty Report — Round 1

> 状态：**待 owner 批准**。Discovery（P0）已完成；本文只评估、不改业务代码、不写生产。
> 基线：`main @ 28bbda7`，工作树干净（仅 `docs/` 未跟踪）；`pnpm typecheck` 通过；`pnpm test` 36 文件 / 182 用例全绿（2026-10-17）。
> 数据安全：全程只读。生产核验通过本机已有的 `~/.ssh/openperiod_deploy` 部署密钥 SSH（本次 brief 的“只读检查服务器”授权范围内），未执行任何写入；连接串与密钥未输出。
> 逐任务代码级判定见 [EXECUTION_READINESS.md](./EXECUTION_READINESS.md)。

---

## U1 生产迁移/备份/健康（D5）

- **问题**：生产迁移到哪一版？有没有可恢复备份？服务是否健康？
- **我尝试的评估方法**：
  1. 公开端 HTTPS 只读探测（根路径、`/api/auth/session`、`/api/feedback`、`/api/health`、响应头）。
  2. 用本机已有的部署密钥 SSH 到服务器执行只读命令：`docker ps`、`docker compose ps`、`systemctl status caddy`、`crontab -l`、`systemctl list-timers`、备份目录列表、`docker logs`（只过滤错误行）。
  3. 在 postgres 容器内以超级用户角色执行只读 SQL：`drizzle.__drizzle_migrations` 计数、`information_schema` 关键表/列、聚合计数（不查任何个人行）。
- **证据**（2026-10-17，命令输出摘要，不含密钥）：
  - **迁移 = 0013**：`select count(*) from drizzle.__drizzle_migrations` = **14**（0000–0013），最后三条时间 2026-09-20 21:00 / 22:40 / 09-21 00:20。关键表 `school_submissions`、`user_semester_settings`、`custom_schedules`、`semester_confirmations`、`import_previews/snapshots`、`auth_rate_limits`、`password_challenges`、`auth_mail_events` 全部存在；`feedback` 的 `reply/handled_at/acknowledged_at` 三列存在 → **0013 已应用**。
  - **文档与生产不符（确认）**：README 第 11 行 / DEPLOY 第 5 行写“0000–0010 已执行”，IMPLEMENTATION 第 56 行写“0007–0010 尚未用于生产”——实际生产已到 0013。T1.8 需修正。
  - **备份 = 无自动备份（确认缺口）**：`crontab -l` 为空；`systemctl list-timers` 只有系统自带任务；`/opt/openperiod/backups` 仅有一份 **2026-09-21 的迁移前手工 dump（35KB）**；另有历史 `neon.dump`。无恢复演练记录，备份数据与应用同机。当前库约 9MB。
  - **健康 = 正常**：app 容器 Up（约 9 小时前重启，即最近一次 push 自动部署）；postgres 容器 Up 4 周 healthy，端口仅 docker 内网；Caddy active 自 09-21；HTTPS 根路径 200、`/api/auth/session` 未登录 401（正常）、`/api/feedback` 返回 DB 实时 JSON（DB 连通性正常）、`/api/health` 404（尚无该端点）；app 日志近 48h 无 error 行。
  - **部署链路**：push `main` → GitHub Actions 构建镜像 → scp 到服务器 `docker load && compose up -d`（`.github/workflows/deploy.yml`）。**启动命令为 `pnpm start`，不会自动跑迁移**（迁移是 2026-09-21 在服务器上手工执行的，服务器留有 `drizzle-migrate/` SQL 副本）。镜像只有一个 tag `openperiod-app:local` 且每次部署后 `docker image prune -f` → **无历史镜像可回滚，回滚=用旧 commit 重新构建**。CI 无 typecheck/test 门禁。
  - **规模（只读聚合）**：users=38、groups=13、group_members=19（最大群 3 人、中位数 1）、courses=91、busy_blocks=0、semesters=9、school_submissions=0、sessions=47、未处理反馈=0。
- **选项**：
  - **A. 维持现状**：零成本；但在没有可恢复备份的情况下做 P2 迁移违反本项目数据红线，不可接受。
  - **B. 最小备份基线（推荐）**：服务器上加每日 `pg_dump` cron + 保留 N 份 + 异机/对象存储副本 + 一次恢复演练（恢复到临时库验证行数）；同时在 P4 加 `/api/health`。成本约半天；P6 的硬前提。
  - **C. 完整运维**（云快照生命周期 + 外部 uptime 告警 + 异地容灾）：Round 2。
- **推荐**：**B**。且明确执行顺序：备份先行 → 迁移 → 部署。
- **需要 owner 批准/提供什么**：批准在服务器上安装备份 cron 脚本与做一次恢复演练（对服务器配置的写操作，需单独授权；不影响应用数据）；批准后可作为 P6/T6.1 的一部分执行。

## U2 群组时间轴实现方案（D1）

- **问题**：群组自有时间轴用“快照列”、“作息版本表”还是“持久化真实钟点”？
- **评估方法**：代码审计（全部读写路径已定位，见 EXECUTION_READINESS P2 节）+ 成本/风险/回滚对比；PGlite 原型未单独做（迁移 dry-run 机制与现有测试一致，已在 U8 验证 journal+SQL 流程可行）。
- **证据**：
  - 现状三条漂移路径：群视图读群主个人学期覆盖（`src/server/availability/data.ts:204-207`、`src/server/groups/data.ts:60-76, 97-103`）；自定义群网格实时跟随群主当前自定义行（`availability/data.ts:213-216`、`groups/data.ts:98-100`）；转让时仅保护自定义行相同、不保护学期轴（`groups/data.ts:394-409`）。
  - `groups` 表（`src/server/db/schema.ts:173-186`）只有 `semesterId` 引用，无自有时间轴字段。
  - 数据规模：13 个群、19 条成员关系——回填成本极小。
- **选项**：
  - **A. groups 快照列（推荐）**：加可空 `start_date`、`week_count`、`timezone`、`schedule_snapshot`(jsonb)。创建群时从创建者当前生效设置复制；回填历史群=当前生效值；读取优先群组字段，空值回落旧逻辑（仅一个版本的 fallback）；群主个人设置/转让不再影响群组。成本：1 个增量迁移 + 读路径改造 + 设置 UI；回滚：读路径开关/清空列即回旧行为，列保留无害。**同时修掉自定义群网格随群主改作息而漂移的问题**（快照固化行）。
  - **B. 作息版本表**（`group_schedule_versions` + 生效时间）：支持群组设置变更历史与审计；多一张表 + 版本解析逻辑 + 管理界面诉求，成本约为 A 的 2–3 倍。R1 无审计需求，收益用不上。
  - **C. 课程/忙碌持久化真实钟点**（`start_min/end_min` 列 + 双写）：根本解决跨校节次重解释，但涉及全部读写路径与迁移回填，风险面大（整改文档 5.4 也列为“可选、后置”）。
- **推荐**：**A**（与计划 T2.2 默认一致）。B/C 记入 Round 2 选项。
- **需要 owner 批准/提供什么**：批准方案 A，即批准 P2 的数据模型与迁移设计（ADR T2.1 会按 A 落稿）。

## U3 D3 自定义作息的历史/版本策略

- **问题**：R1 直接拒绝修改（409），还是现在就做自定义作息版本表？
- **评估方法**：代码审计 + 用户影响分析。
- **证据**：
  - 保存自定义作息是 upsert 覆盖（`src/server/semesters/data.ts:79-87`）；自定义学期行上已挂的课程/忙碌不会被删（课程按 `semesterId` 挂载），但旧数据会在新网格下被**静默重解释**（节次号→钟点变化）。这正是 D3 要阻止的行为。
  - 用户影响：当前 `school_submissions=0`、自定义网格用户数量未知但规模小（38 用户总量）；受影响操作只有“已有课程/忙碌的用户再改自定义作息”。
  - `releaseSchoolSubmission`（`src/server/school-submissions/data.ts:88-147`）把提交者课程整体迁到新预设学期，属于“行完全相同”的等义迁移，与 D3 不冲突，可保留。
- **选项**：
  - **A. R1 拒绝修改（推荐）**：自定义学期下存在课程/忙碌时，`POST /api/schedule/custom-rows` 返回 409 + 提示（先清空数据或等待版本化）；无数据时照常保存。成本极小；风险：已有用户改作息需先删课（可用导入恢复点兜底），文案要写清。
  - **B. 现在做版本表**（custom_schedules 加版本链）：彻底解决，但涉及迁移、UI（版本切换/对比）、回填，工作量 2–3 天起，Round 2 更合适。
  - **C. 允许覆盖+警告**：不满足 D3“不静默重解释”，不推荐。
- **推荐**：**A**（与计划 T3.3 一致），B 记入 Round 2。
- **需要 owner 批准/提供什么**：批准“有数据时拒绝修改”的交互（409 + 文案），并确认该限制对现有真实用户可接受。

## U4 学期模型范围/时点

- **问题**：完整 `terms` 表是否进 R1？
- **评估方法**：代码审计 + 数据证据。
- **证据**：`semesters` 仅 9 行、全部为 `2026–2027 秋季`；默认学期硬编码在 `src/config/semester.ts:3-11`；切换学期目前要改代码发版（`scripts/apply-semester-config.mjs` 只能更新日期/周数）。2027 春季开学前（约 2027-02）必须解决，否则全校用户停摆。
- **选项**：A. R1 做 terms 表（范围膨胀，整改文档 1.4 已否决）；B. **Round 2 第一优先**（推荐）：ADR + 最小学期切换；C. 临时脚本支持多学期行（脆弱，不推荐）。
- **推荐**：**B**。D3 的历史视图（T3.1/T3.2）先用现有 `semesters` 实现，不依赖 terms。
- **需要 owner 批准/提供什么**：确认 Round 2 排期意向（尤其 2027 春季前的时间点）；R1 无需操作。

## U5 D4 严格模式

- **问题**：未录入成员“严格模式开关”现在做还是 Round 2？
- **评估方法**：数据/规模 + 实现成本评估。
- **证据**：D4 反转后未录入=空闲，UI 标注“含 N 位未录入”；当前 busy_blocks=0、群中位数 1 人——误判的现实影响目前很小；严格模式需要群组级开关存储（可挂在 P2 的群组设置上）+ 计算/文案/测试双轨。
- **选项**：A. R1 就做（拖慢 P1/P2，收益当前为 0）；B. **Round 2，挂在群组设置上**（推荐）；C. 永不做（违背 D4 备注的建议）。
- **推荐**：**B**。
- **需要 owner 批准/提供什么**：仅确认排期；R1 无需操作。

## U6 生产上线/回滚方案

- **问题**：备份、迁移窗口、部署路径、验收/回滚怎么定？
- **评估方法**：U1 已核验全部部署链路事实（见上）。
- **证据（补充）**：迁移为手工执行（`pnpm db:migrate` 或容器内等价方式）；迁移与部署无原子绑定；镜像无历史保留。
- **选项 / 推荐方案（单一路径，属执行计划细化而非多选）**：
  1. 前置：U1-B 备份 + 恢复演练完成；`/api/health` 已合入（T4.1）。
  2. 迁移先行：在维护窗口执行 0014（先展示 SQL 与影响，单独授权）；迁移为纯增量（加可空列），旧代码对新 schema 完全兼容。
  3. 部署：推 `main` 触发现有 CI 自动部署（或手动构建镜像上传）。
  4. 验收：`/api/health` 200 + 自建 `*-test@example.com` 账号走注册/导入/建群/共同空闲冒烟 + 生产只读核验（迁移行数、关键列存在）。
  5. 回滚：代码回滚=检出上一 commit 重新构建镜像（无历史镜像可复用，需在文档写明）；schema 回滚=保留新增列不删（增量迁移无需逆向）；若迁移本身失败（PGlite 已演练过，概率低），恢复备份。
- **需要 owner 批准/提供什么**：维护窗口时间；对“迁移 SQL + 备份 cron + 部署”的一次性明确授权（可授权到 P6 再逐条确认）。

## U7 N+1/RSC/管理后台/数据导出等优先级

- **问题**：这些重构现在痛不痛？
- **评估方法**：生产只读聚合（U1）替代合成基准——规模数据已足够定优先级；bundle/query-count 基准留到 P4 T4.4（可选）。
- **证据**：最大群 3 人、中位数 1；`listGroupsForUser` 的 N+1（每群 2–3 条查询，13 群 ≈ 40 条/次）在此规模无感；RSC/`next/link` 是体验债不是缺陷；管理后台 `school_submissions=0`、未处理反馈=0，500 条上限远未触及；数据导出与 U9 合并考虑。
- **选项**：A. R1 顺带做部分重构（范围膨胀，违反计划 1.2）；B. **全部延后，按指标触发**（推荐）：记录“最大群 >20 人或 p95 变差时启动 N+1 批量化”之类的触发条件；C. 立即全量重构（否决）。
- **推荐**：**B**。R1 只在 T4.4 记录基线数据（可选不阻塞）。
- **需要 owner 批准/提供什么**：无需；Round 2 优先级参考本节。

## U8 Drizzle snapshot 缺失的迁移流程

- **问题**：0004–0013 无 snapshot，P2 的 0014 怎么安全生成？
- **我尝试的评估方法**：审计 `drizzle/meta/`（snapshot 只有 0000–0003，journal 到 13）；在临时 worktree（HEAD=28bbda7，node_modules 软链，验证后已删除）实际运行 `drizzle-kit generate`。
- **证据**：generate 无视 SQL 历史、以 0003 snapshot 为基线，生成出 `0014_round_inhumans.sql`，内含 **30 条 CREATE TABLE / CREATE INDEX / ADD COLUMN**——把 0004–0013 的所有表当新表重建。该文件对生产执行必然失败（表已存在）。实验产物未入库，worktree 已清理。
- **选项**：
  - **A. 手写 SQL + journal entry（推荐，与计划 T2.2 一致）**：新增 `drizzle/0014_group_time_axis.sql`，在 `drizzle/meta/_journal.json` 追加 idx=14 entry（与 0007–0013 的既有做法完全相同）；现有 PGlite 测试按 journal 顺序执行全部 SQL（`src/server/availability/group-availability.test.ts:32-36`），0014 自动进入全部数据层回归；另补空库/有数据两种演练。风险：手写 SQL 与 schema.ts 漂移 → 以 PGlite 测试 + 人工比对约束。
  - **B. 先校准 snapshot 再用 generate**：要为 0004–0013 逐一重建 10 个 snapshot 或做一次 baseline snapshot，工作量大且校准本身易错；收益是后续可用 generate。Round 2 可做“baseline 重校准”专项。
  - **C. 绕过 journal 用裸 psql**：破坏迁移记录完整性，否决。
- **推荐**：**A**；B 作为 Round 2 的技术债清理项。
- **需要 owner 批准/提供什么**：批准“0014 采用手写 SQL + journal entry”流程（涉及 `drizzle/meta/_journal.json` 修改）。

## U9 运营范围与合规

- **问题**：公开注册还是小范围？隐私政策/导出/注销/内容合规进不进 Round 2？
- **评估方法**：代码与线上事实核验 + 合规清单成本估计。**产品定位本身只有 owner 能定，本文只给事实与选项。**
- **证据（事实）**：注册对公网开放（`/welcome` CTA、`/login` 注册入口）；ICP 备案号已展示（部署参数注入）；已沉淀 38 个真实用户；无隐私政策/用户协议页面、无账号注销、无数据导出、无内容审核（UGC 仅课程名/反馈）；管理后台只读+反馈处理；DEPLOY.md 自己已提示 Vercel 预览跨境评估（主站为阿里云国内）。
- **选项**：
  - **A. 定位小范围/熟人邀请制**：现状合规压力小；建议最低限度加一页简版隐私说明；导出/注销延后。成本最低。
  - **B. 定位公开运营**：按 PIPL 最小要求排 Round 2 合规批次：隐私政策+用户协议、账号注销（含关联数据 cascade 审计）、数据导出、反馈/课程名内容合规与滥用处理。约 1–2 周量级，是公开运营的前置而非可选。
  - **C. 收缩为邀请码注册**（关闭公开注册入口）：介于两者之间，能显著降低滥用面。
- **推荐**：无论 A/B/C，**合规批次整体放 Round 2**，R1 不做；但 owner 需在 Round 2 开始前明确选择定位，因为它决定 Round 2 范围。
- **需要 owner 批准/提供什么**：选择运营定位（A/B/C）；Round 2 排期时把对应项纳入。

---

## 汇总

| ID | 推荐 | 影响/阻塞 | 需要 owner 做什么 |
| --- | --- | --- | --- |
| U1 | 生产已到 0013；**无自动备份是唯一 P0 运维缺口**；先备份再迁移 | 阻塞 P6；不阻塞 P1–P5 | 批准服务器备份 cron + 恢复演练（写操作授权） |
| U2 | **方案 A：groups 快照列**（start_date/week_count/timezone/schedule_snapshot） | 决定 P2 数据模型 | 批准方案 A |
| U3 | **R1 拒绝修改**（自定义学期有数据时 409）；版本表放 Round 2 | 决定 T3.3 行为 | 批准 409 拒绝式交互 |
| U4 | terms 表放 **Round 2**（2027 春季前必须完成） | 不影响 R1 | 确认 Round 2 排期意向 |
| U5 | 严格模式放 **Round 2**（挂 P2 群组设置） | 不影响 R1 | 确认排期 |
| U6 | 迁移先行→部署→验收→回滚（见正文）；回滚=旧 commit 重建镜像 | P6 执行蓝本 | 给维护窗口 + P6 一次性授权 |
| U7 | N+1/RSC/后台全部延后，**按指标触发**（当前规模不痛） | 不影响 R1 | 无 |
| U8 | **手写 0014 SQL + journal entry**；generate 已实证不可用 | 决定 P2 迁移方式 | 批准该流程 |
| U9 | 合规批次放 Round 2；定位待 owner 决定 | Round 2 范围 | 选择定位：小范围/公开/邀请制 |

> 批准方式：可整体回复“按推荐执行”，或逐项说明。未批准项对应的 P2/P3/P6 部分会停下，不会用默认值替代。
